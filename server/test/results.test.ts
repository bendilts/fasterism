// What a run of a step measured (shared/src/execution/results.ts), on its way from the worker to the editor: the
// operation hands it back beside its outputs, the runner keeps it if it is a step's results (runners.ts
// inWorker), and it stays with the step in its cache record, in its status and in the generation. The worker
// here is an object that answers what the test says; the operations themselves are run in pyworker.test.ts.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { isStepResults, type StepResults } from "@fasterism/shared/execution/results";
import { isFinished, type Generation, type GenerationStep } from "@fasterism/shared/generation";
import { assertValid, isObject, isOption, isUnknown } from "@fasterism/shared/validator";
import { newStep } from "@fasterism/shared/workflow/graph";
import { emptyWorkflow, isWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import type { Environment } from "../src/engine/engine.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { runnerFor } from "../src/engine/runners.ts";
import { StepStatuses } from "../src/engine/statuses.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";
import { writeFakePictureData } from "./fake-values.ts";

/** A minimal FITS file: a header of the given cards and no data. */
function fits(cards: Record<string, string>): Buffer {
  const lines = ["SIMPLE  =                    T", "BITPIX  =                   16", "NAXIS   =                    0"];
  for (const [key, value] of Object.entries(cards)) lines.push(`${key.padEnd(8)}= ${value}`);
  lines.push("END");
  const text = lines.map((line) => line.padEnd(80)).join("");
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), "latin1");
}

type StepTool = Parameters<typeof newStep>[0];

/** A tool whose operation measures something: how a step of it is fed, the operation it is, and what a run of it may hand back. */
interface Measuring {
  readonly what: string;
  readonly tool: StepTool;
  /** What the step is given: a set of frames, a set and one frame as the reference, or one image. */
  readonly takes: "frames" | "frames and a reference" | "an image";
  readonly op: string;
  /** The output its file leaves on. */
  readonly port: string;
  readonly message: string;
  readonly results: StepResults;
}

const MEASURING: readonly Measuring[] = [
  {
    what: "a stack: what was rejected in each channel, how many frames went in, the noise of the result",
    tool: "tool_app_stack",
    takes: "frames",
    op: "stack",
    port: "out_image",
    message: "3 of 3 frames stacked",
    results: {
      kind: "integration",
      rejection: "Winsorized sigma clipping",
      rejected: [
        { low: 0.00807, high: 0.01122 },
        { low: 0.0079, high: 0.0131 },
        { low: 0.0081, high: 0.0109 },
      ],
      stacked: 3,
      total: 3,
      noise: [0.000412, 0.000398, 0.000455],
    },
  },
  {
    what: "a stack without rejection, of which Siril said no noise",
    tool: "tool_app_stack",
    takes: "frames",
    op: "stack",
    port: "out_image",
    message: "2 of 3 frames stacked",
    results: { kind: "integration", rejection: null, rejected: [], stacked: 2, total: 3, noise: null },
  },
  {
    what: "a registration: what was measured of each frame, and the one that could not be aligned",
    tool: "tool_app_register",
    takes: "frames",
    op: "register",
    port: "out_files",
    message: "2 of 3 frames registered",
    results: {
      kind: "registration",
      reference: "a.fit",
      frames: [
        { name: "a.fit", registered: true, fwhm: 3.12, roundness: 0.91, stars: 412, background: 0.0123 },
        { name: "b.fit", registered: true, fwhm: 3.4, roundness: 0.88, stars: 390, background: 0.0131 },
        { name: "c.fit", registered: false, fwhm: null, roundness: null, stars: null, background: null },
      ],
    },
  },
  {
    what: "a sky matching: whose sky, each frame's transparency, sky and residual in every channel, and the frame left out",
    tool: "tool_app_skymatch",
    takes: "frames and a reference",
    op: "skymatch",
    port: "out_files",
    message: "2 of 3 frames matched to the sky of a.fit",
    results: {
      kind: "skymatch",
      reference: "a.fit",
      chosen: true,
      frames: [
        { name: "a.fit", reference: true, transparency: [1, 1, 1], skyLow: [0, 0, 0], skyHigh: [0, 0, 0], residual: [1.01, 1, 0.99] },
        // (nothing above the noise to measure the transparency by, and a residual that could not be said)
        { name: "b.fit", reference: false, transparency: [null], skyLow: [0.0002], skyHigh: [0.0011], residual: [null] },
      ],
      leftOut: [{ name: "d.fit", reason: "it cannot be read" }],
    },
  },
  {
    what: "a sky matching that left no frame out says nothing of any",
    tool: "tool_app_skymatch",
    takes: "frames and a reference",
    op: "skymatch",
    port: "out_files",
    message: "3 frames matched",
    results: {
      kind: "skymatch",
      reference: "master.fit",
      chosen: false,
      frames: [{ name: "a.fit", reference: false, transparency: [0.97], skyLow: [0], skyHigh: [0.001], residual: [1.02] }],
    },
  },
  {
    what: "Measure PSF: the stars' profile",
    tool: "tool_app_measurepsf",
    takes: "an image",
    op: "measurepsf",
    port: "out_psf",
    message: "FWHM 3.39 × 2.80 px at 30°, Moffat β 2.51, from 30 stars",
    results: { kind: "psf", fwhm: 3.08, along: 3.39, across: 2.8, theta: 30, model: "moffat", beta: 2.51, stars: 30 },
  },
  {
    what: "Auto crop: the rectangle it kept",
    tool: "tool_app_autocrop",
    takes: "an image",
    op: "autocrop",
    port: "out_image",
    message: "3934 × 2949 px (trimmed 28 / 33 / 38 / 18)",
    results: { kind: "autocrop", width: 4000, height: 3000, left: 28, top: 33, right: 3962, bottom: 2982 },
  },
  {
    what: "a step that is Siril commands: a colour calibration's factors",
    tool: "tool_siril_pcc",
    takes: "an image",
    op: "siril",
    port: "out_image",
    message: "312 stars",
    results: { kind: "colour-calibration", whiteBalance: [1.134, 1, 0.871], stars: 312 },
  },
];

/** Files → the step (node_step), fed as its tool takes it: the frames, the frames and one of them, or one of them. */
function workflowOf(measuring: Measuring): Workflow {
  const reads = measuring.takes === "an image" ? "in_image" : "in_frames";
  const picked = measuring.takes === "frames" ? undefined : measuring.takes === "an image" ? "in_image" : "in_reference";
  const result: Workflow = {
    ...emptyWorkflow(),
    title: "Measured",
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "", glob: "*.fit", recursive: false, linearity: "linear" } },
        node_pick: newStep("tool_app_pick"),
        node_step: newStep(measuring.tool),
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
        ...(measuring.takes === "an image"
          ? {}
          : { edge_2: { from: { node: "node_files", port: "out_files" }, to: { node: "node_step", port: reads } } }),
        ...(picked === undefined
          ? {}
          : { edge_3: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_step", port: picked } } }),
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3"],
      rows: ["row_1"],
      cells: { col_1: { row_1: "node_files" }, col_2: { row_1: "node_pick" }, col_3: { row_1: "node_step" } },
    },
  };
  assertValid(isWorkflow, result, "workflow");
  return result;
}

interface World {
  readonly directory: string;
  readonly queue: GenerationQueue;
  readonly remembered: StepStatuses;
  /** The jobs of the step's operation that the worker was given. */
  readonly jobs: WorkerJob[];
  /** Generates the step, and gives it as the generation has it. */
  generate(): Promise<GenerationStep>;
}

/** A home directory with three frames, and an engine whose worker answers the step's operation with `results` beside a file. */
async function world(t: TestContext, measuring: Measuring, results: unknown): Promise<World> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-results-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const name of ["a", "b", "c"]) await writeFile(join(directory, `${name}.fit`), fits({ OBJECT: `'${name}'` }));
  const jobs: WorkerJob[] = [];
  const worker: ImageWorker = {
    async run(job): Promise<WorkerOutputs> {
      if (job.op === "preview") {
        await writeFile(String(job.options?.["path"]), "a picture");
        const large: unknown = job.options?.["large"];
        if (isObject({ path: isUnknown })(large)) await writeFile(String(large.path), "a larger picture");
        await writeFakePictureData(job);
        return { ok: true, outputs: {}, message: "400x300" };
      }
      assert.equal(job.op, measuring.op, "the step is the only one that is a job of the worker");
      jobs.push(job);
      await writeFile(job.log, "what the programs printed");
      const path = join(job.outDir, "made.fit");
      await writeFile(path, fits({ OBJECT: `'run ${jobs.length}'` }));
      return {
        ok: true,
        outputs: { [measuring.port]: [{ path }] },
        message: measuring.message,
        ...(results === undefined ? {} : { results }),
      };
    },
    stop: () => Promise.resolve(),
  };
  const env: Environment = { home: () => Promise.resolve(directory), runner: runnerFor, worker };
  const remembered = new StepStatuses(env.home);
  const queue = new GenerationQueue(env, Date.now, remembered);
  const settled = (): Promise<Generation[]> =>
    new Promise((resolve) => {
      const check = (): void => {
        if (queue.list().every(isFinished)) resolve(queue.list());
      };
      queue.subscribe(check);
      check();
    });
  return {
    directory,
    queue,
    remembered,
    jobs,
    async generate() {
      const [asked] = queue.enqueue(workflowOf(measuring), [["node_step"]]);
      const generation = (await settled()).find((one) => one.id === asked?.id);
      assert.equal(generation?.status, "completed", generation?.steps.find((step) => step.status === "error")?.message ?? "");
      const step = generation.steps.find((one) => one.id === "node_step");
      assert.ok(step, "the step is in its generation");
      return step;
    },
  };
}

const isKept = isObject({ results: isOption(isUnknown), message: isUnknown });

/** The cache record of a step that was generated. */
async function recordOf(directory: string, step: GenerationStep) {
  const key = (step.outputs ?? "").split(".")[0] ?? "";
  const record: unknown = JSON.parse(await readFile(join(directory, ".fasterism", "cache", key, "record.json"), "utf8"));
  assertValid(isKept, record, "the cache record");
  return record;
}

for (const measuring of MEASURING) {
  test(`${measuring.what}: with the step, in its cache record and its status, and again when it is found cached`, async (t) => {
    assert.ok(isStepResults(measuring.results), "the sample is a step's results");
    const { directory, remembered, jobs, generate } = await world(t, measuring, measuring.results);

    const step = await generate();
    assert.equal(step.status, "completed");
    assert.equal(step.message, measuring.message);
    assert.deepEqual(step.results, measuring.results);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]?.tool, measuring.tool);
    // in the cache record, beside the status line
    const record = await recordOf(directory, step);
    assert.deepEqual(record.results, measuring.results);
    assert.equal(record.message, measuring.message);
    // in the status remembered by fingerprint (written by the time the generation is over): what the editor is told
    assert.deepEqual((await remembered.lookup([step.fingerprint]))[step.fingerprint]?.results, measuring.results);

    // cached: the same results, and the worker is not asked
    const again = await generate();
    assert.equal(again.status, "cached");
    assert.deepEqual(again.results, measuring.results);
    assert.equal(jobs.length, 1);
    assert.deepEqual((await remembered.lookup([again.fingerprint]))[again.fingerprint]?.results, measuring.results);
  });
}

const STACK = MEASURING[0];
const MATCHING = MEASURING[3];

/** What a worker may hand back that is no step's results. */
const NOT_RESULTS: readonly (readonly [string, unknown])[] = [
  ["nothing at all", undefined],
  ["null", null],
  ["a text", "7 frames stacked"],
  ["a list", [{ low: 0.01, high: 0.02 }]],
  ["a kind there is none of", { kind: "calibration", frames: [] }],
  ["no kind", { rejection: null, rejected: [], stacked: 3, total: 3, noise: null }],
  [
    "a stack whose shares are texts",
    { kind: "integration", rejection: null, rejected: [{ low: "0.8%", high: "1.1%" }], stacked: 3, total: 3, noise: null },
  ],
  ["a stack that does not say how many frames arrived", { kind: "integration", rejection: null, rejected: [], stacked: 3, noise: null }],
  [
    "a frame of a registration that does not say whether it registered",
    { kind: "registration", reference: null, frames: [{ name: "a.fit" }] },
  ],
  ["a PSF whose width is a word", { kind: "psf", fwhm: "wide", along: 3, across: 3, theta: 0, model: "gaussian", beta: null, stars: 4 }],
  [
    "a PSF of a profile there is none of",
    { kind: "psf", fwhm: 3, along: 3, across: 3, theta: 0, model: "lorentzian", beta: null, stars: 4 },
  ],
  ["a rectangle with a text for an edge", { kind: "autocrop", width: 4000, height: 3000, left: "28", top: 33, right: 3962, bottom: 2982 }],
  // (what the worker's `statistics` hands back to a runner is nothing a step shows)
  ["the statistics of an image", { channels: [{ median: 0.1, mad: 0.01, minimum: 0, maximum: 1, mean: 0.12 }], width: 400, height: 300 }],
];

test("what the worker hands back that is no step's results is left out, and the step is done all the same", async (t) => {
  assert.ok(STACK);
  for (const [what, handed] of NOT_RESULTS) {
    assert.equal(isStepResults(handed), false, what);
    const { directory, remembered, jobs, generate } = await world(t, STACK, handed);
    const step = await generate();
    assert.equal(step.status, "completed", what);
    assert.equal(step.message, STACK.message, what);
    assert.equal(Object.hasOwn(step, "results"), false, what);
    assert.equal(Object.hasOwn(await recordOf(directory, step), "results"), false, what);
    assert.equal((await remembered.lookup([step.fingerprint]))[step.fingerprint]?.results, undefined, what);
    // and it is cached as any step is, without them
    const again = await generate();
    assert.equal(again.status, "cached", what);
    assert.equal(Object.hasOwn(again, "results"), false, what);
    assert.equal(jobs.length, 1, what);
  }
});

test("of a sky matching every figure is one for each channel: one number for a frame is no results", async (t) => {
  assert.ok(MATCHING);
  const frame = { name: "a.fit", reference: false, skyLow: [0, 0, 0], skyHigh: [0.001, 0.001, 0.001], residual: [1, 1, 1] };
  const handed = (transparency: unknown, more: Record<string, unknown> = {}): unknown => ({
    kind: "skymatch",
    reference: "b.fit",
    chosen: true,
    frames: [{ ...frame, transparency }],
    ...more,
  });
  // for each channel, null where it was not measured; who was left out is said or not, with a reason each
  for (const good of [
    handed([0.97, 0.98, 0.99]),
    handed([null, null, null]),
    handed([1], { leftOut: [] }),
    handed([1], { leftOut: [{ name: "c.fit", reason: "it cannot be read" }] }),
  ]) {
    const step = await (await world(t, MATCHING, good)).generate();
    assert.deepEqual(step.results, good);
  }
  for (const bad of [
    handed(0.97),
    handed("0.97"),
    handed(["0.97"]),
    handed([1], { leftOut: ["c.fit"] }),
    handed([1], { leftOut: [{ name: "c.fit" }] }),
    handed([1], { chosen: "yes" }),
  ]) {
    const step = await (await world(t, MATCHING, bad)).generate();
    assert.equal(step.status, "completed");
    assert.equal(Object.hasOwn(step, "results"), false, JSON.stringify(bad));
  }
});
