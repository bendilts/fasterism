// What a step is to the engine (runners.ts): the steps that only choose among files, done here in Node, and the
// job every other step is for the worker (a Siril tool's commands, RC Astro's arguments, the extras a stack is
// asked for). And "Open in Siril" (open.ts). No worker is started: the jobs are looked at, or answered by a
// stand-in.
import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { flatten, type FlatStep } from "@fasterism/shared/execution/plan";
import type { ChannelStatistics } from "@fasterism/shared/picture/values";
import { COMPOSITE, DISPLAY_IMAGE, DISPLAY_STATUS, INPUT, OUTPUT } from "@fasterism/shared/tool/custom";
import { defaultParams, type FieldToolDefinition } from "@fasterism/shared/tool/definition";
import { rcAstroArguments } from "@fasterism/shared/tool/rcastro";
import { fieldTools, sirilTools, toolById } from "@fasterism/shared/tool/registry";
import { sirilScript, type SirilScript } from "@fasterism/shared/tool/sirilscript";
import type { NewStep } from "@fasterism/shared/workflow/edit";
import { emptyWorkflow } from "@fasterism/shared/workflow/workflow";
import type { ProducedFile, RunContext } from "../src/engine/engine.ts";
import { FileIndex, type FileRef } from "../src/engine/files.ts";
import { heavyGpuJob } from "../src/engine/gpu.ts";
import { isImagePath, SirilOpener } from "../src/engine/open.ts";
import { globToRegExp, jobName, listImages, maskJob, runnerFor } from "../src/engine/runners.ts";
import { sleep, type ImageWorker, type WorkerJob, type WorkerOutputs } from "../src/engine/worker.ts";
import { addStep, contextOf, fits, home } from "./engine-helpers.ts";

/** A step of a tool alone on a canvas, as the plan has it. */
function stepOf(tool: NewStep): FlatStep {
  const [step] = flatten(addStep(tool, { column: 0, row: 0 })(emptyWorkflow()).workflow).values();
  assert.ok(step);
  return step;
}

/** A step of a tool that is no step of a plan (a port of a composite, what a composite shows), made by hand. */
function stepOfTool(tool: FieldToolDefinition): FlatStep {
  // (only the tool is looked at: the node is that of another step)
  return { ...stepOf("tool_app_files"), id: "node_1", label: tool.name, tool };
}

/** Where a step's files go, and with it where its console does (engine.ts: the cache entry, and `files` in it). */
const outDirIn = (directory: string): string => join(directory, ".fasterism", "cache", "0".repeat(64), "files");

/** What a runner is asked with: the step alone, its settings changed by `params`, with what arrives and whatever else differs. */
function contextFor(
  step: FlatStep,
  directory: string,
  more: Partial<Pick<RunContext, "inputs" | "index" | "worker" | "home">> & { readonly params?: Readonly<Record<string, unknown>> } = {},
): RunContext {
  const { params, ...rest } = more;
  return { ...contextOf(step), ...rest, params: { ...step.node.params, ...params }, outDir: outDirIn(directory) };
}

/**
 * Header-only FITS files in `directory`, one for each name, with the cards given: as the files that arrive, by
 * name. (A set is in the order of the hashes, which says nothing here: the tests look frames up by name.)
 */
async function framesIn(
  directory: string,
  index: FileIndex,
  frames: Readonly<Record<string, Record<string, string>>>,
): Promise<{ readonly all: FileRef[]; readonly named: (name: string) => FileRef }> {
  const paths: string[] = [];
  for (const [name, cards] of Object.entries(frames)) {
    const path = join(directory, `${name}.fit`);
    // (a card that no other frame has: frames with the same cards would be one file to a set)
    await writeFile(path, fits({ ...cards, FRAMEID: `'${name}'` }));
    paths.push(path);
  }
  const all = await index.refs(paths);
  const named = (name: string): FileRef => {
    const found = all.find((file) => file.name === `${name}.fit`);
    assert.ok(found, `no frame ${name}`);
    return found;
  };
  return { all, named };
}

/** The cards that say how large an image is. */
const sized = (width: number, height: number, channels = 1): Record<string, string> => ({
  NAXIS: channels === 1 ? "2" : "3",
  NAXIS1: String(width),
  NAXIS2: String(height),
  ...(channels === 1 ? {} : { NAXIS3: String(channels) }),
});

/** The job a step is for the worker. */
async function jobOf(step: FlatStep, context: RunContext): Promise<WorkerJob> {
  const runner = runnerFor(step);
  assert.ok(runner?.job, `${step.tool.name} is no job of the worker`);
  return runner.job(context);
}

/** The names of the files a step gave on a port, in the order of the names. */
const names = (files: readonly ProducedFile[] | undefined): string[] =>
  (files ?? []).map((file) => basename(typeof file === "string" ? file : file.path)).sort();

test("a name pattern is matched against the whole name, without regard to case", () => {
  assert.ok(globToRegExp("*.{fit,fits}").test("Light_001.FIT"));
  assert.ok(globToRegExp("*.{fit,fits}").test("Light_001.fits"));
  assert.ok(!globToRegExp("*.{fit,fits}").test("Light_001.fit.txt"));
  assert.ok(!globToRegExp("L_*.fit").test("R_1.fit"));
  assert.ok(globToRegExp("L_???.fit").test("l_001.fit"));
  assert.ok(!globToRegExp("L_???.fit").test("L_0001.fit"));
  // what means something in a regular expression and nothing in a pattern is itself
  assert.ok(globToRegExp("a+b (1).fit").test("a+b (1).fit"));
  assert.ok(!globToRegExp("a.fit").test("abfit"));
});

test("the images of a folder are listed by name, those of the folders in it too when asked, and nothing hidden", async (t) => {
  const directory = await home(t);
  await mkdir(join(directory, "sub", ".fasterism"), { recursive: true });
  for (const name of ["b.FITS", "a.fit", "notes.txt", ".hidden.fit", "sub/d.tif", "sub/c.fit", "sub/.fasterism/e.fit"])
    await writeFile(join(directory, name), "");
  const listed = async (recursive: boolean, pattern = "*"): Promise<string[] | undefined> =>
    (await listImages(directory, recursive, globToRegExp(pattern)))?.map((path) => path.slice(directory.length + 1));
  assert.deepEqual(await listed(true), ["a.fit", "b.FITS", join("sub", "c.fit"), join("sub", "d.tif")]);
  assert.deepEqual(await listed(false), ["a.fit", "b.FITS"]);
  assert.deepEqual(await listed(true, "*.fit"), ["a.fit", join("sub", "c.fit")]);
  assert.equal(await listImages(join(directory, "missing"), true, globToRegExp("*")), undefined);
});

test("a Files step reads its folder, in the home directory unless the path is absolute, every time", async (t) => {
  const directory = await home(t);
  await mkdir(join(directory, "lights", "night 2"), { recursive: true });
  for (const name of ["lights/l1.fit", "lights/l2.fit", "lights/night 2/l3.fit", "lights/readme.txt", "d1.fit"])
    await writeFile(join(directory, name), "");
  const step = stepOf("tool_app_files");
  const runner = runnerFor(step);
  assert.ok(runner);
  // (what it gives is whatever is in the folder now: never taken from the cache)
  assert.equal(runner.cached, false);
  assert.equal(runner.job, undefined);
  const run = (params: Record<string, unknown>) => runner.run(contextFor(step, directory, { home: directory, params }));
  const all = await run({ path: "lights" });
  assert.deepEqual(names(all.outputs["out_files"]), ["l1.fit", "l2.fit", "l3.fit"]);
  assert.equal(all.message, "3 files");
  const flat = await run({ path: join(directory, "lights"), recursive: false, glob: " L1.* " });
  assert.deepEqual(names(flat.outputs["out_files"]), ["l1.fit"]);
  assert.equal(flat.message, "1 file");
  // no pattern is every image; no folder named is the home directory itself
  assert.deepEqual(names((await run({ path: "", glob: "", recursive: false })).outputs["out_files"]), ["d1.fit"]);
  // a folder that is not there is a folder with nothing in it: the calibration library of someone who has none
  assert.deepEqual(await run({ path: "calibration" }), {
    outputs: { out_files: [] },
    message: `No such folder: ${join(directory, "calibration")}`,
  });
});

test("Select by header keeps the frames whose headers say what was asked, however it is written", async (t) => {
  const directory = await home(t);
  const index = new FileIndex(join(directory, "index"));
  const { all } = await framesIn(directory, index, {
    l1: { IMAGETYP: "'Light'", FILTER: "'L'", GAIN: "100", XBINNING: "1" },
    l2: { IMAGETYP: "'LIGHT Frame'", FILTER: "'l   '", GAIN: "100.0", XBINNING: "2" },
    r1: { IMAGETYP: "'Light'", FILTER: "'R'", GAIN: "200" },
    d1: { IMAGETYP: "'Dark'", GAIN: "100", COOLED: "T" },
    f1: { IMAGETYP: "'Flat Frame'", FILTER: "'L'" },
  });
  const step = stepOf("tool_app_select");
  const runner = runnerFor(step);
  assert.ok(runner);
  const run = async (params: Record<string, unknown>) => {
    const result = await runner.run(contextFor(step, directory, { index, inputs: { in_files: all }, params }));
    return { files: names(result.outputs["out_files"]), message: result.message };
  };
  assert.deepEqual(await run({ imageType: "light", filter: "L" }), { files: ["l1.fit", "l2.fit"], message: "2 of 5 files" });
  assert.equal((await run({ imageType: "", filter: "" })).files.length, 5);
  assert.deepEqual((await run({ imageType: "Flat", filter: "" })).files, ["f1.fit"]);
  // other keywords: a number by its value, a switch as T or true, a name in any case; a row without a keyword asks nothing
  const where = (...rows: [string, string][]) => ({ where: rows.map(([keyword, value]) => ({ keyword, value })) });
  assert.deepEqual((await run({ imageType: "", ...where(["gain", "100"]) })).files, ["d1.fit", "l1.fit", "l2.fit"]);
  assert.deepEqual((await run({ imageType: "Light", ...where(["GAIN", "100"], ["xbinning", "2"]) })).files, ["l2.fit"]);
  assert.deepEqual((await run({ imageType: "", ...where(["cooled", "true"], ["", "anything"]) })).files, ["d1.fit"]);
  assert.deepEqual((await run({ imageType: "", ...where(["MISSING", ""]) })).files, []);
  // nothing chosen of something: what the frames have instead is said
  const none = await run({ imageType: "Bias", filter: "" });
  assert.deepEqual(none.files, []);
  assert.match(none.message ?? "", /^0 of 5 files \(they have IMAGETYP .*; FILTER .*\)$/);
  for (const had of ["Light", "LIGHT Frame", "Dark", "Flat Frame", "L", "l", "R"]) assert.ok(none.message?.includes(had), had);
  // and of nothing, nothing more
  const empty = await runner.run(contextFor(step, directory, { index, inputs: {} }));
  assert.deepEqual(empty, { outputs: { out_files: [] }, message: "0 of 0 files" });
});

test("Match calibration frames takes those of the library that fit the frames: camera, temperature and, for darks, exposure", async (t) => {
  const directory = await home(t);
  const index = new FileIndex(join(directory, "index"));
  const camera = { GAIN: "100", OFFSET: "10", XBINNING: "1", INSTRUME: "'Camera'" };
  const light = (exposure: string) => ({ IMAGETYP: "'Light'", ...camera, "CCD-TEMP": "-10.0", EXPTIME: exposure });
  const { named } = await framesIn(directory, index, {
    light120: light("120.0"),
    light300: light("300.0"),
    dark: { IMAGETYP: "'Dark'", ...camera, "CCD-TEMP": "-10.5", EXPTIME: "120.0" },
    dark_nearly: { IMAGETYP: "'Dark Frame'", ...camera, "CCD-TEMP": "-9.0", EXPTIME: "125.0" },
    dark_warm: { IMAGETYP: "'Dark'", ...camera, "CCD-TEMP": "-5.0", EXPTIME: "120.0" },
    dark_short: { IMAGETYP: "'Dark'", ...camera, "CCD-TEMP": "-10.0", EXPTIME: "60.0" },
    dark_gain: { IMAGETYP: "'Dark'", ...camera, GAIN: "200", "CCD-TEMP": "-10.0", EXPTIME: "120.0" },
    bias: { IMAGETYP: "'Bias'", ...camera, "CCD-TEMP": "-10.0", EXPTIME: "0.0" },
    flat: { IMAGETYP: "'Flat'", ...camera, "CCD-TEMP": "-10.0", EXPTIME: "2.0" },
  });
  const library = ["dark", "dark_nearly", "dark_warm", "dark_short", "dark_gain", "bias", "flat"].map(named);
  const step = stepOf("tool_app_matchcalibration");
  const runner = runnerFor(step);
  assert.ok(runner);
  const run = async (frame: string, params: Record<string, unknown>) => {
    const inputs = { in_frames: [named(frame)], in_library: library };
    const result = await runner.run(contextFor(step, directory, { index, inputs, params }));
    return { files: names(result.outputs["out_files"]), message: result.message };
  };
  // the same camera settings, within 2 °C, and within 5 % of the exposure (125 s is within 6 s of 120)
  assert.deepEqual(await run("light120", {}), { files: ["dark.fit", "dark_nearly.fit"], message: "2 Dark frames of 7 in the library" });
  assert.deepEqual((await run("light120", { exposureTol: 0.01 })).files, ["dark.fit"]);
  assert.deepEqual((await run("light120", { tempTol: 6 })).files, ["dark.fit", "dark_nearly.fit", "dark_warm.fit"]);
  assert.deepEqual((await run("light120", { matchExposure: false })).files, ["dark.fit", "dark_nearly.fit", "dark_short.fit"]);
  // a bias is taken whatever the exposure, and so is a flat when exposure is not asked
  assert.deepEqual(await run("light120", { imageType: "Bias" }), { files: ["bias.fit"], message: "1 Bias frame of 7 in the library" });
  assert.deepEqual((await run("light120", { imageType: "Flat" })).files, []);
  assert.deepEqual((await run("light120", { imageType: "Flat", matchExposure: false })).files, ["flat.fit"]);
  // none fits: the fallback type instead, exposure ignored; and with none of that either, what the library has is said
  assert.deepEqual(await run("light300", { fallbackImageType: "Bias" }), {
    files: ["bias.fit"],
    message: "No Dark frames fit; 1 Bias frame instead",
  });
  const none = await run("light300", {});
  assert.deepEqual(none.files, []);
  assert.match(none.message ?? "", /^No Dark frames fit \(the library has IMAGETYP .*; EXPTIME .*; CCD-TEMP .*\)$/);
});

test("Pick one frame by name finds the same frame whatever the hashes, and by position the one at that place", async () => {
  const step = stepOf("tool_app_pick");
  const runner = runnerFor(step);
  assert.ok(runner);
  // registered frames, in hash order: the names say nothing of it
  const files = (hashes: readonly string[]) =>
    ["Light_0003_c_cc_r.fit", "Light_0001_c_cc_r.fit", "Light_0002_c_cc_r.fit"].map((name, at) => ({
      path: `/cache/${name}`,
      hash: hashes[at] ?? "",
      name,
    }));
  const pick = async (params: Record<string, unknown>, hashes: readonly string[]) => {
    const arriving = files(hashes).sort((a, b) => (a.hash < b.hash ? -1 : 1));
    const result = await runner.run({
      ...contextOf(step),
      params: { ...step.node.params, ...params },
      inputs: { in_files: arriving },
      outDir: "/out",
    });
    return { files: names(result.outputs["out_image"]), message: result.message };
  };
  // the frame was chosen as it arrived before calibration; calibrated again, the hashes and so the order change
  const named = { by: "name", frame: "Light_0002" };
  assert.deepEqual(await pick(named, ["a", "b", "c"]), { files: ["Light_0002_c_cc_r.fit"], message: "Light_0002_c_cc_r.fit" });
  assert.deepEqual((await pick(named, ["c", "a", "b"])).files, ["Light_0002_c_cc_r.fit"]);
  // a position names whichever frame is there
  const placed = { by: "index", index: 0 };
  assert.deepEqual((await pick(placed, ["a", "b", "c"])).files, ["Light_0003_c_cc_r.fit"]);
  assert.deepEqual((await pick(placed, ["c", "a", "b"])).files, ["Light_0001_c_cc_r.fit"]);
  await assert.rejects(pick({ by: "index", index: 3 }, ["a", "b", "c"]), /There is no frame at position 3: the set has 3 files/);
  // a frame that does not arrive (rejected before) fails the step, saying so
  await assert.rejects(pick({ by: "name", frame: "Light_0009" }, ["a", "b", "c"]), /Light_0009 is not among the 3 frames arriving/);
  await assert.rejects(pick({ by: "name", frame: "" }, ["a", "b", "c"]), /No frame is named/);
  // a step saved before the setting existed has none
  const older: Record<string, unknown> = { ...step.node.params, by: "name" };
  delete older["frame"];
  await assert.rejects(
    runner.run({ ...contextOf(step), params: older, inputs: { in_files: files(["a", "b", "c"]) }, outDir: "/out" }),
    /No frame is named/,
  );
});

test("Pick one frame by its stars is the worker's to find, among as many frames as the step says", async (t) => {
  const directory = await home(t);
  const step = stepOf("tool_app_pick");
  const arriving = [{ path: "/cache/a.fit", hash: "a", name: "a.fit" }];
  const jobs: WorkerJob[] = [];
  const worker: ImageWorker = {
    run(job): Promise<WorkerOutputs> {
      jobs.push(job);
      return Promise.resolve({ ok: true, outputs: { out_image: [{ path: "/cache/a.fit" }] }, message: "a.fit: 312 stars" });
    },
    stop: () => Promise.resolve(),
  };
  const context = contextFor(step, directory, { worker, inputs: { in_files: arriving }, params: { by: "stars", sample: 5 } });
  assert.deepEqual(await runnerFor(step)?.run(context), {
    outputs: { out_image: [{ path: "/cache/a.fit" }] },
    message: "a.fit: 312 stars",
  });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.op, "pickStars");
  assert.equal(jobs[0]?.tool, "tool_app_pick");
  assert.deepEqual(jobs[0]?.options, { sample: 5 });
  assert.deepEqual(jobs[0]?.inputs, { in_files: arriving });
});

test("Coalesce gives what arrives on the first of its inputs that has something, and says which", async (t) => {
  const directory = await home(t);
  const one = [{ path: "/cache/a.fit", hash: "a", name: "a.fit" }];
  const two = [
    { path: "/cache/b.fit", hash: "b", name: "b.fit" },
    { path: "/cache/c.fit", hash: "c", name: "c.fit" },
  ];
  const file = stepOf("tool_app_coalescefile");
  const run = (step: FlatStep, inputs: RunContext["inputs"]) => runnerFor(step)?.run(contextFor(step, directory, { inputs }));
  assert.deepEqual(await run(file, { in_2: one, in_3: two }), { outputs: { out_file: one }, message: "Second choice" });
  assert.deepEqual(await run(file, { in_1: [], in_3: one }), { outputs: { out_file: one }, message: "Third choice" });
  assert.deepEqual(await run(file, {}), { outputs: {}, message: "Nothing arrives on any input" });
  // of sets, the first that has anything in it, whole and alone
  const set = stepOf("tool_app_coalescefileset");
  assert.deepEqual(await run(set, { in_1: two, in_2: one }), { outputs: { out_files: two }, message: "First choice" });
});

test("every tool whose steps do something has a runner, and the same one each time; a port or a display of a composite has none", () => {
  const without = fieldTools()
    .filter((tool) => runnerFor(stepOfTool(tool)) === undefined)
    .map((tool) => tool.id);
  assert.deepEqual(without.sort(), [DISPLAY_IMAGE.id, DISPLAY_STATUS.id, INPUT.id, OUTPUT.id].sort());
  // (a composite is taken apart before anything runs: it is no step of a plan at all, and none of what is in an empty one is)
  assert.equal(flatten(addStep(COMPOSITE.id, { column: 0, row: 0 })(emptyWorkflow()).workflow).size, 0);
  for (const tool of sirilTools()) {
    const step = stepOfTool(tool);
    const runner = runnerFor(step);
    assert.ok(runner?.job, `${tool.id} is a job of the worker`);
    assert.equal(runnerFor(step), runner, tool.id);
    assert.notEqual(runner.cached, false, tool.id);
  }
  // the steps done in Node are no job of the worker; the others of the app's own are
  const inNode = fieldTools()
    .filter((tool) => tool.kind === "custom" && runnerFor(stepOfTool(tool)) !== undefined && runnerFor(stepOfTool(tool))?.job === undefined)
    .map((tool) => tool.id);
  assert.deepEqual(inNode.sort(), [
    "tool_app_coalescefile",
    "tool_app_coalescefileset",
    "tool_app_files",
    "tool_app_matchcalibration",
    "tool_app_pick",
    "tool_app_select",
    "tool_app_subframes",
    "tool_app_writeup",
  ]);
});

test("a job is named after its step: its own name, in letters, digits and underscores", () => {
  const named = (label: string): string => jobName({ ...stepOf("tool_app_lightnessmask"), label });
  assert.equal(jobName(stepOf("tool_siril_ght")), "Generalised_hyperbolic_stretch");
  assert.equal(named("Stretch"), "Stretch");
  // (the names of the composites it is inside of are left off)
  assert.equal(named("Channel › Stars › Stretch (H, 2 ×)"), "Stretch_H_2");
  assert.equal(named("2 stretches"), "step_2_stretches");
  assert.equal(named("★ ☆"), "step_");
  assert.equal(named("a".repeat(80)), "a".repeat(48));
  assert.match(
    named("__ a very long name of a step, as long as a sentence, that says all there is to say __"),
    /^a_very_long[A-Za-z0-9_]{37}$/,
  );
  // whatever a step is called, its job's name is one a file can have anywhere
  for (const label of ["Détente à l'étoile", "Hα + [OIII]", "ｆｕｌｌ ｗｉｄｔｈ", "a/b\\c:d", "", "   "])
    assert.match(named(label), /^[A-Za-z][A-Za-z0-9_]{0,47}$/, label);
});

test("a job says that its mask is used inverted only where the step's Invert mask is on", () => {
  assert.deepEqual(maskJob({ invertMask: true }), { maskInverted: true });
  assert.deepEqual(maskJob({ invertMask: false }), {});
  assert.deepEqual(maskJob({ invertMask: "true" }), {});
  assert.deepEqual(maskJob({}), {});
});

test("a step of one of the app's own tools is one job: the operation, the tool, the settings, what arrives and where the result goes", async (t) => {
  const directory = await home(t);
  const step = stepOf("tool_app_lightnessmask");
  const inputs = {
    in_image: [{ path: "/cache/a.fit", hash: "a", name: "a.fit" }],
    in_mask: [{ path: "/cache/m.fit", hash: "m", name: "m.fit" }],
  };
  const job = await jobOf(step, contextFor(step, directory, { inputs }));
  assert.deepEqual(job, {
    op: "lightnessmask",
    tool: "tool_app_lightnessmask",
    name: "Lightness_mask",
    params: step.node.params,
    inputs,
    outDir: outDirIn(directory),
    log: join(dirname(outDirIn(directory)), "console.log"),
  });
  // (nothing the job does not need: no options, no mask to turn round, no set to go over)
  assert.deepEqual(Object.keys(job).sort(), ["inputs", "log", "name", "op", "outDir", "params", "tool"]);

  // with its mask inverted, and run over the set on its image: said beside the settings, which stay as they are
  const over: FlatStep = { ...step, label: "Each › Mask", mapped: "in_image" };
  const inverted = await jobOf(over, contextFor(over, directory, { inputs, params: { invertMask: true, invert: true } }));
  assert.equal(inverted.maskInverted, true);
  assert.equal(inverted.map, "in_image");
  assert.equal(inverted.name, "Mask");
  assert.deepEqual(inverted.params, { ...step.node.params, invertMask: true, invert: true });
  // Curves, one of the app's own tools, is Siril's pm (shared/src/tool/curvesscript.ts): straight, it has nothing to do
  const curves = stepOf("tool_app_curves");
  const curved = await jobOf(curves, contextFor(curves, directory));
  assert.equal(curved.op, "siril");
  assert.deepEqual(curved.options?.["script"], { lines: [] });
  for (const [tool, op] of [
    ["tool_app_calibrate", "calibrate"],
    ["tool_app_register", "register"],
    ["tool_app_skymatch", "skymatch"],
    ["tool_app_jpeg", "jpeg"],
    ["tool_app_tiff", "tiff"],
    ["tool_app_autocrop", "autocrop"],
    ["tool_app_backgroundmask", "backgroundmask"],
    ["tool_app_linearfit", "linearfit"],
    ["tool_app_neutralize", "neutralize"],
    ["tool_app_colorize", "colorize"],
    ["tool_app_flatten", "flatten"],
    ["tool_app_blend", "blend"],
    ["tool_app_measurepsf", "measurepsf"],
  ] as const) {
    const other = stepOf(tool);
    const made = await jobOf(other, contextFor(other, directory));
    assert.deepEqual([made.op, made.tool, made.options], [op, tool, undefined], tool);
  }
  // Background model is told which of its extra outputs are read: the model only while a line leaves it
  const model = stepOf("tool_app_backgroundmodel");
  const modelled = await jobOf(model, contextFor(model, directory));
  assert.deepEqual([modelled.op, modelled.options], ["backgroundmodel", { read: [] }]);
  // Survey gradient is told the same, and where the cutouts of the surveys are kept: in the engine's directory
  const survey = stepOf("tool_app_surveygradient");
  const surveyed = await jobOf(survey, contextFor(survey, directory, { home: directory }));
  assert.deepEqual([surveyed.op, surveyed.options], ["surveygradient", { read: [], surveys: join(directory, ".fasterism", "surveys") }]);
  // Reduce stars is told the StarNet line it runs: StarNet.py, linear or not as the step says, and no stars image
  const reduce = stepOf("tool_app_reducestars");
  const reducing = await jobOf(reduce, contextFor(reduce, directory));
  assert.equal(reducing.op, "reducestars");
  assert.deepEqual(reducing.options, {
    starnet: {
      lines: ["pyscript StarNet.py --no-linear --stride=512 --no-upsample --protect-highlights --masks="],
      extras: [],
      pyscript: { name: "StarNet.py", speaker: "StarNet: ", done: ["Working: Done", "update_key FILTER"], program: "starnet" },
    },
  });
  // or, set to StarXTerminator, that tool's arguments for the starless image alone, and no StarNet line
  const byStarX: FlatStep = {
    ...reduce,
    node: { tool: reduce.node.tool, params: { ...reduce.node.params, separator: "starxterminator" } } as FlatStep["node"],
  };
  const separating = await jobOf(byStarX, contextFor(byStarX, directory));
  assert.deepEqual([separating.op, separating.options], ["reducestars", { starx: { arguments: ["--overlap", "0.20"] } }]);
});

test("what the worker measured comes back as the step's results only when it is one of the shapes there are", async (t) => {
  const directory = await home(t);
  const step = stepOf("tool_app_autocrop");
  const runner = runnerFor(step);
  assert.ok(runner);
  const outputs = { out_image: [{ path: "/cache/cropped.fit" }] };
  const run = (answer: Omit<WorkerOutputs, "ok" | "outputs">) =>
    runner.run(
      contextFor(step, directory, {
        inputs: { in_image: [{ path: "/cache/a.fit", hash: "a", name: "a.fit" }] },
        worker: { run: () => Promise.resolve({ ok: true, outputs, ...answer }), stop: () => Promise.resolve() },
      }),
    );
  const rectangle = { kind: "autocrop", width: 100, height: 80, left: 4, top: 2, right: 96, bottom: 78 };
  assert.deepEqual(await run({ message: "92 × 76 kept", results: rectangle }), { outputs, message: "92 × 76 kept", results: rectangle });
  // a measurement that cannot be read is left out, and never fails the step
  for (const results of [{ ...rectangle, width: "wide" }, { kind: "unheard of" }, "none", null, 3]) {
    const made = await run({ message: "92 × 76 kept", results });
    assert.deepEqual(made, { outputs, message: "92 × 76 kept" });
    assert.equal("results" in made, false);
  }
  // no word of the result is no status line, and no results none
  const silent = await run({ message: null });
  assert.equal(silent.message, undefined);
  assert.equal("results" in silent, false);
  // what the worker fails with is what the step fails with
  await assert.rejects(
    runner.run(
      contextFor(step, directory, {
        worker: { run: () => Promise.reject(new Error("nothing but borders")), stop: () => Promise.resolve() },
      }),
    ),
    /nothing but borders/,
  );
});

test("a step of a Siril tool is the worker's `siril`, with the commands its settings make for what arrives", async (t) => {
  const directory = await home(t);
  const index = new FileIndex(join(directory, "index"));
  const { named } = await framesIn(directory, index, { image: sized(100, 80), mask: sized(100, 80), colour: sized(60, 40, 3) });

  // one image and its mask, inverted: the commands are those of the settings, and the mask is no business of theirs
  const neg = stepOf("tool_siril_neg");
  const inputs = { in_image: [named("image")], in_mask: [named("mask")] };
  const job = await jobOf(neg, contextFor(neg, directory, { index, inputs, params: { invertMask: true } }));
  assert.deepEqual(job, {
    op: "siril",
    tool: "tool_siril_neg",
    name: "Invert",
    params: { invertMask: true },
    inputs,
    outDir: outDirIn(directory),
    log: join(dirname(outDirIn(directory)), "console.log"),
    options: { oriented: false, script: { lines: ["neg"] } },
    maskInverted: true,
  });

  // the commands are made for the image that arrives: its size, as its header says it
  const crop = stepOf("tool_siril_crop");
  const cropped = await jobOf(
    crop,
    contextFor(crop, directory, { index, inputs: { in_image: [named("image")] }, params: { leftMargin: -0.1 } }),
  );
  assert.deepEqual(cropped.options, { oriented: true, script: { lines: ["crop 10 0 90 80"] } });
  const colour = await jobOf(
    crop,
    contextFor(crop, directory, { index, inputs: { in_image: [named("colour")] }, params: { leftMargin: -0.1 } }),
  );
  assert.deepEqual(colour.options, { oriented: true, script: { lines: ["crop 6 0 54 40"] } });
  // and for which of the inputs have something: an LRGB combination with a colour image, or with the three channels
  const lrgb = toolById("tool_siril_lrgb");
  const combination = stepOf("tool_siril_lrgb");
  const frame = named("image");
  for (const ports of [
    ["in_l", "in_rgb"],
    ["in_l", "in_r", "in_g", "in_b"],
  ]) {
    // (an input on which nothing arrives is one that is not connected)
    const arriving = { in_r: [], ...Object.fromEntries(ports.map((port) => [port, [frame]])) };
    const made = await jobOf(combination, contextFor(combination, directory, { index, inputs: arriving }));
    // (no image of its own to load: nothing is said of a size)
    const script = sirilScript(lrgb, defaultParams(lrgb), { connected: new Set(ports) });
    assert.deepEqual(made.options, { oriented: false, script }, ports.join());
    assert.equal(script.load, false);
  }

  // what Siril cannot do is said when the commands are made: the step fails with it, and no job is handed over
  await assert.rejects(
    jobOf(crop, contextFor(crop, directory, { index, inputs: { in_image: [named("image")] }, params: { leftMargin: 0.1 } })),
    /Siril's crop cannot add pixels: the left margin must be 0 or below/,
  );
});

test("every Siril tool's job is its commands at its settings, turned the right way up where they go by it, and its result where it has one", async (t) => {
  const directory = await home(t);
  const index = new FileIndex(join(directory, "index"));
  const { named } = await framesIn(directory, index, { colour: sized(60, 40, 3) });
  const oriented: string[] = [];
  const withoutResult: string[] = [];
  for (const tool of sirilTools()) {
    const step = stepOf(tool.id);
    const inputs = Object.fromEntries(tool.inputs.map((port) => [port.id, [named("colour")]]));
    const connected = new Set(tool.inputs.map((port) => port.id as string));
    const loaded = tool.inputs.some((port) => port.id === "in_image");
    let script: SirilScript | undefined;
    let refused = "";
    try {
      script = sirilScript(tool, step.node.params, { connected, ...(loaded ? { image: { width: 60, height: 40, channels: 3 } } : {}) });
    } catch (err) {
      refused = err instanceof Error ? err.message : String(err);
    }
    const made = jobOf(step, contextFor(step, directory, { index, inputs }));
    if (script === undefined) {
      await assert.rejects(made, (err) => err instanceof Error && err.message === refused, tool.id);
      continue;
    }
    const job = await made;
    assert.deepEqual([job.op, job.tool], ["siril", tool.id]);
    const options = job.options ?? {};
    assert.deepEqual(options["script"], script, tool.id);
    assert.equal(options["scripts"], undefined, tool.id);
    if (options["oriented"] === true) oriented.push(tool.command);
    else assert.equal(options["oriented"], false, tool.id);
    if ("result" in options) {
      assert.equal(options["result"], false, tool.id);
      withoutResult.push(tool.command);
    }
    assert.deepEqual(Object.keys(options).sort(), "result" in options ? ["oriented", "result", "script"] : ["oriented", "script"], tool.id);
  }
  assert.deepEqual(oriented.sort(), ["crop", "platesolve", "rotate"]);
  // the tools that give what their commands leave behind on ports of their own, and no image as their result
  const expected = sirilTools()
    .filter((tool) => !tool.outputs.some((port) => port.id === "out_image"))
    .map((tool) => tool.command);
  assert.deepEqual(withoutResult.sort(), expected.sort());
  assert.deepEqual(expected.sort(), ["extract_HaOIII", "split", "split_cfa"]);
});

test("a step run over frames of different sizes is told the commands of each, in the order of the frames; of the same, once", async (t) => {
  const directory = await home(t);
  const index = new FileIndex(join(directory, "index"));
  const { all } = await framesIn(directory, index, { wide: sized(200, 80), narrow: sized(100, 80), narrow2: sized(100, 80) });
  const crop: FlatStep = { ...stepOf("tool_siril_crop"), mapped: "in_image" };
  const params = { leftMargin: -0.1 };
  const commands = (frame: FileRef): SirilScript => ({ lines: [frame.name === "wide.fit" ? "crop 20 0 180 80" : "crop 10 0 90 80"] });
  const job = await jobOf(crop, contextFor(crop, directory, { index, inputs: { in_image: all }, params }));
  assert.equal(job.map, "in_image");
  assert.deepEqual(job.options, { oriented: true, scripts: all.map(commands) });
  // the same commands for every frame are said once
  const same = all.filter((frame) => frame.name !== "wide.fit");
  assert.equal(same.length, 2);
  const once = await jobOf(crop, contextFor(crop, directory, { index, inputs: { in_image: same }, params }));
  assert.deepEqual(once.options, { oriented: true, script: { lines: ["crop 10 0 90 80"] } });
  // and with nothing arriving (a job made to be looked at): the commands as far as they can be said
  const none = await jobOf(crop, contextFor(crop, directory, { index, inputs: {}, params }));
  assert.deepEqual(none.options, { oriented: true, script: sirilScript(toolById("tool_siril_crop"), params, { connected: new Set() }) });
});

test("a stretch whose settings are found from the image asks the worker for its statistics first, of every frame", async (t) => {
  const directory = await home(t);
  const index = new FileIndex(join(directory, "index"));
  const { all, named } = await framesIn(directory, index, { faint: sized(100, 80), bright: sized(100, 80) });
  const medians: Readonly<Record<string, number>> = { "faint.fit": 0.01, "bright.fit": 0.02 };
  const statisticsOf = (frame: { readonly path: string }): ChannelStatistics[] => {
    const median = medians[basename(frame.path)] ?? 0;
    return [{ median, mad: 0.001, minimum: 0, maximum: 1, mean: median }];
  };
  const asked: WorkerJob[] = [];
  let answer = (job: WorkerJob): unknown => ({ channels: statisticsOf(job.inputs["in_image"]?.[0] ?? { path: "" }) });
  const worker: ImageWorker = {
    run(job): Promise<WorkerOutputs> {
      asked.push(job);
      return Promise.resolve({ ok: true, outputs: {}, message: null, results: answer(job) });
    },
    stop: () => Promise.resolve(),
  };
  const ght = toolById("tool_siril_ght");
  const step = stepOf("tool_siril_ght");
  const image = { width: 100, height: 80, channels: 1 };
  const connected = new Set(["in_image"]);

  // the settings as they come ask nothing of the image: no statistics
  await jobOf(step, contextFor(step, directory, { index, worker, inputs: { in_image: [named("faint")] } }));
  assert.equal(asked.length, 0);

  const params = { ...step.node.params, autoStretch: true };
  const job = await jobOf(step, contextFor(step, directory, { index, worker, inputs: { in_image: [named("faint")] }, params }));
  assert.deepEqual(asked.splice(0), [
    {
      op: "statistics",
      name: "statistics",
      params: {},
      inputs: { in_image: [named("faint")] },
      outDir: outDirIn(directory),
      log: join(dirname(outDirIn(directory)), "console.log"),
    },
  ]);
  const expected = sirilScript(ght, params, { connected, image, statistics: statisticsOf(named("faint")) });
  // (and what was found, for the step's line of status)
  assert.deepEqual(job.options, { oriented: false, script: expected, message: expected.message });
  assert.match(expected.message ?? "", /^symmetry point 0\.01 \(the sky\), strength /);
  // (and the commands do go by them: another image, another stretch)
  assert.notDeepEqual(expected, sirilScript(ght, params, { connected, image, statistics: statisticsOf(named("bright")) }));

  // over a set: every frame measured, and each given the stretch found for it
  const over: FlatStep = { ...step, mapped: "in_image" };
  const each = await jobOf(over, contextFor(over, directory, { index, worker, inputs: { in_image: all }, params }));
  assert.deepEqual(
    asked
      .splice(0)
      .map((made) => [made.op, basename(made.inputs["in_image"]?.[0]?.path ?? "")])
      .sort(),
    [
      ["statistics", "bright.fit"],
      ["statistics", "faint.fit"],
    ],
  );
  assert.deepEqual(each.options, {
    oriented: false,
    scripts: all.map((frame) => sirilScript(ght, params, { connected, image, statistics: statisticsOf(frame) })),
  });

  // statistics that cannot be read are none: the step fails with what the commands lack, said in words
  answer = () => ({ channels: "none" });
  await assert.rejects(
    jobOf(step, contextFor(step, directory, { index, worker, inputs: { in_image: [named("faint")] }, params })),
    /go by the statistics of the image, which were not given/,
  );
});

test("a step of one of RC Astro's tools is the worker's `rcastro`: the product, and the arguments its settings become", async (t) => {
  const directory = await home(t);
  const inputs = { in_image: [{ path: "/cache/a.fit", hash: "a", name: "a.fit" }] };
  for (const [tool, product] of [
    ["tool_app_blurxterminator", "bxt"],
    ["tool_app_noisexterminator", "nxt"],
    ["tool_app_starxterminator", "sxt"],
  ] as const) {
    const step = stepOf(tool);
    const job = await jobOf(step, contextFor(step, directory, { inputs }));
    assert.deepEqual([job.op, job.tool], ["rcastro", tool]);
    assert.deepEqual(job.options, { product, arguments: rcAstroArguments(tool, step.node.params, false) }, tool);
    // (the tools of which one runs at a time are told apart by the job's tool: gpu.ts)
    assert.equal(heavyGpuJob(job), true, tool);
  }
  // the settings reach the arguments
  const blur = stepOf("tool_app_blurxterminator");
  const sharper = await jobOf(blur, contextFor(blur, directory, { inputs, params: { sharpen_stars: 0.3, device: "cpu" } }));
  const said = sharper.options?.["arguments"];
  assert.ok(Array.isArray(said));
  assert.deepEqual(said.slice(0, 2), ["--ss", "0.30"]);
  assert.deepEqual(said.slice(-2), ["--device", "cpu"]);

  // StarXTerminator writes its stars only while a line leaves that port
  const stars = stepOf("tool_app_starxterminator");
  const unread = await jobOf(stars, contextFor(stars, directory, { inputs, params: { unscreen: true } }));
  assert.deepEqual(unread.options?.["arguments"], ["--overlap", "0.20"]);
  const read: FlatStep = { ...stars, read: ["out_stars"] };
  const wanted = await jobOf(read, contextFor(read, directory, { inputs, params: { unscreen: true } }));
  assert.deepEqual(wanted.options?.["arguments"], ["--stars", "--unscreen", "--overlap", "0.20"]);
  const other: FlatStep = { ...stars, read: ["out_image"] };
  assert.deepEqual((await jobOf(other, contextFor(other, directory, { inputs }))).options?.["arguments"], ["--overlap", "0.20"]);
});

test("a stack is told which of its ports a line leaves: its rejection maps are made only for one", async (t) => {
  const directory = await home(t);
  const stack = stepOf("tool_app_stack");
  const inputs = { in_frames: [{ path: "/cache/a.fit", hash: "a", name: "a.fit" }] };
  const job = await jobOf(stack, contextFor(stack, directory, { inputs }));
  assert.deepEqual([job.op, job.tool], ["stack", "tool_app_stack"]);
  assert.deepEqual(job.options, { read: [] });
  const read: FlatStep = { ...stack, read: ["out_image", "out_rejection_low"] };
  assert.deepEqual((await jobOf(read, contextFor(read, directory, { inputs }))).options, { read: ["out_image", "out_rejection_low"] });
  // (a step made by hand, of which nothing says what is read: none)
  const unsaid: FlatStep = { id: stack.id, path: stack.path, label: stack.label, node: stack.node, tool: stack.tool, inputs: stack.inputs };
  assert.deepEqual((await jobOf(unsaid, contextFor(unsaid, directory, { inputs }))).options, { read: [] });
});

test("Siril opens the files it reads as images, and no others", () => {
  for (const path of ["/cache/a/files/Stretch.fit", "C:\\cache\\Stretch.FITS", "a.fts", "a.tif", "a.TIFF", "a.png", "a.jpg", "a.jpeg"])
    assert.equal(isImagePath(path), true, path);
  for (const path of ["/cache/a/files/parameters.json", "a.fit.txt", "fit", "a.fitsx", "a.cr2"])
    assert.equal(isImagePath(path), false, path);
});

/** A stand-in for the Siril application beside a `siril-cli`, in a folder of its own: it notes what it was started with. */
async function standInSiril(t: TestContext, executable: boolean): Promise<{ readonly cli: string; readonly opened: string }> {
  const directory = join(await home(t), "bin");
  await mkdir(directory);
  const opened = join(directory, "opened.txt");
  await writeFile(join(directory, "siril"), `#!/bin/sh\nprintf '%s' "$1" > "${opened}.writing" && mv "${opened}.writing" "${opened}"\n`);
  await chmod(join(directory, "siril"), executable ? 0o755 : 0o644);
  return { cli: join(directory, "siril-cli"), opened };
}

const onWindows = process.platform === "win32" && "the stand-in for the application is a shell script";

test("Open in Siril starts the application beside the command line program, with the image", { skip: onWindows }, async (t) => {
  const { cli, opened } = await standInSiril(t, true);
  let asked = 0;
  const opener = new SirilOpener(() => {
    asked += 1;
    return Promise.resolve(cli);
  });
  await opener.open("/cache/a/files/An image.fit");
  // (it is started and left to itself: what it was given is seen once it has run)
  let said = "";
  for (let waited = 0; said === "" && waited < 5000; waited += 10) {
    said = await readFile(opened, "utf8").catch(() => "");
    if (said === "") await sleep(10);
  }
  assert.equal(said, "/cache/a/files/An image.fit");
  // where the program is, is asked each time: the settings may name another by then
  assert.equal(asked, 1);
});

test("an application that cannot be started is said in words, with what was tried", { skip: onWindows }, async (t) => {
  const { cli } = await standInSiril(t, false);
  const opener = new SirilOpener(() => Promise.resolve(cli));
  await assert.rejects(
    opener.open("/cache/a.fit"),
    (err) => err instanceof Error && err.message.startsWith(`Siril could not be started (${join(dirname(cli), "siril")}): `),
  );
  // and so is a setting that cannot be read
  const unset = new SirilOpener(() => Promise.reject(new Error("No Siril is set")));
  await assert.rejects(unset.open("/cache/a.fit"), /No Siril is set/);
});
