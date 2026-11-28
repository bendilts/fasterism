// The real previews of the tools that have one (shared/src/tool/realpreview.ts, REAL_PREVIEWS), each as the
// engine asks the worker for it (src/engine/realpreview.ts): the step's own job on a crop or on the whole image
// reduced, the stars of the star removers, the real values of a background extraction, a PSF given whole, and
// one frame of a set where the step is run over a set.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { isFinished } from "@fasterism/shared/generation";
import type { PreviewRegion, RealPreview, RealPreviewRequest } from "@fasterism/shared/realpreview";
import { CROP_MIN, REAL_PREVIEWS, realPreviewOf, VALUES_SIZE } from "@fasterism/shared/tool/realpreview";
import { findTool, isToolId } from "@fasterism/shared/tool/registry";
import { assertValid, isArray, isObject, isRecord, isString, isUnknown } from "@fasterism/shared/validator";
import { addStep as addStepOfSpan, connect, setParam, type NewStep, type WorkflowEdit } from "@fasterism/shared/workflow/edit";
import type { NodeId } from "@fasterism/shared/workflow/ids";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import type { Environment } from "../src/engine/engine.ts";
import { FileIndex } from "../src/engine/files.ts";
import { heavyGpuJob } from "../src/engine/gpu.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { PreviewError, realPreviewFile, RealPreviews } from "../src/engine/realpreview.ts";
import { runnerFor } from "../src/engine/runners.ts";
import { StepStatuses } from "../src/engine/statuses.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A FITS file of a header and no data: a colour image of 6000 × 4000 pixels as far as its header says, with these cards. */
function fits(cards: Record<string, string>): Buffer {
  const lines = [
    "SIMPLE  =                    T",
    "BITPIX  =                  -32",
    "NAXIS   =                    3",
    "NAXIS1  =                 6000",
    "NAXIS2  =                 4000",
    "NAXIS3  =                    3",
  ];
  for (const [key, value] of Object.entries(cards)) lines.push(`${key.padEnd(8)}= ${value}`);
  lines.push("END");
  const text = lines.map((line) => line.padEnd(80)).join("");
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), "latin1");
}

function build(...edits: WorkflowEdit[]): Workflow {
  const copy: unknown = JSON.parse(JSON.stringify(edits.reduce<ReadonlyWorkflow>((made, edit) => edit(made).workflow, emptyWorkflow())));
  assertValid(isWorkflow, copy, "workflow");
  return copy;
}

/** A tool by its id. */
function toolOf(id: string): NewStep {
  if (!isToolId(id)) throw new Error(`no tool ${id}`);
  return id;
}

/** Files (node_1) → Pick one frame (node_2) → the tool (node_3), and a second Pick (node_4) for another input of it. */
const onImage = (tool: string, ...more: WorkflowEdit[]): Workflow =>
  build(
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 0 }),
    addStep(toolOf(tool), { column: 2, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 1 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_4", port: "in_files" }),
    ...more,
  );

/** Files (node_1) → the tool (node_2), run over the set on its image. */
const onFrames = (tool: string, ...more: WorkflowEdit[]): Workflow =>
  build(
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep(toolOf(tool), { column: 1, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_image" }),
    ...more,
  );

const isWanted = isArray(isObject({ name: isString, label: isString }));
const isInner = isObject({ op: isString, tool: isString, params: isRecord(isUnknown), options: isRecord(isUnknown) });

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

/** The worker's `realpreview` as the real one answers: a JPEG for each picture (and its values where asked), and what they are. */
class FakeWorker implements ImageWorker {
  readonly jobs: WorkerJob[] = [];
  async run(job: WorkerJob): Promise<WorkerOutputs> {
    this.jobs.push(job);
    if (job.op !== "realpreview") return { ok: true, outputs: {}, message: "6000x4000" };
    const wanted: unknown = job.options?.["pictures"];
    const values = job.options?.["values"] === true;
    const pictures = [{ name: "before", label: "Before" }, { name: "after", label: "After" }, ...(isWanted(wanted) ? wanted : [])].map(
      ({ name, label }) => (values ? { name, label, values: true } : { name, label }),
    );
    for (const picture of pictures) {
      await writeFile(join(job.outDir, `${picture.name}.jpg`), picture.name);
      if (values) await writeFile(join(job.outDir, `${picture.name}.values`), `values of ${picture.name}`);
    }
    await writeFile(job.log, "what Siril printed");
    return {
      ok: true,
      outputs: {},
      message: JSON.stringify({
        width: 512,
        height: 512,
        imageWidth: 6000,
        imageHeight: 4000,
        factor: 1,
        linear: true,
        pictures,
        message: innerOf(job).op === "rcastro" ? "done on the graphics processor" : null,
      }),
    };
  }
  stop(): Promise<void> {
    return Promise.resolve();
  }
}

interface World {
  readonly directory: string;
  readonly root: string;
  readonly previews: RealPreviews;
  generate(workflow: Workflow, ...targets: string[]): Promise<void>;
  /** The real previews the worker was asked for. */
  asked(): WorkerJob[];
  /** Every job it was given. */
  jobs(): WorkerJob[];
}

async function world(t: TestContext): Promise<World> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-realpreview-tools-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  // (the stand-in makes no pictures of what the steps give, which the engine remarks on: not what is looked at here)
  t.mock.method(console, "error", () => undefined);
  const worker = new FakeWorker();
  const env: Environment = { home: () => Promise.resolve(directory), runner: runnerFor, worker };
  const statuses = new StepStatuses(() => Promise.resolve(directory));
  const queue = new GenerationQueue(env, Date.now, statuses);
  return {
    directory,
    root: join(directory, ".fasterism"),
    previews: new RealPreviews(env, statuses),
    async generate(workflow, ...targets) {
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
      assert.deepEqual(
        queue
          .list()
          .slice(0, targets.length)
          .map((generation) => generation.status),
        targets.map(() => "completed"),
      );
    },
    asked: () => worker.jobs.filter((job) => job.op === "realpreview"),
    jobs: () => worker.jobs,
  };
}

const CENTRE: PreviewRegion = { kind: "crop", left: 2744, top: 1744, right: 3256, bottom: 2256 };
const REDUCED: PreviewRegion = { kind: "reduced", size: 1024 };

const request = (workflow: Workflow, target: string, more: Partial<RealPreviewRequest> = {}): RealPreviewRequest => ({
  workflow,
  target: [target as NodeId],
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

const STARS = { name: "stars", label: "Stars", port: "out_stars", show: "unclipped" };

test("every tool with a real preview is previewed in each of its forms and in no other: the worker is handed the step's own job", async (t) => {
  const w = await world(t);
  assert.ok(Object.keys(REAL_PREVIEWS).length >= 15);
  for (const [id, spec] of Object.entries(REAL_PREVIEWS)) {
    const tool = findTool(id);
    assert.ok(tool && tool.kind !== "composite", `${id} is no tool with settings`);
    assert.equal(realPreviewOf(id), spec);
    // what its entry names is there: the image it is previewed on, the images given whole, the ports of its pictures
    const inputs = tool.inputs.map((port) => port.id as string);
    const outputs = tool.outputs.map((port) => port.id as string);
    assert.ok(inputs.includes(spec.source ?? "in_image"), `${id} has no ${spec.source ?? "in_image"}`);
    for (const port of spec.whole ?? []) assert.ok(inputs.includes(port), `${id} has no ${port}`);
    for (const picture of spec.pictures ?? []) assert.ok(outputs.includes(picture.port), `${id} has no ${picture.port}`);
    assert.ok((spec.cropMin ?? CROP_MIN) >= CROP_MIN, id);

    const workflow = onImage(id);
    await w.generate(workflow, "node_2");
    for (const kind of ["crop", "reduced"] as const) {
      const region: PreviewRegion = kind === "crop" ? CENTRE : REDUCED;
      if (!spec.forms.includes(kind)) {
        await assert.rejects(
          w.previews.request(request(workflow, "node_3", { region })),
          refused(400, new RegExp(`is not previewed on ${kind === "crop" ? "a crop" : "the reduced image"}$`)),
          `${id} on ${kind}`,
        );
        continue;
      }
      const preview = doneOf(await w.previews.request(request(workflow, "node_3", { region })));
      const job = w.asked().at(-1);
      assert.deepEqual([job?.op, job?.tool, job?.params], ["realpreview", id, {}], id);
      assert.deepEqual(job?.inputs, { in_image: [{ path: join(w.directory, "l1.fit") }] }, id);
      assert.deepEqual(job?.options?.["region"], region, id);
      assert.equal(job?.options?.["source"], "in_image", id);
      // the job inside is the one the tool's runner makes of a step: Siril's commands, or the operation of the app's own tool
      const inner = innerOf(job);
      assert.equal(inner.tool, id);
      assert.equal(inner.op === "siril", tool.kind === "siril", `${id} is done by ${inner.op}`);
      assert.deepEqual(Object.keys(inner.params).sort(), Object.keys(tool.fields).sort(), id);
      assert.deepEqual(job?.options?.["pictures"], spec.pictures ?? [], id);
      assert.deepEqual(
        preview.pictures.map((picture) => picture.name),
        ["before", "after", ...(spec.pictures ?? []).map((picture) => picture.name)],
        id,
      );
      assert.equal(
        preview.pictures.every((picture) => (picture.values !== undefined) === (spec.values === true)),
        true,
        id,
      );
    }
  }
});

test("RC Astro's sharpening and noise reduction are previewed as their steps are run: the product, and the arguments their settings become", async (t) => {
  const w = await world(t);
  const sharpened = onImage("tool_app_blurxterminator", setParam("node_3", "sharpen_stars", 0.3));
  await w.generate(sharpened, "node_2");
  const preview = doneOf(await w.previews.request(request(sharpened, "node_3")));
  const bxt = w.asked().at(-1);
  assert.deepEqual(innerOf(bxt).options, {
    product: "bxt",
    arguments: ["--ss", "0.30", "--ash", "0.00", "--ansp", "--sn", "0.50", "--overlap", "0.20"],
  });
  assert.equal(innerOf(bxt).op, "rcastro");
  assert.equal(innerOf(bxt).params["sharpen_stars"], 0.3);
  assert.deepEqual(bxt?.options?.["pictures"], []);
  assert.deepEqual(
    preview.pictures.map((picture) => picture.name),
    ["before", "after"],
  );
  // what the operation said of the part is the preview's message
  assert.equal(preview.message, "done on the graphics processor");

  const denoised = onImage("tool_app_noisexterminator", setParam("node_3", "denoise", 0.3));
  await w.previews.request(request(denoised, "node_3"));
  const nxt = w.asked().at(-1);
  assert.deepEqual(innerOf(nxt).options, { product: "nxt", arguments: ["--dn", "0.30", "--it", "2", "--overlap", "0.20"] });
  // a network needs more than a few pixels to go by, and is judged at full resolution only
  for (const id of ["tool_app_blurxterminator", "tool_app_noisexterminator"]) {
    assert.deepEqual(realPreviewOf(id)?.forms, ["crop"]);
    assert.equal(realPreviewOf(id)?.cropMin, 256);
  }
  assert.match(
    realPreviewOf("tool_app_blurxterminator")?.caution?.crop ?? "",
    /automatic PSF is measured on the stars of the rectangle alone/,
  );
  // jobs of their tools to the pool too: of those that take the graphics processor for themselves, one at a time
  assert.equal(heavyGpuJob(bxt ?? {}), true);
  assert.equal(heavyGpuJob(nxt ?? {}), true);
});

test("the star removers give the stars as a picture of their own, which the preview makes them make", async (t) => {
  const w = await world(t);
  // (no line leaves the Stars port: a step like this would not make them)
  const xterminator = onImage("tool_app_starxterminator");
  await w.generate(xterminator, "node_2");
  const starless = doneOf(await w.previews.request(request(xterminator, "node_3")));
  assert.deepEqual(
    starless.pictures.map((picture) => [picture.name, picture.label]),
    [
      ["before", "Before"],
      ["after", "After"],
      ["stars", "Stars"],
    ],
  );
  const sxt = w.asked().at(-1);
  assert.deepEqual(sxt?.options?.["pictures"], [STARS]);
  assert.deepEqual(innerOf(sxt).options, { product: "sxt", arguments: ["--stars", "--overlap", "0.20"] });
  await w.previews.request(request(onImage("tool_app_starxterminator", setParam("node_3", "unscreen", true)), "node_3"));
  assert.deepEqual(innerOf(w.asked().at(-1)).options["arguments"], ["--stars", "--unscreen", "--overlap", "0.20"]);

  const starnet = onImage("tool_siril_starnet", setParam("node_3", "stride", 128));
  await w.previews.request(request(starnet, "node_3"));
  const net = w.asked().at(-1);
  assert.deepEqual(net?.options?.["pictures"], [STARS]);
  // StarNet.py, asked for the stars the preview shows (made only for a line otherwise), which it leaves beside the image
  assert.deepEqual(innerOf(net), {
    op: "siril",
    tool: "tool_siril_starnet",
    params: { stretch: true, stride: 128, upscale: false, protectHighlights: true },
    options: {
      oriented: false,
      script: {
        lines: ["pyscript StarNet.py --linear --stride=128 --no-upsample --protect-highlights --masks=subtract"],
        extras: [{ port: "out_stars", file: "subtract_mask_image.fit", required: true }],
        pyscript: { name: "StarNet.py", speaker: "StarNet: ", done: ["Working: Done", "update_key FILTER"], program: "starnet" },
      },
    },
  });
  // the stars are what was taken out of the image: shown with its stretch but nothing clipped; and StarNet refuses
  // an image of less than 512 pixels a side
  for (const id of ["tool_app_starxterminator", "tool_siril_starnet"]) {
    assert.deepEqual(realPreviewOf(id)?.pictures, [STARS]);
    assert.equal(realPreviewOf(id)?.cropMin, 512);
    assert.deepEqual(realPreviewOf(id)?.forms, ["crop"]);
  }
  assert.equal(heavyGpuJob(sxt ?? {}), true);
  assert.equal(heavyGpuJob(net ?? {}), true);
});

test("a background extraction is previewed on the whole image reduced, with the real values of its pictures", async (t) => {
  const w = await world(t);
  const extraction = onImage("tool_siril_subsky", setParam("node_3", "model", "polynomial"), setParam("node_3", "degree", 2));
  await w.generate(extraction, "node_2");
  const preview = doneOf(await w.previews.request(request(extraction, "node_3", { region: { kind: "reduced", size: 512 } })));

  const [job] = w.asked();
  // as large as was asked for, with the values, reduced to no more than the editor works on
  assert.deepEqual(job?.options?.["region"], { kind: "reduced", size: 512 });
  assert.deepEqual([job?.options?.["values"], job?.options?.["valuesSize"]], [true, VALUES_SIZE]);
  assert.equal(job?.options?.["after"], "same");
  // nothing of it is counted in pixels: the samples are as many per line on the reduced image, which the editor says
  assert.equal(innerOf(job).params["samples"], 20);
  const { script } = innerOf(job).options;
  assert.ok(isObject({ lines: isArray(isString) })(script));
  assert.equal(script.lines.length, 1);
  assert.match(script.lines[0] ?? "", /^subsky 2 -samples=20 /);
  assert.match(realPreviewOf("tool_siril_subsky")?.caution?.reduced ?? "", /each covers more of the sky/);
  assert.equal(heavyGpuJob(job ?? {}), false);
  assert.deepEqual(
    preview.pictures.map((picture) => [picture.name, picture.label, picture.values]),
    [
      ["before", "Before", `/api/previews/${preview.id}/before.values`],
      ["after", "After", `/api/previews/${preview.id}/after.values`],
    ],
  );
  // the values are served from beside the pictures
  assert.equal(await readFile((await realPreviewFile(w.root, preview.id, "after.values")) ?? "", "utf8"), "values of after");
  assert.equal(await realPreviewFile(w.root, preview.id, "model.values"), undefined);

  // found again only while its values are there too
  const again = request(extraction, "node_3", { region: { kind: "reduced", size: 512 } });
  assert.equal(doneOf(await w.previews.request({ ...again, session: "b" })).cached, true);
  await rm(join(w.root, "realpreviews", preview.id, "before.values"));
  assert.equal(doneOf(await w.previews.request({ ...again, session: "c" })).cached, false);
  // not on a crop: the gradient is a matter of the whole frame
  await assert.rejects(
    w.previews.request(request(extraction, "node_3")),
    refused(400, /^Background extraction is not previewed on a crop$/),
  );
});

test("what a stretch gives is shown as it is, beside the image stretched for the screen; and a tool is not previewed on the kind of image it is not made for", async (t) => {
  const w = await world(t);
  for (const id of ["tool_siril_autostretch", "tool_siril_autoghs"]) {
    assert.deepEqual(realPreviewOf(id)?.forms, ["reduced"], id);
    const stretch = onImage(id, setParam("node_1", "linearity", "linear"));
    await w.generate(stretch, "node_2");
    await w.previews.request(request(stretch, "node_3", { region: REDUCED }));
    assert.deepEqual([w.asked().at(-1)?.options?.["stretch"], w.asked().at(-1)?.options?.["after"]], ["yes", "as-is"], id);
    // nothing of them is counted in pixels
    assert.deepEqual(innerOf(w.asked().at(-1)).params, onImage(id).graph.nodes["node_3"]?.params, id);
  }
  // the ones judged on the whole frame first, and on a crop too; of those that leave a linear image linear the result is shown like the image
  for (const id of ["tool_siril_fixbanding", "tool_siril_clahe"]) assert.deepEqual(realPreviewOf(id)?.forms, ["reduced", "crop"], id);
  const banding = onImage("tool_siril_fixbanding", setParam("node_1", "linearity", "linear"));
  await w.previews.request(request(banding, "node_3", { region: REDUCED }));
  assert.deepEqual([w.asked().at(-1)?.options?.["stretch"], w.asked().at(-1)?.options?.["after"]], ["yes", "same"]);

  // local contrast is for images as they are seen: a stretched one is shown as it is, a linear one is the workflow's mistake
  const contrast = (linearity: string): Workflow => onImage("tool_siril_clahe", setParam("node_1", "linearity", linearity));
  await w.generate(contrast("stretched"), "node_2");
  await w.previews.request(request(contrast("stretched"), "node_3", { region: REDUCED }));
  assert.deepEqual([w.asked().at(-1)?.options?.["stretch"], w.asked().at(-1)?.options?.["after"]], ["no", "as-is"]);
  const asked = w.asked().length;
  await assert.rejects(
    w.previews.request(request(contrast("linear"), "node_3", { region: REDUCED })),
    refused(409, /“Image” of Local contrast \(CLAHE\) takes a stretched image, and “Pick one frame” gives a linear image/),
  );
  assert.equal(w.asked().length, asked);
});

test("an image that is no part of the picture reaches the preview whole: the PSF of a deconvolution, with the commands that load it", async (t) => {
  const w = await world(t);
  const spec = realPreviewOf("tool_siril_rl");
  assert.deepEqual(spec?.whole, ["in_psf"]);
  assert.match(spec?.caution?.crop ?? "", /made from the rectangle alone, not from the whole image/);

  // without one, the PSF is made from the stars of the part
  const blind = onImage("tool_siril_rl");
  await w.generate(blind, "node_2", "node_4");
  await w.previews.request(request(blind, "node_3"));
  assert.deepEqual(Object.keys(w.asked().at(-1)?.inputs ?? {}), ["in_image"]);
  assert.deepEqual(innerOf(w.asked().at(-1)).options["script"], {
    lines: ["makepsf stars", "rl -alpha=3000 -iters=10 -gdstep=0.0005 -tv"],
  });

  const given = onImage("tool_siril_rl", connect({ node: "node_4", port: "out_image" }, { node: "node_3", port: "in_psf" }));
  await w.previews.request(request(given, "node_3"));
  const job = w.asked().at(-1);
  assert.deepEqual(Object.keys(job?.inputs ?? {}).sort(), ["in_image", "in_psf"]);
  // the worker cuts every image of the picture's size as it cuts the picture, but for the ones named here
  assert.deepEqual(job?.options?.["whole"], ["in_psf"]);
  assert.deepEqual(innerOf(job).options["script"], { lines: ["makepsf load in_psf", "rl -alpha=3000 -iters=10 -gdstep=0.0005 -tv"] });

  // a guide image, which is of the picture's size, is given like a mask: cut with it, and named in the commands
  const guided = onImage("tool_siril_epf", connect({ node: "node_4", port: "out_image" }, { node: "node_3", port: "in_guide" }));
  await w.previews.request(request(guided, "node_3"));
  const epf = w.asked().at(-1);
  assert.deepEqual(Object.keys(epf?.inputs ?? {}).sort(), ["in_guide", "in_image"]);
  assert.equal(epf?.options && "whole" in epf.options, false);
  const { script } = innerOf(epf).options;
  assert.ok(isObject({ lines: isArray(isString) })(script));
  assert.match(script.lines.join("\n"), /^epf -guided .*-guideimage=in_guide/);
});

test("a step run over a set is previewed on one frame of it", async (t) => {
  const w = await world(t);
  await writeFile(join(w.directory, "l2.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'", GAIN: "100" }));
  // the set in its own order: that of the frames' content hashes
  const [first, other] = await new FileIndex(join(w.directory, "index")).refs([join(w.directory, "l1.fit"), join(w.directory, "l2.fit")]);
  assert.ok(first && other);
  for (const tool of ["tool_siril_unsharp", "tool_app_noisexterminator"]) {
    const workflow = onFrames(tool);
    // (the Files step is read anew for the preview: nothing to generate)
    const preview = doneOf(await w.previews.request(request(workflow, "node_2")));
    const job = w.asked().at(-1);
    assert.equal(job?.options?.["source"], "in_image");
    assert.deepEqual(job?.inputs, { in_image: [{ path: first.path }] }, "one frame, not the set: the first of it");
    // the job inside is done once, on that frame: nothing of it says a set
    assert.equal(job && "map" in job, false);

    // another frame of the set, by its hash, is another preview
    const second = doneOf(await w.previews.request(request(workflow, "node_2", { frame: other.hash })));
    assert.notEqual(second.id, preview.id);
    assert.deepEqual(w.asked().at(-1)?.inputs, { in_image: [{ path: other.path }] });
    assert.equal(doneOf(await w.previews.request(request(workflow, "node_2", { frame: first.hash }))).id, preview.id);
    await assert.rejects(
      w.previews.request(request(workflow, "node_2", { frame: "0".repeat(64) })),
      refused(409, /^The frame to preview is no longer among those arriving here$/),
    );
  }
  // nothing was generated for any of it: the worker was asked for the previews alone
  assert.deepEqual(
    w.jobs().map((job) => job.op),
    w.asked().map(() => "realpreview"),
  );
});
