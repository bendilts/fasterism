import assert from "node:assert/strict";
import { test } from "node:test";
import { isAbandonPreviewRequest, isPreviewRegion, isRealPreview, realPreviewPictureUrl } from "../src/realpreview.ts";
import type { FieldDefinition } from "../src/tool/field.ts";
import { extraOutputs } from "../src/tool/outputs.ts";
import {
  centreBox,
  CROP_MAX,
  CROP_MIN,
  fittedBox,
  layeredSetting,
  REAL_PREVIEWS,
  realPreviewOf,
  reductionFactor,
  scaledSetting,
} from "../src/tool/realpreview.ts";
import { findTool } from "../src/tool/registry.ts";

const IMAGE = { width: 6000, height: 4000 };

test("a crop starts in the middle of the image, as large as it says or as the image is", () => {
  assert.deepEqual(centreBox(IMAGE), { left: 2744, top: 1744, right: 3256, bottom: 2256 });
  assert.deepEqual(centreBox(IMAGE, 100), { left: 2950, top: 1950, right: 3050, bottom: 2050 });
  // an odd margin goes to the right and the bottom
  assert.deepEqual(centreBox({ width: 601, height: 300 }), { left: 44, top: 0, right: 556, bottom: 300 });
  assert.deepEqual(centreBox({ width: 200, height: 100 }), { left: 0, top: 0, right: 200, bottom: 100 });
});

test("a rectangle drawn is fitted to what can be previewed: whole pixels, inside the image, not too small or too large", () => {
  const fits = { left: 100, top: 200, right: 700, bottom: 500 };
  assert.deepEqual(fittedBox(fits, IMAGE), fits);
  // drawn from right to left, and with fractions
  assert.deepEqual(fittedBox({ left: 700.4, top: 500, right: 99.6, bottom: 200 }, IMAGE), fits);
  // too small: it grows about its middle, and stays inside
  assert.deepEqual(fittedBox({ left: 1000, top: 1000, right: 1004, bottom: 1010 }, IMAGE), {
    left: 1002 - CROP_MIN / 2,
    top: 1005 - CROP_MIN / 2,
    right: 1002 + CROP_MIN / 2,
    bottom: 1005 + CROP_MIN / 2,
  });
  assert.deepEqual(fittedBox({ left: 0, top: 0, right: 2, bottom: 2 }, IMAGE), { left: 0, top: 0, right: CROP_MIN, bottom: CROP_MIN });
  // too large: cut about its middle
  assert.deepEqual(fittedBox({ left: 0, top: 0, right: 6000, bottom: 4000 }, IMAGE), {
    left: 3000 - CROP_MAX / 2,
    top: 2000 - CROP_MAX / 2,
    right: 3000 + CROP_MAX / 2,
    bottom: 2000 + CROP_MAX / 2,
  });
  // outside the image: moved in
  assert.deepEqual(fittedBox({ left: 5900, top: -50, right: 6100, bottom: 150 }, IMAGE), { left: 5800, top: 0, right: 6000, bottom: 200 });
  // an image smaller than the least is previewed whole
  assert.deepEqual(fittedBox({ left: 3, top: 3, right: 5, bottom: 5 }, { width: 20, height: 10 }), {
    left: 0,
    top: 0,
    right: 20,
    bottom: 10,
  });
});

test("the whole image is reduced by a whole factor, and a setting counted in pixels with it", () => {
  assert.equal(reductionFactor(IMAGE), 6); // 6000 / 1024 = 5.86
  assert.equal(reductionFactor(IMAGE, 2000), 3);
  assert.equal(reductionFactor({ width: 1024, height: 700 }), 1);
  assert.equal(reductionFactor({ width: 1025, height: 2049 }), 3);
  assert.equal(reductionFactor({ width: 10, height: 10 }, 0), 10);

  const radius = { integer: true, min: 1, max: 512 };
  assert.equal(scaledSetting(64, 4, radius), 16);
  assert.equal(scaledSetting(10, 4, radius), 3); // 2.5 rounds up
  assert.equal(scaledSetting(2, 6, radius), 1); // never below what the setting takes
  assert.equal(scaledSetting(5000, 2, radius), 512);
  assert.equal(scaledSetting(2.5, 4, { integer: false, min: 0.1 }), 0.625);
  assert.equal(scaledSetting(0.2, 4, { integer: false, min: 0.1 }), 0.1);
  assert.equal(scaledSetting(3, 1, { integer: false }), 3);
});

test("a number of layers, each twice the scale of the one before, is one fewer for each halving of the image", () => {
  const layers = { min: 2, max: 16 };
  assert.equal(layeredSetting(6, 1, layers), 6);
  assert.equal(layeredSetting(6, 2, layers), 5);
  assert.equal(layeredSetting(6, 4, layers), 4);
  // a factor that is no power of two is taken as the nearest: 6 as 8 (log2 6 = 2.58), 3 as 4 (1.58), 5 as 4 (2.32)
  assert.equal(layeredSetting(6, 6, layers), 3);
  assert.equal(layeredSetting(6, 3, layers), 4);
  assert.equal(layeredSetting(6, 5, layers), 4);
  // never fewer than the setting takes, nor more
  assert.equal(layeredSetting(3, 8, layers), 2);
  assert.equal(layeredSetting(16, 2, layers), 15);
  assert.equal(layeredSetting(40, 1, layers), 16);
  assert.equal(layeredSetting(5.6, 1, {}), 6);
});

test("a tool has a real preview if the table names it, by its id", () => {
  assert.equal(realPreviewOf("tool_siril_unsharp"), REAL_PREVIEWS["tool_siril_unsharp"]);
  assert.deepEqual(realPreviewOf("tool_siril_unsharp"), { forms: ["crop"] });
  assert.equal(realPreviewOf("tool_siril_nosuchcommand"), undefined);
  assert.equal(realPreviewOf("tool_app_jpeg"), undefined);
  // (a name every object has is no tool)
  assert.equal(realPreviewOf("toString"), undefined);
  assert.equal(realPreviewOf("constructor"), undefined);
  // a command alone is not what the table is keyed by
  assert.equal(realPreviewOf("unsharp"), undefined);
});

test("every entry of the table is of a tool there is, and names inputs, outputs and settings that tool has", () => {
  for (const [id, spec] of Object.entries(REAL_PREVIEWS)) {
    const tool = findTool(id);
    assert.ok(tool && tool.kind !== "composite", `${id} has a real preview and is no tool there is`);
    const inputs: readonly { readonly id: string; readonly kind: string }[] = tool.inputs;
    const outputs: readonly string[] = tool.outputs.map((port) => port.id);
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    assert.ok(spec.forms.length > 0, id);
    assert.equal(new Set(spec.forms).size, spec.forms.length, id);
    // what is previewed arrives on an input, and the step gives an image
    const source = spec.source ?? "in_image";
    assert.ok(
      inputs.some((port) => port.id === source),
      `${id} has no input ${source}`,
    );
    assert.ok(outputs.includes("out_image"), `${id} gives no image`);
    for (const whole of spec.whole ?? []) {
      assert.ok(
        inputs.some((port) => port.id === whole && port.kind === "file"),
        `${id} has no input ${whole}`,
      );
      assert.notEqual(whole, source, id);
    }
    // an image that is never reduced with the picture is previewed on a crop only
    if (spec.whole !== undefined) assert.deepEqual(spec.forms, ["crop"], id);
    for (const picture of spec.pictures ?? []) {
      assert.match(picture.name, /^[a-z0-9_]{1,40}$/, id);
      assert.ok(picture.name !== "before" && picture.name !== "after", id);
      assert.ok(picture.label.length > 0, id);
      assert.ok(outputs.includes(picture.port), `${id} has no output ${picture.port}`);
      assert.notEqual(picture.port, "out_image", id);
      assert.ok(
        extraOutputs(id).some((extra) => extra.port === picture.port),
        `${id}: ${picture.port} is no extra output`,
      );
    }
    assert.equal(new Set((spec.pictures ?? []).map((picture) => picture.name)).size, (spec.pictures ?? []).length, id);
    for (const setting of [...(spec.scaled ?? []), ...(spec.layers ?? [])]) {
      assert.equal(fields[setting]?.type, "number", `${id}.${setting}`);
    }
    for (const setting of Object.keys(spec.params ?? {})) assert.ok(Object.hasOwn(fields, setting), `${id}.${setting}`);
    if (spec.evenCrop !== undefined) assert.equal(fields[spec.evenCrop]?.type, "boolean", `${id}.${spec.evenCrop}`);
    if (spec.cropMin !== undefined) assert.ok(spec.cropMin > CROP_MIN && spec.cropMin <= CROP_MAX, id);
    if (spec.reducedSize !== undefined) assert.ok(spec.reducedSize >= 16 && spec.reducedSize <= 8192, id);
    // a caution is said of a form the tool offers
    for (const form of Object.keys(spec.caution ?? {})) assert.ok((spec.forms as readonly string[]).includes(form), `${id}: ${form}`);
    for (const overlay of spec.overlays ?? []) {
      const names = ["before", "after", ...(spec.pictures ?? []).map((picture) => picture.name)];
      assert.ok(names.includes(overlay.image) && names.includes(overlay.mask) && !names.includes(overlay.name), id);
    }
  }
});

test("what works locally is judged on a rectangle at full size; what measures the whole frame on the image reduced", () => {
  for (const id of [
    "tool_siril_denoise",
    "tool_siril_unsharp",
    "tool_siril_wavelet",
    "tool_siril_epf",
    "tool_siril_fmedian",
    "tool_siril_gauss",
    "tool_siril_unpurple",
    "tool_siril_synthstar",
    "tool_siril_rl",
    "tool_app_noisexterminator",
    "tool_app_blurxterminator",
  ]) {
    assert.deepEqual(realPreviewOf(id)?.forms, ["crop"], id);
  }
  for (const id of ["tool_siril_subsky", "tool_siril_autostretch", "tool_siril_autoghs"]) {
    assert.deepEqual(realPreviewOf(id)?.forms, ["reduced"], id);
  }
  // either way, the first being what a step starts with
  assert.deepEqual(realPreviewOf("tool_siril_clahe")?.forms, ["reduced", "crop"]);
  assert.deepEqual(realPreviewOf("tool_siril_fixbanding")?.forms, ["reduced", "crop"]);
  // a stretch is shown as it is beside a linear image, not under the screen stretch again
  for (const id of ["tool_siril_autostretch", "tool_siril_autoghs", "tool_siril_clahe"])
    assert.equal(realPreviewOf(id)?.after, "as-is", id);
});

test("a network that works on tiles is given a rectangle large enough; a star remover shows its stars beside what is left", () => {
  assert.equal(realPreviewOf("tool_app_noisexterminator")?.cropMin, 256);
  assert.equal(realPreviewOf("tool_app_blurxterminator")?.cropMin, 256);
  assert.match(realPreviewOf("tool_app_blurxterminator")?.caution?.crop ?? "", /automatic PSF is measured on the stars of the rectangle/);
  for (const id of ["tool_siril_starnet", "tool_app_starxterminator"]) {
    const spec = realPreviewOf(id);
    assert.equal(spec?.cropMin, 512, id);
    // the stars' black is the level of the sky: the clipping meant for the sky would hide everything faint
    assert.deepEqual(spec?.pictures, [{ name: "stars", label: "Stars", port: "out_stars", show: "unclipped" }], id);
  }
  // a PSF is given to a deconvolution as it is, never cut with the image
  const deconvolution = realPreviewOf("tool_siril_rl");
  assert.deepEqual(deconvolution?.whole, ["in_psf"]);
  assert.match(deconvolution?.caution?.crop ?? "", /made from the rectangle alone/);
  // the background extraction comes with its real values, for the hard stretch a gradient is judged under
  const background = realPreviewOf("tool_siril_subsky");
  assert.equal(background?.values, true);
  assert.match(background?.caution?.reduced ?? "", /samples are laid out on the reduced image/);
  for (const [id, spec] of Object.entries(REAL_PREVIEWS)) if (id !== "tool_siril_subsky") assert.notEqual(spec.values, true, id);
});

test("the shapes of the preview routes", () => {
  assert.ok(isPreviewRegion({ kind: "crop", left: 0, top: 0, right: 512, bottom: 512 }));
  assert.ok(isPreviewRegion({ kind: "reduced", size: 1024 }));
  assert.ok(!isPreviewRegion({ kind: "crop", left: 10, top: 0, right: 10, bottom: 512 }));
  assert.ok(!isPreviewRegion({ kind: "crop", left: -1, top: 0, right: 10, bottom: 512 }));
  assert.ok(!isPreviewRegion({ kind: "crop", left: 0.5, top: 0, right: 10, bottom: 512 }));
  assert.ok(!isPreviewRegion({ kind: "reduced", size: 4 }));
  assert.ok(!isPreviewRegion({ kind: "whole" }));
  assert.ok(isRealPreview({ status: "abandoned" }));
  assert.ok(!isRealPreview({ status: "done" }));
  assert.ok(isAbandonPreviewRequest({ session: "a" }));
  assert.ok(!isAbandonPreviewRequest({ session: "" }));
  assert.equal(realPreviewPictureUrl("abc", "after"), "/api/previews/abc/after.jpg");
});
