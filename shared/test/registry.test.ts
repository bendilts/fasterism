// The tools there are (tool/registry.ts): all of them compiled in, the steps that are Siril commands, what
// else the app does, and the composite.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COMPOSITE, CUSTOM_TOOLS, FILES, JPEG } from "../src/tool/custom.ts";
import { isToolDefinition } from "../src/tool/definition.ts";
import { allTools, fieldTools, findTool, isToolId, sirilTools, toolById, withTools } from "../src/tool/registry.ts";
import { SIRIL_TOOLS } from "../src/tool/siril.ts";
import { isStepNode } from "../src/workflow/graph.ts";

test("the tools are the app's own, then Siril's, then the composite: each id once", () => {
  assert.deepEqual(fieldTools(), [...CUSTOM_TOOLS, ...SIRIL_TOOLS]);
  assert.deepEqual(allTools(), [...CUSTOM_TOOLS, ...SIRIL_TOOLS, COMPOSITE]);
  assert.equal(sirilTools(), SIRIL_TOOLS);
  assert.equal(new Set(allTools().map((tool) => tool.id)).size, allTools().length);
  // the same lists every time
  assert.equal(allTools(), allTools());
  assert.equal(fieldTools(), fieldTools());
  for (const tool of allTools()) assert.deepEqual(isToolDefinition.getErrors(tool, tool.id), []);
});

test("a Siril tool is named after its command, and no two are for the same one", () => {
  assert.equal(sirilTools().length, 42);
  for (const tool of sirilTools()) {
    assert.equal(tool.kind, "siril");
    assert.equal(tool.id, `tool_siril_${tool.command}`);
    assert.equal(findTool(tool.id), tool);
  }
  const commands = sirilTools().map((tool) => tool.command);
  assert.equal(new Set(commands).size, commands.length);
  // what the app does itself is no Siril tool, and the other way round
  for (const tool of CUSTOM_TOOLS) {
    assert.equal(tool.kind, "custom");
    assert.ok(tool.id.startsWith("tool_app_"), tool.id);
  }
  assert.equal(COMPOSITE.kind, "composite");
  assert.equal(allTools().filter((tool) => tool.kind === "composite").length, 1);
});

test("the registry finds the tools by id", () => {
  assert.equal(toolById("tool_app_files"), FILES);
  assert.equal(toolById("tool_app_jpeg").fields.quality.default, 90);
  assert.equal(toolById("tool_siril_subsky").command, "subsky");
  assert.equal(toolById("tool_siril_ght").fields.strength.type, "number");
  assert.equal(toolById("tool_app_composite"), COMPOSITE);
  assert.equal(findTool("tool_siril_ght")?.name, "Generalised hyperbolic stretch");
  assert.equal(findTool("tool_siril_nosuchcommand"), undefined);
  assert.equal(findTool("tool_app_nosuchtool"), undefined);
  // (a name every object has is no tool)
  assert.equal(findTool("constructor"), undefined);
  assert.equal(findTool("toString"), undefined);
  assert.throws(() => toolById("tool_siril_nosuchcommand" as "tool_siril_ght"), /no such tool: tool_siril_nosuchcommand/);
});

test("an id is a tool's only if there is such a tool, and a step of no tool there is is refused", () => {
  assert.equal(isToolId(JPEG.id), true);
  assert.equal(isToolId("tool_siril_mtf"), true);
  assert.equal(isToolId("tool_siril_nosuchcommand"), false);
  assert.equal(isToolId(7), false);
  assert.deepEqual(isToolId.getErrors("tool_siril_nosuchcommand", "tool"), [
    'tool is not a tool there is (got "tool_siril_nosuchcommand")',
  ]);
  assert.deepEqual(isToolId.getErrors(7, "tool"), ["tool is not a string (got number)"]);
  assert.deepEqual(isToolId.getErrors(null, "tool"), ["tool is not a string (got null)"]);

  assert.match(isStepNode.getErrors({ tool: "tool_siril_nosuchcommand", params: {} }, "step").join(), /not a tool there is/);
  // the settings of a step are checked against its tool: a Gaussian blur's sigma is not text, and has to be there
  const tool = toolById("tool_siril_gauss");
  const params = { sigma: tool.fields.sigma.default, invertMask: false };
  assert.deepEqual(isStepNode.getErrors({ tool: tool.id, params }, "step"), []);
  assert.match(isStepNode.getErrors({ tool: tool.id, params: { ...params, sigma: "wide" } }, "step").join(), /step\.params\.sigma/);
  assert.match(isStepNode.getErrors({ tool: tool.id, params: { invertMask: false } }, "step").join(), /step\.params\.sigma is missing/);
});

test("what is worked out from the tools is worked out once, and kept", () => {
  const counted = { made: 0 };
  const names = withTools(() => {
    counted.made++;
    return allTools().map((tool) => tool.id);
  });
  assert.equal(counted.made, 0); // not before it is asked for
  assert.equal(names(), names());
  assert.equal(counted.made, 1);
  assert.ok(names().includes("tool_siril_ght"));
  // also when what is made is nothing at all
  const nothing = { made: 0 };
  const none = withTools(() => void nothing.made++);
  none();
  none();
  assert.equal(nothing.made, 1);
});
