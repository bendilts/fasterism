// Logarithmic sliders: the arithmetic of one (tool/logscale.ts), and a layout that makes a number's control one
// (the layout's `sliders`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { isFieldDefinition, type FieldDefinition } from "../src/tool/field.ts";
import { arrange, layoutProblems, type ProcessLayout } from "../src/tool/layout.ts";
import { exponentRange, fromScientific, logPlace, logValue, scientific } from "../src/tool/logscale.ts";
import { fieldTools } from "../src/tool/registry.ts";

test("a value that spans orders of magnitude is written as a coefficient from 1 to 9.99 and a power of ten", () => {
  assert.deepEqual(scientific(0.002), { coefficient: 2, exponent: -3 });
  assert.deepEqual(scientific(5), { coefficient: 5, exponent: 0 });
  assert.deepEqual(scientific(1000), { coefficient: 1, exponent: 3 });
  assert.deepEqual(scientific(1e-8), { coefficient: 1, exponent: -8 });
  assert.deepEqual(scientific(0.003456), { coefficient: 3.46, exponent: -3 });
  // what rounds up to 10 is 1 of the next power
  assert.deepEqual(scientific(0.009999), { coefficient: 1, exponent: -2 });
  assert.deepEqual(scientific(0), { coefficient: 0, exponent: 0 });
  assert.equal(fromScientific(2, -3), 0.002);
  assert.equal(fromScientific(3.46, -3), 0.00346);
  assert.equal(fromScientific(7, 0), 7);
  // the exponent box of a value from 10⁻⁸ to 1000, and of one from 10⁻⁸ to 10
  assert.deepEqual(exponentRange(1e-8, 1000), { low: -8, high: 3 });
  assert.deepEqual(exponentRange(1e-8, 10), { low: -8, high: 1 });
});

test("a logarithmic slider gives every tenfold the same length", () => {
  // 10⁻⁸ to 1000 is eleven tenfolds
  assert.equal(logPlace(1e-8, 1e-8, 1000), 0);
  assert.equal(logPlace(1000, 1e-8, 1000), 1);
  assert.ok(Math.abs(logPlace(1, 1e-8, 1000) - 8 / 11) < 1e-12);
  assert.ok(Math.abs(logPlace(0.002, 1e-8, 10) - (Math.log10(0.002) + 8) / 9) < 1e-12);
  assert.equal(logPlace(0, 1e-8, 10), 0);
  assert.equal(logPlace(50, 1e-8, 10), 1);
  // and back, to three significant digits and within the range
  assert.equal(logValue(8 / 11, 1e-8, 1000), 1);
  assert.equal(logValue(1, 1e-8, 1000), 1000);
  assert.equal(logValue(0, 1e-8, 1000), 1e-8);
  assert.equal(logValue(logPlace(0.002, 1e-8, 10), 1e-8, 10), 0.002);
  assert.equal(logValue(0.5, 1e-8, 1000), 0.00316); // 10^-2.5
  for (const place of [0.1, 0.37, 0.5, 0.92]) {
    const value = logValue(place, 1e-8, 10);
    assert.equal(logValue(logPlace(value, 1e-8, 10), 1e-8, 10), value, `${place}`);
  }
});

test("a layout can make a number a logarithmic slider, which changes nothing but its control", () => {
  const strength: FieldDefinition = { type: "number", label: "Strength", integer: false, min: 1e-8, max: 1000, decimals: 8, default: 5 };
  const fields = { strength, other: { ...strength, label: "Other" }, flag: { type: "boolean", label: "Flag", default: false } } as const;
  const layout: ProcessLayout = { essential: ["strength", "other"], groups: {}, sliders: { strength: { scale: "log" } } };
  const arranged = arrange(fields, layout);
  assert.deepEqual(arranged.essentials[0]?.field, { ...strength, slider: { scale: "log" } });
  assert.deepEqual(arranged.essentials[1]?.field, fields.other);
  // the definition it is shown with is a valid one, with the same validator
  assert.ok(isFieldDefinition({ ...strength, slider: { scale: "log" } }));
  assert.ok(!isFieldDefinition({ ...strength, min: 0, slider: { scale: "log" } }));
  assert.deepEqual(layoutProblems(layout, fields), []);
  assert.deepEqual(layoutProblems({ ...layout, sliders: { flag: { scale: "log" } } }, fields), [
    "sliders names `flag`, which is not a number",
  ]);
  assert.match(layoutProblems({ ...layout, sliders: { strength: { scale: "log", detent: 5000 } } }, fields).join(), /outside the range/);
});

test("a tool's own logarithmic slider starts above 0: every definition with one is a valid one", () => {
  for (const tool of fieldTools()) {
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    for (const [id, field] of Object.entries(fields)) {
      if (field.type !== "number" || field.slider?.scale !== "log") continue;
      const low = field.slider.min ?? field.min;
      assert.ok(low !== undefined && low > 0, `${tool.id}.${id}`);
      assert.ok(isFieldDefinition(field), `${tool.id}.${id}`);
    }
  }
});
