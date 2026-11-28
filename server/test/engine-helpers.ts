// What the tests of the engine share (engine*.test.ts): a FITS file that is a header and nothing else, a home
// directory that goes when its test does, the small workflow most of them generate, and a stand-in for the
// worker that does every job at once and says what it was given.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { FlatStep } from "@fasterism/shared/execution/plan";
import { isFinished, type Generation } from "@fasterism/shared/generation";
import { assertValid, isNumber, isObject, isString } from "@fasterism/shared/validator";
import { addStep as addStepOfSpan, type NewStep } from "@fasterism/shared/workflow/edit";
import { newStep } from "@fasterism/shared/workflow/graph";
import { emptyWorkflow, isWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import type { Environment, RunContext, Runner } from "../src/engine/engine.ts";
import { FileIndex } from "../src/engine/files.ts";
import type { GenerationQueue } from "../src/engine/queue.ts";
import { runnerFor } from "../src/engine/runners.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";
import { writeFakePictureData } from "./fake-values.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
export const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A minimal FITS file: a header of the given cards and no data. A card given here comes after the three it starts with, and counts. */
export function fits(cards: Record<string, string>): Buffer {
  const lines = ["SIMPLE  =                    T", "BITPIX  =                   16", "NAXIS   =                    0"];
  for (const [key, value] of Object.entries(cards)) lines.push(`${key.padEnd(8)}= ${value}`);
  lines.push("END");
  const text = lines.map((line) => line.padEnd(80)).join("");
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), "latin1");
}

export async function home(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-engine-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

// Files → Select (filter L) → Pick → JPEG, with JPEG done by a stand-in for the worker.
export function workflow(): Workflow {
  const result: Workflow = {
    ...emptyWorkflow(),
    title: "Test",
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "", glob: "*", recursive: true, linearity: "unknown" } },
        node_select: { tool: "tool_app_select", params: { imageType: "Light", filter: "L", where: [] } },
        node_pick: newStep("tool_app_pick"),
        node_jpeg: { tool: "tool_app_jpeg", params: { name: "", quality: 90 } },
        node_lonely: newStep("tool_app_lightnessmask"),
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_select", port: "in_files" } },
        edge_2: { from: { node: "node_select", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
        edge_3: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_jpeg", port: "in_image" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3", "col_4"],
      rows: ["row_1", "row_2"],
      cells: {
        col_1: { row_1: "node_files", row_2: "node_lonely" },
        col_2: { row_1: "node_select" },
        col_3: { row_1: "node_pick" },
        col_4: { row_1: "node_jpeg" },
      },
    },
  };
  assertValid(isWorkflow, result, "workflow");
  return result;
}

/** What a `preview` job is told of the bigger picture it is to write beside the small one (previews.ts). */
export const isLarge = isObject({ path: isString, size: isNumber });

/**
 * What a stand-in for the worker does with a `preview` job: the small picture, the bigger one if it is asked for
 * and what is kept beside them, each a file that says what it is of. The size it says the image has is `message`.
 */
export async function writeFakePicture(job: WorkerJob, message = "6248x4176"): Promise<WorkerOutputs> {
  const image = job.inputs["in_image"]?.[0]?.path;
  await writeFile(String(job.options?.["path"]), `a picture of ${image}`);
  const large: unknown = job.options?.["large"];
  if (isLarge(large)) await writeFile(large.path, `a ${large.size} pixel picture of ${image}`);
  await writeFakePictureData(job);
  return { ok: true, outputs: {}, message };
}

/** A worker that nothing is to ask anything of. */
export const unusedWorker: ImageWorker = { run: () => Promise.reject(new Error("unused")), stop: () => Promise.resolve() };

/** Resolves when every generation of the queue is finished, with all of them, newest first. */
export function settled(queue: GenerationQueue): Promise<Generation[]> {
  return new Promise((resolve) => {
    const check = (): void => {
      if (queue.list().every(isFinished)) resolve(queue.list());
    };
    queue.subscribe(check);
    check();
  });
}

export interface Fake {
  env: Environment;
  /** The jobs the stand-in for the worker was given, those for pictures apart. */
  jobs: WorkerJob[];
  previews: WorkerJob[];
  /** Resolves when every generation of the queue is finished. */
  settled(queue: GenerationQueue): Promise<Generation[]>;
}

/**
 * An engine whose worker is a stand-in: a step's job is done by writing its console and one text file that says
 * what it was, given on out_image; a picture by `writeFakePicture`. `overrides` gives a step another runner
 * than its tool's.
 */
export function fake(directory: string, overrides: (step: FlatStep) => Runner | undefined = () => undefined): Fake {
  const jobs: WorkerJob[] = [];
  const previews: WorkerJob[] = [];
  const worker: ImageWorker = {
    async run(job): Promise<WorkerOutputs> {
      if (job.op === "preview") {
        previews.push(job);
        return writeFakePicture(job);
      }
      jobs.push(job);
      await writeFile(job.log, `the console of ${job.name}`);
      const path = join(job.outDir, `${job.name}.txt`);
      await writeFile(path, `${job.op} of ${Object.values(job.inputs).flat().length} file(s)`);
      return { ok: true, outputs: { out_image: [{ path }] }, message: "done" };
    },
    stop: () => Promise.resolve(),
  };
  return {
    env: { home: () => Promise.resolve(directory), runner: (step) => overrides(step) ?? runnerFor(step), worker },
    jobs,
    previews,
    settled,
  };
}

export const statuses = (generation: Generation | undefined) => generation?.steps.map((step) => `${step.id}:${step.status}`);

/** What a runner is asked with, for a step alone: nothing arrives, and its worker is not to be asked anything. */
export function contextOf(step: FlatStep): Omit<RunContext, "outDir"> {
  return {
    step,
    params: step.node.params,
    inputs: {},
    home: "/home",
    signal: new AbortController().signal,
    index: new FileIndex("/home/index"),
    worker: unusedWorker,
    steps: new Map([[step.id, step]]),
    results: new Map(),
    title: "T",
  };
}
