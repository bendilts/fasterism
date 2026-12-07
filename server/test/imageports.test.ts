// The images a step takes besides the one it works on, as the engine hands them to the worker: each is an input
// of the job on the port it arrives on. The commands of a step that is Siril commands name them by their port, and
// only those that arrive (shared/src/tool/sirilscript.ts: the worker puts each beside the image as `<port>.fit`),
// but for Pixel math, whose expressions name them I1 … I10 (shared/src/tool/sirilpm.ts) and whose script says
// that each is put there under that name.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { flatten, type FlatStep } from "@fasterism/shared/execution/plan";
import { isFinished, type Generation } from "@fasterism/shared/generation";
import { PM } from "@fasterism/shared/tool/siril";
import { PM_IMAGES } from "@fasterism/shared/tool/sirilpm";
import { assertValid, isArray, isBoolean, isObject, isOption, isString } from "@fasterism/shared/validator";
import { addStep as addStepOfSpan, connect, setParam, setParams, type NewStep } from "@fasterism/shared/workflow/edit";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import type { Environment, RunContext } from "../src/engine/engine.ts";
import { FileIndex, type FileRef } from "../src/engine/files.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { runnerFor } from "../src/engine/runners.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";
import { writeFakePictureData } from "./fake-values.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about what they are handed.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A FITS file that is a header and nothing else: an image of 64 × 48 pixels, of one channel or of three, called `name`. */
function fits(name: string, channels = 1): Buffer {
  const lines = [
    "SIMPLE  =                    T",
    "BITPIX  =                  -32",
    `NAXIS   =                    ${channels === 1 ? 2 : 3}`,
    "NAXIS1  =                   64",
    "NAXIS2  =                   48",
    ...(channels === 1 ? [] : [`NAXIS3  =                    ${channels}`]),
    `OBJECT  = '${name}'`,
    "END",
  ];
  const text = lines.map((line) => line.padEnd(80)).join("");
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), "latin1");
}

async function directory(t: TestContext): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), "fasterism-imageports-"));
  t.after(() => rm(made, { recursive: true, force: true }));
  return made;
}

/** The one step of a workflow of one step of this tool, with these settings. */
function stepOf(tool: NewStep, params: Record<string, unknown> = {}): FlatStep {
  let workflow: ReadonlyWorkflow = addStep(tool, { column: 0, row: 0 })({ ...emptyWorkflow(), title: "Test" }).workflow;
  if (Object.keys(params).length > 0) {
    const current: Readonly<Record<string, unknown>> = workflow.graph.nodes["node_1"]?.params ?? {};
    workflow = setParams("node_1", { ...current, ...params }, "set")(workflow).workflow;
  }
  const step = flatten(workflow).get("node_1");
  if (!step) throw new Error("no step");
  return step;
}

/**
 * The job a step is for the worker when an image arrives on each of these ports (a colour one on those of
 * `colour`); rejects with what the step says when it cannot be done with them.
 */
async function jobOf(t: TestContext, step: FlatStep, ports: readonly string[], colour: readonly string[] = []): Promise<WorkerJob> {
  const root = await directory(t);
  const inputs: Record<string, FileRef[]> = {};
  for (const port of ports) {
    const name = `${port.slice("in_".length)}.fit`;
    await writeFile(join(root, name), fits(name, colour.includes(port) ? 3 : 1));
    inputs[port] = [{ path: join(root, name), hash: `hash-of-${name}`, name }];
  }
  const worker: ImageWorker = {
    run: () => Promise.reject(new Error("nothing is asked of the worker for this")),
    stop: () => Promise.resolve(),
  };
  const context: RunContext = {
    step,
    params: step.node.params,
    inputs,
    outDir: join(root, "files"),
    home: root,
    signal: new AbortController().signal,
    index: new FileIndex(join(root, "index")),
    worker,
    steps: new Map([[step.id, step]]),
    results: new Map(),
    title: "Test",
  };
  const job = await runnerFor(step)?.job?.(context);
  assert.ok(job, `${step.tool.id} is a job of the worker`);
  return job;
}

const isScripted = isObject({
  script: isObject({
    lines: isArray(isString),
    load: isOption(isBoolean),
    result: isOption(isString),
    staged: isOption(isArray(isObject({ port: isString, name: isString }))),
  }),
});

/** The script of a job of a step that is Siril commands. */
function scriptOf(job: WorkerJob) {
  const options: unknown = job.options;
  assertValid(isScripted, options, "the options of a Siril step's job");
  return options.script;
}

const arriving = (job: WorkerJob): string[] => Object.keys(job.inputs).sort();

test("the images an expression of Pixel math names I2 … I10 are inputs of the step, and of its job where they arrive", async (t) => {
  // each name is a port of the tool, called by that name, that may be left empty
  for (const image of PM_IMAGES.slice(1)) {
    const port = PM.inputs.find((input) => input.id === image.port);
    assert.equal(port?.label, image.name);
    assert.equal(port && "optional" in port && port.optional, true);
  }

  const step = stepOf("tool_siril_pm", { expression: "max(I1, I2) + I3" });
  const job = await jobOf(t, step, ["in_image", "in_i2", "in_i3"]);
  assert.equal(job.op, "siril");
  assert.equal(job.tool, "tool_siril_pm");
  assert.deepEqual(arriving(job), ["in_i2", "in_i3", "in_image"]);
  assert.deepEqual(scriptOf(job), {
    lines: ['pm "max($I1$,$I2$)+$I3$"'],
    load: false,
    staged: [
      { port: "in_image", name: "I1" },
      { port: "in_i2", name: "I2" },
      { port: "in_i3", name: "I3" },
    ],
  });
  // an image of three channels with images of one: split, a pm for each channel, and the three put together
  const mixed = scriptOf(await jobOf(t, step, ["in_image", "in_i2", "in_i3"], ["in_image"]));
  assert.deepEqual(mixed.lines.slice(0, 3), ["load I1", "split I1_r I1_g I1_b", 'pm "max($I1_r$,$I2$)+$I3$"']);
  assert.equal(mixed.result, "pm_rgb.fit");
  // an image the expression names that does not arrive is the step's error, in words
  await assert.rejects(jobOf(t, step, ["in_image", "in_i2"]), /Nothing is connected to I3/);
});

/** The lines of the job of a step of this tool when images arrive on these ports. */
async function linesOf(
  t: TestContext,
  tool: NewStep,
  ports: readonly string[],
  params: Record<string, unknown> = {},
  colour: readonly string[] = [],
): Promise<readonly string[]> {
  const job = await jobOf(t, stepOf(tool, params), ports, colour);
  assert.equal(job.op, "siril");
  assert.deepEqual(arriving(job), [...ports].sort(), "every image that arrives is an input of the job");
  return scriptOf(job).lines;
}

test("a step that is Siril commands names a second image by its port, and only while one arrives there", async (t) => {
  // a deconvolution with the PSF of another step, or else with the one its settings describe
  const withPsf = await linesOf(t, "tool_siril_rl", ["in_image", "in_psf"]);
  assert.ok(withPsf.includes("makepsf load in_psf"), withPsf.join(" | "));
  const ownPsf = await linesOf(t, "tool_siril_rl", ["in_image"]);
  assert.ok(ownPsf.some((line) => line.startsWith("makepsf ")) && !ownPsf.join("\n").includes("in_psf"), ownPsf.join(" | "));
  // (the rest of what it does is the same either way)
  assert.deepEqual(
    withPsf.filter((line) => !line.startsWith("makepsf ")),
    ownPsf.filter((line) => !line.startsWith("makepsf ")),
  );

  // an edge-preserving filter guided by another image, or by the image itself
  const guided = await linesOf(t, "tool_siril_epf", ["in_image", "in_guide"]);
  assert.match(guided.join("\n"), /^epf -guided .* -guideimage=in_guide$/);
  const unguided = await linesOf(t, "tool_siril_epf", ["in_image"]);
  assert.match(unguided.join("\n"), /^epf -guided /);
  assert.doesNotMatch(unguided.join("\n"), /guideimage|in_guide/);

  // a reference is needed where the command is nothing without one
  assert.match((await linesOf(t, "tool_siril_linear_match", ["in_image", "in_reference"])).join("\n"), /^linear_match in_reference /);
  await assert.rejects(
    linesOf(t, "tool_siril_linear_match", ["in_image"]),
    /^Error: Nothing arrives on Reference: connect an image to it$/,
  );
});

test("a combination has no image of its own: the images on its ports are all there is, and none is loaded first", async (t) => {
  const combining = async (tool: NewStep, ports: readonly string[], colour: readonly string[] = []) => {
    const job = await jobOf(t, stepOf(tool), ports, colour);
    assert.deepEqual(arriving(job), [...ports].sort());
    return scriptOf(job);
  };
  assert.deepEqual(await combining("tool_siril_rgbcomp", ["in_r", "in_g", "in_b"]), {
    lines: ["rgbcomp in_r in_g in_b -out=result"],
    load: false,
    result: "result.fit",
  });
  // a channel nothing arrives on is black, made of the first image that does arrive
  assert.deepEqual((await combining("tool_siril_rgbcomp", ["in_r", "in_g"])).lines, [
    "load in_r",
    "isub in_r",
    "save black",
    "rgbcomp in_r in_g black -out=result",
  ]);

  // luminance into a colour image, or into R, G and B: one or the other
  assert.deepEqual((await combining("tool_siril_lrgb", ["in_l", "in_rgb"], ["in_rgb"])).lines, ["rgbcomp -lum=in_l in_rgb -out=result"]);
  assert.deepEqual((await combining("tool_siril_lrgb", ["in_l", "in_r", "in_g", "in_b"])).lines, [
    "rgbcomp -lum=in_l in_r in_g in_b -out=result",
  ]);
  await assert.rejects(combining("tool_siril_lrgb", ["in_l", "in_rgb", "in_r"], ["in_rgb"]), /not from both/);
  assert.deepEqual((await combining("tool_siril_lrgb", ["in_l", "in_r", "in_g"])).lines, [
    "load in_r",
    "isub in_r",
    "save black",
    "rgbcomp -lum=in_l in_r in_g black -out=result",
  ]);
  await assert.rejects(combining("tool_siril_lrgb", ["in_l"]), /needs its colour/);
  await assert.rejects(combining("tool_siril_lrgb", ["in_rgb"], ["in_rgb"]), /^Error: Nothing arrives on L: connect an image to it$/);

  // the four images of a mosaic's cells
  const merged = await combining("tool_siril_merge_cfa", ["in_cfa0", "in_cfa1", "in_cfa2", "in_cfa3"]);
  assert.equal(merged.load, false);
  assert.match(merged.lines.join("\n"), /^merge_cfa in_cfa0 in_cfa1 in_cfa2 in_cfa3 [RGB]{4}$/);
});

// ---- through the engine ----

/** Files (*name*.fit) → Pick one frame, twice, into the image and into I2 of a Pixel math step (node_5). */
function blending(second: string): Workflow {
  const edits = [
    addStep("tool_app_files", { column: 0, row: 0 }),
    setParam("node_1", "glob", "image.fit"),
    addStep("tool_app_pick", { column: 1, row: 0 }),
    addStep("tool_app_files", { column: 0, row: 1 }),
    setParam("node_3", "glob", second),
    addStep("tool_app_pick", { column: 1, row: 1 }),
    addStep("tool_siril_pm", { column: 2, row: 0 }),
    setParam("node_5", "expression", "max(I1, I2)"),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    connect({ node: "node_3", port: "out_files" }, { node: "node_4", port: "in_files" }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_5", port: "in_image" }),
    connect({ node: "node_4", port: "out_image" }, { node: "node_5", port: "in_i2" }),
  ];
  const made: unknown = JSON.parse(
    JSON.stringify(edits.reduce<ReadonlyWorkflow>((workflow, edit) => edit(workflow).workflow, emptyWorkflow())),
  );
  assertValid(isWorkflow, made, "workflow");
  return made;
}

test("the image on a second port is part of what a step is: another one there is another step, the same one is the step that is cached", async (t) => {
  const home = await directory(t);
  for (const name of ["image.fit", "stars.fit", "other.fit"]) await writeFile(join(home, name), fits(name));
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
      const path = join(job.outDir, `${job.name}.fit`);
      await writeFile(path, fits(`${job.op} of ${basename(job.inputs["in_i2"]?.[0]?.path ?? "nothing")}`));
      return { ok: true, outputs: { out_image: [{ path }] }, message: null };
    },
    stop: () => Promise.resolve(),
  };
  const env: Environment = { home: () => Promise.resolve(home), runner: runnerFor, worker };
  const queue = new GenerationQueue(env);
  const generate = async (workflow: Workflow): Promise<Generation | undefined> => {
    const [asked] = queue.enqueue(workflow, [["node_5"]]);
    await new Promise<void>((resolve) => {
      const check = (): void => {
        if (queue.list().every(isFinished)) resolve();
      };
      queue.subscribe(check);
      check();
    });
    return queue.list().find((generation) => generation.id === asked?.id);
  };
  const math = (generation: Generation | undefined) => generation?.steps.find((step) => step.id === "node_5");

  const first = await generate(blending("stars.fit"));
  assert.equal(math(first)?.status, "completed", math(first)?.message ?? "");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.op, "siril");
  assert.deepEqual(
    [jobs[0]?.inputs["in_image"], jobs[0]?.inputs["in_i2"]].map((files) => files?.map((file) => file.path)),
    [[join(home, "image.fit")], [join(home, "stars.fit")]],
  );
  assert.equal(math(await generate(blending("stars.fit")))?.status, "cached");
  // another image on I2: done again, on that one
  const second = await generate(blending("other.fit"));
  assert.equal(math(second)?.status, "completed");
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1]?.inputs["in_i2"]?.[0]?.path, join(home, "other.fit"));
  // and back: what was made of the first is still there
  assert.equal(math(await generate(blending("stars.fit")))?.status, "cached");
  assert.equal(jobs.length, 2);
});
