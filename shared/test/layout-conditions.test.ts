// Conditions on what is connected to a step (a calibration's masters, a star remover's stars, a deconvolution's
// PSF), and the settings of the Siril tools that follow another setting's value (tool/layouts.ts), checked
// against the tools' definitions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultParams, type SirilTool } from "../src/tool/definition.ts";
import type { FieldDefinition } from "../src/tool/field.ts";
import { sirilTools, toolById } from "../src/tool/registry.ts";
import {
  arrange,
  connectedPorts,
  describeCondition,
  everything,
  holds,
  isPortCondition,
  layOut,
  layoutOf,
  layoutProblems,
  NOT_APPLICABLE,
  type Condition,
  type ProcessLayout,
} from "../src/tool/layout.ts";
import { PROCESS_LAYOUTS } from "../src/tool/layouts.ts";

const flag = (label: string, fallback = false): FieldDefinition => ({ type: "boolean", label, default: fallback });
// A calibration in small: what applies with a master dark connected, with its switch on, and without one.
const FIELDS: Readonly<Record<string, FieldDefinition>> = {
  calibrateDark: flag("Calibrate dark"),
  optimizeDarks: flag("Optimize darks", true),
  darkOptimizationLow: { type: "number", label: "Dark optimization low", integer: false, default: 3 },
  pedestal: { type: "number", label: "Pedestal", integer: true, default: 0 },
};
const LAYOUT: ProcessLayout = {
  essential: ["calibrateDark", "optimizeDarks", "pedestal"],
  groups: { "Master dark": ["darkOptimizationLow"] },
  when: {
    calibrateDark: { port: "in_dark", connected: true },
    optimizeDarks: { port: "in_dark", connected: true },
    darkOptimizationLow: [
      { port: "in_dark", connected: true },
      { field: "optimizeDarks", is: [true] },
    ],
    pedestal: { port: "in_dark", connected: false },
  },
};
const ids = (fields: readonly { readonly id: string }[]): string[] => fields.map((field) => field.id);

test("a condition on a port holds while a line ends on it, or none does; and whenever nothing is known of the lines", () => {
  const on: Condition = { port: "in_dark", connected: true };
  const off: Condition = { port: "in_dark", connected: false };
  assert.equal(isPortCondition(on), true);
  assert.equal(isPortCondition({ field: "x", is: [1] }), false);
  assert.equal(holds(on, {}, FIELDS, new Set(["in_dark"])), true);
  assert.equal(holds(on, {}, FIELDS, new Set(["in_frames"])), false);
  assert.equal(holds(off, {}, FIELDS, new Set(["in_frames"])), true);
  assert.equal(holds(off, {}, FIELDS, new Set(["in_dark"])), false);
  // a tool described for itself: nothing is hidden for a reason no one can see
  assert.equal(holds(on, {}, FIELDS), true);
  assert.equal(holds(off, {}, FIELDS), true);
});

test("the settings of a master that is not connected are not applicable; with it connected they are shown", () => {
  const arrangement = arrange(FIELDS, LAYOUT);
  // the port conditions are kept, though no setting of that name exists
  assert.deepEqual(
    arrangement.essentials.map((entry) => entry.when),
    [[{ port: "in_dark", connected: true }], [{ port: "in_dark", connected: true }], [{ port: "in_dark", connected: false }]],
  );
  const without = layOut(arrangement, {}, FIELDS, new Set(["in_frames"]));
  assert.deepEqual(ids(without.essentials), ["pedestal"]);
  assert.deepEqual(ids(without.inapplicable), ["calibrateDark", "optimizeDarks", "darkOptimizationLow"]);
  assert.deepEqual(
    everything(without).map((group) => [group.title, ids(group.fields)]),
    [[NOT_APPLICABLE, ["calibrateDark", "optimizeDarks", "darkOptimizationLow"]]],
  );
  const dark = layOut(arrangement, {}, FIELDS, new Set(["in_frames", "in_dark"]));
  assert.deepEqual(ids(dark.essentials), ["calibrateDark", "optimizeDarks"]);
  assert.deepEqual(ids(dark.groups.flatMap((group) => group.fields)), ["darkOptimizationLow"]);
  // and a setting's condition and a port's together
  assert.deepEqual(ids(layOut(arrangement, { optimizeDarks: false }, FIELDS, new Set(["in_dark"])).visible), [
    "calibrateDark",
    "optimizeDarks",
  ]);
  // nothing known of the lines: everything that a setting allows is shown
  assert.deepEqual(ids(layOut(arrangement, {}, FIELDS).visible), ["calibrateDark", "optimizeDarks", "pedestal", "darkOptimizationLow"]);
});

test("a port condition in words, and checked against the tool's ports", () => {
  assert.equal(describeCondition({ port: "in_dark", connected: true }), "in_dark is connected");
  assert.equal(describeCondition({ port: "in_flat", connected: false }), "in_flat is not connected");
  assert.deepEqual(layoutProblems(LAYOUT, FIELDS, true, ["in_frames", "in_dark"]), []);
  assert.deepEqual(layoutProblems(LAYOUT, FIELDS, true, ["in_frames"]), [
    "the condition of `calibrateDark` names the port `in_dark`, which the tool does not have",
    "the condition of `optimizeDarks` names the port `in_dark`, which the tool does not have",
    "the condition of `darkOptimizationLow` names the port `in_dark`, which the tool does not have",
    "the condition of `pedestal` names the port `in_dark`, which the tool does not have",
  ]);
  // without the ports, they are not judged
  assert.deepEqual(layoutProblems(LAYOUT, FIELDS, true), []);
});

const tools = new Map<string, SirilTool>(sirilTools().map((tool) => [tool.command, tool]));

/** Every condition of a layout, with the setting it is a condition of. */
const conditionsOf = (layout: ProcessLayout): (readonly [string, Condition])[] =>
  Object.entries(layout.when ?? {}).flatMap(([id, when]) =>
    (Array.isArray(when) ? when : [when]).map((condition) => [id, condition] as const),
  );

test("every port a layout's condition names is a port of its tool, and every setting a choice, a switch or a number of it", () => {
  const problems: string[] = [];
  for (const [command, layout] of Object.entries(PROCESS_LAYOUTS)) {
    const tool = tools.get(command);
    assert.ok(tool, `${command} is no Siril tool`);
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    const ports: readonly string[] = [...tool.inputs, ...tool.outputs].map((port) => port.id);
    problems.push(...layoutProblems(layout, tool.fields, true, ports).map((problem) => `${command}: ${problem}`));
    for (const [id, condition] of conditionsOf(layout)) {
      if (isPortCondition(condition)) {
        if (!ports.includes(condition.port)) problems.push(`${command}.${id}: ${condition.port}`);
        continue;
      }
      const type = fields[condition.field]?.type;
      if (type !== "enum" && type !== "boolean" && type !== "number") problems.push(`${command}.${id}: ${condition.field} is ${type}`);
    }
  }
  assert.deepEqual(problems, []);
});

test("no condition hides a setting of a new step for good: every setting applies at some values", () => {
  // each condition's own values are ones its setting can hold, so there is a step that shows the setting
  for (const [command, layout] of Object.entries(PROCESS_LAYOUTS)) {
    const tool = tools.get(command);
    assert.ok(tool, command);
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    for (const [id, condition] of conditionsOf(layout)) {
      if (isPortCondition(condition)) continue;
      const field = fields[condition.field];
      assert.ok(field, `${command}.${id}`);
      if ("not" in condition && field.type === "enum") {
        assert.ok(
          field.options.some((option) => !condition.not.includes(option.value)),
          `${command}.${id}: ${describeCondition(condition)} leaves no value`,
        );
      }
      if ("is" in condition) assert.ok(condition.is.length > 0, `${command}.${id}`);
    }
  }
});

// A setting that matters only for an extra output, on the stars of a star remover.
const STAR_FIELDS: Readonly<Record<string, FieldDefinition>> = { unscreen: flag("Unscreen"), linear: flag("Linear", true) };
const STAR_LAYOUT: ProcessLayout = {
  essential: ["unscreen", "linear"],
  groups: {},
  when: { unscreen: { port: "out_stars", connected: true }, linear: { port: "out_mask", connected: false } },
};

test("a condition on an output holds while a line leaves it, or none does; and whenever nothing is known of the lines", () => {
  const on: Condition = { port: "out_stars", connected: true };
  const off: Condition = { port: "out_stars", connected: false };
  assert.equal(holds(on, {}, STAR_FIELDS, new Set(["in_image", "out_image", "out_stars"])), true);
  assert.equal(holds(on, {}, STAR_FIELDS, new Set(["in_image", "out_image"])), false);
  assert.equal(holds(off, {}, STAR_FIELDS, new Set(["in_image", "out_image"])), true);
  assert.equal(holds(off, {}, STAR_FIELDS, new Set(["out_stars"])), false);
  assert.equal(holds(on, {}, STAR_FIELDS), true);
  assert.equal(holds(off, {}, STAR_FIELDS), true);
  const arrangement = arrange(STAR_FIELDS, STAR_LAYOUT);
  assert.deepEqual(ids(layOut(arrangement, {}, STAR_FIELDS, new Set(["in_image", "out_image"])).visible), ["linear"]);
  assert.deepEqual(ids(layOut(arrangement, {}, STAR_FIELDS, new Set(["in_image", "out_image"])).inapplicable), ["unscreen"]);
  assert.deepEqual(ids(layOut(arrangement, {}, STAR_FIELDS, new Set(["out_stars"])).visible), ["unscreen", "linear"]);
  assert.deepEqual(ids(layOut(arrangement, {}, STAR_FIELDS, new Set(["out_stars", "out_mask"])).visible), ["unscreen"]);
});

test("the ports of a step that lines end on and leave, whatever is at their other end", () => {
  const line = (from: [string, string], to: [string, string]) => ({
    from: { node: from[0], port: from[1] },
    to: { node: to[0], port: to[1] },
  });
  const lines = {
    a: line(["node_load", "out_image"], ["node_stars", "in_image"]),
    b: line(["node_stars", "out_stars"], ["node_output", "in_image"]),
    c: line(["node_stars", "out_stars"], ["node_blend", "in_b"]),
    d: line(["node_other", "out_image"], ["node_blend", "in_a"]),
  };
  assert.deepEqual([...connectedPorts(lines, "node_stars")].sort(), ["in_image", "out_stars"]);
  assert.deepEqual([...connectedPorts(lines, "node_blend")].sort(), ["in_a", "in_b"]);
  assert.deepEqual([...connectedPorts(lines, "node_none")], []);
  assert.deepEqual([...connectedPorts(undefined, "node_stars")], []);
});

test("an output's condition in words, and checked against the tool's outputs and extra outputs", () => {
  assert.equal(describeCondition({ port: "out_stars", connected: true }), "a line leaves out_stars");
  assert.equal(describeCondition({ port: "out_stars", connected: false }), "no line leaves out_stars");
  assert.deepEqual(layoutProblems(STAR_LAYOUT, STAR_FIELDS, true, ["in_image", "out_image", "out_stars", "out_mask"]), []);
  assert.deepEqual(layoutProblems(STAR_LAYOUT, STAR_FIELDS, true, ["in_image", "out_image"]), [
    "the condition of `unscreen` names the port `out_stars`, which the tool does not have",
    "the condition of `linear` names the port `out_mask`, which the tool does not have",
  ]);
  // without the ports, they are not judged
  assert.deepEqual(layoutProblems(STAR_LAYOUT, STAR_FIELDS, true), []);
});

/** The ids a step of the tool shows, at its defaults but for `params`, with lines on `connected`. */
const visible = (tool: SirilTool, params: Record<string, unknown> = {}, connected?: readonly string[]): string[] =>
  ids(layoutOf(tool, { ...defaultParams(tool), ...params }, connected && new Set(connected)).visible);

test("Deconvolution shows the settings of the PSF it makes itself, and none of them while a PSF arrives", () => {
  const tool = toolById("tool_siril_rl");
  const PSF = [
    "psf",
    "psfSize",
    "symmetric",
    "blindMethod",
    "multiscale",
    "lambda",
    "profile",
    "fwhm",
    "angle",
    "ratio",
    "beta",
    "aperture",
    "focalLength",
    "wavelength",
    "pixelSize",
    "obstruction",
  ];
  const psf = (params: Record<string, unknown>, ...ports: string[]): string[] =>
    visible(tool, params, ["in_image", ...ports]).filter((id) => PSF.includes(id));
  // a PSF from the stars, which is the default
  assert.deepEqual(psf({}), ["psf", "psfSize", "symmetric"]);
  // estimated blind: by one method or the other, the first with its own settings
  assert.deepEqual(psf({ psf: "blind" }), ["psf", "psfSize", "blindMethod", "multiscale", "lambda"]);
  assert.deepEqual(psf({ psf: "blind", blindMethod: "si" }), ["psf", "psfSize", "blindMethod"]);
  // given by its numbers: those of the profile chosen
  assert.deepEqual(psf({ psf: "manual" }), ["psf", "psfSize", "profile", "fwhm", "angle", "ratio"]);
  assert.deepEqual(psf({ psf: "manual", profile: "moffat" }), ["psf", "psfSize", "profile", "fwhm", "angle", "ratio", "beta"]);
  assert.deepEqual(psf({ psf: "manual", profile: "disc" }), ["psf", "psfSize", "profile", "fwhm"]);
  assert.deepEqual(psf({ psf: "manual", profile: "airy" }), [
    "psf",
    "psfSize",
    "profile",
    "aperture",
    "focalLength",
    "wavelength",
    "pixelSize",
    "obstruction",
  ]);
  // a PSF on the port: nothing of all that, whatever the settings say
  for (const params of [{}, { psf: "blind" }, { psf: "manual", profile: "airy" }]) assert.deepEqual(psf(params, "in_psf"), []);
  // described for itself (nothing known of the lines), what the settings allow is there
  assert.ok(visible(tool).includes("psf"));

  // the method's own settings
  const method = (params: Record<string, unknown>): string[] =>
    visible(tool, params, ["in_image"]).filter((id) =>
      ["iterations", "sbIterations", "alpha", "regularisation", "multiplicative", "stepSize", "stop"].includes(id),
    );
  assert.deepEqual(method({}), ["iterations", "alpha", "regularisation", "multiplicative", "stepSize", "stop"]);
  assert.deepEqual(method({ multiplicative: true }), ["iterations", "alpha", "regularisation", "multiplicative", "stop"]);
  assert.deepEqual(method({ method: "sb" }), ["sbIterations", "alpha"]);
  assert.deepEqual(method({ method: "wiener" }), ["alpha"]);
});

test("LRGB combination shows the weight of each channel that arrives on a port of its own", () => {
  const tool = toolById("tool_siril_lrgb");
  assert.deepEqual(visible(tool, {}, ["in_l", "in_rgb"]), ["kL"]);
  assert.deepEqual(visible(tool, {}, ["in_l", "in_r", "in_g", "in_b"]), ["kL", "kR", "kG", "kB"]);
  assert.deepEqual(visible(tool, {}, ["in_l", "in_g"]), ["kL", "kG"]);
  assert.deepEqual(ids(layoutOf(tool, defaultParams(tool), new Set(["in_l"])).inapplicable), ["kR", "kG", "kB"]);
  // described for itself, all four
  assert.deepEqual(visible(tool), ["kL", "kR", "kG", "kB"]);
});

test("Background extraction shows the degree of a polynomial and the smoothing of the other model", () => {
  const tool = toolById("tool_siril_subsky");
  const shown = visible(tool);
  assert.ok(shown.includes("smoothing") && !shown.includes("degree"));
  const polynomial = visible(tool, { model: "polynomial" });
  assert.ok(polynomial.includes("degree") && !polynomial.includes("smoothing"));
  for (const id of ["model", "samples", "tolerance", "dither"]) assert.ok(shown.includes(id) && polynomial.includes(id), id);
});

test("Wavelet sharpening shows the coefficient of each layer there is", () => {
  const tool = toolById("tool_siril_wavelet");
  const layers = (count: number): string[] => visible(tool, { layers: count }).filter((id) => /^layer\d$/.test(id));
  assert.deepEqual(layers(1), ["layer1"]);
  assert.deepEqual(layers(4), ["layer1", "layer2", "layer3", "layer4"]);
  assert.deepEqual(layers(6), ["layer1", "layer2", "layer3", "layer4", "layer5", "layer6"]);
  assert.ok(visible(tool, { layers: 1 }).includes("algorithm"));
});

test("a rotation and a resampling show the clamping of the interpolations that overshoot, and of no other", () => {
  for (const id of ["tool_siril_rotate", "tool_siril_resample"] as const) {
    const tool = toolById(id);
    for (const interpolation of ["lanczos4", "cubic"]) assert.ok(visible(tool, { interpolation }).includes("clamping"), id);
    for (const interpolation of ["linear", "area", "nearest"]) assert.ok(!visible(tool, { interpolation }).includes("clamping"), id);
  }
  // a resampling to a size in pixels says which side, and both sides only when the height is forced
  const resample = toolById("tool_siril_resample");
  const sizes = (params: Record<string, unknown>): string[] =>
    visible(resample, params).filter((id) => ["absoluteMode", "xSize", "ySize"].includes(id));
  assert.deepEqual(sizes({}), ["xSize"]);
  assert.deepEqual(sizes({ mode: "AbsolutePixels" }), ["absoluteMode", "xSize"]);
  assert.deepEqual(sizes({ mode: "AbsolutePixels", absoluteMode: "ForceHeight" }), ["absoluteMode", "xSize", "ySize"]);
});

test("the generalised hyperbolic stretch shows the settings of the stretch chosen, and of what is found from the image", () => {
  const tool = toolById("tool_siril_ght");
  const shown = (params: Record<string, unknown> = {}): string[] => visible(tool, params);
  const CURVE = ["strength", "intensity", "symmetryPoint", "shadowsLinearTo", "highlightsLinearFrom"];
  const LINEAR = ["autoBlackPoint", "blackPoint", "blackPointSigma"];
  const of = (list: readonly string[], params: Record<string, unknown>): string[] => shown(params).filter((id) => list.includes(id));
  assert.deepEqual(of(CURVE, {}), CURVE);
  assert.deepEqual(of(LINEAR, {}), []);
  // only ght has an intensity
  assert.deepEqual(
    of(CURVE, { stretch: "modasinh" }),
    CURVE.filter((id) => id !== "intensity"),
  );
  // found from the image: the target takes the place of the strength and the symmetry point
  assert.ok(!shown().includes("targetBackground"));
  assert.deepEqual(of([...CURVE, "targetBackground"], { autoStretch: true }), [
    "targetBackground",
    "intensity",
    "shadowsLinearTo",
    "highlightsLinearFrom",
  ]);
  // an inverse stretch cannot be found from the image, and linstretch has none
  assert.ok(shown().includes("autoStretch") && !shown({ inverse: true }).includes("autoStretch"));
  assert.ok(!shown({ stretch: "linstretch" }).includes("inverse"));
  // linstretch is a black point, by hand or by the sigma
  assert.deepEqual(of([...CURVE, ...LINEAR], { stretch: "linstretch" }), ["autoBlackPoint", "blackPoint"]);
  assert.deepEqual(of([...CURVE, ...LINEAR], { stretch: "linstretch", autoBlackPoint: true }), ["autoBlackPoint", "blackPointSigma"]);
  // what is done above white is a question of a stretch of the luminance only; the saturation takes every channel
  assert.ok(!shown().includes("clipMode") && shown().includes("channels"));
  assert.ok(shown({ colourModel: "human" }).includes("clipMode") && shown({ colourModel: "even" }).includes("clipMode"));
  assert.ok(!shown({ colourModel: "even", stretch: "linstretch" }).includes("clipMode"));
  assert.ok(!shown({ colourModel: "sat" }).includes("channels"));
});

test("remove green noise: every type takes an amount", () => {
  const tool = toolById("tool_siril_rmgreen");
  for (const type of ["averageNeutral", "maximumNeutral", "maximumMask", "additiveMask"])
    assert.ok(visible(tool, { type }).includes("amount"), type);
});

test("spectrophotometric colour calibration shows the sensor and filters of the kind chosen, or the wavelengths of narrowband ones", () => {
  const tool = toolById("tool_siril_spcc");
  const NAMED = ["monoSensor", "redFilter", "greenFilter", "blueFilter", "oscSensor", "oscFilter", "oscLowPassFilter"];
  const BANDS = ["redWavelength", "redBandwidth", "greenWavelength", "greenBandwidth", "blueWavelength", "blueBandwidth"];
  const of = (list: readonly string[], params: Record<string, unknown>): string[] =>
    visible(tool, params).filter((id) => list.includes(id));
  assert.deepEqual(of([...NAMED, ...BANDS], {}), ["monoSensor", "redFilter", "greenFilter", "blueFilter"]);
  assert.deepEqual(of([...NAMED, ...BANDS], { sensorType: "osc" }), ["oscSensor", "oscFilter", "oscLowPassFilter"]);
  assert.deepEqual(of([...NAMED, ...BANDS], { narrowband: true }), ["monoSensor", ...BANDS]);
  assert.deepEqual(of([...NAMED, ...BANDS], { sensorType: "osc", narrowband: true }), ["oscSensor", "oscLowPassFilter", ...BANDS]);
  // the atmosphere's numbers with its switch
  assert.deepEqual(of(["observerHeight", "pressure"], {}), []);
  assert.deepEqual(of(["observerHeight", "pressure"], { atmosphericCorrection: true }), ["observerHeight", "pressure"]);
});

test("plate solving shows the catalogue's settings, or those of a local astrometry.net", () => {
  const tool = toolById("tool_siril_platesolve");
  const OWN = ["catalogue", "limitMagnitude", "noCrop"];
  const LOCAL = ["blindPosition", "blindResolution"];
  const of = (params: Record<string, unknown>): string[] => visible(tool, params).filter((id) => [...OWN, ...LOCAL].includes(id));
  assert.deepEqual(of({}), OWN);
  assert.deepEqual(of({ localAstrometryNet: true }), LOCAL);
});

test("NL-Bayes denoising shows the settings of its iterated method with that method", () => {
  const tool = toolById("tool_siril_denoise");
  assert.ok(!visible(tool).includes("sosIterations") && !visible(tool).includes("sosRho"));
  const iterated = visible(tool, { method: "sos" });
  assert.ok(iterated.includes("sosIterations") && iterated.includes("sosRho"));
});
