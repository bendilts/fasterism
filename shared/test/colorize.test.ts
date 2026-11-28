// Colourize (tool/colorize.ts): the arithmetic the editor draws the step's live picture with and the worker
// does on the file (ops_colorize.py, held to this by server/test/pyworker.test.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { colorizeImage, colorizePixel, colorizeSettingsOf, DEFAULT_COLORIZE, hueColour, LUMINANCE, tintOf } from "../src/tool/colorize.ts";
import { COLORIZE } from "../src/tool/custom.ts";
import { defaultParams } from "../src/tool/definition.ts";

const luminance = ([r, g, b]: readonly number[]): number => LUMINANCE[0] * (r ?? 0) + LUMINANCE[1] * (g ?? 0) + LUMINANCE[2] * (b ?? 0);
const near = (a: number, b: number, what: string): void => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a}, not ${b}`);

test("the tool's defaults are the arithmetic's, and settings out of range are brought into it", () => {
  assert.deepEqual(colorizeSettingsOf(defaultParams(COLORIZE)), DEFAULT_COLORIZE);
  assert.deepEqual(colorizeSettingsOf({ hue: -30, saturation: 2 }), { hue: 330, saturation: 1 });
  assert.deepEqual(colorizeSettingsOf({ hue: "blue" }), DEFAULT_COLORIZE);
});

test("hues go round the wheel: red, yellow, green, cyan, blue, magenta", () => {
  assert.deepEqual([0, 60, 120, 180, 240, 300].map(hueColour), [
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 1, 1],
    [0, 0, 1],
    [1, 0, 1],
  ]);
});

test("every pixel keeps its brightness, in the hue, and fades to white rather than clipping a channel", () => {
  for (const settings of [
    { hue: 214, saturation: 0.46 },
    { hue: 0, saturation: 1 },
    { hue: 240, saturation: 1 },
    { hue: 60, saturation: 0.3 },
  ]) {
    const tint = tintOf(settings);
    near(luminance(tint), 1, "the tint's luminance");
    const out: [number, number, number] = [0, 0, 0];
    for (const m of [0.001, 0.05, 0.2, 0.5, 0.8, 0.95, 0.999]) {
      colorizePixel(m, tint, out);
      near(luminance(out), m, `luminance at ${m} (${JSON.stringify(settings)})`);
      assert.ok(Math.max(...out) <= 1 + 1e-6 && Math.min(...out) >= -1e-6, `within black and white at ${m}: ${out.join()}`);
    }
    // dark: the tint itself, scaled
    colorizePixel(0.01, tint, out);
    out.forEach((value, c) => near(value, 0.01 * (tint[c] ?? 0), `the dark pixel's channel ${c}`));
  }
  const out: [number, number, number] = [0, 0, 0];
  colorizePixel(1.2, tintOf(DEFAULT_COLORIZE), out);
  assert.deepEqual(out, [1, 1, 1]);
  colorizePixel(-0.1, tintOf(DEFAULT_COLORIZE), out);
  assert.deepEqual(out, [0, 0, 0]);
  colorizePixel(Number.NaN, tintOf(DEFAULT_COLORIZE), out);
  assert.deepEqual(out, [0, 0, 0]);
});

test("a saturation of 0 leaves the image grey, and a colour image is coloured by its luminance", () => {
  const grey = [new Float32Array([0.1, 0.6])];
  const out = [new Float32Array(2), new Float32Array(2), new Float32Array(2)];
  colorizeImage(grey, { hue: 123, saturation: 0 }, out);
  for (let i = 0; i < 2; i++) for (const channel of out) near(channel[i] ?? 0, grey[0]?.[i] ?? 0, "grey");
  const colour = [new Float32Array([0.5]), new Float32Array([0.2]), new Float32Array([0.9])];
  colorizeImage(colour, { hue: 30, saturation: 0.5 }, out);
  near(luminance([out[0]?.[0] ?? 0, out[1]?.[0] ?? 0, out[2]?.[0] ?? 0]), luminance([0.5, 0.2, 0.9]), "the colour image's luminance");
});
