// The stars of a stretch (tool/stretchstars.ts): given the curve the image is given, so that screened back they are
// what the curve makes of the image with its stars.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ghsSettingsOf } from "../src/tool/ghs.ts";
import { layoutOf } from "../src/tool/layout.ts";
import { findTool } from "../src/tool/registry.ts";
import { GHT, AUTOSTRETCH, MTF } from "../src/tool/siril.ts";
import { sirilScript } from "../src/tool/sirilscript.ts";
import { curvesScript } from "../src/tool/curvesscript.ts";
import { screened, STARS_IN, STARS_OUT, STRETCHES_WITH_STARS, stretchedStarsPixel, unscreened } from "../src/tool/stretchstars.ts";

const screen = (a: number, b: number): number => 1 - (1 - a) * (1 - b);

test("every stretch with the stars ports has both, the stars input optional", () => {
  for (const id of STRETCHES_WITH_STARS) {
    const tool = findTool(id);
    assert.ok(tool && tool.kind !== "composite", id);
    const input = tool.inputs.find((port) => port.id === STARS_IN);
    assert.equal(input?.optional, true, id);
    assert.ok(
      tool.outputs.some((port) => port.id === STARS_OUT),
      id,
    );
  }
});

test("the stars that screened onto f(I) give f(U): through a chain of curves too, screened back at the end", () => {
  const curves = [(v: number) => Math.sqrt(v), (v: number) => v / (v + 0.05) / (1 / 1.05), (v: number) => Math.min(1, v * 1.3)];
  for (const [image, stars] of [
    [0.01, 0.4],
    [0.002, 0.95],
    [0.3, 0.1],
    [0.05, 0],
  ] as const) {
    let i: number = image;
    let t: number = stars;
    const into = [0];
    for (const f of curves) {
      stretchedStarsPixel([f(screened(i, t))], [f(i)], [t], false, into);
      i = f(i);
      t = into[0] ?? 0;
    }
    const whole = curves.reduce((v, f) => f(v), screen(image, stars));
    assert.ok(Math.abs(screen(i, t) - whole) < 1e-12, `${image}, ${stars}`);
  }
  // nothing to tell where the image is white
  assert.equal(unscreened(1, 1), 0);
});

test("only luminance keeps the colour the stars arrive with, and scales a pixel down whole above white", () => {
  const into = [0, 0, 0];
  stretchedStarsPixel([0.6, 0.6, 0.6], [0.2, 0.2, 0.2], [0.1, 0.2, 0.3], true, into);
  const [r = 0, g = 0, b = 0] = into;
  assert.ok(Math.abs(r / g - 0.5) < 1e-12 && Math.abs(b / g - 1.5) < 1e-12);
  assert.ok(Math.abs((r + g + b) / 3 - unscreened(0.6, 0.2)) < 1e-12);
  stretchedStarsPixel([0.99, 0.99, 0.99], [0.1, 0.1, 0.1], [0.01, 0.05, 0.3], true, into);
  assert.ok(Math.abs(Math.max(...into) - 1) < 1e-12);
  assert.ok(Math.abs((into[0] ?? 0) / (into[2] ?? 1) - 0.01 / 0.3) < 1e-12);
});

test("the script says what to do with the stars only while they arrive, and refuses a curve that depends on the whole result", () => {
  const image = { width: 10, height: 10, channels: 3 };
  const stats = [0, 1, 2].map(() => ({ median: 0.01, mad: 0.001, minimum: 0, maximum: 1, mean: 0.01 }));
  const params = { ...ghsSettingsOf({}), strength: 3, symmetryPoint: 0.01 };
  assert.equal(sirilScript(GHT, params, { connected: new Set(["in_image"]), image }).stars, undefined);
  const both = new Set(["in_image", STARS_IN]);
  assert.deepEqual(sirilScript(GHT, { ...params, starsLuminance: true }, { connected: both, image }).stars, { luminance: true });
  assert.deepEqual(sirilScript(AUTOSTRETCH, {}, { connected: both, image }).stars, { luminance: false, replay: "mtf" });
  assert.deepEqual(sirilScript(MTF, { mid: 0.2 }, { connected: both, image }).stars, { luminance: false });
  assert.deepEqual(curvesScript({}, { connected: both, image }).stars, { luminance: false });
  assert.throws(
    () => sirilScript(GHT, { ...params, colourModel: "human", clipMode: "globalrescale" }, { connected: both, image, statistics: stats }),
    /Rescale the whole image/,
  );
  // (the curve the stars are given is the image's: the same lines)
  assert.deepEqual(
    sirilScript(GHT, params, { connected: both, image }).lines,
    sirilScript(GHT, params, { connected: new Set(["in_image"]), image }).lines,
  );
});

test("Stretch only luminance is shown only while the stars arrive", () => {
  for (const id of STRETCHES_WITH_STARS) {
    const tool = findTool(id);
    if (!tool || tool.kind === "composite") continue;
    const shown = (connected: Set<string>): boolean => layoutOf(tool, {}, connected).visible.some((entry) => entry.id === "starsLuminance");
    assert.equal(shown(new Set()), false, id);
    assert.equal(shown(new Set([STARS_IN])), true, id);
  }
});
