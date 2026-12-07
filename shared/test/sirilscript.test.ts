// The Siril tools (tool/siril.ts), the layout of their settings (tool/layouts.ts) and the lines Siril is given
// for each (tool/sirilscript.ts). What a line does was seen in Siril 1.4.4 itself, tool by tool; what is held
// here is that the settings come out as the arguments that were tried.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultParams, isSirilTool, isToolDefinition, paramsValidator, type SirilTool } from "../src/tool/definition.ts";
import { DEFAULT_GHS, ghsTransfer } from "../src/tool/ghs.ts";
import { controlProblems, layoutOf, layoutProblems } from "../src/tool/layout.ts";
import { PROCESS_CONTROLS, PROCESS_LAYOUTS } from "../src/tool/layouts.ts";
import { hasMaskPort, INVERT_MASK, INVERT_MASK_FIELD, MASK_PORT } from "../src/tool/mask.ts";
import {
  ASINH,
  AUTOGHS,
  AUTOSTRETCH,
  BINXY,
  CCM,
  CLAHE,
  CROP,
  DENOISE,
  EPF,
  EXTRACT_GREEN,
  EXTRACT_HA,
  EXTRACT_HAOIII,
  FIND_COSME,
  FIXBANDING,
  FMEDIAN,
  GAUSS,
  GHT,
  LINEAR_MATCH,
  LRGB,
  MERGE_CFA,
  MIRROR,
  MTF,
  NEG,
  PCC,
  PLATESOLVE,
  RESAMPLE,
  RGBCOMP,
  RL,
  RMGREEN,
  ROTATE,
  SATU,
  SIRIL_TOOLS,
  SPCC,
  SPLIT,
  SPLIT_CFA,
  STARNET,
  SUBSKY,
  SYNTHSTAR,
  UNCLIPSTARS,
  UNPURPLE,
  UNSHARP,
  WAVELET,
} from "../src/tool/siril.ts";
import { needsStatistics, sirilNumber, sirilScript, type ScriptContext, type SirilScript } from "../src/tool/sirilscript.ts";

const CATEGORIES = [
  "Stretch",
  "Pixel math",
  "Background",
  "Colour",
  "Channels",
  "Noise reduction",
  "Sharpening",
  "Stars",
  "Geometry",
  "Cosmetic",
  "Astrometry",
  "Filters",
];

const TOOLS: readonly SirilTool[] = SIRIL_TOOLS;
const COLOUR = { width: 1500, height: 1000, channels: 3 } as const;
const MONO = { width: 1500, height: 1000, channels: 1 } as const;

type Params = Record<string, unknown>;

/** A context: an image of three channels unless said, and lines to these ports. */
function context(image: ScriptContext["image"] = COLOUR, ...connected: string[]): ScriptContext {
  return { connected: new Set(connected), ...(image === undefined ? {} : { image }) };
}
const DISPLAY: ScriptContext = { connected: new Set() };

/** The lines of a step of `tool` with its defaults and these settings. */
function lines(tool: SirilTool, params: Params = {}, at: ScriptContext = context()): readonly string[] {
  return sirilScript(tool, { ...defaultParams(tool), ...params }, at).lines;
}

/** The ports a step of each tool is given lines to, where the tool cannot do with a line to every one of them. */
const CONNECTED: Readonly<Record<string, readonly string[]>> = { [LRGB.id]: ["in_l", "in_rgb"] };
const everyPort = (tool: SirilTool): string[] =>
  [...(CONNECTED[tool.id] ?? tool.inputs.map((input) => input.id))].filter((id) => id !== "in_image" && id !== MASK_PORT);

/** What a step must be told before it can run at all: the filters a calibration by spectra is to go by. */
const FILTERS = { redFilter: "Optolong Red", greenFilter: "Optolong Green", blueFilter: "Optolong Blue" };
const NEEDED: Readonly<Record<string, Params>> = { [SPCC.id]: FILTERS };
/** The settings of a new step of `tool`, with what it must be told. */
const fresh = (tool: SirilTool): Params => ({ ...defaultParams(tool), ...NEEDED[tool.id] });

test("every Siril tool is a well-formed definition, filed under its command", () => {
  assert.ok(TOOLS.length >= 40);
  for (const tool of TOOLS) {
    assert.deepEqual(isSirilTool.getErrors(tool, tool.id), []);
    assert.ok(isToolDefinition(tool), tool.id);
    assert.equal(tool.id, `tool_siril_${tool.command}`);
    assert.equal(tool.version, 1);
    assert.ok(tool.categories.length > 0, tool.id);
    for (const category of tool.categories) assert.ok(CATEGORIES.includes(category), `${tool.id}: ${category}`);
    // (the defaults are settings a step can hold)
    assert.deepEqual(paramsValidator(tool).getErrors(defaultParams(tool), tool.id), []);
  }
  const ids = TOOLS.map((tool) => tool.id);
  const commands = TOOLS.map((tool) => tool.command);
  const names = TOOLS.map((tool) => tool.name);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(commands).size, commands.length);
  assert.equal(new Set(names).size, names.length);
});

test("a tool with a mask port has it last and has Invert mask, and no other tool has either", () => {
  for (const tool of TOOLS) {
    const fields: Readonly<Record<string, unknown>> = tool.fields;
    if (!hasMaskPort(tool)) {
      assert.ok(!Object.hasOwn(fields, INVERT_MASK), tool.id);
      continue;
    }
    assert.equal(tool.inputs.at(-1)?.id, MASK_PORT, tool.id);
    assert.equal(tool.inputs.at(-1)?.optional, true, tool.id);
    assert.deepEqual(fields[INVERT_MASK], INVERT_MASK_FIELD, tool.id);
    assert.equal(Object.keys(fields).at(-1), INVERT_MASK, tool.id);
    // what a mask is laid over is the image the step is run on
    assert.equal(tool.inputs[0]?.id, "in_image", tool.id);
  }
  const masked = (id: string): boolean => TOOLS.some((tool) => tool.id === id && hasMaskPort(tool));
  // not geometry, not what takes channels apart or puts them together, not plate solving
  for (const tool of [CROP, ROTATE, MIRROR, RESAMPLE, BINXY, RGBCOMP, LRGB, SPLIT, SPLIT_CFA, MERGE_CFA, PLATESOLVE, STARNET]) {
    assert.equal(masked(tool.id), false, tool.id);
  }
  for (const tool of [GHT, MTF, ASINH, RMGREEN, DENOISE, RL, WAVELET, UNSHARP]) assert.equal(masked(tool.id), true, tool.id);
});

test("the image a tool works on takes a set, and at most that one input does", () => {
  for (const tool of TOOLS) {
    const image = tool.inputs.find((input) => input.id === "in_image");
    if (image) assert.equal(image.mappable, true, tool.id);
    assert.ok(tool.inputs.filter((input) => input.mappable === true).length <= 1, tool.id);
  }
});

test("the layouts name only tools, settings, values and ports there are", () => {
  for (const [command, layout] of Object.entries(PROCESS_LAYOUTS)) {
    const tool = TOOLS.find((candidate) => candidate.command === command);
    assert.ok(tool, `a layout for ${command}, which is no tool`);
    const ports = [...tool.inputs, ...tool.outputs].map((port) => port.id);
    assert.deepEqual(layoutProblems(layout, tool.fields, true, ports), [], command);
    // every setting has its place, and "Invert mask" is none of the layout's business
    const placed = [...layout.essential, ...Object.values(layout.groups).flat()];
    assert.ok(!placed.includes(INVERT_MASK), command);
    for (const id of Object.keys(tool.fields)) if (id !== INVERT_MASK) assert.ok(placed.includes(id), `${command}: ${id} is in no place`);
  }
  for (const [command, controls] of Object.entries(PROCESS_CONTROLS)) {
    const tool = TOOLS.find((candidate) => candidate.command === command);
    assert.ok(tool, `controls for ${command}, which is no tool`);
    assert.ok(!Object.hasOwn(PROCESS_LAYOUTS, command), `${command} has a layout and controls of its own`);
    assert.deepEqual(controlProblems(controls, tool.fields, true), [], command);
  }
  // a tool with more settings than a step shows at once has a layout
  for (const tool of TOOLS) {
    const count = Object.keys(tool.fields).filter((id) => id !== INVERT_MASK).length;
    if (count > 8) assert.ok(Object.hasOwn(PROCESS_LAYOUTS, tool.command), `${tool.id} has ${count} settings and no layout`);
  }
});

test("a setting that applies only with another one's value is shown only then", () => {
  const shown = (tool: SirilTool, params: Params, connected?: ReadonlySet<string>): string[] =>
    layoutOf(tool, { ...defaultParams(tool), ...params }, connected).visible.map((entry) => entry.id);
  assert.ok(shown(SUBSKY, { model: "rbf" }).includes("smoothing"));
  assert.ok(!shown(SUBSKY, { model: "rbf" }).includes("degree"));
  assert.ok(shown(SUBSKY, { model: "polynomial" }).includes("degree"));
  assert.ok(!shown(SUBSKY, { model: "polynomial" }).includes("smoothing"));
  assert.ok(!shown(DENOISE, { method: "standard" }).includes("sosIterations"));
  assert.ok(shown(DENOISE, { method: "sos" }).includes("sosRho"));
  // the numbers of a PSF only for one made from numbers, and none of it with a PSF on the port
  const none = new Set<string>();
  assert.ok(!shown(RL, { psf: "stars" }, none).includes("fwhm"));
  assert.deepEqual(
    shown(RL, { psf: "manual", profile: "moffat" }, none).filter((id) => ["fwhm", "angle", "ratio", "beta", "aperture"].includes(id)),
    ["fwhm", "angle", "ratio", "beta"],
  );
  assert.ok(shown(RL, { psf: "manual", profile: "airy" }, none).includes("aperture"));
  assert.ok(!shown(RL, { psf: "manual", profile: "airy" }, new Set(["in_psf"])).includes("aperture"));
  assert.ok(!shown(RL, { method: "wiener" }, none).includes("iterations"));
  assert.deepEqual(
    shown(WAVELET, { layers: 3 }).filter((id) => id.startsWith("layer")),
    ["layers", "layer1", "layer2", "layer3"],
  );
  assert.ok(!shown(GHT, { stretch: "linstretch" }).includes("strength"));
  assert.ok(shown(GHT, { stretch: "linstretch" }).includes("blackPoint"));
  assert.ok(shown(GHT, { colourModel: "even" }).includes("clipMode"));
  assert.ok(!shown(GHT, {}).includes("clipMode"));
  assert.ok(!shown(ROTATE, { interpolation: "nearest" }).includes("clamping"));
  assert.ok(shown(PLATESOLVE, { localAstrometryNet: true }).includes("blindPosition"));
  assert.ok(!shown(PLATESOLVE, { localAstrometryNet: true }).includes("catalogue"));
});

test("every tool gives a script at its defaults: lines Siril can read, and files for the ports the tool has", () => {
  for (const tool of TOOLS) {
    // (with a line from every output: a star removal makes its stars images only for one)
    const at: ScriptContext = { ...context(COLOUR, ...everyPort(tool)), read: new Set(tool.outputs.map((output) => output.id)) };
    const script: SirilScript = sirilScript(tool, fresh(tool), at);
    for (const line of script.lines) {
      assert.equal(typeof line, "string", tool.id);
      assert.ok(line.trim() === line && line !== "" && !/[\r\n]/.test(line), `${tool.id}: ${JSON.stringify(line)}`);
      assert.ok(!/\d[eE][+-]?\d/.test(line), `${tool.id} writes a number with an exponent: ${line}`);
      assert.ok(!/NaN|undefined|Infinity|\[object/.test(line), `${tool.id}: ${line}`);
    }
    const outputs: readonly string[] = tool.outputs.map((output) => output.id);
    for (const extra of script.extras ?? []) {
      assert.ok(outputs.includes(extra.port), `${tool.id}: ${extra.port} is no output of it`);
      assert.ok(extra.port !== "out_image" && extra.file.endsWith(".fit"), tool.id);
    }
    if (script.result !== undefined) assert.ok(script.result.endsWith(".fit") && outputs.includes("out_image"), tool.id);
    // every output is given: out_image by what is loaded at the end (or the result named), the others by a file each
    const given = new Set([...(script.extras ?? []).map((extra) => extra.port), "out_image", ...(script.stars ? ["out_stars"] : [])]);
    for (const output of outputs) assert.ok(given.has(output), `${tool.id}: nothing for ${output}`);
    // nothing is loaded first exactly where there is no image to load, or the commands name the image as a file
    // of its own (Pixel math's I1)
    const named = script.staged?.some((entry) => entry.port === "in_image") === true;
    assert.equal(script.load === false, named || !tool.inputs.some((input) => input.id === "in_image"), tool.id);
    // settings a step does not hold count at their defaults
    assert.deepEqual(sirilScript(tool, { ...NEEDED[tool.id] }, at), script, tool.id);
  }
});

test("the script of every tool at its defaults", () => {
  const at = (tool: SirilTool): readonly string[] => sirilScript(tool, fresh(tool), context(COLOUR, ...everyPort(tool))).lines;
  // nothing to do: a stretch strength of 0, an untouched table, no margin, no angle, a factor of 1, every layer at 1
  for (const tool of [GHT, MTF, CROP, ROTATE, RESAMPLE, WAVELET]) assert.deepEqual(at(tool), [], tool.id);
  assert.deepEqual(at(AUTOSTRETCH), ["autostretch -linked -2.8 0.25"]);
  assert.deepEqual(at(AUTOGHS), [`autoghs -linked 0 ${sirilNumber(Math.expm1(5))} -b=13 -hp=0.7 -lp=0 -clipmode=rgbblend`]);
  assert.deepEqual(at(ASINH), ["asinh 1 0"]);
  assert.deepEqual(at(SUBSKY), ["subsky -rbf -samples=20 -tolerance=1 -smooth=0.5"]);
  assert.deepEqual(at(PCC), ["pcc -bgtol=2.8,2"]);
  assert.deepEqual(at(SPCC), [
    "set photometry.is_mono=true",
    'spcc "-monosensor=Sony IMX411/455/461/533/571" "-rfilter=Optolong Red" "-gfilter=Optolong Green" "-bfilter=Optolong Blue" "-whiteref=Average Spiral Galaxy" -bgtol=2.8,2',
  ]);
  assert.deepEqual(at(RMGREEN), ["rmgreen 0"]);
  assert.deepEqual(at(SATU), ["satu 0.25 1 6"]);
  assert.deepEqual(at(LINEAR_MATCH), ["linear_match in_reference 0 0.92"]);
  assert.deepEqual(at(UNPURPLE), ["unpurple -blue=0.14 -thresh=0.1"]);
  assert.deepEqual(at(NEG), ["neg"]);
  assert.deepEqual(at(CCM), ["ccm 1 0 0 0 1 0 0 0 1 1"]);
  assert.deepEqual(at(RGBCOMP), ["rgbcomp in_r in_g in_b -out=result"]);
  assert.deepEqual(at(LRGB), ["rgbcomp -lum=in_l in_rgb -out=result"]);
  assert.deepEqual(at(SPLIT), ["split channel_r channel_g channel_b"]);
  assert.deepEqual(at(EXTRACT_HA), ["extract_Ha"]);
  assert.deepEqual(at(EXTRACT_HAOIII), ["extract_HaOIII -resample=ha"]);
  assert.deepEqual(at(EXTRACT_GREEN), ["extract_Green"]);
  assert.deepEqual(at(SPLIT_CFA), ["split_cfa"]);
  assert.deepEqual(at(MERGE_CFA), ["merge_cfa in_cfa0 in_cfa1 in_cfa2 in_cfa3 RGGB"]);
  assert.deepEqual(at(DENOISE), ["denoise -mod=1"]);
  assert.deepEqual(at(FMEDIAN), ["fmedian 3 1"]);
  assert.deepEqual(at(EPF), ["epf -guided -d=5 -si=5.1 -mod=1 -guideimage=in_guide"]);
  assert.deepEqual(at(GAUSS), ["gauss 2"]);
  assert.deepEqual(at(RL), ["makepsf load in_psf", "rl -alpha=3000 -iters=10 -gdstep=0.0005 -tv"]);
  assert.deepEqual(at(UNSHARP), ["unsharp 2 0.5"]);
  assert.deepEqual(at(CLAHE), ["clahe 2 8"]);
  assert.deepEqual(at(STARNET), ["pyscript StarNet.py --linear --stride=512 --no-upsample --protect-highlights --masks="]);
  assert.deepEqual(at(SYNTHSTAR), ["synthstar"]);
  assert.deepEqual(at(UNCLIPSTARS), ["unclipstars"]);
  assert.deepEqual(at(MIRROR), ["mirrory"]);
  assert.deepEqual(at(BINXY), ["binxy 2"]);
  assert.deepEqual(at(FIND_COSME), ["find_cosme 3 3"]);
  assert.deepEqual(at(FIXBANDING), ["fixbanding 1 1"]);
  assert.deepEqual(at(PLATESOLVE), ["platesolve -noflip"]);
});

test("the files of the outputs are those Siril was seen to write", () => {
  const script = (tool: SirilTool): SirilScript => sirilScript(tool, defaultParams(tool), context(COLOUR, ...everyPort(tool)));
  // (StarNet.py's stars images, named after the image loaded, are made only for a line from their port)
  assert.deepEqual(script(STARNET).extras, []);
  assert.equal(script(STARNET).result, undefined);
  const read = (...ports: string[]): SirilScript =>
    sirilScript(STARNET, defaultParams(STARNET), { ...context(COLOUR), read: new Set(ports) });
  assert.deepEqual(read("out_stars", "out_stars_screen", "out_image").extras, [
    { port: "out_stars", file: "subtract_mask_image.fit", required: true },
    { port: "out_stars_screen", file: "descreen_mask_image.fit", required: true },
  ]);
  assert.deepEqual(read("out_stars_screen").extras, [{ port: "out_stars_screen", file: "descreen_mask_image.fit", required: true }]);
  assert.deepEqual(script(SPLIT).extras, [
    { port: "out_r", file: "channel_r.fit" },
    { port: "out_g", file: "channel_g.fit" },
    { port: "out_b", file: "channel_b.fit" },
  ]);
  assert.equal(script(EXTRACT_HA).result, "Ha_image.fit");
  assert.equal(script(EXTRACT_GREEN).result, "Green_image.fit");
  assert.deepEqual(script(EXTRACT_HAOIII).extras, [
    { port: "out_ha", file: "Ha_image.fit" },
    { port: "out_oiii", file: "OIII_image.fit" },
  ]);
  assert.deepEqual(
    script(SPLIT_CFA).extras?.map((extra) => `${extra.port}=${extra.file}`),
    ["out_cfa0=CFA0_image.fit", "out_cfa1=CFA1_image.fit", "out_cfa2=CFA2_image.fit", "out_cfa3=CFA3_image.fit"],
  );
  assert.deepEqual(script(RGBCOMP), { lines: ["rgbcomp in_r in_g in_b -out=result"], load: false, result: "result.fit" });
  assert.deepEqual(script(MERGE_CFA), { lines: ["merge_cfa in_cfa0 in_cfa1 in_cfa2 in_cfa3 RGGB"], load: false });
});

test("a number is written with the decimals it has, and never with an exponent", () => {
  assert.equal(sirilNumber(0), "0");
  assert.equal(sirilNumber(-0), "0");
  assert.equal(sirilNumber(1), "1");
  assert.equal(sirilNumber(0.1 + 0.2), "0.3");
  assert.equal(sirilNumber(0.000000187), "0.000000187");
  assert.equal(sirilNumber(1e-7), "0.0000001");
  assert.equal(sirilNumber(-2.8), "-2.8");
  assert.equal(sirilNumber(22026.465794806718), "22026.465794806718");
  assert.equal(sirilNumber(1e-13), "0");
  assert.throws(() => sirilNumber(Number.NaN));
  assert.throws(() => sirilNumber(Number.POSITIVE_INFINITY));
});

// ---- Stretch ----

test("the generalised hyperbolic stretch: each setting one of Siril's arguments", () => {
  const curve = { strength: 2.5, intensity: 3, symmetryPoint: 0.2, shadowsLinearTo: 0.05, highlightsLinearFrom: 0.8 };
  assert.deepEqual(lines(GHT, curve), ["ght -D=2.5 -B=3 -LP=0.05 -SP=0.2 -HP=0.8 -independent"]);
  assert.deepEqual(lines(GHT, { ...curve, inverse: true }), ["invght -D=2.5 -B=3 -LP=0.05 -SP=0.2 -HP=0.8 -independent"]);
  // a greyscale image goes through the curve as it is, whatever the colour model and the channels
  assert.deepEqual(lines(GHT, { ...curve, colourModel: "sat", channels: "RG" }, context(MONO)), [
    "ght -D=2.5 -B=3 -LP=0.05 -SP=0.2 -HP=0.8",
  ]);
  const colour = (more: Params): string => (lines(GHT, { strength: 1, ...more })[0] ?? "").replace("ght -D=1 -B=0 -LP=0 -SP=0 -HP=1 ", "");
  assert.equal(colour({}), "-independent");
  assert.equal(colour({ channels: "R" }), "-independent R");
  assert.equal(colour({ channels: "GB" }), "-independent GB");
  assert.equal(colour({ colourModel: "sat" }), "-sat");
  // (the saturation is the whole pixel's: Siril refuses -sat with some of the channels)
  assert.equal(colour({ colourModel: "sat", channels: "RB" }), "-sat");
  assert.equal(colour({ colourModel: "even" }), "-clipmode=rgbblend -even");
  assert.equal(colour({ colourModel: "human", clipMode: "clip" }), "-clipmode=clip -human");
  assert.equal(colour({ colourModel: "even", clipMode: "rescale", channels: "RB" }), "-clipmode=rescale -even RB");
  assert.equal(colour({ colourModel: "even", clipMode: "globalrescale" }), "-clipmode=globalrescale -even");
  // (a luminance of some of the channels only Siril weighs evenly, saying so: the step says -even itself)
  assert.equal(colour({ colourModel: "human", channels: "RG" }), "-clipmode=rgbblend -even RG");
  // modasinh has no intensity
  assert.deepEqual(lines(GHT, { stretch: "modasinh", strength: 3, symmetryPoint: 0.1, highlightsLinearFrom: 0.9, intensity: 4 }), [
    "modasinh -D=3 -LP=0 -SP=0.1 -HP=0.9 -independent",
  ]);
  assert.deepEqual(lines(GHT, { stretch: "modasinh", strength: 3, inverse: true }, context(MONO)), ["invmodasinh -D=3 -LP=0 -SP=0 -HP=1"]);
  // (the ranges of Siril's arguments are those of the settings: a value outside one is not a setting the step can hold)
  assert.equal(GHT.fields.strength.max, 10);
  assert.equal(GHT.fields.intensity.min, 0);
  assert.equal(GHT.fields.intensity.max, 15);
});

test("linstretch: the black point, of the channels chosen or of the saturation", () => {
  const linear = (params: Params, at?: ScriptContext): readonly string[] => lines(GHT, { stretch: "linstretch", ...params }, at);
  assert.deepEqual(linear({}), []);
  assert.deepEqual(linear({ blackPoint: 0.2 }), ["linstretch -BP=0.2"]);
  assert.deepEqual(linear({ blackPoint: 0.2, channels: "B" }), ["linstretch -BP=0.2 B"]);
  assert.deepEqual(linear({ blackPoint: 0.2, channels: "RG" }), ["linstretch -BP=0.2 RG"]);
  assert.deepEqual(linear({ blackPoint: 0.2, colourModel: "sat", channels: "RG" }), ["linstretch -BP=0.2 -sat"]);
  // (Siril refuses -human and -even for linstretch: it stretches each channel then)
  assert.deepEqual(linear({ blackPoint: 0.2, colourModel: "human" }), ["linstretch -BP=0.2"]);
  // (no inverse: the switch is not shown for it, and means nothing)
  assert.deepEqual(linear({ blackPoint: 0.2, inverse: true }), ["linstretch -BP=0.2"]);
  assert.deepEqual(linear({ blackPoint: 0.2, channels: "R" }, context(MONO)), ["linstretch -BP=0.2"]);
  assert.throws(() => linear({ blackPoint: 1 }), /leaves nothing/);
});

test("the automatic settings of the stretch are found from the statistics of the image", () => {
  const sky = { median: 0.002, mad: 0.0003, minimum: 0, maximum: 1, mean: 0.003 };
  const measured: ScriptContext = { connected: new Set(), image: MONO, statistics: [sky] };
  const black = { stretch: "linstretch", autoBlackPoint: true, blackPointSigma: -2.8 };
  assert.equal(needsStatistics(GHT, black), true);
  assert.equal(needsStatistics(GHT, { ...black, autoBlackPoint: false }), false);
  assert.equal(needsStatistics(GHT, { autoStretch: true }), true);
  assert.equal(needsStatistics(GHT, { stretch: "linstretch", autoStretch: true }), false);
  assert.equal(needsStatistics(MTF, { autoStretch: true }), false);
  // the black point 2.8 standard deviations (MAD × 1.4826) under the sky
  assert.deepEqual(lines(GHT, black, measured), [`linstretch -BP=${sirilNumber(Number((0.002 - 2.8 * 0.0003 * 1.4826).toFixed(6)))}`]);
  // the symmetry point at the sky, and the strength that takes it to the target
  const [line = ""] = lines(GHT, { autoStretch: true, targetBackground: 0.25, intensity: 5 }, measured);
  const found = /^ght -D=([0-9.]+) -B=5 -LP=0 -SP=0\.002 -HP=1$/.exec(line);
  assert.ok(found, line);
  const reached = ghsTransfer({ ...DEFAULT_GHS, strength: Number(found[1]), intensity: 5, symmetryPoint: 0.002 })(0.002);
  assert.ok(Math.abs(reached - 0.25) < 0.001, `${reached}`);
  // the sky of the channels stretched
  const colourSky: ScriptContext = {
    connected: new Set(),
    image: COLOUR,
    statistics: [{ ...sky, median: 0.01 }, sky, { ...sky, median: 0.004 }],
  };
  assert.match(lines(GHT, { autoStretch: true, channels: "RB" }, colourSky)[0] ?? "", / -SP=0\.007 -HP=1 -independent RB$/);
  // without the statistics: a remark for display, an error for an image that is to be stretched
  assert.match(lines(GHT, black, DISPLAY)[0] ?? "", /^# .*black point is found from the image/);
  assert.match(lines(GHT, { autoStretch: true }, DISPLAY)[0] ?? "", /^# .*found from the image/);
  assert.throws(() => lines(GHT, black, context(MONO)), /statistics/);
  // what cannot be found, said as ghs.ts says it
  assert.throws(
    () => lines(GHT, { autoStretch: true, colourModel: "sat" }, { ...measured, image: COLOUR }),
    /saturation is not one of them/,
  );
  // a sky too dark for one stretch
  const dark: ScriptContext = { connected: new Set(), image: MONO, statistics: [{ ...sky, median: 1e-9, mad: 1e-10 }] };
  const darkScript = sirilScript(GHT, { ...defaultParams(GHT), autoStretch: true, targetBackground: 0.9 }, dark);
  assert.match(darkScript.lines[0] ?? "", /^ght -D=10 /);
  assert.match(darkScript.message ?? "", /strength 10: the largest there is, and the sky still short of 0\.9/);
});

test("the histogram transformation: one mtf of the channels chosen, as Siril 1.4.4 takes it", () => {
  assert.deepEqual(lines(MTF, { low: 0.1, mid: 0.3, high: 0.8 }), ["mtf 0.1 0.3 0.8"]);
  assert.deepEqual(lines(MTF, { mid: 0.25, channels: "GB" }), ["mtf 0 0.25 1 GB"]);
  // nothing to do: every number at its default
  assert.deepEqual(lines(MTF, { channels: "R" }), []);
  // of a greyscale image Siril stretches its one channel only where R is among the channels
  assert.deepEqual(lines(MTF, { mid: 0.25, channels: "RB" }, context(MONO)), ["mtf 0 0.25 1 RB"]);
  assert.deepEqual(lines(MTF, { mid: 0.25, channels: "G" }, context(MONO)), []);
  // what Siril refuses: a balance of 0 or 1, and a black point above the white point, which leaves nothing
  assert.throws(() => lines(MTF, { mid: 0 }), /midtones balance is above 0 and below 1/);
  assert.throws(() => lines(MTF, { mid: 1 }), /midtones balance is above 0 and below 1/);
  assert.throws(() => lines(MTF, { low: 0.6, high: 0.4 }), /shadows are above the highlights/);
  // a hard threshold is Siril's to make
  assert.deepEqual(lines(MTF, { low: 0.5, high: 0.5 }), ["mtf 0.5 0.5 0.5"]);
});

test("the other stretches", () => {
  assert.deepEqual(lines(AUTOSTRETCH, { linked: false, shadowsClip: -1.5, targetBackground: 0.2 }), ["autostretch -1.5 0.2"]);
  assert.deepEqual(lines(ASINH, { stretch: 100, blackPoint: 0.001, human: true }), ["asinh -human 100 0.001"]);
  // Siril's own argument is D; the setting is ln(D + 1)
  assert.deepEqual(lines(AUTOGHS, { stretchFactor: Math.log(4), shadowsClip: -1, linked: false, clipMode: "clip" }), [
    "autoghs -1 3 -b=13 -hp=0.7 -lp=0 -clipmode=clip",
  ]);
});

// ---- Background and colour ----

test("background extraction: a polynomial of a degree, or radial basis functions with their smoothing", () => {
  assert.deepEqual(lines(SUBSKY, { model: "polynomial", degree: 3, dither: true, samples: 25, tolerance: 1.5 }), [
    "subsky 3 -dither -samples=25 -tolerance=1.5",
  ]);
  assert.deepEqual(lines(SUBSKY, { smoothing: 0.25 }), ["subsky -rbf -samples=20 -tolerance=1 -smooth=0.25"]);
});

test("the colour calibrations", () => {
  // the tolerances of the background reference, both as so many sigma: Siril takes the lower one without its sign
  assert.deepEqual(lines(PCC, { catalogue: "gaia", limitMagnitude: "+1", backgroundToleranceLow: 2, backgroundToleranceHigh: 3 }), [
    "pcc -limitmag=+1 -catalog=gaia -bgtol=2,3",
  ]);
  assert.throws(() => lines(PCC, { limitMagnitude: "bright" }), /limit magnitude/);
  assert.throws(() => lines(PCC, {}, context(MONO)), /colour image/);
});

test("calibration by spectra: Siril is told which kind of camera, then given the names as it has them, quoted whole", () => {
  const spcc = (params: Params): readonly string[] => lines(SPCC, { ...FILTERS, whiteReference: "", ...params });
  assert.deepEqual(spcc({ redFilter: "Astrodon Red (E series)", whiteReference: "Galaxy, spiral, Sb" }), [
    "set photometry.is_mono=true",
    'spcc "-monosensor=Sony IMX411/455/461/533/571" "-rfilter=Astrodon Red (E series)" "-gfilter=Optolong Green" "-bfilter=Optolong Blue" "-whiteref=Galaxy, spiral, Sb" -bgtol=2.8,2',
  ]);
  // a colour camera; the low-pass filter of a DSLR counts only once Siril is told there is one
  assert.deepEqual(spcc({ sensorType: "osc", oscSensor: "Sony IMX571" }), [
    "set photometry.is_mono=false",
    "set photometry.is_dslr=false",
    'spcc "-oscsensor=Sony IMX571" "-oscfilter=No filter" -bgtol=2.8,2',
  ]);
  assert.deepEqual(spcc({ sensorType: "osc", oscSensor: "Nikon D90", oscFilter: "", oscLowPassFilter: "Nikon D90 LPF" }), [
    "set photometry.is_mono=false",
    "set photometry.is_dslr=true",
    'spcc "-oscsensor=Nikon D90" "-osclpf=Nikon D90 LPF" -bgtol=2.8,2',
  ]);
  // narrowband filters are said by their wavelengths, and none is named
  assert.deepEqual(
    spcc({ narrowband: true, redFilter: "", greenFilter: "", blueFilter: "", limitMagnitude: "14", catalogue: "localgaia" }),
    [
      "set photometry.is_mono=true",
      'spcc -limitmag=14 -catalog=localgaia "-monosensor=Sony IMX411/455/461/533/571" -narrowband -rwl=656.28 -rbw=6 -gwl=500.7 -gbw=6 -bwl=500.7 -bbw=6 -bgtol=2.8,2',
    ],
  );
  assert.deepEqual(
    spcc({ atmosphericCorrection: true, observerHeight: 1400, pressure: 850 })[1]?.replace(/^.*-bgtol/, "-bgtol"),
    "-bgtol=2.8,2 -atmos -obsheight=1400 -pressure=850",
  );
  // what Siril would pass over without a word
  assert.throws(() => lines(SPCC), /needs the red filter, named as Siril lists it/);
  assert.throws(() => spcc({ monoSensor: " " }), /needs the sensor/);
  assert.throws(() => spcc({ sensorType: "osc" }), /needs the sensor/);
  assert.throws(() => spcc({ whiteReference: 'a "quoted" name' }), /quotation mark/);
  assert.throws(() => lines(SPCC, FILTERS, context(MONO)), /colour image/);
});

test("remove green noise: the amount of a mask type is always said, and that of a neutral type is a blend by the worker", () => {
  assert.deepEqual(lines(RMGREEN, { type: "maximumNeutral", preserveLightness: false }), ["rmgreen -nopreserve 1"]);
  assert.deepEqual(lines(RMGREEN, { type: "averageNeutral", amount: 0.4 }), ["rmgreen 0"]);
  const script = (params: Params): SirilScript => sirilScript(RMGREEN, { ...defaultParams(RMGREEN), ...params }, context());
  assert.equal(script({ type: "averageNeutral", amount: 0.4 }).weight, 0.4);
  assert.equal(script({ type: "maximumNeutral", amount: 0.75 }).weight, 0.75);
  assert.equal(script({ type: "averageNeutral", amount: 1 }).weight, undefined);
  assert.deepEqual(script({ type: "averageNeutral", amount: 0 }), { lines: [] });
  assert.equal(script({ type: "maximumMask", amount: 0.4 }).weight, undefined);
  assert.deepEqual(lines(RMGREEN, { type: "maximumMask", amount: 0.4 }), ["rmgreen 2 0.4"]);
  assert.deepEqual(lines(RMGREEN, { type: "additiveMask", amount: 1 }), ["rmgreen 3 1"]);
  assert.deepEqual(lines(RMGREEN, { type: "additiveMask", amount: 0 }), []);
  assert.throws(() => lines(RMGREEN, {}, context(MONO)), /colour image/);
});

test("the other colour tools", () => {
  assert.deepEqual(lines(SATU, { amount: -0.5, backgroundFactor: 0, hueRange: "yellowToCyan" }), ["satu -0.5 0 2"]);
  assert.deepEqual(lines(SATU, { amount: 0 }), []);
  assert.deepEqual(lines(UNPURPLE, { starMask: true, blue: 0.2, threshold: 0.5 }), ["unpurple -starmask -blue=0.2 -thresh=0.5"]);
  assert.deepEqual(lines(CCM, { m01: 0.1, m00: 0.9, gamma: 2.2 }), ["ccm 0.9 0.1 0 0 1 0 0 0 1 2.2"]);
  assert.deepEqual(lines(LINEAR_MATCH, { low: 0.01, high: 0.5 }, context(COLOUR, "in_reference")), ["linear_match in_reference 0.01 0.5"]);
  assert.throws(() => lines(LINEAR_MATCH), /Reference/);
  assert.throws(() => lines(LINEAR_MATCH, { low: 0.6, high: 0.5 }, context(COLOUR, "in_reference")), /above the lower/);
  for (const tool of [SATU, UNPURPLE, CCM, SPLIT]) assert.throws(() => lines(tool, {}, context(MONO)), /colour image/, tool.id);
});

// ---- Channels ----

test("a combination: the images as they arrive, or weighted copies of them", () => {
  const all = context(undefined, "in_r", "in_g", "in_b");
  assert.deepEqual(sirilScript(RGBCOMP, { kR: 1, kG: 0.5, kB: 2 }, all), {
    lines: [
      "load in_g",
      "fmul 0.5",
      "save weighted_g",
      "load in_b",
      "fmul 2",
      "limit -clip",
      "save weighted_b",
      "rgbcomp in_r weighted_g weighted_b -out=result",
    ],
    load: false,
    result: "result.fit",
  });
  // a weight of 0 is the image less itself: Siril's fmul takes no 0
  assert.deepEqual(sirilScript(RGBCOMP, { kG: 0 }, all).lines, [
    "load in_g",
    "isub in_g",
    "save weighted_g",
    "rgbcomp in_r weighted_g in_b -out=result",
  ]);
  // a channel nothing arrives on is black: the first image that does arrive, less itself
  assert.deepEqual(sirilScript(RGBCOMP, { kB: 0.5 }, context(undefined, "in_r", "in_b")).lines, [
    "load in_r",
    "isub in_r",
    "save black",
    "load in_b",
    "fmul 0.5",
    "save weighted_b",
    "rgbcomp in_r black weighted_b -out=result",
  ]);
  assert.deepEqual(sirilScript(RGBCOMP, {}, context(undefined, "in_g")).lines, [
    "load in_g",
    "isub in_g",
    "save black",
    "rgbcomp black in_g black -out=result",
  ]);
  assert.throws(() => sirilScript(RGBCOMP, {}, context(undefined)), /Nothing arrives on R, G or B/);
  // with a luminance: on a colour image, or on three channels
  assert.deepEqual(sirilScript(LRGB, { kL: 0.8, kR: 3 }, context(undefined, "in_l", "in_rgb")).lines, [
    "load in_l",
    "fmul 0.8",
    "save weighted_l",
    "rgbcomp -lum=weighted_l in_rgb -out=result",
  ]);
  assert.deepEqual(sirilScript(LRGB, { kG: 0.9 }, context(undefined, "in_l", "in_r", "in_g", "in_b")).lines, [
    "load in_g",
    "fmul 0.9",
    "save weighted_g",
    "rgbcomp -lum=in_l in_r weighted_g in_b -out=result",
  ]);
  assert.throws(() => sirilScript(LRGB, {}, context(undefined, "in_rgb")), /Nothing arrives on L/);
  // (of R, G and B those that arrive, the others black)
  assert.deepEqual(sirilScript(LRGB, {}, context(undefined, "in_l", "in_r")).lines, [
    "load in_r",
    "isub in_r",
    "save black",
    "rgbcomp -lum=in_l in_r black black -out=result",
  ]);
  assert.throws(() => sirilScript(LRGB, {}, context(undefined, "in_l")), /needs its colour/);
  assert.throws(() => sirilScript(LRGB, {}, context(undefined, "in_l", "in_rgb", "in_g")), /not from both/);
  assert.throws(() => sirilScript(MERGE_CFA, {}, context(undefined, "in_cfa0", "in_cfa1", "in_cfa3")), /CFA 2/);
  assert.deepEqual(sirilScript(MERGE_CFA, { bayerPattern: "GBRG" }, context(undefined, "in_cfa0", "in_cfa1", "in_cfa2", "in_cfa3")).lines, [
    "merge_cfa in_cfa0 in_cfa1 in_cfa2 in_cfa3 GBRG",
  ]);
});

test("taking channels apart", () => {
  assert.deepEqual(lines(SPLIT, { space: "hsl" }), ["split channel_r channel_g channel_b -hsl"]);
  assert.deepEqual(lines(SPLIT, { space: "lab" }), ["split channel_r channel_g channel_b -lab"]);
  assert.deepEqual(lines(EXTRACT_HA, { upscale: true }, context(MONO)), ["extract_Ha -upscale"]);
  assert.deepEqual(lines(EXTRACT_HAOIII, { resample: "none" }, context(MONO)), ["extract_HaOIII"]);
  assert.deepEqual(lines(EXTRACT_HAOIII, { resample: "oiii" }, context(MONO)), ["extract_HaOIII -resample=oiii"]);
});

// ---- Noise reduction and sharpening ----

test("noise reduction", () => {
  assert.deepEqual(
    lines(DENOISE, { modulation: 0.8, method: "sos", sosIterations: 2, sosRho: 0.3, independentChannels: true, cosmetic: false }),
    ["denoise -nocosmetic -mod=0.8 -sos=2 -rho=0.3 -indep"],
  );
  assert.deepEqual(lines(DENOISE, { method: "vst" }), ["denoise -mod=1 -vst"]);
  assert.deepEqual(lines(DENOISE, { method: "da3d" }), ["denoise -mod=1 -da3d"]);
  assert.deepEqual(lines(FMEDIAN, { kernelSize: "7", modulation: 0.5 }), ["fmedian 7 0.5"]);
  assert.deepEqual(lines(GAUSS, { sigma: 0.7 }), ["gauss 0.7"]);
  // the sigma is in the image's range; Siril divides its own by 65535 for one channel and by 255 for three
  assert.deepEqual(lines(EPF, { intensitySigma: 0.05, diameter: 9, modulation: 0.5 }, context(MONO)), [
    "epf -guided -d=9 -si=3276.75 -mod=0.5",
  ]);
  assert.deepEqual(lines(EPF, { intensitySigma: 0.05 }, context(COLOUR)), ["epf -guided -d=5 -si=12.75 -mod=1"]);
  assert.deepEqual(lines(EPF, {}, context(MONO, "in_guide")), ["epf -guided -d=5 -si=1310.7 -mod=1 -guideimage=in_guide"]);
  // (Siril refuses an amount of 0, which is the image as it arrived)
  assert.deepEqual(lines(EPF, { modulation: 0 }, context(MONO)), []);
});

test("deconvolution: a PSF first, from the port or as the settings say, then the method", () => {
  const none = context(MONO);
  assert.deepEqual(lines(RL, {}, none), ["makepsf stars", "rl -alpha=3000 -iters=10 -gdstep=0.0005 -tv"]);
  assert.deepEqual(lines(RL, { psf: "manual" }, context(MONO, "in_psf"))[0], "makepsf load in_psf");
  assert.deepEqual(lines(RL, { symmetric: true, psfSize: 15 }, none)[0], "makepsf stars -sym -ks=15");
  assert.deepEqual(lines(RL, { psf: "blind" }, none)[0], "makepsf blind -l0 -lambda=0.001");
  assert.deepEqual(
    lines(RL, { psf: "blind", multiscale: true, lambda: 0.002, psfSize: 21 }, none)[0],
    "makepsf blind -l0 -multiscale -lambda=0.002 -ks=21",
  );
  assert.deepEqual(lines(RL, { psf: "blind", blindMethod: "si", multiscale: true }, none)[0], "makepsf blind -si");
  assert.deepEqual(lines(RL, { psf: "manual", fwhm: 3.5 }, none)[0], "makepsf manual -gaussian -fwhm=3.5 -angle=0 -ratio=1");
  assert.deepEqual(
    lines(RL, { psf: "manual", profile: "moffat", fwhm: 3.5, angle: 10, ratio: 1.2, beta: 4 }, none)[0],
    "makepsf manual -moffat -fwhm=3.5 -angle=10 -ratio=1.2 -beta=4",
  );
  assert.deepEqual(lines(RL, { psf: "manual", profile: "disc", fwhm: 5, psfSize: 9 }, none)[0], "makepsf manual -disc -fwhm=5 -ks=9");
  assert.deepEqual(
    lines(RL, { psf: "manual", profile: "airy", aperture: 120 }, none)[0],
    "makepsf manual -airy -dia=120 -wl=525 -obstruct=0",
  );
  assert.deepEqual(
    lines(
      RL,
      { psf: "manual", profile: "airy", aperture: 120, focalLength: 840, wavelength: 656, pixelSize: 3.76, obstruction: 12 },
      none,
    )[0],
    "makepsf manual -airy -dia=120 -fl=840 -wl=656 -pixelsize=3.76 -obstruct=12",
  );
  assert.throws(() => lines(RL, { psfSize: 16 }, none), /odd/);
  assert.throws(() => lines(RL, { psf: "manual", profile: "airy", pixelSize: 0.5 }, none), /from 1 to 30/);
  assert.deepEqual(
    lines(RL, { iterations: 30, regularisation: "fh", multiplicative: true, stop: 0.001, alpha: 500 }, none)[1],
    "rl -alpha=500 -iters=30 -stop=0.001 -fh -mul",
  );
  assert.deepEqual(lines(RL, { regularisation: "none", stepSize: 0.001 }, none)[1], "rl -alpha=3000 -iters=10 -gdstep=0.001");
  assert.deepEqual(lines(RL, { method: "sb", sbIterations: 2 }, none)[1], "sb -alpha=3000 -iters=2");
  assert.deepEqual(lines(RL, { method: "wiener", alpha: 0.001 }, none)[1], "wiener -alpha=0.001");
});

test("wavelet sharpening: one plane more than there are layers, kept as it is", () => {
  assert.deepEqual(lines(WAVELET, { layers: 4, layer1: 2, layer2: 1.5 }), ["wavelet 5 2", "wrecons 2 1.5 1 1 1"]);
  assert.deepEqual(lines(WAVELET, { layers: 2, layer1: 0.5, layer3: 7, algorithm: "linear" }), ["wavelet 3 1", "wrecons 0.5 1 1"]);
  assert.deepEqual(lines(WAVELET, { layers: 6, layer6: 1.2 }), ["wavelet 7 2", "wrecons 1 1 1 1 1 1.2 1"]);
  // (a layer beyond those in use changes nothing)
  assert.deepEqual(lines(WAVELET, { layers: 2, layer3: 7 }), []);
  assert.deepEqual(lines(UNSHARP, { sigma: 1.5, amount: 0.8 }), ["unsharp 1.5 0.8"]);
  assert.deepEqual(lines(CLAHE, { clipLimit: 3, tileSize: 16 }), ["clahe 3 16"]);
});

test("star removal: StarNet.py with every option said, the stars images asked for those of the ports a line leaves", () => {
  assert.deepEqual(lines(STARNET, { stretch: false, upscale: true, stride: 128, protectHighlights: false }), [
    "pyscript StarNet.py --no-linear --stride=128 --upsample --disable-highlights-protection --masks=",
  ]);
  const read = (...ports: string[]): SirilScript => sirilScript(STARNET, defaultParams(STARNET), { ...context(), read: new Set(ports) });
  assert.deepEqual(read("out_stars").lines, [
    "pyscript StarNet.py --linear --stride=512 --no-upsample --protect-highlights --masks=subtract",
  ]);
  assert.deepEqual(read("out_stars_screen", "out_stars").lines, [
    "pyscript StarNet.py --linear --stride=512 --no-upsample --protect-highlights --masks=subtract,descreen",
  ]);
  // how the worker tells that the script did its work: Siril goes on after one that failed
  assert.deepEqual(read().pyscript, {
    name: "StarNet.py",
    speaker: "StarNet: ",
    done: ["Working: Done", "update_key FILTER"],
    program: "starnet",
  });
  // the script takes an even stride from 2 to 512
  assert.throws(() => lines(STARNET, { stride: 255 }), /StarNet's stride is an even number of pixels from 2 to 512 \(got 255\)/);
});

// ---- Geometry ----

test("crop: a margin below zero cuts that much away, in fractions of the image or in pixels", () => {
  const image = context({ width: 1500, height: 1000, channels: 1 });
  // crop x y width height, from the top left
  assert.deepEqual(lines(CROP, { leftMargin: -0.1, topMargin: -0.2, rightMargin: -0.3, bottomMargin: -0.05 }, image), [
    "crop 150 200 900 750",
  ]);
  assert.deepEqual(lines(CROP, { mode: "AbsolutePixels", leftMargin: -10, topMargin: -20, rightMargin: -30, bottomMargin: -40 }, image), [
    "crop 10 20 1460 940",
  ]);
  // whole pixels, as the editor's picture of the crop has them
  assert.deepEqual(lines(CROP, { leftMargin: -0.3337 }, image), ["crop 501 0 999 1000"]);
  // at least a pixel is kept each way
  assert.deepEqual(lines(CROP, { leftMargin: -0.7, rightMargin: -0.7 }, image), ["crop 1050 0 1 1000"]);
  assert.deepEqual(lines(CROP, { mode: "AbsolutePixels", topMargin: -5000 }, image), ["crop 0 999 1500 1"]);
  // nothing cut away is no command at all (and a margin too small to cut a pixel is nothing)
  assert.deepEqual(lines(CROP, {}, image), []);
  assert.deepEqual(lines(CROP, { leftMargin: -0.0001 }, image), []);
  // pixels cannot be added
  assert.throws(() => lines(CROP, { leftMargin: 0.1 }, image), /cannot add pixels: the left margin/);
  assert.throws(() => lines(CROP, { mode: "AbsolutePixels", bottomMargin: 12 }, image), /bottom margin/);
  // for display, where the size is not known
  assert.match(lines(CROP, { leftMargin: -0.1 }, DISPLAY)[0] ?? "", /^# crop/);
  assert.deepEqual(lines(CROP, {}, DISPLAY), []);
});

test("rotation: radians counter-clockwise become Siril's degrees clockwise, from 0 to 360", () => {
  // the editor's quarter turns
  assert.deepEqual(lines(ROTATE, { angle: -Math.PI / 2 }), ["rotate 90 -nocrop -interp=lanczos4"]);
  assert.deepEqual(lines(ROTATE, { angle: Math.PI / 2 }), ["rotate 270 -nocrop -interp=lanczos4"]);
  assert.deepEqual(lines(ROTATE, { angle: Math.PI }), ["rotatePi"]);
  assert.deepEqual(lines(ROTATE, { angle: -Math.PI }), ["rotatePi"]);
  // Siril refuses an angle of 0 or 360
  assert.deepEqual(lines(ROTATE, { angle: 0 }), []);
  assert.deepEqual(lines(ROTATE, { angle: 2 * Math.PI }), []);
  assert.deepEqual(lines(ROTATE, { angle: (-30 * Math.PI) / 180 }), ["rotate 30 -nocrop -interp=lanczos4"]);
  assert.deepEqual(lines(ROTATE, { angle: (12.5 * Math.PI) / 180, keepSize: true, interpolation: "cubic", clamping: false }), [
    "rotate 347.5 -interp=cubic -noclamp",
  ]);
  // (only the interpolations that overshoot are clamped)
  assert.deepEqual(lines(ROTATE, { angle: -1, interpolation: "area", clamping: false }), [
    `rotate ${sirilNumber(Number((180 / Math.PI).toFixed(6)))} -nocrop -interp=area`,
  ]);
});

test("mirror, resample and binning", () => {
  assert.deepEqual(lines(MIRROR, { axis: "horizontal" }), ["mirrory"]);
  assert.deepEqual(lines(MIRROR, { axis: "vertical" }), ["mirrorx"]);
  assert.deepEqual(lines(MIRROR, { axis: "both" }), ["rotatePi"]);
  assert.deepEqual(lines(RESAMPLE, { xSize: 0.5 }), ["resample 0.5 -interp=lanczos4"]);
  assert.deepEqual(lines(RESAMPLE, { xSize: 2, interpolation: "cubic", clamping: false }), ["resample 2 -interp=cubic -noclamp"]);
  assert.deepEqual(lines(RESAMPLE, { mode: "AbsolutePixels", xSize: 700, ySize: 333 }), ["resample -width=700 -interp=lanczos4"]);
  assert.deepEqual(lines(RESAMPLE, { mode: "AbsolutePixels", absoluteMode: "ForceHeight", xSize: 700, ySize: 333 }), [
    "resample -height=333 -interp=lanczos4",
  ]);
  assert.deepEqual(lines(RESAMPLE, { mode: "AbsolutePixels", absoluteMode: "ForceLongestSide", xSize: 2048, interpolation: "area" }), [
    "resample -maxdim=2048 -interp=area",
  ]);
  // Siril takes a factor above 0.2 and up to 5; beyond, the width the factor comes to
  assert.deepEqual(lines(RESAMPLE, { xSize: 5 }), ["resample 5 -interp=lanczos4"]);
  assert.deepEqual(lines(RESAMPLE, { xSize: 0.2 }), ["resample -width=300 -interp=lanczos4"]);
  assert.deepEqual(lines(RESAMPLE, { xSize: 6 }), ["resample -width=9000 -interp=lanczos4"]);
  assert.deepEqual(lines(RESAMPLE, { xSize: 0.1 }, DISPLAY), ["resample 0.1 -interp=lanczos4"]);
  // and to no fewer than 10 pixels
  assert.throws(() => lines(RESAMPLE, { mode: "AbsolutePixels", xSize: 9 }), /10 pixels or more/);
  assert.throws(() => lines(RESAMPLE, { xSize: 0.001 }), /10 pixels or more/);
  assert.deepEqual(lines(RESAMPLE, { mode: "AbsolutePixels", xSize: 10 }), ["resample -width=10 -interp=lanczos4"]);
  assert.deepEqual(lines(BINXY, { factor: 3, sum: true }), ["binxy 3 -sum"]);
});

// ---- Cosmetic and astrometry ----

test("cosmetic correction and banding", () => {
  assert.deepEqual(lines(FIND_COSME, { coldSigma: 4, hotSigma: 2.5 }), ["find_cosme 4 2.5"]);
  assert.deepEqual(lines(FIND_COSME, { cfa: true }), ["find_cosme_cfa 3 3"]);
  assert.deepEqual(lines(FIXBANDING, { amount: 2, sigma: 1.5, vertical: true }), ["fixbanding 2 1.5 -vertical"]);
});

test("plate solving: the centre first, as Siril takes it, then the options", () => {
  assert.deepEqual(lines(PLATESOLVE, { force: true, centre: "22:47:42, +58:10:07", focalLength: 1827, pixelSize: 3.76 }), [
    "platesolve 22:47:42,+58:10:07 -force -focal=1827 -pixelsize=3.76 -noflip",
  ]);
  assert.deepEqual(lines(PLATESOLVE, { centre: " 341.9259  58.1687 ", noFlip: false }), ["platesolve 341.9259,58.1687"]);
  assert.deepEqual(
    lines(PLATESOLVE, { downscale: true, sipOrder: 3, searchRadius: 0, limitMagnitude: "-1", catalogue: "gaia", noCrop: true }),
    ["platesolve -noflip -downscale -order=3 -radius=0 -limitmag=-1 -catalog=gaia -nocrop"],
  );
  // the local solver has its own options, and none of the catalogue's
  assert.deepEqual(
    lines(PLATESOLVE, { localAstrometryNet: true, blindPosition: true, blindResolution: true, catalogue: "gaia", limitMagnitude: "12" }),
    ["platesolve -noflip -localasnet -blindpos -blindres"],
  );
  assert.deepEqual(lines(PLATESOLVE, { blindPosition: true }), ["platesolve -noflip"]);
  assert.throws(() => lines(PLATESOLVE, { centre: "ngc 7380" }), /right ascension and a declination/);
  assert.throws(() => lines(PLATESOLVE, { centre: "22:47:42" }), /right ascension and a declination/);
  assert.throws(() => lines(PLATESOLVE, { centre: "1 2 3" }), /right ascension and a declination/);
});

test("a setting a step holds wrongly counts at its default, and a tool that is none of these has no script", () => {
  assert.deepEqual(lines(GAUSS, { sigma: "wide" }), ["gauss 2"]);
  assert.deepEqual(lines(GAUSS, { sigma: -3 }), ["gauss 2"]);
  assert.deepEqual(lines(FMEDIAN, { kernelSize: "4" }), ["fmedian 3 1"]);
  assert.throws(() => sirilScript({ ...NEG, id: "tool_siril_nothing", command: "nothing" }, {}, context()), /No Siril commands are known/);
});
