// The layouts of the app's own tools (layouts.ts, TOOL_LAYOUTS) against the tools they are for: every setting,
// every value and every port a layout names is one its tool has.
import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutOf, layoutProblems } from "../src/tool/layout.ts";
import { defaultParams } from "../src/tool/definition.ts";
import { TOOL_LAYOUTS } from "../src/tool/layouts.ts";
import { findTool } from "../src/tool/registry.ts";

test("every layout of an app tool names settings, values and ports its tool has", () => {
  for (const [id, layout] of Object.entries(TOOL_LAYOUTS)) {
    const tool = findTool(id);
    assert.ok(tool && tool.kind === "custom", `${id} is one of the app's tools`);
    const ports = [...tool.inputs, ...tool.outputs].map((port) => port.id);
    assert.deepEqual(layoutProblems(layout, tool.fields, true, ports), [], id);
  }
});

test("a Stack step shows its limits only for an algorithm that reads them", () => {
  const tool = findTool("tool_app_stack");
  assert.ok(tool && tool.kind === "custom");
  const shown = (params: Record<string, unknown>): string[] =>
    layoutOf(tool, { ...defaultParams(tool), ...params }).essentials.map((entry) => entry.id);
  assert.deepEqual(shown({}), ["method", "rejection", "normalization", "weighting"]);
  assert.deepEqual(shown({ rejection: "winsorized" }), ["method", "rejection", "sigmaLow", "sigmaHigh", "normalization", "weighting"]);
  assert.deepEqual(shown({ method: "med" }), ["method", "normalization", "weighting"]);
});

test("a NoiseXTerminator step shows the amounts its separations make", () => {
  const tool = findTool("tool_app_noisexterminator");
  assert.ok(tool && tool.kind === "custom");
  const amounts = (params: Record<string, unknown>): string[] =>
    layoutOf(tool, { ...defaultParams(tool), ...params })
      .essentials.map((entry) => entry.id)
      .filter((id) => id.startsWith("denoise"));
  assert.deepEqual(amounts({}), ["denoise"]);
  assert.deepEqual(amounts({ enable_color_separation: true }), ["denoise_intensity", "denoise_color"]);
  assert.deepEqual(amounts({ enable_frequency_separation: true }), ["denoise_high_freq", "denoise_low_freq"]);
  assert.equal(amounts({ enable_color_separation: true, enable_frequency_separation: true }).length, 4);
});
