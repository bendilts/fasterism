// "Invert mask" (tool/mask.ts): the one setting every tool with a mask port has, which no command is given.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprints, keyedParams } from "../src/execution/fingerprint.ts";
import { flatten } from "../src/execution/plan.ts";
import { LIGHTNESS_MASK } from "../src/tool/custom.ts";
import { defaultParams } from "../src/tool/definition.ts";
import { arrangementOf, layoutOf } from "../src/tool/layout.ts";
import { hasMaskPort, INVERT_MASK, INVERT_MASK_FIELD, maskInverted, MASK_PORT, withoutMaskInversion } from "../src/tool/mask.ts";
import { fieldTools, toolById } from "../src/tool/registry.ts";
import { COMPOSITE_FORMAT, COMPOSITE_VERSION, compositeFrom } from "../src/workflow/composites.ts";
import { parseWorkflow } from "../src/workflow/file.ts";
import { emptyWorkflow, isWorkflow, type Workflow } from "../src/workflow/workflow.ts";
import { MTF } from "../src/tool/siril.ts";

test("every tool with a mask port has Invert mask, the same setting, and no other tool has it", () => {
  const tools = fieldTools();
  assert.ok(tools.some(hasMaskPort), "some tool takes a mask");
  assert.ok(
    tools.some((tool) => !hasMaskPort(tool)),
    "some tool takes none",
  );
  for (const tool of tools) {
    const fields: Readonly<Record<string, unknown>> = tool.fields;
    assert.equal(Object.hasOwn(fields, INVERT_MASK), hasMaskPort(tool), tool.id);
    if (!hasMaskPort(tool)) continue;
    assert.deepEqual(fields[INVERT_MASK], INVERT_MASK_FIELD, tool.id);
    // the mask is the same for every image of a set, and a step runs without one
    const port: { readonly id: string; readonly kind: string; readonly optional?: boolean; readonly mappable?: boolean } | undefined =
      tool.inputs.find((input) => input.id === MASK_PORT);
    assert.deepEqual([port?.kind, port?.optional, port?.mappable], ["file", true, undefined], tool.id);
  }
  // one of the app's own tools with a mask port, and Siril tools with and without one
  assert.equal(defaultParams(MTF)[INVERT_MASK], false);
  assert.equal(defaultParams(toolById("tool_siril_rmgreen"))[INVERT_MASK], false);
  assert.equal(hasMaskPort(toolById("tool_siril_ght")), true);
  assert.equal(hasMaskPort(toolById("tool_siril_crop")), false);
  assert.equal(hasMaskPort(toolById("tool_siril_starnet")), false);
});

test("a step's mask is inverted only when the setting is on", () => {
  assert.equal(maskInverted({}), false);
  assert.equal(maskInverted({ [INVERT_MASK]: false }), false);
  assert.equal(maskInverted({ [INVERT_MASK]: true }), true);
  // (no other truthy value counts: the validator allows only a boolean anyway)
  assert.equal(maskInverted({ [INVERT_MASK]: "yes" }), false);
  const fields = { amount: INVERT_MASK_FIELD, [INVERT_MASK]: INVERT_MASK_FIELD };
  assert.deepEqual(Object.keys(withoutMaskInversion(fields)), ["amount"]);
  const without = { amount: INVERT_MASK_FIELD };
  assert.equal(withoutMaskInversion(without), without);
});

test("the setting is part of what identifies a step, at either value", () => {
  const off = { c0: 0, m: 0.5, c1: 1, [INVERT_MASK]: false };
  assert.equal(keyedParams(MTF.id, off), off);
  const on = { ...off, [INVERT_MASK]: true };
  assert.equal(keyedParams(MTF.id, on), on);
  // and the Lightness mask's own "Invert" is a setting like any other
  const invert = { invert: false };
  assert.equal(keyedParams(LIGHTNESS_MASK.id, invert), invert);
});

/** Lightness mask → Stretch's mask, an image → Stretch's image, and a JPEG after. */
function masked(): Workflow {
  return {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "x", glob: "*", recursive: true, linearity: "unknown" } },
        node_pick: { tool: "tool_app_pick", params: { by: "index", frame: "", index: 0, sample: 12 } },
        node_mask: { tool: LIGHTNESS_MASK.id, params: { invert: false } },
        node_stretch: {
          tool: MTF.id,
          params: { low: 0, mid: 0.25, high: 1, channels: "all", starsLuminance: false, [INVERT_MASK]: false },
        },
        node_jpeg: { tool: "tool_app_jpeg", params: { name: "", quality: 90 } },
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
        edge_2: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_mask", port: "in_image" } },
        edge_3: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_stretch", port: "in_image" } },
        edge_4: { from: { node: "node_mask", port: "out_image" }, to: { node: "node_stretch", port: MASK_PORT } },
        edge_5: { from: { node: "node_stretch", port: "out_image" }, to: { node: "node_jpeg", port: "in_image" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3", "col_4"],
      rows: ["row_1", "row_2"],
      cells: {
        col_1: { row_1: "node_files" },
        col_2: { row_1: "node_pick" },
        col_3: { row_1: "node_stretch", row_2: "node_mask" },
        col_4: { row_1: "node_jpeg" },
      },
    },
  };
}

/** The same as a file that does not hold the two settings (so not the workflow its type says: what a document written without them holds). */
function withoutTheSettings(): Workflow {
  const workflow = masked();
  for (const node of Object.values(workflow.graph.nodes)) {
    if (node.tool === LIGHTNESS_MASK.id || node.tool === MTF.id) {
      const params: Record<string, unknown> = node.params;
      delete params[node.tool === MTF.id ? INVERT_MASK : "invert"];
    }
  }
  return workflow;
}

test("a workflow whose steps do not hold the setting opens with it off", () => {
  const saved = withoutTheSettings();
  assert.match(isWorkflow.getErrors(saved, "workflow").join("\n"), /invertMask is missing/);
  const opened = parseWorkflow(JSON.stringify(saved));
  assert.deepEqual(opened, masked());
  const params = (id: `node_${string}`): unknown => opened.graph.nodes[id]?.params;
  assert.deepEqual(params("node_stretch"), { low: 0, mid: 0.25, high: 1, channels: "all", starsLuminance: false, [INVERT_MASK]: false });
  assert.deepEqual(params("node_mask"), { invert: false });
});

test("with its mask inverted a step is another step, and so is what follows it; nothing before it", () => {
  const before = fingerprints(flatten(masked()));
  const inverted = masked();
  const stretch = inverted.graph.nodes["node_stretch"];
  if (stretch?.tool !== MTF.id) throw new Error("no stretch");
  inverted.graph.nodes["node_stretch"] = { ...stretch, params: { ...stretch.params, [INVERT_MASK]: true } };
  const after = fingerprints(flatten(inverted));
  assert.deepEqual(
    [...before.keys()].filter((id) => before.get(id) !== after.get(id)),
    ["node_stretch", "node_jpeg"],
  );
});

test("a saved composite whose steps do not hold the setting opens with it off inside", () => {
  const inner = withoutTheSettings();
  const read = compositeFrom(
    { format: COMPOSITE_FORMAT, version: COMPOSITE_VERSION, step: { tool: "tool_app_composite", params: { ...inner, promoted: [] } } },
    "Old",
  );
  assert.deepEqual(read.params.graph.nodes["node_stretch"]?.params, {
    low: 0,
    mid: 0.25,
    high: 1,
    channels: "all",
    starsLuminance: false,
    [INVERT_MASK]: false,
  });
  assert.equal(read.label, "Old");
});

test("the setting is in no place of a step's own layout: the frame shows it beside the mask while one is connected", () => {
  const arrangement = arrangementOf(MTF);
  assert.deepEqual(arrangement.mask, { id: INVERT_MASK, field: INVERT_MASK_FIELD, when: [{ port: MASK_PORT, connected: true }] });
  const placed = [...arrangement.essentials, ...arrangement.groups.flatMap((group) => group.fields), ...arrangement.hidden];
  assert.ok(!placed.some((entry) => entry.id === INVERT_MASK));
  const layout = layoutOf(MTF, defaultParams(MTF), new Set([MASK_PORT]));
  assert.equal(layout.total, 5);
  assert.ok(!layout.visible.some((entry) => entry.id === INVERT_MASK));
  assert.equal(arrangementOf(LIGHTNESS_MASK).mask, undefined);
  // a Siril tool with a layout of its own, and one without, likewise
  for (const id of ["tool_siril_ght", "tool_siril_rmgreen"] as const) {
    const tool = toolById(id);
    assert.equal(arrangementOf(tool).mask?.id, INVERT_MASK, id);
    assert.ok(!layoutOf(tool, defaultParams(tool), new Set([MASK_PORT])).visible.some((entry) => entry.id === INVERT_MASK), id);
  }
});
