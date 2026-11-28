// Which of its ports a step shows (workflow/shown.ts): of a run of ports that come into use one by one, the
// ones in use and one more; and of a composite's outputs, not those that can give nothing without a port that
// is not shown.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BLEND, COALESCE_FILE } from "../src/tool/custom.ts";
import { defaultParams } from "../src/tool/definition.ts";
import { keyedParams } from "../src/execution/fingerprint.ts";
import type { ReadonlyStepNode } from "../src/workflow/graph.ts";
import { portsOf } from "../src/workflow/ports.ts";
import { expectedHeight } from "../src/workflow/span.ts";
import { shownPorts } from "../src/workflow/shown.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";

const blend: ReadonlyStepNode = { tool: BLEND.id, params: defaultParams(BLEND) };
const coalesce: ReadonlyStepNode = { tool: COALESCE_FILE.id, params: defaultParams(COALESCE_FILE) };

const shown = (step: ReadonlyStepNode, ...connected: string[]): { inputs: string[]; outputs: string[] } => {
  const ports = shownPorts(portsOf(step), step, new Set(connected));
  return { inputs: ports.inputs.map((port) => port.label), outputs: ports.outputs.map((port) => port.label) };
};

test("a blend shows A and B, and each further image once the one before it has a line", () => {
  assert.equal(portsOf(blend).inputs.length, 8, "all eight are ports of the step");
  assert.deepEqual(shown(blend).inputs, ["A", "B"]);
  assert.deepEqual(shown(blend, "in_a").inputs, ["A", "B"]);
  assert.deepEqual(shown(blend, "in_a", "in_b").inputs, ["A", "B", "C"]);
  assert.deepEqual(shown(blend, "in_a", "in_b", "in_c").inputs, ["A", "B", "C", "D"]);
  assert.deepEqual(shown(blend, "in_a", "in_b", "in_c", "in_d", "in_e", "in_f", "in_g", "in_h").inputs.length, 8);
});

test("a port with a line is shown whatever is before it, and the one after it too", () => {
  assert.deepEqual(shown(blend, "in_a", "in_b", "in_e").inputs, ["A", "B", "C", "E", "F"]);
  assert.deepEqual(shown(coalesce, "in_1").inputs, ["First choice", "Second choice"]);
  assert.deepEqual(shown(coalesce, "in_1", "in_2").inputs, ["First choice", "Second choice", "Third choice"]);
});

test("a step that shows all its ports is given the same object back", () => {
  const ports = portsOf(blend);
  assert.equal(shownPorts(ports, blend, new Set(["in_a", "in_b", "in_c", "in_d", "in_e", "in_f", "in_g", "in_h"])), ports);
});

test("Common crop shows the images in use and one more, each with its Cropped", () => {
  const crop = standardWorkflows().find((workflow) => workflow.id === "standard_common_crop")?.step;
  assert.ok(crop);
  assert.deepEqual(shown(crop), { inputs: ["Image 1"], outputs: ["Cropped 1"] });
  assert.deepEqual(shown(crop, "in_image_1", "in_image_2", "in_image_3"), {
    inputs: ["Image 1", "Image 2", "Image 3", "Image 4"],
    outputs: ["Cropped 1", "Cropped 2", "Cropped 3", "Cropped 4"],
  });
  // an output with a line stays, with nothing on its image
  assert.deepEqual(shown(crop, "in_image_1", "out_cropped_6").outputs, ["Cropped 1", "Cropped 2", "Cropped 6"]);
});

test("a composite inside passes on what cannot give anything", () => {
  const crop = standardWorkflows().find((workflow) => workflow.id === "standard_common_crop")?.step;
  assert.ok(crop);
  const input = (label: string, progressive: boolean) => ({ tool: "tool_app_input", params: { label, progressive } }) as const;
  const output = (label: string) => ({ tool: "tool_app_output", params: { label } }) as const;
  const edge = (from: string, fromPort: string, to: string, toPort: string) => ({
    from: { node: from, port: fromPort },
    to: { node: to, port: toPort },
  });
  const around = {
    tool: "tool_app_composite",
    params: {
      graph: {
        nodes: { node_a: input("A", false), node_b: input("B", true), node_crop: crop, node_x: output("X"), node_y: output("Y") },
        edges: {
          edge_1: edge("node_a", "out_value", "node_crop", "in_image_1"),
          edge_2: edge("node_b", "out_value", "node_crop", "in_image_2"),
          edge_3: edge("node_crop", "out_cropped_1", "node_x", "in_value"),
          edge_4: edge("node_crop", "out_cropped_2", "node_y", "in_value"),
        },
      },
      layout: {
        columns: ["col_1", "col_2", "col_3"],
        rows: ["row_1", "row_2"],
        cells: { col_1: { row_1: "node_a", row_2: "node_b" }, col_2: { row_1: "node_crop" }, col_3: { row_1: "node_x", row_2: "node_y" } },
      },
      promoted: [],
    },
  } as unknown as ReadonlyStepNode;
  assert.deepEqual(shown(around), { inputs: ["A"], outputs: ["X"] });
  assert.deepEqual(shown(around, "in_a"), { inputs: ["A", "B"], outputs: ["X", "Y"] });
});

test("a new step has room for two ports to come, and a blend for the weight of each", () => {
  // (measured showing A and B: two more rows of ports, and two more sliders)
  const fresh = expectedHeight(blend);
  const edges = Object.fromEntries(
    ["a", "b", "c"].map((slot, index) => [
      `edge_${index}`,
      { from: { node: "node_x", port: "out_image" }, to: { node: "node_blend", port: `in_${slot}` } },
    ]),
  );
  const around = { graph: { nodes: { node_blend: blend }, edges }, id: "node_blend" } as unknown as Parameters<typeof expectedHeight>[1];
  assert.equal(expectedHeight(blend, around), fresh, "three connected and one more to see: as tall as a new one");
  const more = {
    ...around,
    graph: {
      ...around?.graph,
      edges: { ...edges, edge_d: { from: { node: "node_x", port: "out_image" }, to: { node: "node_blend", port: "in_d" } } },
    },
  };
  assert.ok(expectedHeight(blend, more as typeof around) > fresh, "a step put where it has more lines than that is given the room");
});

test("every weight of a blend, and how it blends, is part of what identifies the step", () => {
  const fresh = defaultParams(BLEND);
  assert.equal(keyedParams(BLEND.id, fresh), fresh);
  assert.deepEqual(keyedParams(BLEND.id, { ...fresh, wd: 2 }), { ...fresh, wd: 2 });
  assert.deepEqual(Object.keys(keyedParams(BLEND.id, fresh)), ["wa", "wb", "wc", "wd", "we", "wf", "wg", "wh", "normalize", "mode"]);
});
