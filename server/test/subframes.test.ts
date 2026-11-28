// The Select subframes step through the engine (server/src/engine/subframes.ts), with a worker that is an object
// here and answers its `measureSubframes` with a table kept as a fixture (fixtures/subframes/measurements.json:
// the measurements of the ten frames of a synthetic night, as columns and rows; the columns that are no
// measurement of the app's are passed over). Three such nights make the set, so that it is more than the worker
// is handed at once: what is measured when, what is given on, the weights written, the progress said, and a run
// stopped in the middle.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { isSubframeResults, isWorkerMeasurements, type SubframeResults } from "@fasterism/shared/execution/subframes";
import { isFinished, type Generation } from "@fasterism/shared/generation";
import { SELECT_SUBFRAMES } from "@fasterism/shared/tool/custom";
import { assertValid } from "@fasterism/shared/validator";
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from "@fasterism/shared/workflow/edit";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import type { Environment } from "../src/engine/engine.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { runnerFor } from "../src/engine/runners.ts";
import { MEASURE_BATCH, measurementKey, measureSettings, weightKeyword } from "../src/engine/subframes.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about what is measured.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const read: unknown = JSON.parse(await readFile(new URL("./fixtures/subframes/measurements.json", import.meta.url), "utf8"));
assertValid(isWorkerMeasurements, read, "the fixture");
const TABLE = read;
const PATH = TABLE.columns.indexOf("filePath");
/** How many frames the fixture has: the frames of one night. */
const NIGHT = TABLE.rows.length;
/** How many frames the set has: three nights of them, sub_01.fit to sub_30.fit. */
const FRAMES = 3 * NIGHT;
const REST = FRAMES - MEASURE_BATCH;

/** The number in a frame's name; undefined for a file that is not one of the nights' frames. */
const numberOf = (path: string): number | undefined => {
  const found = /^sub_(\d+)\.fit$/.exec(basename(path));
  return found ? Number(found[1]) : undefined;
};
/** The fixture's row of a frame: frame 11 is measured as frame 1 was, and so on; none for a file that is no frame of the nights. */
const rowOf = (path: string): readonly unknown[] | undefined => {
  const number = numberOf(path);
  return number === undefined ? undefined : TABLE.rows[(number - 1) % NIGHT];
};
/** The frames of the three nights that are frame `number` of theirs, by name without the ending. */
const everyNight = (...numbers: number[]): string[] =>
  [0, 1, 2].flatMap((night) => numbers.map((number) => `sub_${String(night * NIGHT + number).padStart(2, "0")}`)).sort();

interface Fake {
  readonly env: Environment;
  readonly worker: ImageWorker;
  readonly jobs: WorkerJob[];
  /** Set to hold the next measuring job until the run is cancelled. */
  hold: boolean;
}

function fake(home: string): Fake {
  const jobs: WorkerJob[] = [];
  const state = { hold: false };
  const worker: ImageWorker = {
    async run(job, signal): Promise<WorkerOutputs> {
      jobs.push(job);
      await writeFile(job.log, `what was printed for ${job.op}\n`);
      if (job.op === "measureSubframes") {
        if (state.hold) {
          state.hold = false;
          await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
        }
        const frames = job.inputs["in_frames"] ?? [];
        const rows = frames.flatMap((frame) => {
          const row = rowOf(frame.path);
          return row ? [row.map((cell, index) => (index === PATH ? frame.path : cell))] : [];
        });
        const path = join(job.outDir, "measurements.json");
        await writeFile(path, JSON.stringify({ columns: TABLE.columns, rows }));
        return { ok: true, outputs: { out_measurements: [{ path }] }, message: `${rows.length} measured` };
      }
      if (job.op === "subframeWeights") {
        const out = [];
        for (const frame of job.inputs["in_frames"] ?? []) {
          const path = join(job.outDir, basename(frame.path));
          await writeFile(path, `weighted ${basename(frame.path)}`);
          out.push({ path });
        }
        return { ok: true, outputs: { out_files: out }, message: null };
      }
      throw new Error(`the stand-in has no ${job.op}`);
    },
    stop: () => Promise.resolve(),
  };
  return {
    env: { home: () => Promise.resolve(home), runner: runnerFor, worker },
    worker,
    jobs,
    get hold() {
      return state.hold;
    },
    set hold(value) {
      state.hold = value;
    },
  };
}

async function nights(t: TestContext): Promise<{ home: string; frames: string }> {
  const home = await mkdtemp(join(tmpdir(), "fasterism-subframes-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const frames = join(home, "night");
  await mkdir(frames);
  for (let number = 1; number <= FRAMES; number++) {
    const name = `sub_${String(number).padStart(2, "0")}.fit`;
    await writeFile(join(frames, name), `pixels of ${name}`);
  }
  return { home, frames };
}

type Edit = (workflow: ReadonlyWorkflow) => { workflow: ReadonlyWorkflow };
function workflow(frames: string, ...more: Edit[]): Workflow {
  const edits: Edit[] = [
    addStep("tool_app_files", { column: 0, row: 0 }),
    setParam("node_1", "path", frames),
    setParam("node_1", "linearity", "linear"),
    addStep("tool_app_subframes", { column: 1, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_frames" }),
    ...more,
  ];
  const made: unknown = JSON.parse(JSON.stringify(edits.reduce<ReadonlyWorkflow>((so, edit) => edit(so).workflow, emptyWorkflow())));
  assertValid(isWorkflow, made, "workflow");
  return made;
}

/** Generates the Select subframes step; what the step said while it worked, and its last state. */
async function generate(given: Fake, made: Workflow) {
  const queue = new GenerationQueue(given.env);
  const said: string[] = [];
  const finished = new Promise<Generation>((resolve) => {
    queue.subscribe(() => {
      const [generation] = queue.list();
      if (!generation) return;
      const step = generation.steps.find((each) => each.id === "node_2");
      if (step?.status === "working" && step.message !== null && !said.includes(step.message)) said.push(step.message);
      if (isFinished(generation)) resolve(generation);
    });
  });
  queue.enqueue(made, [["node_2"]]);
  const generation = await finished;
  const step = generation.steps.find((each) => each.id === "node_2");
  const results: unknown = step?.results;
  return { generation, step, said, results: isSubframeResults(results) ? results : undefined };
}

const approvedNames = (results: SubframeResults | undefined): string[] =>
  (results?.frames ?? [])
    .filter((row) => row.approved)
    .map((row) => row.name.replace(/\.fit$/, ""))
    .sort();
const measuring = (given: Fake): number[] =>
  given.jobs.filter((job) => job.op === "measureSubframes").map((job) => job.inputs["in_frames"]?.length ?? 0);
const entryOf = (home: string, outputs: string | undefined): string =>
  join(home, ".fasterism", "cache", (outputs ?? "").split(".")[0] ?? "");

test("the frames are measured a batch at a time, said as it goes, and the approved ones given on as they are", async (t) => {
  assert.ok(MEASURE_BATCH < FRAMES && FRAMES < 2 * MEASURE_BATCH, "the set is more than one batch and less than two");
  const { home, frames } = await nights(t);
  const worker = fake(home);
  const { generation, step, said, results } = await generate(worker, workflow(frames));
  assert.equal(generation.status, "completed", generation.error ?? step?.message ?? "");
  assert.deepEqual(measuring(worker), [MEASURE_BATCH, REST]);
  // the worker is told how to find the stars, and nothing of the rule
  assert.deepEqual(worker.jobs[0]?.params, { sensitivity: 0.5, structureLayers: 5 });
  assert.deepEqual(said, [`Measuring frames: 0 of ${FRAMES}`, `Measuring frames: ${MEASURE_BATCH} of ${FRAMES}`]);
  assert.equal(step?.message, "21 of 30 frames approved; 9 dropped (FWHM 3, eccentricity 3, PSF signal weight 3)");
  assert.deepEqual(approvedNames(results), everyNight(1, 2, 3, 5, 7, 9, 10));
  assert.deepEqual(step?.counts, { out_files: 21, out_rejected: 9, out_table: 1 });
  assert.equal(results?.keyword, null);
  // no weights are written: no job but the measuring, and what is given on are the frames themselves
  assert.deepEqual([...new Set(worker.jobs.map((job) => job.op))], ["measureSubframes"]);
  // what was printed for the step is what was printed for every batch
  const entry = entryOf(home, step?.outputs);
  assert.equal(await readFile(join(entry, "console.log"), "utf8"), "what was printed for measureSubframes\n".repeat(2));
  // the table, for a spreadsheet: a line of names, and one for each frame
  const csv = await readFile(join(entry, "files", "subframes.csv"), "utf8");
  assert.equal(csv.trimEnd().split("\n").length, 1 + FRAMES);
  assert.deepEqual(await readdir(join(entry, "files")), ["subframes.csv"]);
});

test("a change of the rule, a frame kept by hand, or a frame more measures only what was never measured", async (t) => {
  const { home, frames } = await nights(t);
  const worker = fake(home);
  const first = await generate(worker, workflow(frames));
  assert.equal(measuring(worker).length, 2);
  // each frame's measurement is an entry of the cache of its own, by the frame and how it was measured
  const one = first.results?.frames[0];
  assert.ok(one);
  const kept = join(home, ".fasterism", "cache", measurementKey(one.hash, measureSettings({ sensitivity: 0.5, structureLayers: 5 })));
  assert.deepEqual(await readdir(kept), ["measurement.json"]);

  worker.jobs.length = 0;
  const stricter = await generate(worker, workflow(frames, setParam("node_2", "maxEccentricity", 0.12)));
  assert.equal(stricter.step?.status, "completed");
  assert.deepEqual(measuring(worker), []);
  assert.deepEqual(stricter.said, []);
  assert.deepEqual(approvedNames(stricter.results), everyNight(2, 3, 5, 7, 9, 10));

  const hash = (stricter.results?.frames ?? []).find((row) => row.name === "sub_04.fit")?.hash ?? "";
  const byHand = await generate(worker, workflow(frames, setParam("node_2", "overrides", [{ name: "sub_04.fit", hash, keep: true }])));
  assert.deepEqual(measuring(worker), []);
  assert.ok(approvedNames(byHand.results).includes("sub_04"));
  assert.equal(byHand.results?.frames.find((row) => row.name === "sub_04.fit")?.kept, true);
  assert.equal(byHand.results?.frames.find((row) => row.name === "sub_14.fit")?.kept, null);

  // one more file: only it is handed to the worker (which has no row for it: it is no frame of the nights)
  await writeFile(join(frames, "other.fit"), "pixels of something else");
  const more = await generate(worker, workflow(frames));
  assert.deepEqual(measuring(worker), [1]);
  assert.deepEqual(more.said, [`Measuring frames: 0 of 1 (${FRAMES} more measured before)`]);
  const other = more.results?.frames.find((row) => row.name === "other.fit");
  assert.deepEqual([other?.approved, other?.measures, other?.reasons], [false, null, ["it could not be measured"]]);

  // what says how frames are measured measures them all again (the one that could not be measured too)
  worker.jobs.length = 0;
  await generate(worker, workflow(frames, setParam("node_2", "sensitivity", 0.7)));
  assert.deepEqual(measuring(worker), [MEASURE_BATCH, FRAMES + 1 - MEASURE_BATCH]);
  assert.deepEqual(worker.jobs[0]?.params, { sensitivity: 0.7, structureLayers: 5 });
});

test("with weights written, the approved frames are given as copies with the weight in their headers", async (t) => {
  const { home, frames } = await nights(t);
  const worker = fake(home);
  const { generation, step, results } = await generate(
    worker,
    workflow(frames, setParam("node_2", "weighting", "keyword"), setParam("node_2", "weightKeyword", "sbweight")),
  );
  assert.equal(generation.status, "completed", generation.error ?? step?.message ?? "");
  const weighting = worker.jobs.find((job) => job.op === "subframeWeights");
  assert.ok(weighting);
  assert.equal(weighting.options?.["keyword"], "SBWEIGHT");
  // the approved frames, in the order of the set, each with its weight: the best of them weighs 1
  const approved = (results?.frames ?? []).filter((row) => row.approved);
  assert.equal(approved.length, 21);
  assert.deepEqual(
    weighting.inputs["in_frames"]?.map((frame) => basename(frame.path)),
    approved.map((row) => row.name),
  );
  assert.deepEqual(
    weighting.options?.["weights"],
    approved.map((row) => row.weight),
  );
  assert.equal(Math.max(...approved.map((row) => row.weight ?? 0)), 1);
  assert.equal(results?.keyword, "SBWEIGHT");
  // what is given on are the copies the worker wrote, not the frames
  const files = join(entryOf(home, step?.outputs), "files");
  const given = await readdir(files);
  assert.deepEqual(given.filter((name) => name.endsWith(".fit")).sort(), approved.map((row) => row.name).sort());
  assert.equal(await readFile(join(files, "sub_01.fit"), "utf8"), "weighted sub_01.fit");
  assert.deepEqual(step?.counts, { out_files: 21, out_rejected: 9, out_table: 1 });

  // the keyword the step starts with is the one Siril's stack weighs frames by
  assert.equal(SELECT_SUBFRAMES.fields.weightKeyword.default, "STACKCNT");
  worker.jobs.length = 0;
  const counted = await generate(worker, workflow(frames, setParam("node_2", "weighting", "keyword")));
  assert.equal(worker.jobs.find((job) => job.op === "subframeWeights")?.options?.["keyword"], "STACKCNT");
  assert.equal(counted.results?.keyword, "STACKCNT");
  assert.deepEqual(measuring(worker), [], "writing the weights under another keyword measures nothing again");

  // a keyword FITS cannot have fails the step, saying why
  const wrong = await generate(
    worker,
    workflow(frames, setParam("node_2", "weighting", "keyword"), setParam("node_2", "weightKeyword", "SUBFRAME WEIGHT")),
  );
  assert.equal(wrong.step?.status, "error");
  assert.match(wrong.step?.message ?? "", /cannot be a FITS keyword/);
  assert.equal(weightKeyword(" ssweight "), "SSWEIGHT");
  assert.throws(() => weightKeyword("TOOLONGKEY"), /cannot be a FITS keyword/);
  assert.throws(() => weightKeyword(""), /cannot be a FITS keyword/);
});

test("a run stopped in the middle keeps the frames measured before, and the next measures only the rest", async (t) => {
  const { home, frames } = await nights(t);
  const given = fake(home);
  const queue = new GenerationQueue({
    ...given.env,
    worker: {
      // the second batch is still being measured when the generation is cancelled
      run: (job, signal) => {
        if (job.op === "measureSubframes" && given.jobs.length === 1) {
          given.hold = true;
          setTimeout(() => queue.cancel(queue.list()[0]?.id ?? ""), 10);
        }
        return given.worker.run(job, signal);
      },
      stop: () => Promise.resolve(),
    },
  });
  const done = new Promise<Generation>((resolve) =>
    queue.subscribe(() => {
      const [generation] = queue.list();
      if (generation && isFinished(generation)) resolve(generation);
    }),
  );
  queue.enqueue(workflow(frames), [["node_2"]]);
  assert.equal((await done).status, "cancelled");
  assert.deepEqual(measuring(given), [MEASURE_BATCH, REST]);
  given.jobs.length = 0;
  const again = await generate(given, workflow(frames));
  assert.equal(again.generation.status, "completed");
  assert.deepEqual(measuring(given), [REST]);
  assert.deepEqual(again.said, [`Measuring frames: 0 of ${REST} (${MEASURE_BATCH} more measured before)`]);
});
