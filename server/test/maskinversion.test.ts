// "Invert mask" (shared/src/tool/mask.ts) in the engine: what the worker is told of it, whichever of its
// operations does the step, and what the cache makes of it. The mask itself is the worker's business (it blends
// what the step gave with what arrived, through the mask or through its inverse): no operation is told more
// than `maskInverted`, beside the settings.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { flatten, type FlatStep } from "@fasterism/shared/execution/plan";
import { isFinished, type Generation } from "@fasterism/shared/generation";
import { LIGHTNESS_MASK, NOISEX } from "@fasterism/shared/tool/custom";
import { defaultParams } from "@fasterism/shared/tool/definition";
import { hasMaskPort, INVERT_MASK, INVERT_MASK_FIELD, MASK_PORT } from "@fasterism/shared/tool/mask";
import { fieldTools, toolById } from "@fasterism/shared/tool/registry";
import { assertValid, isArray, isObject, isString } from "@fasterism/shared/validator";
import { emptyWorkflow, isWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import { describeTool } from "../src/assistant/describe.ts";
import type { Environment, RunContext } from "../src/engine/engine.ts";
import { FileIndex, type FileRef } from "../src/engine/files.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { maskJob, runnerFor } from "../src/engine/runners.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";
import { writeFakePictureData } from "./fake-values.ts";

/** A FITS file that is a header and nothing else: a colour image of 64 × 48 pixels, with these cards besides. */
function fits(cards: Record<string, string>): Buffer {
  const lines = [
    "SIMPLE  =                    T",
    "BITPIX  =                  -32",
    "NAXIS   =                    3",
    "NAXIS1  =                   64",
    "NAXIS2  =                   48",
    "NAXIS3  =                    3",
  ];
  for (const [key, value] of Object.entries(cards)) lines.push(`${key.padEnd(8)}= ${value}`);
  lines.push("END");
  const text = lines.map((line) => line.padEnd(80)).join("");
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), "latin1");
}

type MaskedTool = "tool_app_noisexterminator" | "tool_siril_neg";

/**
 * Files → Pick → a step that takes a mask (node_masked), with a Lightness mask of the same frame on its mask
 * port; `masked` is that step's settings, `lightness` the mask's.
 */
function workflow(tool: MaskedTool, masked: Record<string, unknown>, lightness = false): Workflow {
  const result: unknown = {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "", glob: "*.fit", recursive: true, linearity: "unknown" } },
        node_pick: { tool: "tool_app_pick", params: { by: "index", frame: "", index: 0, sample: 12 } },
        node_mask: { tool: LIGHTNESS_MASK.id, params: { invert: lightness } },
        node_masked: { tool, params: { ...defaultParams(toolById(tool)), ...masked } },
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
        edge_2: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_mask", port: "in_image" } },
        edge_3: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_masked", port: "in_image" } },
        edge_4: { from: { node: "node_mask", port: "out_image" }, to: { node: "node_masked", port: MASK_PORT } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3"],
      rows: ["row_1", "row_2"],
      cells: { col_1: { row_1: "node_files" }, col_2: { row_1: "node_pick", row_2: "node_mask" }, col_3: { row_1: "node_masked" } },
    },
  };
  assertValid(isWorkflow, result, "workflow");
  return result;
}

interface World {
  readonly jobs: WorkerJob[];
  generate(workflow: Workflow): Promise<Generation | undefined>;
}

async function world(t: TestContext): Promise<World> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-mask-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const jobs: WorkerJob[] = [];
  const worker: ImageWorker = {
    async run(job): Promise<WorkerOutputs> {
      if (job.op === "preview") {
        await writeFile(String(job.options?.["path"]), "a picture");
        const large: unknown = job.options?.["large"];
        if (isObject({ path: isString })(large)) await writeFile(large.path, "a larger picture");
        await writeFakePictureData(job);
        return { ok: true, outputs: {}, message: "64x48" };
      }
      jobs.push(job);
      await writeFile(job.log, "what was printed");
      // what a step gives is made of what it was told, so that another job gives another file
      const path = join(job.outDir, `${job.name}.fit`);
      const told = JSON.stringify({ op: job.op, params: job.params, maskInverted: job.maskInverted ?? null }).replaceAll("'", "");
      await writeFile(path, Buffer.concat([fits({}), Buffer.from(told)]));
      return { ok: true, outputs: { out_image: [{ path }] }, message: null };
    },
    stop: () => Promise.resolve(),
  };
  const env: Environment = { home: () => Promise.resolve(directory), runner: runnerFor, worker };
  const queue = new GenerationQueue(env);
  return {
    jobs,
    async generate(made) {
      const [asked] = queue.enqueue(made, [["node_masked"]]);
      await new Promise<void>((resolve) => {
        const check = (): void => {
          if (queue.list().every(isFinished)) resolve();
        };
        queue.subscribe(check);
        check();
      });
      return queue.list().find((generation) => generation.id === asked?.id);
    },
  };
}

const statuses = (generation: Generation | undefined) => generation?.steps.map((step) => `${step.id}:${step.status}`);

test("the job of a step with its mask inverted says so, beside the settings, and is another step to the cache", async (t) => {
  const w = await world(t);
  const settings = defaultParams(NOISEX);

  // as it arrives: the mask is an input of the job, and nothing is said of turning it round
  const plain = await w.generate(workflow("tool_app_noisexterminator", { ...settings, [INVERT_MASK]: false }));
  assert.deepEqual(statuses(plain), ["node_files:completed", "node_pick:completed", "node_mask:completed", "node_masked:completed"]);
  const lightness = w.jobs.find((job) => job.op === "lightnessmask");
  assert.deepEqual(lightness?.params, { invert: false });
  const stretch = w.jobs.find((job) => job.op === "rcastro");
  assert.ok(stretch);
  assert.equal("maskInverted" in stretch, false);
  assert.deepEqual(stretch.params, { ...settings, [INVERT_MASK]: false });
  assert.deepEqual(
    stretch.inputs[MASK_PORT]?.map((file) => basename(file.path)),
    [`${lightness?.name}.fit`],
  );
  assert.deepEqual(statuses(await w.generate(workflow("tool_app_noisexterminator", { ...settings, [INVERT_MASK]: false }))), [
    "node_files:completed",
    "node_pick:cached",
    "node_mask:cached",
    "node_masked:cached",
  ]);
  assert.equal(w.jobs.length, 2);

  // turned on: NoiseXTerminator is done again, told to use the mask the other way round; the mask itself is still cached
  const inverted = await w.generate(workflow("tool_app_noisexterminator", { ...settings, [INVERT_MASK]: true }));
  assert.deepEqual(statuses(inverted), ["node_files:completed", "node_pick:cached", "node_mask:cached", "node_masked:completed"]);
  assert.equal(w.jobs.length, 3);
  assert.equal(w.jobs[2]?.op, "rcastro");
  assert.equal(w.jobs[2]?.maskInverted, true);
  assert.deepEqual(w.jobs[2]?.inputs[MASK_PORT], stretch.inputs[MASK_PORT]);
  // and off again is the step of before
  assert.deepEqual(statuses(await w.generate(workflow("tool_app_noisexterminator", { ...settings, [INVERT_MASK]: false }))), [
    "node_files:completed",
    "node_pick:cached",
    "node_mask:cached",
    "node_masked:cached",
  ]);

  // the Lightness mask inverted (a setting of its own, of what it makes) is another mask, and so another NoiseXTerminator after it
  const dark = await w.generate(workflow("tool_app_noisexterminator", { ...settings, [INVERT_MASK]: false }, true));
  assert.deepEqual(statuses(dark), ["node_files:completed", "node_pick:cached", "node_mask:completed", "node_masked:completed"]);
  assert.deepEqual(w.jobs[3]?.params, { invert: true });
  assert.equal(w.jobs[3] !== undefined && "maskInverted" in w.jobs[3], false);
  assert.equal(w.jobs[4] !== undefined && "maskInverted" in w.jobs[4], false);
});

const isScripted = isObject({ script: isObject({ lines: isArray(isString) }) });

test("a step that is Siril commands is run with the mask inverted and its commands as they are: the mask is no business of Siril's", async (t) => {
  const w = await world(t);
  for (const inverted of [true, false]) {
    const generation = await w.generate(workflow("tool_siril_neg", { [INVERT_MASK]: inverted }));
    assert.equal(generation?.status, "completed", generation?.steps.find((step) => step.status === "error")?.message ?? "");
    const job = w.jobs.filter((candidate) => candidate.op === "siril").at(-1);
    assert.ok(job);
    assert.equal(job.tool, "tool_siril_neg");
    assert.equal(job.maskInverted, inverted ? true : undefined);
    assert.equal(job.inputs[MASK_PORT]?.length, 1);
    const options: unknown = job.options;
    assert.ok(isScripted(options));
    assert.deepEqual(options.script.lines, ["neg"]);
  }
  // one job each: with the mask the other way round it is another step
  assert.equal(w.jobs.filter((candidate) => candidate.op === "siril").length, 2);
});

/** The one step of a workflow of one step of this tool, with these settings. */
function stepOf(tool: string, params: Record<string, unknown>): FlatStep {
  const made: unknown = {
    ...emptyWorkflow(),
    graph: { nodes: { node_1: { tool, params } }, edges: {} },
    layout: { columns: ["col_1"], rows: ["row_1"], cells: { col_1: { row_1: "node_1" } } },
  };
  assertValid(isWorkflow, made, `a workflow of one step of ${tool}`);
  const step = flatten(made).get("node_1");
  if (!step) throw new Error("no step");
  return step;
}

test("every tool that takes a mask has the setting, and the job of a step of it says when it is on, whatever does its work", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-mask-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.deepEqual(maskJob({ [INVERT_MASK]: true }), { maskInverted: true });
  assert.deepEqual(maskJob({ [INVERT_MASK]: false }), {});
  assert.deepEqual(maskJob({ [INVERT_MASK]: "true" }), {});
  assert.deepEqual(maskJob({}), {});

  const file = async (name: string): Promise<FileRef> => {
    await writeFile(join(directory, name), fits({ OBJECT: `'${name}'` }));
    return { path: join(directory, name), hash: `hash-of-${name}`, name };
  };
  const image = await file("image.fit");
  const mask = await file("mask.fit");
  // (a stretch whose settings go by the image asks the worker for its statistics first)
  const worker: ImageWorker = {
    run: (job) =>
      job.op === "statistics"
        ? Promise.resolve({
            ok: true,
            outputs: {},
            message: null,
            results: {
              channels: [0, 1, 2].map(() => ({ median: 0.1, mad: 0.01, minimum: 0, maximum: 1, mean: 0.12 })),
              width: 64,
              height: 48,
            },
          })
        : Promise.reject(new Error(`the worker is not asked for ${job.op} here`)),
    stop: () => Promise.resolve(),
  };
  const jobOf = async (tool: string, params: Record<string, unknown>): Promise<WorkerJob> => {
    const step = stepOf(tool, params);
    const context: RunContext = {
      step,
      params: step.node.params,
      inputs: { in_image: [image], [MASK_PORT]: [mask] },
      outDir: join(directory, "files"),
      home: directory,
      signal: new AbortController().signal,
      index: new FileIndex(join(directory, "index")),
      worker,
      steps: new Map([[step.id, step]]),
      results: new Map(),
      title: "Test",
    };
    const job = await runnerFor(step)?.job?.(context);
    assert.ok(job, `${tool} is a job of the worker`);
    return job;
  };

  const masked = fieldTools().filter(hasMaskPort);
  // the three ways a step is done are all among them: Siril's commands, RC Astro's program, the app's own arithmetic
  for (const id of ["tool_siril_ght", "tool_siril_rmgreen", "tool_app_noisexterminator", "tool_app_curves", "tool_siril_pm"])
    assert.ok(
      masked.some((tool) => tool.id === id),
      id,
    );
  const ops = new Set<string>();
  for (const tool of fieldTools()) {
    // the setting is there exactly where the port is, the same one everywhere
    assert.equal(Object.hasOwn(tool.fields, INVERT_MASK), hasMaskPort(tool), tool.id);
    if (!hasMaskPort(tool)) continue;
    const fields: Readonly<Record<string, unknown>> = tool.fields;
    assert.deepEqual(fields[INVERT_MASK], INVERT_MASK_FIELD, tool.id);
    const on = await jobOf(tool.id, { ...defaultParams(tool), [INVERT_MASK]: true });
    const off = await jobOf(tool.id, { ...defaultParams(tool), [INVERT_MASK]: false });
    ops.add(on.op);
    assert.equal(on.maskInverted, true, tool.id);
    assert.equal("maskInverted" in off, false, tool.id);
    assert.deepEqual(on.inputs[MASK_PORT], [mask], tool.id);
    // nothing else of the job follows the setting: what the step does is the same, and the worker does the rest
    assert.deepEqual({ ...on, params: null, maskInverted: undefined }, { ...off, params: null, maskInverted: undefined }, tool.id);
  }
  assert.deepEqual([...ops].sort(), ["rcastro", "siril"]);
});

test("the assistant is told the setting, beside the mask", () => {
  for (const tool of [toolById("tool_app_curves"), toolById("tool_siril_rmgreen"), toolById("tool_app_noisexterminator")])
    assert.match(
      describeTool(tool),
      /invertMask "Invert mask": boolean; default false; shown beside the mask, while in_mask is connected/,
      tool.id,
    );
  assert.doesNotMatch(describeTool(LIGHTNESS_MASK), /invertMask/);
});
