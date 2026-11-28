import assert from "node:assert/strict";
import { test } from "node:test";
import { FILES, JPEG } from "../src/tool/custom.ts";
import { defaultParams, defineTool, isToolDefinition, paramsValidator, type ParamsOf } from "../src/tool/definition.ts";
import { isFieldDefinition } from "../src/tool/field.ts";
import { allTools, findTool, isToolId, toolById } from "../src/tool/registry.ts";

// A tool with one field of every type.
const SAMPLE = defineTool({
  id: "tool_siril_sample",
  kind: "siril",
  command: "sample",
  version: 1,
  name: "Sample",
  categories: ["Testing"],
  inputs: [{ id: "in_image", label: "Image", kind: "file" }],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    enabled: { type: "boolean", label: "Enabled", default: true },
    amount: { type: "number", label: "Amount", integer: false, min: 0, max: 1, decimals: 2, default: 0.5 },
    iterations: { type: "number", label: "Iterations", integer: true, min: 1, default: 3 },
    hints: { type: "string", label: "Hints", default: "" },
    mode: {
      type: "enum",
      label: "Mode",
      options: [
        { value: "Average", label: "Average" },
        { value: "Median", label: "Median" },
      ],
      default: "Average",
    },
    kernel: { type: "numbers", label: "Kernel", default: [0.25, 0.5, 0.25] },
    curve: {
      type: "table",
      label: "Curve",
      columns: {
        x: { type: "number", label: "X", integer: false, default: 0 },
        on: { type: "boolean", label: "On", default: true },
      },
      default: [{ x: 0, on: true }],
    },
    extra: { type: "json", label: "Extra", default: [[1]] },
  },
});

test("the settings type of a tool follows from its fields", () => {
  const params: ParamsOf<typeof SAMPLE> = defaultParams(SAMPLE);
  assert.deepEqual(params, {
    enabled: true,
    amount: 0.5,
    iterations: 3,
    hints: "",
    mode: "Average",
    kernel: [0.25, 0.5, 0.25],
    curve: [{ x: 0, on: true }],
    extra: [[1]],
  });
  params.mode = "Median";
  params.curve.push({ x: 1, on: false });
  // @ts-expect-error not one of the enum's options
  params.mode = "Mean";
  // @ts-expect-error a number field
  params.amount = "0.5";
  // @ts-expect-error rows have the table's columns
  params.curve.push({ x: 1 });
  // defaults are copies: editing a step never changes the definition
  assert.deepEqual(SAMPLE.fields.curve.default, [{ x: 0, on: true }]);
});

test("the settings validator follows from the fields too", () => {
  const isParams = paramsValidator(SAMPLE);
  assert.equal(isParams(defaultParams(SAMPLE)), true);
  const broken: unknown = {
    ...defaultParams(SAMPLE),
    enabled: "yes",
    amount: 1.5,
    iterations: 0,
    mode: "Mean",
    kernel: [1, "2"],
    curve: [{ x: 0, on: true }, { x: "1" }],
    extra: { anything: "goes" },
    hints: undefined,
  };
  assert.deepEqual(isParams.getErrors(broken, "params"), [
    "params.enabled is not a boolean (got string)",
    "params.amount is above the maximum 1 (got 1.5)",
    "params.iterations is below the minimum 1 (got 0)",
    "params.hints is not a string (got undefined)",
    'params.mode is not one of "Average", "Median" (got "Mean")',
    "params.kernel[1] is not a number (got string)",
    "params.curve[1].x is not a number (got string)",
    "params.curve[1].on is missing",
  ]);
});

test("definitions are checked: ids by kind, unique ports, defaults that are valid values", () => {
  assert.equal(isToolDefinition(SAMPLE), true);
  for (const tool of allTools()) assert.deepEqual(isToolDefinition.getErrors(tool, tool.id), []);
  assert.equal(isToolDefinition({ ...SAMPLE, id: "tool_app_sample" }), false);
  assert.equal(isToolDefinition({ ...FILES, id: "tool_siril_files" }), false);
  // a Siril tool says its command; every tool with settings its version
  assert.equal(isToolDefinition({ ...SAMPLE, command: "" }), false);
  const { command: _, ...unnamed } = SAMPLE;
  assert.equal(isToolDefinition(unnamed), false);
  assert.equal(isToolDefinition({ ...FILES, version: undefined }), false);
  assert.equal(isToolDefinition({ ...SAMPLE, inputs: [{ id: "in_image", label: "Image", kind: "image" }] }), false);
  assert.equal(isToolDefinition({ ...SAMPLE, outputs: [...SAMPLE.outputs, ...SAMPLE.outputs] }), false);
  assert.deepEqual(isFieldDefinition.getErrors({ ...SAMPLE.fields.amount, default: 2 }, "amount"), [
    "amount.default is above the maximum 1 (got 2)",
  ]);
  assert.deepEqual(isFieldDefinition.getErrors({ ...SAMPLE.fields.mode, default: "Mean" }, "mode"), [
    'mode.default is not one of "Average", "Median" (got "Mean")',
  ]);
});

test("the registry finds the tools by id", () => {
  assert.equal(toolById("tool_app_files"), FILES);
  assert.equal(toolById("tool_app_jpeg").fields.quality.default, 90);
  assert.equal(findTool("tool_siril_nosuchcommand"), undefined);
  assert.equal(isToolId(JPEG.id), true);
  assert.equal(isToolId("tool_siril_nosuchcommand"), false);
  assert.equal(new Set(allTools().map((tool) => tool.id)).size, allTools().length);
});
