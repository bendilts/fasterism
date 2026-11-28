// The expression of a Blend images step (tool/blend.ts), in Siril's PixelMath language: what the editor's live
// picture works out, as the worker does the same arithmetic itself.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blendExpression, blendSettingsOf } from "../src/tool/blend.ts";
import { BLEND } from "../src/tool/custom.ts";
import { defaultParams } from "../src/tool/definition.ts";
import { fieldValidator, sliderEnds } from "../src/tool/field.ts";
import { pmPlan, runPmBand } from "../src/tool/sirilpm-evaluate.ts";
import { pmSettingsOf } from "../src/tool/sirilpm.ts";

const of = (params: Record<string, unknown>, names: readonly (string | undefined)[]): string =>
  blendExpression(blendSettingsOf({ ...defaultParams(BLEND), ...params }), names);

test("a weighted sum is divided by the sum of the weights that count, unless that is off or 0", () => {
  assert.equal(of({}, ["a", "b"]), "(1*a + 1*b)/2");
  assert.equal(of({ wa: 0.7, wb: 0.3, wc: 5 }, ["a", "b"]), "(0.7*a + 0.3*b)/1", "C is not connected: its weight does not count");
  assert.equal(of({ wa: 2, wb: 1, wc: 0.5 }, ["a", "b", "c"]), "(2*a + 1*b + 0.5*c)/3.5");
  assert.equal(of({ normalize: false }, ["a", "b"]), "1*a + 1*b");
  // each image goes with the weight of its own input, where one before it is not connected too
  assert.equal(
    of({ wc: 5, wd: 2, wh: 0.5 }, ["a", "b", undefined, "d", undefined, undefined, undefined, "h"]),
    "(1*a + 1*b + 2*d + 0.5*h)/4.5",
  );
  assert.equal(of({ wa: 1, wb: -1 }, ["a", "b"]), "1*a + -1*b", "nothing to divide by");
});

test("a screen is the complement of the product of the weighted images' complements, and divides nothing", () => {
  assert.equal(of({ mode: "screen", wb: 0.7 }, ["a", "b"]), "~(~(1*a)*~(0.7*b))");
  assert.equal(of({ mode: "screen", normalize: true }, ["a", "b", "c"]), "~(~(1*a)*~(1*b)*~(1*c))");
});

test("the weights are sliders from 0 to 4 that stop at 1, and may still be any number", () => {
  for (const id of ["wa", "wb", "wc", "wd", "we", "wf", "wg", "wh"] as const) {
    const field = BLEND.fields[id];
    assert.deepEqual(sliderEnds(field), { min: 0, max: 4 }, id);
    assert.equal(field.slider.detent, 1, id);
    assert.deepEqual(fieldValidator(field).getErrors(-1), [], id);
    assert.deepEqual(fieldValidator(field).getErrors(12), [], id);
  }
});

test("the editor's sketch works the expression out in Siril's language: A is I1, the others I2 … by their slots, cut off at black and white", () => {
  const sketched = (params: Record<string, unknown>, others: readonly number[]): number[] => {
    const names = ["I1", ...others.map((_, index) => `I${index + 2}`)];
    const settings = pmSettingsOf({ expression: of(params, names) });
    const images = Object.fromEntries(names.map((name) => [name, { channels: 1 }]));
    const plan = pmPlan(settings, images, () => undefined);
    assert.ok(plan.ok, plan.ok ? "" : plan.reason);
    if (!plan.ok) return [];
    const values = [0.2, ...others].map((value) => ({ channels: [Float32Array.of(value, value / 2)] }));
    const out = [new Float32Array(2)];
    runPmBand(
      plan,
      plan.images.map((name) => values[names.indexOf(name)] ?? { channels: [] }),
      out,
    );
    return [...(out[0] ?? [])].map((value) => Number(Math.min(1, Math.max(0, value)).toFixed(6)));
  };
  assert.deepEqual(sketched({}, [0.4]), [0.3, 0.15]);
  assert.deepEqual(sketched({ wa: 1, wb: 3, normalize: false }, [0.4]), [1, 0.7], "cut off at white");
  assert.deepEqual(sketched({ wa: 1, wb: -1, normalize: false }, [0.4]), [0, 0], "and at black");
  assert.deepEqual(sketched({ mode: "screen" }, [0.5]), [0.6, 0.325]);
  assert.deepEqual(sketched({ wa: 1, wb: 1, wc: 2 }, [0.4, 0.8]), [0.55, 0.275]);
});
