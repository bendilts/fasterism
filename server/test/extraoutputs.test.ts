// Steps that give more than their image (shared/src/tool/outputs.ts) through the engine: what the worker is
// told to make when a line leaves an output that is made for a line only (a stack's rejection maps, the stars
// of StarXTerminator), what an output that is made on every run needs (nothing: the stars of StarNet), and what
// the cache holds of either. The worker here is an object that gives a file on every port its job asks for.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fingerprints } from "@fasterism/shared/execution/fingerprint";
import { flatten } from "@fasterism/shared/execution/plan";
import { isFinished, type Generation } from "@fasterism/shared/generation";
import { assertValid, isArray, isObject, isString } from "@fasterism/shared/validator";
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from "@fasterism/shared/workflow/edit";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import { ENGINE_DIRECTORY, outputFile, type Environment } from "../src/engine/engine.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { runnerFor } from "../src/engine/runners.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";
import { writeFakePictureData } from "./fake-values.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about what they are told.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A minimal FITS file: a header of the given cards and no data. */
function fits(cards: Record<string, string>): Buffer {
  const lines = ["SIMPLE  =                    T", "BITPIX  =                   16", "NAXIS   =                    0"];
  for (const [key, value] of Object.entries(cards)) lines.push(`${key.padEnd(8)}= ${value}`);
  lines.push("END");
  const text = lines.map((line) => line.padEnd(80)).join("");
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), "latin1");
}

const isLarge = isObject({ path: isString });
const isRead = isObject({ read: isArray(isString) });
const isArguments = isObject({ arguments: isArray(isString) });
const isScript = isObject({ script: isObject({ extras: isArray(isObject({ port: isString, file: isString })) }) });

/** The ports a job asks for besides out_image, as the real operations go by it. */
function extrasAsked(job: WorkerJob): string[] {
  const options: unknown = job.options;
  // (a stack makes a rejection map for each of the two ports that is read)
  if (job.op === "stack") return isRead(options) ? options.read.filter((port) => port.startsWith("out_rejection_")) : [];
  // (RC Astro's star remover writes its stars when it is told to)
  if (job.op === "rcastro") return isArguments(options) && options.arguments.includes("--stars") ? ["out_stars"] : [];
  // (a step that is Siril commands gives every file its commands leave beside the result)
  if (job.op === "siril") return isScript(options) ? options.script.extras.map((extra) => extra.port) : [];
  if (job.op === "reducestars") return ["out_starless", "out_stars", "out_stars_reduced"];
  return [];
}

interface World {
  readonly directory: string;
  /** The jobs the worker was given, those for pictures apart. */
  readonly jobs: WorkerJob[];
  readonly pictures: WorkerJob[];
  /** Generates one step of the workflow; the generation as it ended. */
  generate(workflow: Workflow, target: `node_${string}`): Promise<Generation>;
}

/** A home directory with three frames, and an engine whose worker gives the result and a file on each extra port asked for. */
async function world(t: TestContext): Promise<World> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-extras-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const name of ["a", "b", "c"]) await writeFile(join(directory, `${name}.fit`), fits({ OBJECT: `'${name}'` }));
  const jobs: WorkerJob[] = [];
  const pictures: WorkerJob[] = [];
  const worker: ImageWorker = {
    async run(job): Promise<WorkerOutputs> {
      if (job.op === "preview") {
        pictures.push(job);
        await writeFile(String(job.options?.["path"]), "a picture");
        const large: unknown = job.options?.["large"];
        if (isLarge(large)) await writeFile(large.path, "a larger picture");
        await writeFakePictureData(job);
        return { ok: true, outputs: {}, message: "400x300" };
      }
      jobs.push(job);
      await writeFile(job.log, `what was printed for ${job.name}`);
      const arrived = Object.values(job.inputs)
        .flat()
        .map((file) => basename(file.path))
        .join(",");
      const outputs: Record<string, { path: string }[]> = {};
      for (const port of ["out_image", ...extrasAsked(job)]) {
        const path = join(job.outDir, `${job.name}_${port}.fit`);
        await writeFile(path, fits({ OBJECT: `'${port} of ${job.op} of ${arrived}'` }));
        outputs[port] = [{ path }];
      }
      return { ok: true, outputs, message: "done" };
    },
    stop: () => Promise.resolve(),
  };
  const env: Environment = { home: () => Promise.resolve(directory), runner: runnerFor, worker };
  const queue = new GenerationQueue(env);
  return {
    directory,
    jobs,
    pictures,
    async generate(workflow, target) {
      const [asked] = queue.enqueue(workflow, [[target]]);
      await new Promise<void>((resolve) => {
        const check = (): void => {
          if (queue.list().every(isFinished)) resolve();
        };
        queue.subscribe(check);
        check();
      });
      const generation = queue.list().find((one) => one.id === asked?.id);
      assert.ok(generation);
      return generation;
    },
  };
}

type Edit = (workflow: ReadonlyWorkflow) => { workflow: ReadonlyWorkflow };
function build(edits: readonly Edit[]): Workflow {
  const workflow = edits.reduce<ReadonlyWorkflow>((current, edit) => edit(current).workflow, emptyWorkflow());
  const plain: unknown = JSON.parse(JSON.stringify(workflow));
  assertValid(isWorkflow, plain, "workflow");
  return plain;
}

const statuses = (generation: Generation): string[] => generation.steps.map((step) => `${step.id}:${step.status}`);
const stepOf = (generation: Generation, id: string) => generation.steps.find((step) => step.id === id);
const fingerprintOf = (workflow: Workflow, id: string): string | undefined => fingerprints(flatten(workflow)).get(id);

/** Files (node_1) → Stack (node_2), and two JPEG steps (node_3, node_4) to read its maps with. */
const STACKING: readonly Edit[] = [
  addStep("tool_app_files", { column: 0, row: 0 }),
  addStep("tool_app_stack", { column: 1, row: 0 }),
  addStep("tool_app_jpeg", { column: 2, row: 0 }),
  addStep("tool_app_jpeg", { column: 2, row: 1 }),
  connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_frames" }),
];
const LOW_MAP = connect({ node: "node_2", port: "out_rejection_low" }, { node: "node_3", port: "in_image" });
const HIGH_MAP = connect({ node: "node_2", port: "out_rejection_high" }, { node: "node_4", port: "in_image" });

/** Files (node_1) → Pick one frame (node_2) → a star remover (node_3), and two JPEG steps (node_4, node_5) to read what it gives. */
const removing = (remover: NewStep): readonly Edit[] => [
  addStep("tool_app_files", { column: 0, row: 0 }),
  addStep("tool_app_pick", { column: 1, row: 0 }),
  addStep(remover, { column: 2, row: 0 }),
  addStep("tool_app_jpeg", { column: 3, row: 0 }),
  addStep("tool_app_jpeg", { column: 3, row: 1 }),
  connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
  connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }),
];
const STARLESS = connect({ node: "node_3", port: "out_image" }, { node: "node_4", port: "in_image" });
const STARS = connect({ node: "node_3", port: "out_stars" }, { node: "node_5", port: "in_image" });
const STARS_SCREEN = connect({ node: "node_3", port: "out_stars_screen" }, { node: "node_5", port: "in_image" });

test("a stack is told which of its rejection maps a line leaves, makes those, and each comes on its port", async (t) => {
  // nothing reads a map: none is asked for, and the step gives its image alone
  const alone = await world(t);
  const plain = await alone.generate(build(STACKING), "node_2");
  assert.deepEqual(statuses(plain), ["node_1:completed", "node_2:completed"]);
  assert.equal(alone.jobs[0]?.op, "stack");
  assert.deepEqual(alone.jobs[0]?.options, { read: [] });
  assert.deepEqual(stepOf(plain, "node_2")?.counts, { out_image: 1, out_rejection_low: 0, out_rejection_high: 0 });
  assert.deepEqual(Object.keys(stepOf(plain, "node_2")?.images ?? {}), ["out_image"]);

  // a line from the low map: that one is asked for, and the JPEG is made of it
  const one = await world(t);
  const low = await one.generate(build([...STACKING, LOW_MAP]), "node_3");
  assert.deepEqual(statuses(low), ["node_1:completed", "node_2:completed", "node_3:completed"]);
  assert.deepEqual(one.jobs[0]?.options, { read: ["out_rejection_low"] });
  assert.deepEqual(stepOf(low, "node_2")?.counts, { out_image: 1, out_rejection_low: 1, out_rejection_high: 0 });
  assert.deepEqual(
    one.jobs[1]?.inputs["in_image"]?.map((file) => basename(file.path)),
    ["Stack_out_rejection_low.fit"],
  );
  // the record keeps every port, each with a picture, and the map itself is to be had by its port
  const done = stepOf(low, "node_2");
  assert.deepEqual(Object.keys(done?.images ?? {}).sort(), ["out_image", "out_rejection_low"]);
  const kept = await outputFile(join(one.directory, ENGINE_DIRECTORY), done?.outputs ?? "", "out_rejection_low");
  assert.match(await readFile(kept ?? "", "latin1"), /out_rejection_low of stack of a\.fit,b\.fit,c\.fit/);
  // a map is data from 0 to 1, shown as it is; the stack itself is an image, and a dark one is stretched for the screen
  const shown = Object.fromEntries(
    one.pictures.map((job) => [basename(job.inputs["in_image"]?.[0]?.path ?? ""), job.options?.["stretch"]]),
  );
  assert.equal(shown["Stack_out_image.fit"], true);
  assert.equal(shown["Stack_out_rejection_low.fit"], false);

  // lines from both
  const two = await world(t);
  await two.generate(build([...STACKING, LOW_MAP, HIGH_MAP]), "node_2");
  assert.deepEqual(two.jobs[0]?.options, { read: ["out_rejection_high", "out_rejection_low"] });
});

test("StarXTerminator writes its stars only while a line leaves their port, unscreened if the step says so", async (t) => {
  const argumentsOf = async (edits: readonly Edit[], target: `node_${string}`): Promise<string[]> => {
    const { jobs, generate } = await world(t);
    const generation = await generate(build(edits), target);
    assert.equal(generation.status, "completed", stepOf(generation, "node_3")?.message ?? "");
    const job = jobs.find((one) => one.op === "rcastro");
    const options: unknown = job?.options;
    assert.ok(isArguments(options) && isObject({ product: isString })(options));
    assert.equal(options.product, "sxt");
    return options.arguments;
  };
  const remover = removing("tool_app_starxterminator");
  const UNSCREEN = setParam("node_3", "unscreen", true);
  assert.deepEqual(await argumentsOf(remover, "node_3"), ["--overlap", "0.20"]);
  // (a line from the starless image is not one from the stars)
  assert.deepEqual(await argumentsOf([...remover, STARLESS], "node_4"), ["--overlap", "0.20"]);
  assert.deepEqual(await argumentsOf([...remover, STARS], "node_5"), ["--stars", "--overlap", "0.20"]);
  assert.deepEqual(await argumentsOf([...remover, STARS, UNSCREEN], "node_5"), ["--stars", "--unscreen", "--overlap", "0.20"]);
  // (unscreening is of the stars: without them there is nothing to say)
  assert.deepEqual(await argumentsOf([...remover, UNSCREEN], "node_3"), ["--overlap", "0.20"]);
});

test("a line from an output that is made for a line makes the step another step: done once more, and then both are cached", async (t) => {
  for (const [what, edits, line, step, reader, port] of [
    ["a stack's rejection map", STACKING, LOW_MAP, "node_2", "node_3", "out_rejection_low"],
    ["StarXTerminator's stars", removing("tool_app_starxterminator"), STARS, "node_3", "node_5", "out_stars"],
    ["StarNet's stars", removing("tool_siril_starnet"), STARS, "node_3", "node_5", "out_stars"],
    ["StarNet's stars to screen", removing("tool_siril_starnet"), STARS_SCREEN, "node_3", "node_5", "out_stars_screen"],
  ] as const) {
    const plain = build(edits);
    const read = build([...edits, line]);
    // to the editor the step is another one (its dot says it is not generated as it is now)
    assert.notEqual(fingerprintOf(read, step), fingerprintOf(plain, step), what);

    const { jobs, generate } = await world(t);
    const first = await generate(plain, step);
    assert.equal(stepOf(first, step)?.status, "completed", what);
    const before = jobs.length;

    // the line is there now: the step is done once more, this time with the extra, and what reads it is made of it
    const second = await generate(read, reader);
    assert.equal(stepOf(second, step)?.status, "completed", what);
    assert.equal(stepOf(second, step)?.counts?.[port], 1, what);
    assert.equal(stepOf(second, reader)?.status, "completed", `${what}: ${stepOf(second, reader)?.message}`);
    assert.equal(jobs.length, before + 2, what);

    // and from then on both are cached: the step with the line, and the step without
    assert.equal(stepOf(await generate(read, reader), step)?.status, "cached", what);
    const again = await generate(plain, step);
    assert.equal(stepOf(again, step)?.status, "cached", what);
    assert.equal(stepOf(again, step)?.counts?.[port], 0, what);
    assert.equal(jobs.length, before + 2, what);
  }
});

test("what a step makes on every run is there whoever reads it: a line from it leaves the step what it was, and cached", async (t) => {
  for (const [what, remover, op, ports] of [
    [
      "the starless image and the stars of Reduce stars",
      "tool_app_reducestars",
      "reducestars",
      ["out_image", "out_starless", "out_stars", "out_stars_reduced"],
    ],
  ] as const) {
    const edits = removing(remover);
    const plain = build(edits);
    const read = build([...edits, STARS]);
    assert.equal(fingerprintOf(read, "node_3"), fingerprintOf(plain, "node_3"), what);

    const { jobs, generate } = await world(t);
    const first = await generate(plain, "node_3");
    assert.deepEqual(
      statuses(first),
      ["node_1:completed", "node_2:completed", "node_3:completed"],
      stepOf(first, "node_3")?.message ?? what,
    );
    assert.equal(jobs[0]?.op, op, what);
    assert.deepEqual(stepOf(first, "node_3")?.counts, Object.fromEntries(ports.map((port) => [port, 1])), what);
    assert.deepEqual(Object.keys(stepOf(first, "node_3")?.images ?? {}).sort(), [...ports].sort(), what);

    // the stars are read now: the step is found as it was made, and the JPEG is made of its stars
    const second = await generate(read, "node_5");
    assert.deepEqual(statuses(second), ["node_1:completed", "node_2:cached", "node_3:cached", "node_5:completed"], what);
    assert.equal(jobs.length, 2, what);
    assert.match(jobs[1]?.inputs["in_image"]?.[0]?.path ?? "", /_out_stars\.fit$/, what);
  }
});
