// Real previews (src/engine/realpreview.ts, src/previewsapi.ts): what the worker is asked, what is kept and
// found again, what becomes of a request that a later one takes the place of, and the routes. The worker here is
// a stand-in behind the real pool (src/engine/worker.ts WorkerPool), which is where a preview waits for its place.
import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { isFinished, type Generation } from "@fasterism/shared/generation";
import { isRealPreview, type PreviewRegion, type RealPreview, type RealPreviewRequest } from "@fasterism/shared/realpreview";
import { REAL_PREVIEWS, type RealPreviewSpec } from "@fasterism/shared/tool/realpreview";
import { isApiError } from "@fasterism/shared/api";
import { assertValid, isArray, isObject, isRecord, isString, isUnknown } from "@fasterism/shared/validator";
import { addStep as addStepOfSpan, connect, setParam, type NewStep, type WorkflowEdit } from "@fasterism/shared/workflow/edit";
import type { NodeId } from "@fasterism/shared/workflow/ids";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import { handleApi, handleFile, type ApiSource } from "../src/api.ts";
import type { Environment } from "../src/engine/engine.ts";
import { WorkerError, WorkerPool, sleep, type ImageWorker, type WorkerJob, type WorkerOutputs } from "../src/engine/worker.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { PreviewError, realPreviewFile, RealPreviews } from "../src/engine/realpreview.ts";
import { runnerFor } from "../src/engine/runners.ts";
import { StepStatuses } from "../src/engine/statuses.ts";
import { registerPreviewRoutes } from "../src/previewsapi.ts";
import { writeFakePictureData } from "./fake-values.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const USM = "tool_siril_unsharp";

/** A FITS file of a header and no data: an image of 6000 × 4000 pixels as far as its header says, with these cards. */
function fits(cards: Record<string, string>): Buffer {
  const lines = [
    "SIMPLE  =                    T",
    "BITPIX  =                  -32",
    "NAXIS   =                    2",
    "NAXIS1  =                 6000",
    "NAXIS2  =                 4000",
  ];
  for (const [key, value] of Object.entries(cards)) lines.push(`${key.padEnd(8)}= ${value}`);
  lines.push("END");
  const text = lines.map((line) => line.padEnd(80)).join("");
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), "latin1");
}

/** A workflow as the engine takes it: one that may be changed. */
function plain(workflow: ReadonlyWorkflow): Workflow {
  const copy: unknown = JSON.parse(JSON.stringify(workflow));
  assertValid(isWorkflow, copy, "workflow");
  return copy;
}

const build = (edits: readonly WorkflowEdit[]): Workflow =>
  plain(edits.reduce<ReadonlyWorkflow>((made, edit) => edit(made).workflow, emptyWorkflow()));

/** Files (node_1) → Pick one frame (node_2) → the tool (node_3), and a second Pick (node_4) for a mask or the like. */
function on(tool: NewStep, ...more: WorkflowEdit[]): Workflow {
  return build([
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 0 }),
    addStep(tool, { column: 2, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 1 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_4", port: "in_files" }),
    ...more,
  ]);
}

/** The same with an Unsharp mask step. */
const workflow = (...more: WorkflowEdit[]): Workflow => on(USM, ...more);

/** Files (node_1) → a tool that takes a set of frames (node_2). */
const onFrames = (tool: NewStep): Workflow =>
  build([
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep(tool, { column: 1, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_frames" }),
  ]);

const isLarge = isObject({ path: isString });
const isWanted = isArray(isObject({ name: isString, label: isString }));
const isInner = isObject({ op: isString, tool: isString, params: isRecord(isUnknown), options: isRecord(isUnknown) });
const isReduced = isObject({ kind: isString });

interface Inner {
  op: string;
  tool: string;
  params: Record<string, unknown>;
  options: Record<string, unknown>;
}

/** The job a preview has the worker do on the part of the image: the one the step itself would be (`options.inner`). */
function innerOf(job: WorkerJob | undefined): Inner {
  const inner: unknown = job?.options?.["inner"];
  assertValid(isInner, inner, "the job inside the preview");
  return inner;
}

/**
 * A stand-in for the worker's operations: a real preview is a JPEG for each picture (and its values where
 * asked), named after it, and what they are as JSON; it can be made to stay on a real preview until it is let
 * go, and counts the jobs it was stopped in the middle of (whose processes the real one kills). With `judges`
 * it makes the pictures of what the steps give too, and says of each image that it is linear, or that it is not.
 */
class FakeWorker implements ImageWorker {
  /** The jobs it started on, in that order. */
  readonly jobs: WorkerJob[] = [];
  kills = 0;
  judges: "linear" | "stretched" | undefined;
  #gate: Promise<void> = Promise.resolve();
  #open: () => void = () => undefined;

  /** From now on a real preview is worked on until `release`. */
  hold(): void {
    this.#gate = new Promise((resolve) => (this.#open = resolve));
  }
  release(): void {
    this.#open();
  }

  async run(job: WorkerJob, signal: AbortSignal): Promise<WorkerOutputs> {
    signal.throwIfAborted();
    this.jobs.push(job);
    if (job.op === "preview" && this.judges !== undefined) {
      await writeFile(String(job.options?.["path"]), "small");
      const large: unknown = job.options?.["large"];
      if (isLarge(large)) await writeFile(large.path, "large");
      await writeFakePictureData(job);
      return { ok: true, outputs: {}, message: this.judges === "linear" ? "linear 6000x4000" : "6000x4000" };
    }
    if (job.op !== "realpreview") return { ok: true, outputs: {}, message: "6000x4000" };
    await Promise.race([this.#gate, new Promise((resolve) => signal.addEventListener("abort", resolve))]);
    if (signal.aborted) {
      this.kills++;
      throw signal.reason;
    }
    const wanted: unknown = job.options?.["pictures"];
    const values = job.options?.["values"] === true;
    const pictures = [{ name: "before", label: "Before" }, { name: "after", label: "After" }, ...(isWanted(wanted) ? wanted : [])].map(
      ({ name, label }) => (values ? { name, label, values: true } : { name, label }),
    );
    for (const picture of pictures) {
      await writeFile(join(job.outDir, `${picture.name}.jpg`), `${picture.name} with ${JSON.stringify(innerOf(job).params)}`);
      if (values) await writeFile(join(job.outDir, `${picture.name}.values`), `values of ${picture.name}`);
    }
    await writeFile(job.log, "what Siril printed");
    const region: unknown = job.options?.["region"];
    const reduced = isReduced(region) && region.kind === "reduced";
    return {
      ok: true,
      outputs: {},
      message: JSON.stringify({
        width: reduced ? 750 : 512,
        height: reduced ? 500 : 512,
        imageWidth: 6000,
        imageHeight: 4000,
        factor: reduced ? 8 : 1,
        linear: true,
        pictures,
        message: null,
      }),
    };
  }
  stop(): Promise<void> {
    return Promise.resolve();
  }
}

interface World {
  readonly directory: string;
  /** The engine directory in it. */
  readonly root: string;
  readonly worker: FakeWorker;
  /** Every job the pool was given, in the order given: started on or not. */
  readonly given: WorkerJob[];
  readonly env: Environment;
  readonly statuses: StepStatuses;
  readonly previews: RealPreviews;
  /** Generates steps of a workflow, to the end: every one completed, unless it is said that they fail. */
  generate(workflow: Workflow, targets: readonly string[], ending?: Generation["status"]): Promise<void>;
  /** The real previews the worker started on. */
  asked(): WorkerJob[];
}

async function world(t: TestContext, options: { kept?: number } = {}): Promise<World> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-realpreview-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  // (the stand-in makes no pictures of what the steps give unless told to, which the engine remarks on: not what is looked at here)
  t.mock.method(console, "error", () => undefined);
  const worker = new FakeWorker();
  // one job at a time, a preview before the steps that wait: the pool of the real thing
  const pool = new WorkerPool(worker, () => 1);
  const given: WorkerJob[] = [];
  const env: Environment = {
    home: () => Promise.resolve(directory),
    runner: runnerFor,
    worker: {
      run(job, signal, unlessDropped) {
        given.push(job);
        return pool.run(job, signal, unlessDropped);
      },
      stop: () => pool.stop(),
    },
  };
  const statuses = new StepStatuses(() => Promise.resolve(directory));
  const queue = new GenerationQueue(env, Date.now, statuses);
  return {
    directory,
    root: join(directory, ".fasterism"),
    worker,
    given,
    env,
    statuses,
    previews: new RealPreviews(env, statuses, options),
    async generate(workflow, targets, ending = "completed") {
      queue.enqueue(
        workflow,
        targets.map((target) => [target as NodeId]),
      );
      await new Promise<void>((resolve) => {
        const check = (): void => {
          if (queue.list().every(isFinished)) resolve();
        };
        queue.subscribe(check);
        check();
      });
      // (the newest first: these are the ones asked for now)
      assert.deepEqual(
        queue
          .list()
          .slice(0, targets.length)
          .map((generation) => generation.status),
        targets.map(() => ending),
      );
    },
    asked: () => worker.jobs.filter((job) => job.op === "realpreview"),
  };
}

const CENTRE: PreviewRegion = { kind: "crop", left: 2744, top: 1744, right: 3256, bottom: 2256 };
const REDUCED: PreviewRegion = { kind: "reduced", size: 1024 };

const request = (workflow: Workflow, more: Partial<RealPreviewRequest> = {}): RealPreviewRequest => ({
  workflow,
  target: ["node_3"],
  region: CENTRE,
  session: "a",
  ...more,
});

function doneOf(preview: RealPreview): Extract<RealPreview, { status: "done" }> {
  if (preview.status !== "done") throw new Error(`the preview was ${preview.status}`);
  return preview;
}

const refused = (status: number, message: RegExp) => (err: unknown) =>
  err instanceof PreviewError && err.status === status && message.test(err.message);

/** Until the worker has started on so many real previews. */
async function handed(w: World, count: number): Promise<void> {
  for (let waited = 0; w.asked().length < count; waited += 2) {
    if (waited > 3000) throw new Error(`the worker was handed ${w.asked().length} previews, not ${count}`);
    await sleep(2);
  }
}

/** The sigma a real preview is run with. */
const sigmaOf = (job: WorkerJob | undefined): unknown => innerOf(job).params["sigma"];

/** Until the pool has been given (not necessarily started on) a real preview with this sigma. */
async function givenWith(w: World, sigma: number): Promise<void> {
  for (let waited = 0; !w.given.some((job) => job.op === "realpreview" && sigmaOf(job) === sigma); waited += 2) {
    if (waited > 3000) throw new Error(`the pool was not given the preview with sigma ${sigma}`);
    await sleep(2);
  }
}

test("a preview is the step's own job done on a part of the image arriving, with the step's settings", async (t) => {
  const w = await world(t);
  const sharper = workflow(setParam("node_3", "sigma", 5));
  await w.generate(sharper, ["node_2"]);

  const preview = doneOf(await w.previews.request(request(sharper)));
  assert.equal(preview.cached, false);
  assert.deepEqual(
    preview.pictures.map((picture) => [picture.name, picture.label, picture.url, picture.values]),
    [
      ["before", "Before", `/api/previews/${preview.id}/before.jpg`, undefined],
      ["after", "After", `/api/previews/${preview.id}/after.jpg`, undefined],
    ],
  );
  assert.deepEqual([preview.width, preview.height, preview.imageWidth, preview.imageHeight, preview.factor], [512, 512, 6000, 4000, 1]);
  assert.deepEqual([preview.linear, preview.message], [true, null]);

  const [job, ...others] = w.asked();
  assert.deepEqual(others, []);
  // a job of the worker that is no step: named after the step and its tool, on the one image, with no settings of its own
  assert.deepEqual(
    { op: job?.op, tool: job?.tool, name: job?.name, params: job?.params, inputs: job?.inputs },
    { op: "realpreview", tool: USM, name: "Unsharp_mask", params: {}, inputs: { in_image: [{ path: join(w.directory, "l1.fit") }] } },
  );
  assert.equal(job && "map" in job, false);
  // what it is to do there: the step as the worker would be given it, its Siril commands made from the step's settings
  assert.deepEqual(job?.options, {
    source: "in_image",
    region: CENTRE,
    stretch: "auto",
    after: "same",
    pictures: [],
    inner: {
      op: "siril",
      tool: USM,
      params: { sigma: 5, amount: 0.5, invertMask: false },
      options: { oriented: false, script: { lines: ["unsharp 5 0.5"] } },
    },
  });
  // (it writes into a directory of the preview's own, which is the preview's once it is whole)
  assert.match(job?.outDir ?? "", /realpreviews[\\/][0-9a-f]{64}\.making-[0-9a-f-]+$/);
  assert.equal(job?.log, join(job?.outDir ?? "", "console.log"));

  // its pictures are files of the engine directory, under the id and the name and nothing else
  const file = await realPreviewFile(w.root, preview.id, "after.jpg");
  assert.equal(file, join(w.root, "realpreviews", preview.id, "after.jpg"));
  assert.equal(await readFile(file ?? "", "utf8"), 'after with {"sigma":5,"amount":0.5,"invertMask":false}');
  assert.equal(await realPreviewFile(w.root, preview.id, "stars.jpg"), undefined);
  assert.equal(await realPreviewFile(w.root, preview.id, "after.values"), undefined);
  assert.equal(await realPreviewFile(w.root, preview.id, "../before.jpg"), undefined);
  assert.equal(await realPreviewFile(w.root, "..", "before.jpg"), undefined);
  assert.equal(await realPreviewFile(w.root, preview.id, "result.json"), undefined);
  assert.equal(await realPreviewFile(w.root, preview.id, "console.log"), undefined);
  // nothing of its making is left beside it
  assert.deepEqual(await readdir(join(w.root, "realpreviews")), [preview.id]);
});

test("a mask that arrives is given to the worker too, and what the workflow says of the image decides the stretch", async (t) => {
  const w = await world(t);
  const masked = workflow(
    connect({ node: "node_4", port: "out_image" }, { node: "node_3", port: "in_mask" }),
    setParam("node_1", "linearity", "linear"),
  );
  await w.generate(masked, ["node_2", "node_4"]);
  await w.previews.request(request(masked));
  assert.deepEqual(w.asked()[0]?.inputs, {
    in_image: [{ path: join(w.directory, "l1.fit") }],
    in_mask: [{ path: join(w.directory, "l1.fit") }],
  });
  // linear: "before" is stretched for the screen, and "after" like it, to be compared
  assert.deepEqual([w.asked()[0]?.options?.["stretch"], w.asked()[0]?.options?.["after"]], ["yes", "same"]);

  // stretched: shown as it is, and so is what the step makes of it
  const stretched = workflow(setParam("node_1", "linearity", "stretched"));
  await w.generate(stretched, ["node_2"]);
  await w.previews.request(request(stretched));
  assert.deepEqual([w.asked()[1]?.options?.["stretch"], w.asked()[1]?.options?.["after"]], ["no", "as-is"]);
  assert.deepEqual(Object.keys(w.asked()[1]?.inputs ?? {}), ["in_image"]);
});

test("where the workflow says nothing of the image, what was decided for its picture decides the stretch, and with no picture the worker does", async (t) => {
  const w = await world(t);
  const first = workflow();
  // no picture of the image yet: the worker goes by the image's level
  await w.generate(first, ["node_2"]);
  await w.previews.request(request(first));
  assert.equal(w.asked().at(-1)?.options?.["stretch"], "auto");

  // its picture was made stretched (the worker took the image to be linear): the preview is shown like it
  w.worker.judges = "linear";
  await w.generate(first, ["node_2"]);
  const linear = doneOf(await w.previews.request(request(first)));
  assert.equal(linear.cached, false, "another stretch is another preview");
  assert.equal(w.asked().at(-1)?.options?.["stretch"], "yes");

  // another image, whose picture was made as it is
  w.worker.judges = "stretched";
  await writeFile(join(w.directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'", OBJECT: "'M31'" }));
  await w.generate(first, ["node_2"]);
  await w.previews.request(request(first));
  assert.equal(w.asked().at(-1)?.options?.["stretch"], "no");
});

test("a mask inverted at the step is inverted in its preview too, which is then another preview", async (t) => {
  const w = await world(t);
  const masked = (inverted: boolean): Workflow =>
    workflow(
      connect({ node: "node_4", port: "out_image" }, { node: "node_3", port: "in_mask" }),
      setParam("node_3", "invertMask", inverted),
    );
  await w.generate(masked(false), ["node_2", "node_4"]);
  const plainly = doneOf(await w.previews.request(request(masked(false))));
  const inverted = doneOf(await w.previews.request(request(masked(true))));
  assert.notEqual(inverted.id, plainly.id);
  const [off, on] = w.asked();
  assert.equal(off && "maskInverted" in off, false);
  assert.equal(on?.maskInverted, true);
  // never a matter of Siril's commands: the worker blends through the mask itself
  assert.deepEqual(innerOf(on).options, innerOf(off).options);
  assert.deepEqual(innerOf(on).options["script"], { lines: ["unsharp 2 0.5"] });
});

test("the same preview again is found, not made; another part, another setting or another image is another preview", async (t) => {
  const w = await world(t);
  const first = workflow();
  await w.generate(first, ["node_2"]);
  const made = doneOf(await w.previews.request(request(first)));
  assert.equal(w.asked().length, 1);

  const again = doneOf(await w.previews.request(request(first, { session: "b" })));
  assert.deepEqual({ ...again, cached: false }, made);
  assert.equal(again.cached, true);
  assert.equal(w.asked().length, 1);
  // what the workflow is called is not what the step does
  const renamed = workflow();
  renamed.title = "Another";
  assert.equal(doneOf(await w.previews.request(request(renamed))).id, made.id);

  const moved = doneOf(await w.previews.request(request(first, { region: { ...CENTRE, left: 2700 } })));
  const set = doneOf(await w.previews.request(request(workflow(setParam("node_3", "amount", 0.8)))));
  assert.equal(new Set([made.id, moved.id, set.id]).size, 3);
  assert.equal(w.asked().length, 3);
  // going back is instant
  assert.equal(doneOf(await w.previews.request(request(first))).cached, true);
  assert.equal(doneOf(await w.previews.request(request(workflow(setParam("node_3", "amount", 0.8))))).cached, true);
  assert.equal(w.asked().length, 3);

  // another image arriving (the folder holds another frame, and the step before was generated again)
  await rm(join(w.directory, "l1.fit"));
  await writeFile(join(w.directory, "l2.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'", GAIN: "100" }));
  await w.generate(first, ["node_2"]);
  const other = doneOf(await w.previews.request(request(first)));
  assert.notEqual(other.id, made.id);
  assert.equal(other.cached, false);

  // a preview whose picture is gone is made again
  await rm(join(w.root, "realpreviews", other.id, "after.jpg"));
  assert.equal(doneOf(await w.previews.request(request(first))).cached, false);
});

test("only the newest previews are kept, and one found again counts as new", async (t) => {
  const w = await world(t, { kept: 2 });
  const first = workflow();
  await w.generate(first, ["node_2"]);
  const at = (left: number): RealPreviewRequest => request(first, { region: { ...CENTRE, left } });
  const ids: string[] = [];
  for (const left of [2000, 2100, 2200]) {
    ids.push(doneOf(await w.previews.request(at(left))).id);
    await sleep(15); // (the order is that of the times they were made)
  }
  assert.deepEqual((await readdir(join(w.root, "realpreviews"))).sort(), ids.slice(1).sort());
  // the older of the two is looked at again, and the one made after that takes the place of the other
  assert.equal(doneOf(await w.previews.request(at(2100))).cached, true);
  await sleep(15);
  const fourth = doneOf(await w.previews.request(at(2300))).id;
  assert.deepEqual((await readdir(join(w.root, "realpreviews"))).sort(), [ids[1], fourth].sort());
});

test("nothing is generated for a preview: what the step reads must be there as it is now", async (t) => {
  const w = await world(t);
  const first = workflow();
  await assert.rejects(w.previews.request(request(first)), refused(409, /“Pick one frame” has not been generated as it is now/));
  await w.generate(first, ["node_2"]);
  await w.previews.request(request(first));
  // an edit upstream makes it another step, which has not been generated; and one that failed gave nothing
  const edited = workflow(setParam("node_2", "by", "name"));
  await assert.rejects(w.previews.request(request(edited)), refused(409, /has not been generated as it is now/));
  const beyond = workflow(setParam("node_2", "index", 7));
  await w.generate(beyond, ["node_2"], "error");
  await assert.rejects(w.previews.request(request(beyond)), refused(409, /“Pick one frame” has not been generated as it is now/));
  // a step before it that was passed over gives nothing: said as it is at the step
  const empty = workflow(setParam("node_1", "path", "no such folder"));
  await w.generate(empty, ["node_2"]);
  await assert.rejects(w.previews.request(request(empty)), refused(409, /^Nothing arrives on “Image”$/));
  // what cannot be previewed at all
  await assert.rejects(w.previews.request(request(first, { target: ["node_2"] })), refused(400, /^Pick one frame has no real preview$/));
  await assert.rejects(w.previews.request(request(first, { target: ["node_9"] })), refused(400, /node_9 is not a step/));
  await assert.rejects(
    w.previews.request(request(first, { region: REDUCED })),
    refused(400, /^Unsharp mask is not previewed on the reduced image$/),
  );
  const unconnected = plain(first);
  delete unconnected.graph.edges["edge_2"];
  await assert.rejects(w.previews.request(request(unconnected)), refused(409, /^Nothing is connected to “Image”$/));
  assert.equal(w.asked().length, 1);

  // what the cache no longer keeps cannot be previewed either, and says what to do
  await rm(join(w.root, "cache"), { recursive: true });
  await assert.rejects(
    w.previews.request(request(first, { region: { ...CENTRE, top: 7 } })),
    refused(409, /^What “Pick one frame” gave is no longer kept: generate what this step reads again$/),
  );
  assert.equal(w.asked().length, 1);
});

test("a preview is made of a FITS image, and with a home directory", async (t) => {
  const w = await world(t);
  await rm(join(w.directory, "l1.fit"));
  await writeFile(join(w.directory, "l1.tif"), "a picture of another kind");
  const first = workflow();
  await w.generate(first, ["node_2"]);
  await assert.rejects(w.previews.request(request(first)), refused(409, /^l1\.tif is not a FITS image: a preview is made of those$/));
  assert.equal(w.asked().length, 0);

  const homeless: Environment = { ...w.env, home: () => Promise.reject(new Error("No home directory is set")) };
  await assert.rejects(new RealPreviews(homeless, w.statuses).request(request(first)), refused(409, /^No home directory is set$/));
});

test("what the worker says went wrong is the reason, and nothing of a preview that failed is kept", async (t) => {
  const w = await world(t);
  const first = workflow();
  await w.generate(first, ["node_2"]);
  const good = doneOf(await w.previews.request(request(first)));
  const withWorker = (run: ImageWorker["run"]): RealPreviews =>
    new RealPreviews({ ...w.env, worker: { run, stop: () => Promise.resolve() } }, w.statuses);
  const elsewhere = request(first, { region: { ...CENTRE, top: 1 } });

  await assert.rejects(
    withWorker(() => Promise.reject(new WorkerError("Siril: unsharp failed"))).request(elsewhere),
    refused(502, /^Siril: unsharp failed$/),
  );
  // an answer that is no preview, and one that names a picture it did not write
  await assert.rejects(
    withWorker(() => Promise.resolve({ ok: true, outputs: {}, message: "512x512" })).request(elsewhere),
    refused(502, /^The worker gave a preview that could not be read$/),
  );
  const made = { width: 512, height: 512, imageWidth: 6000, imageHeight: 4000, factor: 1, linear: false, message: null };
  const partly = withWorker(async (job) => {
    await writeFile(join(job.outDir, "before.jpg"), "before");
    const pictures = [
      { name: "before", label: "Before" },
      { name: "after", label: "After" },
    ];
    return { ok: true, outputs: {}, message: JSON.stringify({ ...made, pictures }) };
  });
  await assert.rejects(partly.request(elsewhere), refused(502, /^The worker gave no picture “after” of the preview$/));
  const misnamed = withWorker(() =>
    Promise.resolve({ ok: true, outputs: {}, message: JSON.stringify({ ...made, pictures: [{ name: "../before", label: "Before" }] }) }),
  );
  await assert.rejects(misnamed.request(elsewhere), refused(502, /gave no picture/));

  // only the one that was made is there, and nothing half made beside it
  assert.deepEqual(await readdir(join(w.root, "realpreviews")), [good.id]);
  // and the same asked of a worker that does it is made
  assert.equal(doneOf(await w.previews.request(elsewhere)).cached, false);
});

test("a later request of a session takes the place of one not started, and waits for one that is being worked on", async (t) => {
  const w = await world(t);
  const at = (sigma: number): Workflow => workflow(setParam("node_3", "sigma", sigma));
  await w.generate(at(2), ["node_2"]);

  w.worker.hold();
  const first = w.previews.request(request(at(3)));
  await handed(w, 1);
  const second = w.previews.request(request(at(4)));
  // the first is answered at once: nobody wants it any more. The worker carries on with it all the same.
  assert.deepEqual(await first, { status: "abandoned" });
  const third = w.previews.request(request(at(5)));
  assert.deepEqual(await second, { status: "abandoned" });
  // (what a request is worked out from is read before it joins the queue, so of two sessions' requests the one
  // read first goes first: the other session asks once this one is in the queue, for the order to be known)
  await givenWith(w, 5);
  // another session is not in the way of this one, nor this one in its
  const other = w.previews.request(request(at(6), { session: "b" }));
  await sleep(30);
  assert.equal(w.asked().length, 1);
  assert.equal(w.worker.kills, 0);

  w.worker.release();
  assert.equal(doneOf(await third).cached, false);
  assert.equal(doneOf(await other).cached, false);
  // the one in between was never run; the one the worker was on was finished, and is there for going back to
  assert.deepEqual(w.asked().map(sigmaOf), [3, 5, 6]);
  assert.equal(doneOf(await w.previews.request(request(at(3)))).cached, true);
  assert.equal(w.worker.kills, 0);
});

test("a preview waits for its place among the jobs of the steps, and goes before the steps that wait", async (t) => {
  const w = await world(t);
  const first = workflow();
  await w.generate(first, ["node_2"]);
  const started = w.worker.jobs.length;
  w.worker.hold();
  const running = w.previews.request(request(first, { session: "a" }));
  await handed(w, 1);
  // a step's job comes while the worker is at it, and then another preview
  const never = new AbortController().signal;
  const step = w.env.worker.run(
    { op: "jpeg", name: "JPEG", params: {}, inputs: {}, outDir: w.directory, log: join(w.directory, "log") },
    never,
  );
  const later = w.previews.request(request(workflow(setParam("node_3", "sigma", 9)), { session: "b" }));
  await givenWith(w, 9);
  w.worker.release();
  await Promise.all([running, step, later]);
  assert.deepEqual(
    w.worker.jobs.slice(started).map((job) => job.op),
    ["realpreview", "realpreview", "jpeg"],
  );
});

test("two sessions that ask for the same preview share one run, which stays for as long as one of them waits", async (t) => {
  const w = await world(t);
  const first = workflow();
  await w.generate(first, ["node_2"]);
  w.worker.hold();
  // (behind another, so that it is not started yet)
  const ahead = w.previews.request(request(workflow(setParam("node_3", "sigma", 9)), { session: "c" }));
  await handed(w, 1);
  const a = w.previews.request(request(first, { session: "a" }));
  const b = w.previews.request(request(first, { session: "b" }));
  await sleep(20);
  w.previews.abandon("a");
  assert.deepEqual(await a, { status: "abandoned" });
  w.worker.release();
  await ahead;
  assert.equal(doneOf(await b).cached, false);
  assert.equal(w.asked().length, 2);
});

test("a session that is abandoned drops what was not started, and with a stop ends what the worker is on", async (t) => {
  const w = await world(t);
  const first = workflow();
  await w.generate(first, ["node_2"]);
  w.worker.hold();
  const running = w.previews.request(request(first, { session: "a" }));
  await handed(w, 1);
  const waiting = w.previews.request(request(workflow(setParam("node_3", "sigma", 9)), { session: "b" }));
  await sleep(20);
  w.previews.abandon("b");
  assert.deepEqual(await waiting, { status: "abandoned" });
  w.previews.abandon("nobody");
  assert.equal(w.worker.kills, 0);

  w.previews.abandon("a", true);
  assert.deepEqual(await running, { status: "abandoned" });
  await sleep(20);
  assert.equal(w.worker.kills, 1);
  assert.equal(w.asked().length, 1);
  // nothing half made is taken for a preview, or left behind
  assert.deepEqual(await readdir(join(w.root, "realpreviews")), []);
  w.worker.release();
  assert.equal(doneOf(await w.previews.request(request(first))).cached, false);
});

test("what a tool's entry says of its preview reaches the worker, and is part of what the preview is", async (t) => {
  const table = REAL_PREVIEWS as Record<string, RealPreviewSpec>;
  const usual = { ...table };
  t.after(() => {
    for (const id of Object.keys(table)) if (!Object.hasOwn(usual, id)) delete table[id];
    Object.assign(table, usual);
  });
  const w = await world(t);
  const first = workflow(setParam("node_3", "sigma", 4));
  await w.generate(first, ["node_2"]);
  const plainId = doneOf(await w.previews.request(request(first))).id;

  table[USM] = {
    forms: ["reduced", "crop"],
    // counted in pixels: divided by what the image is reduced by (what is no number of the tool's is passed over)
    scaled: ["sigma", "nothing", "invertMask"],
    params: { amount: 0.8 },
    after: "as-is",
    reducedSize: 800,
    whole: ["in_mask"],
    values: true,
    pictures: [{ name: "model", label: "Model", port: "out_model", show: "as-is" }],
  };
  const preview = doneOf(await w.previews.request(request(first, { region: REDUCED })));
  assert.deepEqual(
    preview.pictures.map((picture) => [picture.label, picture.values]),
    [
      ["Before", `/api/previews/${preview.id}/before.values`],
      ["After", `/api/previews/${preview.id}/after.values`],
      ["Model", `/api/previews/${preview.id}/model.values`],
    ],
  );
  // the image is 6000 pixels wide: reduced by 8 to be no more than 800, and the 4 pixels of the sigma with it
  assert.deepEqual(w.asked()[1]?.options, {
    source: "in_image",
    region: { kind: "reduced", size: 800 },
    stretch: "auto",
    after: "as-is",
    values: true,
    valuesSize: 1024,
    whole: ["in_mask"],
    pictures: [{ name: "model", label: "Model", port: "out_model", show: "as-is" }],
    inner: {
      op: "siril",
      tool: USM,
      params: { sigma: 0.5, amount: 0.8, invertMask: false },
      options: { oriented: false, script: { lines: ["unsharp 0.5 0.8"] } },
    },
  });
  // the values are files beside the pictures, and a preview is found again only while they are there too
  assert.equal(await readFile((await realPreviewFile(w.root, preview.id, "model.values")) ?? "", "utf8"), "values of model");
  assert.equal(await realPreviewFile(w.root, preview.id, "model.png"), undefined);
  assert.equal(await realPreviewFile(w.root, preview.id, "../model.values"), undefined);
  assert.equal(doneOf(await w.previews.request(request(first, { region: REDUCED, session: "b" }))).cached, true);
  await rm(join(w.root, "realpreviews", preview.id, "model.values"));
  assert.equal(doneOf(await w.previews.request(request(first, { region: REDUCED, session: "c" }))).cached, false);
  // never below what the setting takes
  await w.previews.request(request(workflow(setParam("node_3", "sigma", 0.4)), { region: REDUCED }));
  assert.equal(sigmaOf(w.asked().at(-1)), 0.1);
  // on a crop nothing is divided; and the same part and settings under another entry is another preview
  const cropped = doneOf(await w.previews.request(request(first)));
  assert.notEqual(cropped.id, plainId);
  assert.deepEqual(innerOf(w.asked().at(-1)).params, { sigma: 4, amount: 0.8, invertMask: false });

  // "after" shown otherwise while the settings are so
  table[USM] = { forms: ["crop"], afterWhen: { when: { field: "amount", is: [0] }, show: "unclipped" } };
  // (another part of the image: what an entry makes of a preview is what the preview is, and that one was made above)
  const lower: PreviewRegion = { ...CENTRE, top: 1800 };
  await w.previews.request(request(first, { region: lower }));
  assert.equal(w.asked().at(-1)?.options?.["after"], "same");
  await w.previews.request(request(workflow(setParam("node_3", "amount", 0)), { region: lower }));
  assert.equal(w.asked().at(-1)?.options?.["after"], "unclipped");

  // a picture cannot be called what the two are, or what is no name of a file
  for (const name of ["After!", "before", "after", ""]) {
    table[USM] = { forms: ["crop"], pictures: [{ name, label: "No", port: "out_image" }] };
    await assert.rejects(w.previews.request(request(first)), refused(400, /cannot be one/), name);
  }
  table[USM] = { forms: ["crop"] };

  // a number of layers, each twice the scale of the one before: one less for every halving of the image
  table["tool_siril_wavelet"] = { forms: ["reduced"], layers: ["layers"] };
  const layered = (layers: number): Workflow => on("tool_siril_wavelet", setParam("node_3", "layers", layers));
  await w.previews.request(request(layered(6), { region: REDUCED }));
  assert.deepEqual(w.asked().at(-1)?.options?.["region"], REDUCED);
  // (reduced by 6 to be no more than 1024: taken as the nearest power of two, 8, which is three layers)
  assert.equal(innerOf(w.asked().at(-1)).params["layers"], 3);
  await w.previews.request(request(layered(2), { region: REDUCED }));
  assert.equal(innerOf(w.asked().at(-1)).params["layers"], 1);

  // a crop of a mosaic starts on even pixels while the switch that says it is one is on
  table["tool_siril_find_cosme"] = { forms: ["crop"], evenCrop: "cfa" };
  const odd: PreviewRegion = { kind: "crop", left: 2745, top: 1743, right: 3257, bottom: 2255 };
  const mosaic = (cfa: boolean): Workflow => on("tool_siril_find_cosme", setParam("node_3", "cfa", cfa));
  await w.previews.request(request(mosaic(true), { region: odd }));
  assert.deepEqual(w.asked().at(-1)?.options?.["region"], { kind: "crop", left: 2744, top: 1742, right: 3256, bottom: 2254 });
  await w.previews.request(request(mosaic(false), { region: odd }));
  assert.deepEqual(w.asked().at(-1)?.options?.["region"], odd);

  // a tool that works on a set of frames is previewed on one of them, and makes what its pictures show
  table["tool_app_stack"] = { forms: ["crop"], pictures: [{ name: "low", label: "Rejected low", port: "out_rejection_low" }] };
  // (Files is read anew for the preview: nothing to generate)
  await w.previews.request(request(onFrames("tool_app_stack"), { target: ["node_2"] }));
  const frames = w.asked().at(-1);
  assert.equal(frames?.options?.["source"], "in_frames");
  assert.deepEqual(frames?.inputs, { in_frames: [{ path: join(w.directory, "l1.fit") }] });
  assert.equal(innerOf(frames).op, "stack");
  assert.deepEqual(innerOf(frames).options, { read: ["out_rejection_low"] });

  // an entry for a tool that is no job of the worker's gives no preview
  table["tool_app_matchcalibration"] = { forms: ["crop"] };
  await assert.rejects(
    w.previews.request(request(onFrames("tool_app_matchcalibration"), { target: ["node_2"] })),
    refused(400, /^Match calibration frames has no real preview$/),
  );
});

/** Asks for a file route as a browser would (HEAD: the status and what it is, not the bytes). */
async function head(path: string): Promise<{ status: number; type: unknown }> {
  let status = 0;
  let type: unknown;
  const res = {
    writeHead(code: number, headers?: Record<string, unknown>) {
      status = code;
      type = headers?.["content-type"];
      return res;
    },
    end() {
      return res;
    },
  };
  const served = await handleFile(
    { method: "HEAD" } as unknown as IncomingMessage,
    res as unknown as ServerResponse,
    new URL(`http://localhost${path}`),
  );
  assert.ok(served, `${path} is not a file route`);
  return { status, type };
}

test("the routes: a preview is asked for and abandoned, its pictures are files, and what is wrong is said with the status that fits", async (t) => {
  const table = REAL_PREVIEWS as Record<string, RealPreviewSpec>;
  const usual = table[USM];
  t.after(() => {
    if (usual) table[USM] = usual;
  });
  const w = await world(t);
  registerPreviewRoutes(w.env, w.statuses);
  const call = (path: string, body: unknown): Promise<{ status: number; payload: unknown }> =>
    handleApi(
      Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: "POST" }) as ApiSource,
      new URL(path, "http://localhost"),
    );
  const first = workflow();

  const bad = await call("/api/previews", { ...request(first), region: { kind: "crop", left: 5, top: 0, right: 5, bottom: 9 } });
  assert.equal(bad.status, 400);
  assertValid(isApiError, bad.payload, "error");
  assert.match(bad.payload.error, /region/);
  assert.equal((await call("/api/previews", { ...request(first), session: "" })).status, 400);
  assert.equal((await call("/api/previews", { ...request(first), region: { kind: "reduced", size: 8 } })).status, 400);

  const early = await call("/api/previews", request(first));
  assert.equal(early.status, 409);
  assertValid(isApiError, early.payload, "error");
  assert.match(early.payload.error, /has not been generated as it is now/);

  await w.generate(first, ["node_2"]);
  // (with the real values beside the pictures, as a tool whose entry asks for them has them)
  table[USM] = { forms: ["crop"], values: true };
  const made = await call("/api/previews", request(first));
  assert.equal(made.status, 200);
  assertValid(isRealPreview, made.payload, "preview");
  const preview = doneOf(made.payload);
  assert.equal((await call("/api/previews", request(first, { target: ["node_2"] }))).status, 400);

  // its pictures and their values are had by the addresses it gave, and nothing else is
  const [, after] = preview.pictures;
  assert.deepEqual(await head(after?.url ?? ""), { status: 200, type: "image/jpeg" });
  assert.deepEqual(await head(after?.values ?? ""), { status: 200, type: "application/octet-stream" });
  assert.equal((await head(`/api/previews/${preview.id}/stars.jpg`)).status, 404);
  assert.equal((await head(`/api/previews/${preview.id}/result.json`)).status, 404);
  assert.equal((await head(`/api/previews/${preview.id}`)).status, 404);
  assert.equal((await head(`/api/previews/${preview.id}/after.jpg/more`)).status, 404);
  assert.equal((await head(`/api/previews/${"0".repeat(64)}/after.jpg`)).status, 404);

  assert.deepEqual(await call("/api/previews/abandon", { session: "a" }), { status: 200, payload: {} });
  assert.deepEqual(await call("/api/previews/abandon", { session: "a", stop: true }), { status: 200, payload: {} });
  assert.equal((await call("/api/previews/abandon", {})).status, 400);

  // a worker that fails is not the server's failure: its reason, with the status that says whose it is
  const failing: ImageWorker = { run: () => Promise.reject(new WorkerError("no Siril")), stop: () => Promise.resolve() };
  registerPreviewRoutes({ ...w.env, worker: failing }, w.statuses);
  const failed = await call("/api/previews", request(first, { region: { ...CENTRE, top: 3 } }));
  assert.deepEqual(failed, { status: 502, payload: { error: "no Siril" } });
});
