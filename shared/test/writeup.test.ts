import assert from "node:assert/strict";
import { test } from "node:test";
import { flatten, type FlatSource, type FlatStep } from "../src/execution/plan.ts";
import type { StepResults } from "../src/execution/results.ts";
import { designation, duration, filterName, isWriteup, nightOf, writeup, writeupHtml, type Keywords } from "../src/execution/writeup.ts";
import { defaultValues } from "../src/tool/field.ts";
import { findTool } from "../src/tool/registry.ts";
import { assertValid } from "../src/validator.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { emptyWorkflow, isWorkflow, type Workflow } from "../src/workflow/workflow.ts";

/** A graph of these steps, one under the other, and these lines: "node_a.out_files > node_b.in_files", with its layout. */
function graphOf(steps: Record<string, unknown>, lines: string[]): { graph: unknown; layout: unknown } {
  const ids = Object.keys(steps);
  const end = (text: string | undefined) => {
    const [node, port] = (text ?? "").trim().split(".");
    return { node, port };
  };
  return {
    graph: {
      nodes: steps,
      edges: Object.fromEntries(
        lines.map((line, index) => [`edge_${index}`, { from: end(line.split(">")[0]), to: end(line.split(">")[1]) }]),
      ),
    },
    layout: {
      columns: ["col_1"],
      rows: ids.map((_, index) => `row_${index}`),
      cells: { col_1: Object.fromEntries(ids.map((id, index) => [`row_${index}`, id])) },
    },
  };
}

/** A workflow of these steps and lines (`graphOf`). */
function workflowOf(title: string, steps: Record<string, unknown>, lines: string[]): Workflow {
  const workflow: unknown = { ...emptyWorkflow(), title, ...graphOf(steps, lines) };
  assertValid(isWorkflow, workflow, title);
  return workflow;
}

const standard = (id: string): unknown => {
  const found = standardWorkflows().find((candidate) => candidate.id === `standard_${id}`);
  assert.ok(found, `${id} is not available`);
  return found.step;
};

const step = (tool: string, params: Record<string, unknown> = {}): unknown => {
  const found = findTool(tool);
  assert.ok(found && found.kind !== "composite", `${tool} is not a tool with settings`);
  return { tool, params: { ...defaultValues(found.fields), ...params } };
};

/** The same step with a name of its own. */
const named = (label: string, made: unknown): unknown => ({ ...(made as object), label });

const frames = (count: number, keywords: Keywords): Keywords[] => Array.from({ length: count }, () => keywords);
const CAMERA = {
  GAIN: 100,
  OFFSET: 50,
  "CCD-TEMP": -10.3000001907349,
  XBINNING: 1,
  INSTRUME: "ZWO ASI2600MM Air",
  FOCALLEN: 1832,
  OBJECT: "Wizard",
};
const SETTINGS = { title: "", telescope: "", mount: "", notes: "" };
const SOFTWARE = "Siril + Fasterism 0.0.1";

// The settings that decide what a calibration, a registration and a stack are said as, written out (whatever a
// new step of each has): hot and cold pixels corrected from the master dark, no drizzle, an average with
// Winsorized sigma clipping and nothing weighted.
const PLAIN_CALIBRATION = { cosmetic: "dark", coldSigma: 3, hotSigma: 3, biasLevel: "", debayer: false };
const PLAIN_REGISTRATION = { drizzle: false };
const PLAIN_STACK = { method: "rej", rejection: "winsorized", normalization: "addscale", weighting: "none" };

/** Points of a curve that is not the straight line a curve starts as. */
const BENT = [
  { x: 0, y: 0 },
  { x: 0.5, y: 0.6 },
  { x: 1, y: 1 },
];

test("the write-up of three channels through the standard workflows: capture, calibration, one list for the channels, then the combined image", async () => {
  const channels = { h: "H", o: "OIII", s: "S2" };
  const lines: string[] = [];
  for (const [index, id] of Object.keys(channels).entries()) {
    lines.push(`node_night.out_files > node_${id}.in_lights`, `node_night.out_files > node_${id}.in_flats`);
    if (id !== "h") lines.push(`node_h.out_cosmetic_frames > node_${id}.in_reference_frames`);
    lines.push(`node_${id}.out_integrated_image > node_crop.in_image_${index + 1}`);
    // SII has its gradient taken out on a starless copy before anything else
    if (id === "s")
      lines.push("node_crop.out_cropped_3 > node_gradient_s.in_image", "node_gradient_s.out_corrected > node_linear_s.in_image");
    else lines.push(`node_crop.out_cropped_${index + 1} > node_linear_${id}.in_image`);
    lines.push(
      // every channel is matched to Hα, Hα too: the same steps for all three
      `node_linear_${id}.out_linear > node_match_${id}.in_image`,
      `node_linear_h.out_linear > node_match_${id}.in_reference`,
      `node_match_${id}.out_image > node_stretch_${id}.in_image`,
    );
  }
  lines.push(
    "node_stretch_s.out_stretched_image > node_combine.in_r",
    "node_stretch_h.out_stretched_image > node_combine.in_g",
    "node_stretch_o.out_stretched_image > node_combine.in_b",
  );
  // the finish on the top level, as steps of their own
  lines.push(
    "node_combine.out_image > node_green.in_image",
    "node_green.out_image > node_contrast.in_image",
    "node_contrast.out_image > node_mask.in_image",
    "node_contrast.out_image > node_saturation.in_image",
    "node_mask.out_image > node_saturation.in_mask",
    "node_saturation.out_image > node_jpeg.in_image",
    "node_jpeg.out_image > node_writeup.in_final",
  );
  const workflow = workflowOf(
    "Wizard SHO",
    {
      node_night: step("tool_app_files"),
      node_h: standard("channel"),
      node_o: standard("channel"),
      node_s: standard("channel"),
      node_crop: standard("common_crop"),
      node_gradient_s: standard("starless_gradient"),
      node_linear_h: standard("linear_channel"),
      node_linear_o: standard("linear_channel"),
      node_linear_s: standard("linear_channel"),
      node_match_h: step("tool_siril_linear_match"),
      node_match_o: step("tool_siril_linear_match"),
      node_match_s: step("tool_siril_linear_match"),
      node_stretch_h: standard("auto_stretch"),
      node_stretch_o: standard("auto_stretch"),
      node_stretch_s: standard("auto_stretch"),
      node_combine: step("tool_siril_rgbcomp"),
      node_green: step("tool_siril_rmgreen", { amount: 0.75, type: "maximumMask" }),
      node_contrast: step("tool_app_curves", {
        points: [
          { x: 0, y: 0 },
          { x: 0.3, y: 0.18421 },
          { x: 0.78947, y: 0.82895 },
          { x: 1, y: 1 },
        ],
      }),
      node_mask: step("tool_app_lightnessmask"),
      node_saturation: step("tool_app_curves", {
        green: false,
        points: [
          { x: 0, y: 0 },
          { x: 0.51316, y: 0.61316 },
          { x: 1, y: 1 },
        ],
      }),
      node_jpeg: step("tool_app_jpeg"),
      node_writeup: step("tool_app_writeup"),
    },
    lines,
  );
  const steps = flatten(workflow);

  // what the steps inside the Channel blocks gave: 20 lights a filter on two nights, 19 of them kept by the
  // subframe selection and 18 of those registered (Register gives only the frames it could align)
  const gave = (source: FlatSource): Promise<Keywords[]> => {
    const [, channel, what] = /^node_([hos])\/node_(\w+)$/.exec(source.step) ?? [];
    const filter = channel === "h" ? channels.h : channel === "o" ? channels.o : channels.s;
    const night = (index: number): string => `2026-10-0${6 + (index % 2)}T04:00:00`;
    const light = (count: number): Keywords[] =>
      frames(count, {}).map((_, index) => ({ ...CAMERA, FILTER: filter, IMAGETYP: "Light", EXPTIME: 120, "DATE-OBS": night(index) }));
    switch (what) {
      case "light_frames":
      case "calibrated":
        return Promise.resolve(light(20));
      case "selected":
        return Promise.resolve(light(19));
      case "registered":
      case "matched":
        return Promise.resolve(light(18));
      case "flat_frames":
      case "calibrated_flats":
        return Promise.resolve(frames(25, { FILTER: filter, IMAGETYP: "Flat", EXPTIME: 3, "DATE-OBS": "2026-10-06T01:00:00" }));
      case "darks":
        return Promise.resolve(frames(40, { IMAGETYP: "Dark", EXPTIME: 120, "DATE-OBS": "2026-09-01T00:00:00" }));
      case "flat_darks":
        return Promise.resolve(frames(30, { IMAGETYP: "Bias", EXPTIME: 0.001, "DATE-OBS": "2026-09-01T00:00:00" }));
      default:
        return Promise.resolve([{}]); // one image
    }
  };

  const target = steps.get("node_writeup")?.inputs["in_final"] ?? [];
  assert.deepEqual(target, [{ step: "node_jpeg", port: "out_image" }]);
  const result = await writeup({
    steps,
    targets: target,
    gave,
    settings: { ...SETTINGS, telescope: "15-inch Dob", mount: "equatorial platform", notes: "Bortle 4." },
    software: SOFTWARE,
    workflowTitle: workflow.title,
  });
  assert.equal(
    result.markdown,
    [
      "**Wizard SHO**",
      "",
      "**Capture (2026-10-06, 2026-10-07):**",
      "- 18 × 120 s of Hα (36 min) — 18 of 20 subs kept",
      "- 18 × 120 s of OIII (36 min) — 18 of 20 subs kept",
      "- 18 × 120 s of SII (36 min) — 18 of 20 subs kept",
      "- Total integration: 1 h 48 min",
      "- Calibration: 40 darks, 30 biases, 25 flats per filter",
      "",
      "**Equipment:** 15-inch Dob; 1832 mm focal length; ZWO ASI2600MM Air, gain 100, offset 50, sensor at −10.3 °C; equatorial platform",
      "",
      "**Processing (Siril + Fasterism 0.0.1):**",
      // what every channel took is said once, up to the first step that not all of them take; the calibration
      // says its masters, and the hot and cold pixels it corrected from the master dark in the same pass
      // (the stack weighs each frame by what the subframe selection wrote into it)
      "- Each channel: calibration with a master dark and flat, cosmetic correction (hot and cold pixels), subframe selection (FWHM, eccentricity, star count, PSF signal), star alignment, sky matching, integration with Winsorized sigma clipping, weighted by PSF signal, crop to the area all channels cover",
      // (the reference channel is not said to be matched to itself)
      "- Hα: background extraction (polynomial model), deconvolution (BlurXTerminator), noise reduction (NoiseXTerminator), automatic histogram stretch",
      "- OIII: background extraction (polynomial model), deconvolution (BlurXTerminator), noise reduction (NoiseXTerminator), linear match to Hα, automatic histogram stretch",
      // (the starless copy and its background extraction are how the gradient was removed, not steps of their own)
      "- SII: gradient removal (spline model of a starless copy), background extraction (polynomial model), deconvolution (BlurXTerminator), noise reduction (NoiseXTerminator), linear match to Hα, automatic histogram stretch",
      // (a palette with a name is not spelled out)
      "- Combined: SHO combination (Hubble palette), green removal, curves, curves (red, blue) under a lightness mask",
      "",
      "Bortle 4.",
    ].join("\n"),
  );
  assert.doesNotMatch(
    result.markdown.slice(result.markdown.indexOf("- Each channel")),
    /\d\.\d/,
    "no parameter numbers in the processing list",
  );
  assert.equal(result.html, writeupHtml(result.markdown));
  // a workflow without a title is headed by the frames' OBJECT
  const untitled = await writeup({ steps, targets: target, gave, settings: SETTINGS, workflowTitle: " " });
  assert.match(untitled.markdown, /^\*\*Wizard\*\*\n/);
  assert.equal(result.facts.channels.length, 3);
  assert.equal(result.facts.channels[0]?.rawFrames, 20);
  assert.equal(result.facts.totalSeconds, 3 * 18 * 120);
  assert.deepEqual(result.facts.calibration, { darks: 40, flats: 75, biases: 30, flatDarks: 0 });
  assert.deepEqual(
    result.facts.steps.map((line) => [line.label, line.channel, line.phrases.length]),
    [
      ["Each channel", ["Hα", "OIII", "SII"], 7],
      ["Hα", ["Hα"], 4],
      ["OIII", ["OIII"], 5],
      ["SII", ["SII"], 6],
      ["Combined", [], 4],
    ],
  );
  // what goes into the file is what comes out of it
  const read: unknown = JSON.parse(JSON.stringify(result));
  assert.deepEqual(isWriteup.getErrors(read, "writeup"), []);
});

test("a tinted mono image: the combination and what follows are the combined image; no flats, no master flat; helpers left out", async () => {
  const workflow = workflowOf(
    "Horsehead",
    {
      node_raw: step("tool_app_files"),
      node_lights: step("tool_app_select", { filter: "H" }),
      node_darks: step("tool_app_files"),
      node_mdark: step("tool_app_stack"),
      node_flats: step("tool_app_select"),
      node_mflat: step("tool_app_stack"),
      node_cal: step("tool_app_calibrate", PLAIN_CALIBRATION),
      node_pick: step("tool_app_pick"),
      node_solve: step("tool_siril_platesolve"),
      node_reg: step("tool_app_register", PLAIN_REGISTRATION),
      node_int: step("tool_app_stack", { ...PLAIN_STACK, rejection: "generalized" }),
      node_str: step("tool_siril_mtf", { low: 0.01, mid: 0.02 }),
      node_tint: step("tool_siril_lrgb"),
      node_curves: step("tool_app_curves", { points: BENT, red: false }),
      node_rot: step("tool_siril_rotate", { angle: 1.570796 }),
      node_jpg: step("tool_app_jpeg"),
    },
    [
      "node_raw.out_files > node_lights.in_files",
      "node_raw.out_files > node_flats.in_files",
      "node_darks.out_files > node_mdark.in_frames",
      "node_flats.out_files > node_mflat.in_frames",
      "node_lights.out_files > node_cal.in_frames",
      "node_mdark.out_image > node_cal.in_dark",
      "node_mflat.out_image > node_cal.in_flat",
      // the reference frame is solved first: neither the pick nor the solve is something done to the image
      "node_cal.out_files > node_pick.in_files",
      "node_pick.out_image > node_solve.in_image",
      "node_cal.out_files > node_reg.in_frames",
      "node_solve.out_image > node_reg.in_reference",
      "node_reg.out_files > node_int.in_frames",
      "node_int.out_image > node_str.in_image",
      ...["l", "r", "g", "b"].map((port) => `node_str.out_image > node_tint.in_${port}`),
      "node_tint.out_image > node_curves.in_image",
      "node_curves.out_image > node_rot.in_image",
      "node_rot.out_image > node_jpg.in_image",
    ],
  );
  const steps = flatten(workflow);
  const light = { FILTER: "H", EXPTIME: 60, IMAGETYP: "Light", "DATE-OBS": "2026-11-08T08:27:52", ...CAMERA, OBJECT: undefined };
  const gave = (source: FlatSource): Promise<Keywords[]> => {
    const sets: Record<string, Keywords[]> = {
      node_lights: frames(17, light),
      node_cal: frames(17, light),
      node_reg: frames(17, light),
      node_darks: frames(30, { IMAGETYP: "Dark", EXPTIME: 60, "DATE-OBS": "2026-10-01T00:00:00" }),
      // a session without flats: nothing selected, and so no master
      node_flats: [],
      node_mflat: [],
    };
    return Promise.resolve(sets[source.step] ?? [{}]);
  };
  const { markdown } = await writeup({
    steps,
    targets: [{ step: "node_jpg", port: "out_image" }],
    gave,
    settings: SETTINGS,
    workflowTitle: workflow.title,
  });
  assert.equal(
    markdown,
    [
      "**Horsehead**",
      "",
      "**Capture (2026-11-08):**",
      "- 17 × 60 s of Hα (17 min)",
      "- Calibration: 30 darks",
      "",
      "**Equipment:** 1832 mm focal length; ZWO ASI2600MM Air, gain 100, offset 50, sensor at −10.3 °C",
      "",
      "**Processing:**",
      "- Hα: calibration with a master dark, cosmetic correction (hot and cold pixels), star alignment, integration with ESD rejection, histogram stretch",
      "- Combined: channel combination (Hα→L, Hα→R, Hα→G, Hα→B), curves (green, blue)",
    ].join("\n"),
  );

  // nothing generated yet gives a list of steps all the same, the filter named by what was to be selected; what
  // only shows once the files are there (which masters arrive, which image is on which port) is not said
  const bare = await writeup({
    steps,
    targets: [{ step: "node_jpg", port: "out_image" }],
    gave: () => Promise.resolve([]),
    settings: { ...SETTINGS, title: "Mine" },
  });
  assert.equal(
    bare.markdown,
    [
      "**Mine**",
      "",
      "**Capture:**",
      "- 0 frames of Hα",
      "- Calibration: none",
      "",
      "**Processing:**",
      "- Hα: calibration, star alignment, integration with ESD rejection, histogram stretch",
      "- Combined: channel combination, curves (green, blue)",
    ].join("\n"),
  );
});

test("LRGB with Hα in red: a line for each branch, the gradient removal's inner steps and the star mask's left out", async () => {
  const filters = { l: "L", r: "R", g: "G", b: "B", h: "H" };
  const nodes: Record<string, unknown> = { node_raw: step("tool_app_files") };
  const lines: string[] = [];
  for (const [id, filter] of Object.entries(filters)) {
    nodes[`node_sel_${id}`] = step("tool_app_select", { filter });
    // (no masters: the bias is a level worked out from the frames' own offset)
    nodes[`node_cal_${id}`] = step("tool_app_calibrate", { ...PLAIN_CALIBRATION, biasLevel: "64*$OFFSET" });
    nodes[`node_reg_${id}`] = step("tool_app_register", PLAIN_REGISTRATION);
    nodes[`node_int_${id}`] = step("tool_app_stack", { ...PLAIN_STACK, rejection: "generalized" });
    nodes[`node_grad_${id}`] = standard("starless_gradient");
    lines.push(
      `node_raw.out_files > node_sel_${id}.in_files`,
      `node_sel_${id}.out_files > node_cal_${id}.in_frames`,
      `node_cal_${id}.out_files > node_reg_${id}.in_frames`,
      `node_reg_${id}.out_files > node_int_${id}.in_frames`,
      `node_int_${id}.out_image > node_grad_${id}.in_image`,
    );
  }
  Object.assign(nodes, {
    node_str_l: step("tool_siril_mtf", { mid: 0.02 }),
    node_rgb: step("tool_siril_rgbcomp"),
    node_str_rgb: step("tool_siril_mtf", { mid: 0.02 }),
    node_str_h: step("tool_siril_mtf", { mid: 0.02 }),
    node_starless_h: step("tool_siril_starnet", { stretch: false }),
    node_h_red: step("tool_siril_pm", {
      expressionRed: "I1 + k*max(0, I2 - med(I2))",
      expressionGreen: "I1",
      expressionBlue: "I1",
      singleExpression: false,
      parameters: "k=0.4",
    }),
    node_lrgb: step("tool_siril_lrgb"),
    node_stars: step("tool_siril_starnet", { stretch: false }),
    node_curves: step("tool_app_curves", {
      invertMask: true,
      points: [
        { x: 0, y: 0 },
        { x: 0.3, y: 0.2 },
        { x: 1, y: 1 },
      ],
    }),
    node_jpg: step("tool_app_jpeg"),
  });
  lines.push(
    "node_grad_l.out_corrected > node_str_l.in_image",
    "node_grad_r.out_corrected > node_rgb.in_r",
    "node_grad_g.out_corrected > node_rgb.in_g",
    "node_grad_b.out_corrected > node_rgb.in_b",
    "node_rgb.out_image > node_str_rgb.in_image",
    "node_grad_h.out_corrected > node_str_h.in_image",
    "node_str_h.out_image > node_starless_h.in_image",
    "node_str_rgb.out_image > node_h_red.in_image",
    "node_starless_h.out_image > node_h_red.in_i2",
    "node_str_l.out_image > node_lrgb.in_l",
    "node_h_red.out_image > node_lrgb.in_rgb",
    // a star mask: what makes it is not done to the image
    "node_lrgb.out_image > node_stars.in_image",
    "node_lrgb.out_image > node_curves.in_image",
    "node_stars.out_stars > node_curves.in_mask",
    "node_curves.out_image > node_jpg.in_image",
  );
  const workflow = workflowOf("Fireworks", nodes, lines);
  const steps = flatten(workflow);
  const gave = (source: FlatSource): Promise<Keywords[]> => {
    const [, what, id] = /^node_(sel|cal|reg)_(\w)$/.exec(source.step) ?? [];
    const filter = Object.entries(filters).find(([key]) => key === id)?.[1];
    if (!what || !filter) return Promise.resolve([{}]); // one image
    return Promise.resolve(frames(what === "sel" ? 10 : 8, { ...CAMERA, FILTER: filter, IMAGETYP: "Light", EXPTIME: 120 }));
  };
  const { markdown } = await writeup({ steps, targets: [{ step: "node_jpg", port: "out_image" }], gave, settings: SETTINGS });
  assert.equal(
    markdown.slice(markdown.indexOf("**Processing")),
    [
      "**Processing:**",
      "- Each channel: calibration with a synthetic bias, star alignment, integration with ESD rejection, gradient removal (spline model of a starless copy)",
      "- L: histogram stretch",
      "- Hα: histogram stretch, star removal (StarNet)",
      "- RGB: RGB combination, histogram stretch",
      // (a branch of one step, the combination itself, is said with the next)
      "- Combined: Hα added to the red channel (pixel math), LRGB combination, curves, stars protected by a star mask",
    ].join("\n"),
  );
});

/** A composite step of these steps (its Input and Output steps among them) and lines (`graphOf`). */
const compositeOf = (label: string, steps: Record<string, unknown>, lines: string[]): unknown => ({
  tool: "tool_app_composite",
  label,
  params: { ...graphOf(steps, lines), promoted: [] },
});

test("SHO with noise stars removed by a composite of Pixel math, and stars worked on apart: the composite by its name, a line for each part", async () => {
  const filters = { h: "H", o: "O", s: "S" };
  const pixelMath = (label: string, expression: string): unknown => named(label, step("tool_siril_pm", { expression }));
  const nodes: Record<string, unknown> = {
    node_raw: step("tool_app_files"),
    node_darks: step("tool_app_files"),
    node_mdark: step("tool_app_stack"),
    node_flatdarks: step("tool_app_files"),
    node_mflatdark: step("tool_app_stack"),
  };
  const lines = ["node_darks.out_files > node_mdark.in_frames", "node_flatdarks.out_files > node_mflatdark.in_frames"];
  for (const [id, filter] of Object.entries(filters)) {
    Object.assign(nodes, {
      [`node_sel_${id}`]: step("tool_app_select", { filter }),
      [`node_flats_${id}`]: step("tool_app_select", { filter }),
      [`node_calflat_${id}`]: step("tool_app_calibrate", { cosmetic: "none" }),
      [`node_mflat_${id}`]: step("tool_app_stack", { normalization: "mul" }),
      [`node_cal_${id}`]: step("tool_app_calibrate", PLAIN_CALIBRATION),
      [`node_reg_${id}`]: step("tool_app_register", PLAIN_REGISTRATION),
      [`node_int_${id}`]: step("tool_app_stack", PLAIN_STACK),
    });
    lines.push(
      `node_raw.out_files > node_sel_${id}.in_files`,
      `node_raw.out_files > node_flats_${id}.in_files`,
      // the flats are calibrated with flat darks: those are counted with the flats, not as darks
      `node_flats_${id}.out_files > node_calflat_${id}.in_frames`,
      `node_mflatdark.out_image > node_calflat_${id}.in_dark`,
      `node_calflat_${id}.out_files > node_mflat_${id}.in_frames`,
      `node_sel_${id}.out_files > node_cal_${id}.in_frames`,
      `node_mdark.out_image > node_cal_${id}.in_dark`,
      `node_mflat_${id}.out_image > node_cal_${id}.in_flat`,
      `node_cal_${id}.out_files > node_reg_${id}.in_frames`,
      `node_reg_${id}.out_files > node_int_${id}.in_frames`,
    );
  }
  // SII's and OIII's specks that the other channels do not have, found with all three and taken out of each
  const lone = "iif(I1 - median(I1) > 3*mdev(I1) && I2 < 0.6 && I3 < 0.6, 1, 0)";
  nodes["node_noise"] = compositeOf(
    "Remove noise stars",
    {
      node_ha: step("tool_app_input", { label: "Hα" }),
      node_sii: step("tool_app_input", { label: "SII" }),
      node_oiii: step("tool_app_input", { label: "OIII" }),
      node_detail_h: pixelMath("Hα fine detail", "I1 - 0.9*I1 + 0.5"),
      node_detail_s: pixelMath("SII fine detail", "I1 - 0.9*I1 + 0.5"),
      node_detail_o: pixelMath("OIII fine detail", "I1 - 0.9*I1 + 0.5"),
      node_lone_s: pixelMath("SII lone stars", lone),
      node_lone_o: pixelMath("OIII lone stars", lone),
      node_clean_s: pixelMath("SII without lone stars", "I1 - I2*(I3 - 0.5)"),
      node_clean_o: pixelMath("OIII without lone stars", "I1 - I2*(I3 - 0.5)"),
      node_out_s: step("tool_app_output", { label: "SII" }),
      node_out_o: step("tool_app_output", { label: "OIII" }),
    },
    [
      "node_ha.out_value > node_detail_h.in_image",
      "node_sii.out_value > node_detail_s.in_image",
      "node_oiii.out_value > node_detail_o.in_image",
      "node_detail_s.out_image > node_lone_s.in_image",
      "node_detail_h.out_image > node_lone_s.in_i2",
      "node_detail_o.out_image > node_lone_s.in_i3",
      "node_detail_o.out_image > node_lone_o.in_image",
      "node_detail_h.out_image > node_lone_o.in_i2",
      "node_detail_s.out_image > node_lone_o.in_i3",
      "node_sii.out_value > node_clean_s.in_image",
      "node_lone_s.out_image > node_clean_s.in_i2",
      "node_detail_s.out_image > node_clean_s.in_i3",
      // (and only where its detail is: a mask made inside the composite, which its name covers)
      "node_detail_s.out_image > node_clean_s.in_mask",
      "node_oiii.out_value > node_clean_o.in_image",
      "node_lone_o.out_image > node_clean_o.in_i2",
      "node_detail_o.out_image > node_clean_o.in_i3",
      "node_clean_s.out_image > node_out_s.in_value",
      "node_clean_o.out_image > node_out_o.in_value",
    ],
  );
  Object.assign(nodes, {
    node_combine: step("tool_siril_rgbcomp"),
    // the image split, not put back by the step itself: its starless image and its stars are taken on apart
    node_split: step("tool_app_reducestars", { factor: 1, saturation: 0.3 }),
    node_starless: step("tool_app_curves", { points: BENT, blue: false }),
    node_stars: step("tool_app_curves", {
      points: [
        { x: 0, y: 0 },
        { x: 0.3, y: 0.5 },
        { x: 1, y: 1 },
      ],
    }),
    node_back: step("tool_app_blend", { mode: "screen" }),
    node_rot: step("tool_siril_rotate", { angle: 0.1 }),
    node_jpg: step("tool_app_jpeg"),
  });
  lines.push(
    "node_int_h.out_image > node_noise.in_ha",
    "node_int_s.out_image > node_noise.in_sii",
    "node_int_o.out_image > node_noise.in_oiii",
    "node_noise.out_out_s > node_combine.in_r",
    "node_int_h.out_image > node_combine.in_g",
    "node_noise.out_out_o > node_combine.in_b",
    "node_combine.out_image > node_split.in_image",
    "node_split.out_starless > node_starless.in_image",
    "node_split.out_stars > node_stars.in_image",
    "node_starless.out_image > node_back.in_a",
    "node_stars.out_image > node_back.in_b",
    "node_back.out_image > node_rot.in_image",
    "node_rot.out_image > node_jpg.in_image",
  );
  const workflow = workflowOf("Wizard", nodes, lines);
  const steps = flatten(workflow);
  // taken in Utah in the evening of the 6th, which is the 7th in UTC
  const light = { ...CAMERA, FOCALLEN: 1790, XPIXSZ: 3.76, OBJECT: "ngc7380", SITELONG: -111.759, IMAGETYP: "Light", EXPTIME: 120 };
  const gave = (source: FlatSource): Promise<Keywords[]> => {
    const [, what, id] = /^node_(sel|cal|reg|flats|calflat)_(\w)$/.exec(source.step) ?? [];
    const filter = Object.entries(filters).find(([key]) => key === id)?.[1];
    if (source.step === "node_darks") return Promise.resolve(frames(40, { IMAGETYP: "Dark", EXPTIME: 120 }));
    if (source.step === "node_flatdarks") return Promise.resolve(frames(30, { IMAGETYP: "Dark", EXPTIME: 15 }));
    if (!what || !filter) return Promise.resolve([{}]); // one image
    if (what === "flats" || what === "calflat") return Promise.resolve(frames(10, { FILTER: filter, IMAGETYP: "Flat", EXPTIME: 15 }));
    return Promise.resolve(frames(5, { ...light, FILTER: filter, "DATE-OBS": "2026-10-07T05:03:23.376567" }));
  };
  const { markdown } = await writeup({
    steps,
    targets: [{ step: "node_jpg", port: "out_image" }],
    gave,
    settings: SETTINGS,
    workflowTitle: workflow.title,
  });
  assert.equal(
    markdown,
    [
      // the frames' OBJECT, a catalogue number, after a title that does not say it
      "**Wizard (NGC 7380)**",
      "",
      "**Capture (2026-10-06):**",
      "- 5 × 120 s of Hα (10 min)",
      "- 5 × 120 s of OIII (10 min)",
      "- 5 × 120 s of SII (10 min)",
      "- Total integration: 30 min",
      "- Calibration: 40 darks, 10 flats per filter with 30 flat darks",
      "",
      "**Equipment:** 1790 mm focal length (0.43″/px); ZWO ASI2600MM Air, gain 100, offset 50, sensor at −10.3 °C",
      "",
      "**Processing:**",
      // (the calibration and the stacking of the flats are calibration frames, not steps)
      "- Each channel: calibration with a master dark and flat, cosmetic correction (hot and cold pixels), star alignment, integration with Winsorized sigma clipping",
      // the composite once for each image it gives, of the channel it cleaned: not its masks, nor what made them
      "- OIII, SII: remove noise stars (pixel math)",
      // and so the palette is SII, Hα, OIII, not every channel on two ports
      "- Combined: SHO combination (Hubble palette), star separation (StarNet, stars desaturated)",
      "- Starless: curves (red, green)",
      "- Stars: curves",
      "- Starless + stars: stars added back (screen blend), rotation",
    ].join("\n"),
  );
});

test("LRGB with the stars carried through the stretches of the starless image: one line for each part, a composite of Pixel math and its helpers by its name", async () => {
  const filters = { l: "L", r: "R", g: "G", b: "B" };
  const nodes: Record<string, unknown> = { node_raw: step("tool_app_files") };
  const lines: string[] = [];
  for (const [id, filter] of Object.entries(filters)) {
    Object.assign(nodes, {
      [`node_sel_${id}`]: step("tool_app_select", { filter }),
      [`node_reg_${id}`]: step("tool_app_register", PLAIN_REGISTRATION),
      [`node_int_${id}`]: step("tool_app_stack", PLAIN_STACK),
      // the luminance against the survey, the colours against the luminance
      [`node_flat_${id}`]: step("tool_app_surveygradient"),
    });
    lines.push(
      `node_raw.out_files > node_sel_${id}.in_files`,
      `node_sel_${id}.out_files > node_reg_${id}.in_frames`,
      `node_reg_${id}.out_files > node_int_${id}.in_frames`,
      `node_int_${id}.out_image > node_flat_${id}.in_image`,
      ...(id === "l" ? [] : [`node_flat_l.out_image > node_flat_${id}.in_reference`]),
    );
  }
  const stretch = { stretch: "ght", strength: 2, autoStretch: false };
  Object.assign(nodes, {
    node_l_starless: step("tool_app_starxterminator"),
    node_l_stretch: step("tool_siril_ght", stretch),
    node_rgb: step("tool_siril_rgbcomp"),
    node_split: step("tool_app_starxterminator"),
    node_black: step("tool_siril_ght", { stretch: "linstretch", autoBlackPoint: true }),
    node_stretch: step("tool_siril_ght", stretch),
    // the stars' spikes given one colour each: a blurred copy and the channels of both, for one expression
    node_spikes: compositeOf(
      "Star spikes, one colour each",
      {
        node_in: step("tool_app_input", { label: "Stars" }),
        node_blur: step("tool_siril_gauss", { sigma: 20 }),
        node_channels: step("tool_siril_split"),
        node_blurred: step("tool_siril_split"),
        node_hue: named("Brightness of the stars, hue of the blur", step("tool_siril_pm", { singleExpression: false })),
        node_out: step("tool_app_output", { label: "Stars" }),
        node_shown: step("tool_app_displayimage"),
      },
      [
        "node_in.out_value > node_blur.in_image",
        "node_in.out_value > node_channels.in_image",
        "node_blur.out_image > node_blurred.in_image",
        "node_channels.out_r > node_hue.in_image",
        "node_channels.out_g > node_hue.in_i2",
        "node_channels.out_b > node_hue.in_i3",
        "node_blurred.out_r > node_hue.in_i4",
        "node_blurred.out_g > node_hue.in_i5",
        "node_blurred.out_b > node_hue.in_i6",
        "node_hue.out_image > node_out.in_value",
        "node_hue.out_image > node_shown.in_image",
      ],
    ),
    node_lrgb: step("tool_siril_lrgb"),
    node_denoise: step("tool_app_noisexterminator"),
    node_contrast: step("tool_siril_ght", stretch),
    node_back: step("tool_app_blend", { mode: "screen" }),
    node_turn: step("tool_siril_rotate", { angle: 3.141593 }),
    node_jpg: step("tool_app_jpeg"),
  });
  lines.push(
    "node_flat_l.out_image > node_l_starless.in_image",
    "node_l_starless.out_image > node_l_stretch.in_image",
    "node_flat_r.out_image > node_rgb.in_r",
    "node_flat_g.out_image > node_rgb.in_g",
    "node_flat_b.out_image > node_rgb.in_b",
    "node_rgb.out_image > node_split.in_image",
    // the stars go through the stretches of the starless image, on their Stars ports
    "node_split.out_image > node_black.in_image",
    "node_split.out_stars > node_black.in_stars",
    "node_black.out_image > node_stretch.in_image",
    "node_black.out_stars > node_stretch.in_stars",
    "node_stretch.out_stars > node_spikes.in_in",
    "node_l_stretch.out_image > node_lrgb.in_l",
    "node_stretch.out_image > node_lrgb.in_rgb",
    "node_lrgb.out_image > node_denoise.in_image",
    "node_denoise.out_image > node_contrast.in_image",
    "node_contrast.out_image > node_back.in_a",
    "node_spikes.out_out > node_back.in_b",
    "node_back.out_image > node_turn.in_image",
    "node_turn.out_image > node_jpg.in_image",
  );
  const workflow = workflowOf("Running Man", nodes, lines);
  const gave = (source: FlatSource): Promise<Keywords[]> => {
    const [, id] = /^node_(?:sel|reg)_(\w)$/.exec(source.step) ?? [];
    const filter = Object.entries(filters).find(([key]) => key === id)?.[1];
    return Promise.resolve(filter ? frames(8, { FILTER: filter, EXPTIME: 60, IMAGETYP: "Light" }) : [{}]);
  };
  const result = await writeup({ steps: flatten(workflow), targets: [{ step: "node_jpg", port: "out_image" }], gave, settings: SETTINGS });
  assert.deepEqual(
    result.facts.steps.map((line) => `${line.label ?? ""}: ${line.phrases.join(", ")}`),
    [
      "Each channel: star alignment, integration with Winsorized sigma clipping",
      "L: gradient correction against a sky survey, star removal (StarXTerminator), generalised hyperbolic stretch",
      // the reference by its channel
      "R, G, B: gradient correction against the L image",
      "RGB: RGB combination, star separation (StarXTerminator)",
      // one line for the starless image, the luminance joining it on the way
      // (the black point and the stretch after it are one stretch in passes)
      "Starless: generalised hyperbolic stretch, LRGB combination, noise reduction (NoiseXTerminator), generalised hyperbolic stretch",
      // the stars are the stars still after the stretches that carried them; the composite by its name, not its blur and channels
      "Stars (from RGB): stretched with the starless image, star spikes, one colour each (pixel math)",
      // (the half turn only shows the picture north up)
      "Starless + stars: stars added back (screen blend)",
    ],
  );
});

test("three channels stretched apart, the stars from one of them: the channels are one line, the stars a line of their own", async () => {
  const filters = { h: "H", o: "OIII", s: "S2" };
  const nodes: Record<string, unknown> = { node_raw: step("tool_app_files") };
  const lines: string[] = [];
  for (const [id, filter] of Object.entries(filters)) {
    Object.assign(nodes, {
      [`node_sel_${id}`]: step("tool_app_select", { filter }),
      [`node_reg_${id}`]: step("tool_app_register", PLAIN_REGISTRATION),
      [`node_int_${id}`]: step("tool_app_stack", PLAIN_STACK),
      // each against its own filter's survey: which one is not said
      [`node_flat_${id}`]: step("tool_app_surveygradient", { survey: id === "h" ? "nsns_halpha" : id === "o" ? "nsns_oiii" : "nsns_sii" }),
      [`node_starless_${id}`]: step("tool_app_starxterminator"),
      // a black point, a stretch and a contrast pass: one stretch
      [`node_black_${id}`]: step("tool_siril_ght", { stretch: "linstretch", autoBlackPoint: true }),
      [`node_stretch_${id}`]: step("tool_siril_ght", { autoStretch: true, intensity: 8 }),
      [`node_contrast_${id}`]: step("tool_siril_ght", { strength: 0.5, intensity: 3, symmetryPoint: 0.15 }),
    });
    lines.push(
      `node_raw.out_files > node_sel_${id}.in_files`,
      `node_sel_${id}.out_files > node_reg_${id}.in_frames`,
      `node_reg_${id}.out_files > node_int_${id}.in_frames`,
      `node_int_${id}.out_image > node_flat_${id}.in_image`,
      `node_flat_${id}.out_image > node_starless_${id}.in_image`,
      `node_starless_${id}.out_image > node_black_${id}.in_image`,
      // every stretch is given the channel's stars, and nothing takes them on
      `node_starless_${id}.out_stars > node_black_${id}.in_stars`,
      `node_black_${id}.out_image > node_stretch_${id}.in_image`,
      `node_black_${id}.out_stars > node_stretch_${id}.in_stars`,
      `node_stretch_${id}.out_image > node_contrast_${id}.in_image`,
      `node_stretch_${id}.out_stars > node_contrast_${id}.in_stars`,
    );
  }
  Object.assign(nodes, {
    // the stars of the picture: those of the Hα stack sharpened, through stretches of their own
    node_sharp: step("tool_app_blurxterminator"),
    node_stars: step("tool_app_starxterminator"),
    node_stars_black: step("tool_siril_ght", { stretch: "linstretch", autoBlackPoint: true }),
    node_stars_stretch: step("tool_siril_ght", { autoStretch: true, intensity: 8 }),
    node_sho: step("tool_siril_rgbcomp"),
    // the channels apart again only for the expressions of the palette
    node_channels: step("tool_siril_split"),
    node_palette: named("Palette", step("tool_siril_pm", { singleExpression: false })),
    node_green: step("tool_siril_rmgreen", { amount: 0.4 }),
    node_back: step("tool_app_blend", { mode: "screen" }),
    node_jpg: step("tool_app_jpeg"),
  });
  lines.push(
    "node_int_h.out_image > node_sharp.in_image",
    "node_sharp.out_image > node_stars.in_image",
    "node_stars.out_image > node_stars_black.in_image",
    "node_stars.out_stars > node_stars_black.in_stars",
    "node_stars_black.out_image > node_stars_stretch.in_image",
    "node_stars_black.out_stars > node_stars_stretch.in_stars",
    "node_contrast_s.out_image > node_sho.in_r",
    "node_contrast_h.out_image > node_sho.in_g",
    "node_contrast_o.out_image > node_sho.in_b",
    "node_sho.out_image > node_channels.in_image",
    "node_channels.out_r > node_palette.in_image",
    "node_channels.out_g > node_palette.in_i2",
    "node_channels.out_b > node_palette.in_i3",
    "node_palette.out_image > node_green.in_image",
    "node_green.out_image > node_back.in_a",
    "node_stars_stretch.out_stars > node_back.in_b",
    "node_back.out_image > node_jpg.in_image",
  );
  const workflow = workflowOf("Trunk", nodes, lines);
  const gave = (source: FlatSource): Promise<Keywords[]> => {
    const [, id] = /^node_(?:sel|reg)_(\w)$/.exec(source.step) ?? [];
    const filter = Object.entries(filters).find(([key]) => key === id)?.[1];
    return Promise.resolve(filter ? frames(8, { FILTER: filter, EXPTIME: 60, IMAGETYP: "Light" }) : [{}]);
  };
  const result = await writeup({ steps: flatten(workflow), targets: [{ step: "node_jpg", port: "out_image" }], gave, settings: SETTINGS });
  assert.deepEqual(
    result.facts.steps.map((line) => `${line.label ?? ""}: ${line.phrases.join(", ")}`),
    [
      // stars nothing takes on are removed, not separated; the three passes are one stretch
      "Each channel: star alignment, integration with Winsorized sigma clipping, gradient correction against a sky survey, star removal (StarXTerminator), generalised hyperbolic stretch",
      // (the channels taken apart for the palette's expressions are part of the palette)
      "Combined: SHO combination (Hubble palette), palette (pixel math), green removal",
      "Stars (from Hα): deconvolution (BlurXTerminator), star extraction (StarXTerminator), generalised hyperbolic stretch",
      "Combined + stars: stars added back (screen blend)",
    ],
  );
});

/** So many Hα frames of a minute each on the outputs of the steps named, and one image on every other output. */
const lightsOn =
  (count: number, ...sets: string[]) =>
  (source: FlatSource): Promise<Keywords[]> =>
    Promise.resolve(sets.includes(source.step) ? frames(count, { FILTER: "H", EXPTIME: 60, IMAGETYP: "Light" }) : [{}]);
const hydrogen = (...sets: string[]) => lightsOn(8, ...sets);

/** Everything the processing lines of a write-up say, in their order. */
const phrasesOf = (result: { facts: { steps: { phrases: string[] }[] } }): string[] => result.facts.steps.flatMap((line) => line.phrases);

/** What a registration and a plain stack (`PLAIN_STACK`) are said as. */
const ALIGNED_AND_STACKED = ["star alignment", "integration with Winsorized sigma clipping"];

/**
 * What a step of a tool with these settings is said as: the step is put after a stack of Hα frames, whose image
 * arrives on each of `ports`, and what leaves it on `out` (its first output, unless said) is what is described.
 */
async function said(tool: string, params: Record<string, unknown> = {}, ports: string[] = ["in_image"], out?: string): Promise<string[]> {
  const found = findTool(tool);
  assert.ok(found && found.kind !== "composite", tool);
  const leaving = out ?? found.outputs[0]?.id ?? "";
  const workflow = workflowOf(
    tool,
    {
      node_lights: step("tool_app_files"),
      node_reg: step("tool_app_register", PLAIN_REGISTRATION),
      node_int: step("tool_app_stack", PLAIN_STACK),
      node_x: step(tool, params),
      node_jpg: step("tool_app_jpeg"),
    },
    [
      "node_lights.out_files > node_reg.in_frames",
      "node_reg.out_files > node_int.in_frames",
      ...ports.map((port) => `node_int.out_image > node_x.${port}`),
      `node_x.${leaving} > node_jpg.in_image`,
    ],
  );
  const result = await writeup({
    steps: flatten(workflow),
    targets: [{ step: "node_jpg", port: "out_image" }],
    gave: hydrogen("node_lights", "node_reg"),
    settings: SETTINGS,
  });
  const phrases = phrasesOf(result);
  assert.deepEqual(phrases.slice(0, 2), ALIGNED_AND_STACKED, tool);
  return phrases.slice(2);
}

test("what a step of each Siril command is said as, by what its settings make it do", async () => {
  const FLAT_WAVELET = { layers: 4, layer1: 1, layer2: 1, layer3: 1, layer4: 1 };
  const cases: [tool: string, params: Record<string, unknown>, phrase: string][] = [
    // the stretches: which curve, found how, and of what
    ["ght", { strength: 2, intensity: 4 }, "generalised hyperbolic stretch"],
    ["ght", { strength: 2, inverse: true }, "inverse generalised hyperbolic stretch"],
    ["ght", { autoStretch: true }, "automatic generalised hyperbolic stretch"],
    ["ght", { strength: 1, colourModel: "sat", channels: "RG" }, "generalised hyperbolic stretch of the saturation"],
    ["ght", { stretch: "modasinh", strength: 2, colourModel: "even" }, "modified arcsinh stretch of the luminance"],
    [
      "ght",
      { stretch: "modasinh", strength: 2, colourModel: "human", channels: "RG" },
      "modified arcsinh stretch of the luminance of the red and green channels",
    ],
    ["ght", { strength: 2, channels: "R" }, "generalised hyperbolic stretch of the red channel"],
    ["ght", { stretch: "linstretch", blackPoint: 0.01 }, "black point adjustment"],
    ["ght", { stretch: "linstretch", autoBlackPoint: true }, "automatic black point adjustment"],
    ["ght", { stretch: "linstretch", blackPoint: 0.01, channels: "GB" }, "black point adjustment of the green and blue channels"],
    ["mtf", { mid: 0.1 }, "histogram stretch"],
    ["autostretch", {}, "automatic histogram stretch"],
    ["autoghs", {}, "automatic generalised hyperbolic stretch"],
    ["asinh", { stretch: 50 }, "arcsinh stretch"],
    // background and colour
    ["subsky", { model: "rbf" }, "background extraction (RBF model)"],
    ["subsky", { model: "polynomial", degree: 2 }, "background extraction (polynomial model)"],
    ["pcc", {}, "photometric colour calibration"],
    ["spcc", {}, "spectrophotometric colour calibration"],
    ["rmgreen", { amount: 1 }, "green removal"],
    ["satu", { amount: 0.25 }, "saturation boost"],
    ["satu", { amount: -0.5 }, "desaturation"],
    ["unpurple", {}, "purple fringe removal"],
    ["neg", {}, "inversion"],
    ["ccm", { m01: 0.1 }, "colour correction matrix"],
    // channels
    ["split", { space: "rgb" }, "channel extraction"],
    ["split", { space: "lab" }, "channel extraction (CIE L*a*b*)"],
    ["extract_Ha", {}, "Hα extraction (CFA)"],
    ["extract_HaOIII", {}, "Hα and OIII extraction (CFA)"],
    ["extract_Green", {}, "green extraction (CFA)"],
    ["split_cfa", {}, "CFA channel split"],
    // noise and detail
    ["denoise", {}, "noise reduction (NL-Bayes)"],
    ["fmedian", {}, "median filter"],
    ["epf", {}, "edge-preserving smoothing"],
    ["gauss", {}, "Gaussian blur"],
    ["rl", { method: "rl" }, "deconvolution (Richardson-Lucy)"],
    ["rl", { method: "sb" }, "deconvolution (Split Bregman)"],
    ["rl", { method: "wiener" }, "deconvolution (Wiener)"],
    ["wavelet", { ...FLAT_WAVELET, layer1: 3, layer2: 0.8 }, "wavelet sharpening"],
    ["wavelet", { ...FLAT_WAVELET, layer1: 0.5 }, "wavelet smoothing"],
    ["unsharp", {}, "unsharp mask"],
    ["clahe", {}, "local contrast enhancement (CLAHE)"],
    // stars
    ["starnet", {}, "star removal (StarNet)"],
    ["synthstar", {}, "synthetic stars"],
    ["unclipstars", {}, "star unclipping"],
    // geometry, cosmetics, astrometry
    ["crop", { leftMargin: -0.1 }, "crop"],
    ["rotate", { angle: 0.5 }, "rotation"],
    ["resample", { xSize: 0.5 }, "resampling"],
    ["binxy", {}, "binning"],
    ["find_cosme", {}, "cosmetic correction (hot and cold pixels)"],
    ["fixbanding", {}, "banding removal"],
    ["platesolve", {}, "plate solving"],
  ];
  for (const [command, params, phrase] of cases) {
    assert.deepEqual(await said(`tool_siril_${command}`, params), [phrase], `${command} ${JSON.stringify(params)}`);
  }
  assert.deepEqual(await said("tool_siril_merge_cfa", {}, ["in_cfa0", "in_cfa1", "in_cfa2", "in_cfa3"]), ["CFA channel merge"]);
  // the stars a star removal took out, taken on alone: the stars extracted, not removed
  assert.deepEqual(await said("tool_siril_starnet", {}, ["in_image"], "out_stars"), ["star extraction (StarNet)"]);
  assert.deepEqual(await said("tool_siril_pm", { expression: "I1*0.9" }), ["pixel math"]);

  // settings that give Siril nothing to run leave the image as it was: such a step is not said
  const idle: [tool: string, params: Record<string, unknown>][] = [
    ["ght", { stretchFactor: 0, autoStretch: false }],
    ["ght", { stretchType: "ST_Linear", blackPoint: 0, whitePoint: 1, autoBlackPoint: false }],
    ["mtf", { mid: 0.5 }],
    ["rmgreen", { type: "additiveMask", amount: 0 }],
    ["satu", { amount: 0 }],
    ["wavelet", FLAT_WAVELET],
    ["crop", { leftMargin: 0, topMargin: 0, rightMargin: 0, bottomMargin: 0 }],
    ["rotate", { angle: 0 }],
    // which way up the picture is shown is not processing: a half turn, a quarter turn, a mirroring
    ["rotate", { angle: 3.141593 }],
    ["rotate", { angle: -1.570796 }],
    ["mirror", {}],
    ["resample", { mode: "RelativeDimensions", xSize: 1 }],
  ];
  for (const [command, params] of idle) {
    assert.deepEqual(await said(`tool_siril_${command}`, params), [], `${command} ${JSON.stringify(params)}`);
  }
});

test("what a step of each of the app's own tools is said as", async () => {
  const cases: [tool: string, params: Record<string, unknown>, phrase: string][] = [
    ["autocrop", {}, "crop of the uncovered borders"],
    ["blurxterminator", { correct_only: false }, "deconvolution (BlurXTerminator)"],
    ["blurxterminator", { correct_only: true }, "aberration correction (BlurXTerminator)"],
    ["noisexterminator", {}, "noise reduction (NoiseXTerminator)"],
    ["starxterminator", {}, "star removal (StarXTerminator)"],
    ["curves", { points: BENT }, "curves"],
    ["curves", { points: BENT, green: false, interpolation: "linear" }, "curves (red, blue)"],
    // the image with its stars made smaller, or only paler, or split and put back as it was
    ["reducestars", { factor: 0.5, saturation: 1 }, "star reduction (StarNet)"],
    ["reducestars", { factor: 0.5, saturation: 0.5 }, "star reduction (StarNet, stars desaturated)"],
    ["reducestars", { factor: 1, saturation: 0 }, "white stars (StarNet)"],
    ["reducestars", { factor: 1, saturation: 1 }, "star separation and recombination (StarNet)"],
    // (by the tool the step is set to separate with)
    ["reducestars", { factor: 0.5, saturation: 1, separator: "starxterminator" }, "star reduction (StarXTerminator)"],
  ];
  for (const [name, params, phrase] of cases) {
    assert.deepEqual(await said(`tool_app_${name}`, params), [phrase], `${name} ${JSON.stringify(params)}`);
  }
  // its starless image alone, or its stars alone (in the colour asked for; never shrunk)
  assert.deepEqual(await said("tool_app_reducestars", { factor: 0.5 }, ["in_image"], "out_starless"), ["star removal (StarNet)"]);
  assert.deepEqual(await said("tool_app_reducestars", { factor: 0.5, saturation: 0 }, ["in_image"], "out_stars"), [
    "star extraction (StarNet, white stars)",
  ]);
  // or its stars made smaller, apart from the image (a factor of 1 makes none smaller)
  assert.deepEqual(await said("tool_app_reducestars", { factor: 0.5, saturation: 0 }, ["in_image"], "out_stars_reduced"), [
    "star extraction (StarNet, stars reduced, white stars)",
  ]);
  assert.deepEqual(await said("tool_app_reducestars", { factor: 1 }, ["in_image"], "out_stars_reduced"), ["star extraction (StarNet)"]);
  assert.deepEqual(await said("tool_app_starxterminator", {}, ["in_image"], "out_stars"), ["star extraction (StarXTerminator)"]);
  // a blend of images of one channel has no sides to name
  assert.deepEqual(await said("tool_app_blend", {}, ["in_a", "in_b"]), ["weighted blend"]);
  assert.deepEqual(await said("tool_app_blend", { mode: "screen" }, ["in_a", "in_b"]), ["screen blend"]);

  // a step that changes nothing is not said: a straight curve, or one on no channel, a stretch that moves nothing
  assert.deepEqual(await said("tool_app_curves"), []);
  assert.deepEqual(await said("tool_app_curves", { points: BENT, red: false, green: false, blue: false }), []);
  assert.deepEqual(await said("tool_siril_mtf", { low: 0, mid: 0.5, high: 1 }), []);
  // nor is what only looks at the image, or makes something for another step
  for (const name of ["lightnessmask", "backgroundmask", "tiff"]) assert.deepEqual(await said(`tool_app_${name}`), [], name);
});

/**
 * What the preprocessing of a channel with these settings is said as: Hα lights calibrated with a master of each
 * kind in `masters`, the bad ones dropped if the selection has settings, registered and stacked.
 */
async function preprocessing(settings: {
  masters?: ("bias" | "dark" | "flat")[];
  calibrate?: Record<string, unknown>;
  subframes?: Record<string, unknown>;
  register?: Record<string, unknown>;
  stack?: Record<string, unknown>;
  /** How many lights there are (8, unless said). */
  lights?: number;
}): Promise<string[]> {
  const nodes: Record<string, unknown> = {
    node_lights: step("tool_app_files"),
    node_cal: step("tool_app_calibrate", { ...PLAIN_CALIBRATION, ...settings.calibrate }),
    node_reg: step("tool_app_register", { ...PLAIN_REGISTRATION, ...settings.register }),
    node_int: step("tool_app_stack", { ...PLAIN_STACK, ...settings.stack }),
  };
  const lines = ["node_lights.out_files > node_cal.in_frames", "node_reg.out_files > node_int.in_frames"];
  for (const master of settings.masters ?? []) {
    nodes[`node_${master}_frames`] = step("tool_app_files");
    nodes[`node_master_${master}`] = step("tool_app_stack");
    lines.push(
      `node_${master}_frames.out_files > node_master_${master}.in_frames`,
      `node_master_${master}.out_image > node_cal.in_${master}`,
    );
  }
  if (settings.subframes) {
    nodes["node_sub"] = step("tool_app_subframes", settings.subframes);
    lines.push("node_cal.out_files > node_sub.in_frames", "node_sub.out_files > node_reg.in_frames");
  } else lines.push("node_cal.out_files > node_reg.in_frames");
  const workflow = workflowOf("Preprocessing", nodes, lines);
  const result = await writeup({
    steps: flatten(workflow),
    targets: [{ step: "node_int", port: "out_image" }],
    gave: lightsOn(settings.lights ?? 8, "node_lights", "node_cal", "node_sub", "node_reg"),
    settings: SETTINGS,
  });
  return phrasesOf(result);
}

test("calibration, subframe selection, registration and stacking, each said by its settings", async () => {
  const [aligned = "", stacked = ""] = ALIGNED_AND_STACKED;
  const cosmetic = "cosmetic correction (hot and cold pixels)";
  // the masters that arrive, and what Siril does to the frames in the same pass
  assert.deepEqual(await preprocessing({ masters: ["dark"] }), ["calibration with a master dark", cosmetic, aligned, stacked]);
  assert.deepEqual((await preprocessing({ masters: ["bias", "dark", "flat"] })).slice(0, 2), [
    "calibration with a master bias, dark and flat",
    cosmetic,
  ]);
  assert.deepEqual((await preprocessing({ masters: ["flat", "bias"] })).slice(0, 2), ["calibration with a master bias and flat", aligned]);
  assert.deepEqual((await preprocessing({ masters: ["dark"], calibrate: { coldSigma: 0 } }))[1], "cosmetic correction (hot pixels)");
  assert.deepEqual((await preprocessing({ masters: ["dark"], calibrate: { hotSigma: 0, coldSigma: 0 } }))[1], aligned);
  assert.deepEqual((await preprocessing({ masters: ["dark", "flat"], calibrate: { cosmetic: "none", debayer: true } })).slice(0, 3), [
    "calibration with a master dark and flat",
    "debayering",
    aligned,
  ]);
  assert.deepEqual(
    (await preprocessing({ masters: ["flat"], calibrate: { biasLevel: "64*$OFFSET" } }))[0],
    "calibration with a synthetic bias and a master flat",
  );
  // (a bias level beside a master bias is not used)
  assert.deepEqual((await preprocessing({ masters: ["bias"], calibrate: { biasLevel: "500" } }))[0], "calibration with a master bias");

  // the limits a subframe selection has, not those at 0
  const selection = async (subframes: Record<string, unknown>): Promise<string | undefined> =>
    (await preprocessing({ masters: ["dark"], subframes }))[2];
  const limits = { maxFwhm: 30, maxEccentricity: 0.7, minStars: 50, minPsfSignal: 50, maxNoise: 0, approval: "", weighting: "none" };
  assert.equal(await selection(limits), "subframe selection (FWHM, eccentricity, star count, PSF signal)");
  const none = { ...limits, maxFwhm: 0, maxEccentricity: 0, minStars: 0, minPsfSignal: 0 };
  assert.equal(await selection({ ...none, maxNoise: 20, approval: "Stars > 100" }), "subframe selection (noise, approval expression)");
  assert.equal(await selection(none), "subframe selection");

  assert.equal((await preprocessing({ masters: ["dark"], register: { drizzle: true, scale: 2 } }))[2], "star alignment with drizzle");

  // a stack: its rejection, what it weighs the frames by (an average with rejection only), the frames it leaves out
  const stack = async (settings: Record<string, unknown>): Promise<string | undefined> =>
    (await preprocessing({ masters: ["dark"], stack: settings })).at(-1);
  assert.equal(await stack({ weighting: "noise" }), "integration with Winsorized sigma clipping, weighted by noise");
  assert.equal(await stack({ rejection: "sigma", weighting: "wfwhm" }), "integration with sigma clipping, weighted by FWHM");
  assert.equal(await stack({ rejection: "mad" }), "integration with MAD clipping");
  assert.equal(await stack({ rejection: "median" }), "integration with median sigma clipping");
  assert.equal(await stack({ rejection: "linear" }), "integration with linear fit clipping");
  assert.equal(await stack({ rejection: "generalized" }), "integration with ESD rejection");
  assert.equal(await stack({ rejection: "percentile" }), "integration with percentile clipping");
  assert.equal(await stack({ rejection: "none" }), "integration");
  // left to the stack, the rejection goes by how many frames there are (none yet: not known which)
  const chosen = async (lights: number): Promise<string | undefined> =>
    (await preprocessing({ masters: ["dark"], stack: { rejection: "auto" }, lights })).at(-1);
  assert.equal(await chosen(5), "integration with percentile clipping");
  assert.equal(await chosen(6), "integration with Winsorized sigma clipping");
  assert.equal(await chosen(49), "integration with Winsorized sigma clipping");
  assert.equal(await chosen(50), "integration with ESD rejection");
  assert.equal(await chosen(0), "integration with pixel rejection");
  assert.equal(await stack({ rejection: "none", weighting: "nbstars" }), "integration weighted by star count");
  // (Siril weighs by noise only what it normalizes itself)
  assert.equal(await stack({ weighting: "noise", normalization: "none" }), "integration with Winsorized sigma clipping");
  assert.equal(await stack({ method: "med" }), "median integration");
  assert.equal(await stack({ method: "sum", weighting: "noise" }), "sum integration");
  assert.equal(await stack({ method: "max" }), "maximum integration");
  assert.equal(
    await stack({ rejection: "linear", weighting: "noise", filterFwhm: "90%", filterRoundness: "2k" }),
    "integration with linear fit clipping, weighted by noise (frames filtered by FWHM and roundness)",
  );

  // a stack that weighs by the number in each frame's header: the weight a subframe selection before it wrote
  // there, or else what that number is by itself
  const byHeader = async (subframes?: Record<string, unknown>): Promise<string[]> =>
    (await preprocessing({ masters: ["dark"], ...(subframes ? { subframes } : {}), stack: { weighting: "nbstack" } })).slice(2);
  const counted = "integration with Winsorized sigma clipping, weighted by the number of frames stacked into each";
  assert.deepEqual(await byHeader(), [aligned, counted]);
  assert.deepEqual(await byHeader({ ...none, weighting: "keyword", weightKeyword: "STACKCNT", weightExpression: "PSFSignalWeight" }), [
    // (the stack says what the frames are weighed by: the selection does not say it again)
    "subframe selection",
    aligned,
    "integration with Winsorized sigma clipping, weighted by PSF signal",
  ]);
  assert.deepEqual(await byHeader({ ...limits, weighting: "keyword", weightKeyword: "STACKCNT", weightExpression: "SNRWeight / FWHM" }), [
    "subframe selection (FWHM, eccentricity, star count, PSF signal)",
    aligned,
    "integration with Winsorized sigma clipping, weighted by the subframe selection's weights",
  ]);
  // (weights no stack says it weighs by are said by the selection)
  assert.deepEqual((await byHeader({ ...none, weighting: "keyword", weightKeyword: "SSWEIGHT" }))[0], "subframe selection and weighting");
  // (weights under a keyword Siril's stack does not read, and a selection that writes none)
  assert.deepEqual((await byHeader({ ...none, weighting: "keyword", weightKeyword: "SSWEIGHT" })).at(-1), counted);
  assert.deepEqual(await byHeader({ ...none, weighting: "none" }), ["subframe selection", aligned, counted]);
});

test("the frames a stack left out itself are not counted, where its run says how many it stacked", async () => {
  const workflow = workflowOf(
    "Filtered",
    {
      node_lights: step("tool_app_files"),
      node_reg: step("tool_app_register", PLAIN_REGISTRATION),
      node_int: step("tool_app_stack", { ...PLAIN_STACK, filterFwhm: "80%" }),
    },
    ["node_lights.out_files > node_reg.in_frames", "node_reg.out_files > node_int.in_frames"],
  );
  const steps = flatten(workflow);
  const light = { FILTER: "H", EXPTIME: 60, IMAGETYP: "Light" };
  const described = (lights: Keywords[], reported?: (id: string) => StepResults | undefined) =>
    writeup({
      steps,
      targets: [{ step: "node_int", port: "out_image" }],
      // (Register gives every frame here: 10 of 10 reach the stack)
      gave: (source) => Promise.resolve(source.step === "node_int" ? [{}] : lights),
      settings: SETTINGS,
      ...(reported ? { reported } : {}),
    });
  const stack = (stacked: number): StepResults => ({
    kind: "integration",
    rejection: "winsorized sigma clipping",
    rejected: [],
    stacked,
    total: 10,
    noise: null,
  });
  const capture = (markdown: string): string | undefined => markdown.split("\n").find((line) => line.includes(" of Hα"));

  // nothing said of the run: every frame that reached the stack counts
  assert.equal(capture((await described(frames(10, light))).markdown), "- 10 × 60 s of Hα (10 min)");
  // the stack kept the best 80 % by FWHM
  const asked: string[] = [];
  const filtered = await described(frames(10, light), (id) => {
    asked.push(id);
    return id === "node_int" ? stack(8) : undefined;
  });
  assert.equal(capture(filtered.markdown), "- 8 × 60 s of Hα (8 min) — 8 of 10 subs kept");
  assert.deepEqual(asked, ["node_int"]);
  assert.deepEqual(phrasesOf(filtered), ["star alignment", "integration with Winsorized sigma clipping (frames filtered by FWHM)"]);
  // a run that stacked them all, and one that is of another kind of step, change nothing
  assert.equal(capture((await described(frames(10, light), () => stack(10))).markdown), "- 10 × 60 s of Hα (10 min)");
  assert.equal(
    capture((await described(frames(10, light), () => ({ kind: "registration", reference: null, frames: [] }))).markdown),
    "- 10 × 60 s of Hα (10 min)",
  );
  // frames of two exposures: which of them were left out the stack does not say, so they are counted as they arrived
  const mixed = [...frames(6, light), ...frames(4, { ...light, EXPTIME: 120 })];
  assert.equal(capture((await described(mixed, () => stack(8))).markdown), "- 6 × 60 s + 4 × 120 s of Hα (14 min)");
});

test("a step under a mask says what the mask is, and which way round", async () => {
  const workflow = workflowOf(
    "Masked",
    {
      node_lights: step("tool_app_files"),
      node_reg: step("tool_app_register", PLAIN_REGISTRATION),
      node_int: step("tool_app_stack", PLAIN_STACK),
      // a lightness mask made inverted
      node_dark_parts: step("tool_app_lightnessmask", { invert: true }),
      node_a: step("tool_app_curves", { points: BENT }),
      // a sky mask
      node_sky: step("tool_app_backgroundmask"),
      node_b: step("tool_app_noisexterminator"),
      // the stars a star removal took out, reshaped by a curve, and turned round where they are used
      node_stars: step("tool_siril_starnet"),
      node_wider: step("tool_app_curves", { points: BENT }),
      node_c: step("tool_siril_unsharp", { invertMask: true }),
      // a lightness mask turned round by an Invert step, and round again where it is used
      node_bright_parts: step("tool_app_lightnessmask"),
      node_negative: step("tool_siril_neg"),
      node_d: step("tool_siril_satu", { invertMask: true }),
      node_e: step("tool_siril_mtf", { mid: 0.2 }),
    },
    [
      "node_lights.out_files > node_reg.in_frames",
      "node_reg.out_files > node_int.in_frames",
      "node_int.out_image > node_dark_parts.in_image",
      "node_int.out_image > node_a.in_image",
      "node_dark_parts.out_image > node_a.in_mask",
      "node_a.out_image > node_sky.in_image",
      "node_a.out_image > node_b.in_image",
      "node_sky.out_image > node_b.in_mask",
      "node_b.out_image > node_stars.in_image",
      "node_stars.out_stars > node_wider.in_image",
      "node_b.out_image > node_c.in_image",
      "node_wider.out_image > node_c.in_mask",
      "node_c.out_image > node_bright_parts.in_image",
      "node_bright_parts.out_image > node_negative.in_image",
      "node_c.out_image > node_d.in_image",
      "node_negative.out_image > node_d.in_mask",
      "node_d.out_image > node_e.in_image",
      "node_negative.out_image > node_e.in_mask",
    ],
  );
  const result = await writeup({
    steps: flatten(workflow),
    targets: [{ step: "node_e", port: "out_image" }],
    gave: hydrogen("node_lights", "node_reg"),
    settings: SETTINGS,
  });
  // (what makes the masks is done to no image: the star removal, the curve on the stars, the Invert step are not said)
  assert.deepEqual(phrasesOf(result), [
    ...ALIGNED_AND_STACKED,
    "curves under an inverted lightness mask",
    "noise reduction (NoiseXTerminator) under a sky mask",
    "unsharp mask, stars protected by a star mask",
    "saturation boost under a lightness mask",
    "histogram stretch under an inverted lightness mask",
  ]);
});

test("Pixel math: a gradient taken out with a flattened copy, a step by the name it was given, another channel brought in", async () => {
  const nodes: Record<string, unknown> = { node_raw: step("tool_app_files") };
  const lines: string[] = [];
  for (const id of ["h", "o"]) {
    nodes[`node_sel_${id}`] = step("tool_app_select", { filter: id });
    nodes[`node_reg_${id}`] = step("tool_app_register", PLAIN_REGISTRATION);
    nodes[`node_int_${id}`] = step("tool_app_stack", PLAIN_STACK);
    lines.push(
      `node_raw.out_files > node_sel_${id}.in_files`,
      `node_sel_${id}.out_files > node_reg_${id}.in_frames`,
      `node_reg_${id}.out_files > node_int_${id}.in_frames`,
    );
  }
  Object.assign(nodes, {
    // Hα: the image itself flattened by a polynomial, and what that took out taken out of it by an expression
    node_flat_h: step("tool_siril_subsky", { model: "polynomial" }),
    node_take_h: step("tool_siril_pm", { expression: "I1 - I3 + I2" }),
    // OIII: a blurred copy flattened
    node_blur_o: step("tool_siril_gauss", { sigma: 8 }),
    node_flat_o: step("tool_siril_subsky"),
    node_take_o: step("tool_siril_pm", { expression: "I1 - I2 + I3" }),
    node_lift_o: named("Lift the faint shell", step("tool_siril_pm", { expression: "I1^0.9" })),
    // one expression for all channels that reads another channel says no more than that it does
    node_less_o: step("tool_siril_pm", { expression: "max(0, I1 - 0.1*I2)" }),
    // Hα as a colour image, and OIII put into two of its channels, an expression each
    node_tint: step("tool_siril_rgbcomp"),
    node_both: step("tool_siril_pm", {
      expressionRed: "I1",
      expressionGreen: "I1 + 0.5*I2",
      expressionBlue: "I1 + 0.5*I2",
      singleExpression: false,
    }),
  });
  lines.push(
    "node_int_h.out_image > node_flat_h.in_image",
    "node_int_h.out_image > node_take_h.in_image",
    "node_flat_h.out_image > node_take_h.in_i2",
    "node_int_h.out_image > node_take_h.in_i3",
    "node_int_o.out_image > node_blur_o.in_image",
    "node_blur_o.out_image > node_flat_o.in_image",
    "node_int_o.out_image > node_take_o.in_image",
    "node_blur_o.out_image > node_take_o.in_i2",
    "node_flat_o.out_image > node_take_o.in_i3",
    "node_take_o.out_image > node_lift_o.in_image",
    "node_lift_o.out_image > node_less_o.in_image",
    "node_take_h.out_image > node_less_o.in_i2",
    ...["r", "g", "b"].map((port) => `node_take_h.out_image > node_tint.in_${port}`),
    "node_tint.out_image > node_both.in_image",
    "node_less_o.out_image > node_both.in_i2",
  );
  const result = await writeup({
    steps: flatten(workflowOf("Shell", nodes, lines)),
    targets: [{ step: "node_both", port: "out_image" }],
    gave: (source) =>
      Promise.resolve(
        /^node_(sel|reg)_/.test(source.step) ? frames(3, { FILTER: source.step.endsWith("h") ? "H" : "O", EXPTIME: 60 }) : [{}],
      ),
    settings: SETTINGS,
  });
  assert.deepEqual(result.markdown.slice(result.markdown.indexOf("**Processing")).split("\n"), [
    "**Processing:**",
    "- Each channel: star alignment, integration with Winsorized sigma clipping",
    "- Hα: gradient removal (polynomial model of the image)",
    // (the blur and the background extraction of the copy are how the gradient was found, not steps)
    "- OIII: gradient removal (RBF model of a copy), lift the faint shell (pixel math)",
    "- Combined: channel combination (Hα→R, Hα→G, Hα→B), pixel math with Hα, OIII added to the green and blue channels (pixel math)",
  ]);
});

test("a tool that has no words of its own in the write-up is said by its name", async () => {
  const workflow = workflowOf(
    "Unknown",
    {
      node_lights: step("tool_app_files"),
      node_reg: step("tool_app_register", PLAIN_REGISTRATION),
      node_int: step("tool_app_stack", PLAIN_STACK),
      node_x: step("tool_siril_gauss"),
      node_y: step("tool_siril_gauss"),
    },
    [
      "node_lights.out_files > node_reg.in_frames",
      "node_reg.out_files > node_int.in_frames",
      "node_int.out_image > node_x.in_image",
      "node_x.out_image > node_y.in_image",
    ],
  );
  // (a tool the write-up was never told of: a tool there is, under another id and name)
  const renamed = (flat: FlatStep, id: `tool_app_${string}`, name: string): FlatStep => ({
    ...flat,
    tool: {
      id,
      kind: "custom",
      version: 1,
      name,
      categories: flat.tool.categories,
      inputs: flat.tool.inputs,
      outputs: flat.tool.outputs,
      fields: {},
    },
  });
  const steps = new Map(flatten(workflow));
  const [x, y] = [steps.get("node_x"), steps.get("node_y")];
  assert.ok(x && y);
  steps.set("node_x", renamed(x, "tool_app_halos", "Halo repair"));
  steps.set("node_y", renamed(y, "tool_app_hdr", "HDR compression"));
  const result = await writeup({
    steps,
    targets: [{ step: "node_y", port: "out_image" }],
    gave: hydrogen("node_lights", "node_reg"),
    settings: SETTINGS,
  });
  // (lower-cased as a word in a sentence is; an acronym keeps its capitals)
  assert.deepEqual(phrasesOf(result), [...ALIGNED_AND_STACKED, "halo repair", "HDR compression"]);
});

test("the night a frame was taken in, by the date of its evening", () => {
  // the site's longitude, else the local time, else the UTC date
  assert.equal(nightOf({ "DATE-OBS": "2026-10-07T05:03:23.376567", SITELONG: -111.759 }), "2026-10-06");
  assert.equal(nightOf({ "DATE-OBS": "2026-10-06T21:00:00", SITELONG: 13.4 }), "2026-10-06");
  assert.equal(nightOf({ "DATE-OBS": "2026-10-07T01:30:00", SITELONG: 13.4 }), "2026-10-06");
  assert.equal(nightOf({ "DATE-OBS": "2026-10-07T05:03:23", "DATE-LOC": "2026-10-06T23:03:23" }), "2026-10-06");
  assert.equal(nightOf({ "DATE-OBS": "2026-10-07T05:03:23" }), "2026-10-07");
  assert.equal(nightOf({}), "");
});

test("catalogue designations as they are written; anything else is not one", () => {
  assert.deepEqual(["ngc7380", "NGC 7380", "m31", "M 42", "sh2_155", "IC1396A", "Wizard", "Pacman 2", ""].map(designation), [
    "NGC 7380",
    "NGC 7380",
    "M31",
    "M42",
    "Sh2-155",
    "IC 1396A",
    undefined,
    undefined,
    undefined,
  ]);
});

test("filters and lengths of time as a post says them", () => {
  assert.deepEqual(["H", "Ha", "O3", "s2", "Lum", "Red", "", undefined].map(filterName), [
    "Hα",
    "Hα",
    "OIII",
    "SII",
    "L",
    "Red",
    "unfiltered",
    "unfiltered",
  ]);
  assert.deepEqual([4320, 7200, 2700, 20].map(duration), ["1 h 12 min", "2 h", "45 min", "20 s"]);
});

test("the write-up's own Markdown as plain HTML: title, bold labels, bullets, numbered steps, everything escaped", () => {
  const markdown =
    "**M31 & co**\n\n**Capture (2026-11-01):**\n- 18 × 60 s of L (18 min)\n- Total integration: 1 h\n\n**Processing (Siril + Fasterism 0.0.1):**\nEach channel (L, R):\n1. Calibration <with> master dark\n2. Registration\nCombined image:\n3. LRGB combination\n";
  assert.equal(
    writeupHtml(markdown),
    [
      "<h3>M31 &amp; co</h3>",
      "<p><strong>Capture (2026-11-01):</strong></p>",
      "<ul>",
      "<li>18 × 60 s of L (18 min)</li>",
      "<li>Total integration: 1 h</li>",
      "</ul>",
      "<p><strong>Processing (Siril + Fasterism 0.0.1):</strong></p>",
      "<p>Each channel (L, R):</p>",
      "<ol>",
      "<li>Calibration &lt;with&gt; master dark</li>",
      "<li>Registration</li>",
      "</ol>",
      "<p>Combined image:</p>",
      "<ol>",
      "<li>LRGB combination</li>",
      "</ol>",
    ].join("\n"),
  );
});
