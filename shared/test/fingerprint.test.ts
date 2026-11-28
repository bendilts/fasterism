import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprints } from "../src/execution/fingerprint.ts";
import { flatten } from "../src/execution/plan.ts";
import { assertValid } from "../src/validator.ts";
import { newStep } from "../src/workflow/graph.ts";
import { emptyWorkflow, isWorkflow, type Workflow } from "../src/workflow/workflow.ts";

// Files → Select → Pick, and a second Files step beside them.
function workflow(change: (workflow: Workflow) => void = () => undefined): Map<string, string> {
  const result: Workflow = {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "lights", glob: "*", recursive: true, linearity: "unknown" } },
        node_select: { tool: "tool_app_select", params: { imageType: "Light", filter: "L", where: [] } },
        node_pick: newStep("tool_app_pick"),
        node_other: { tool: "tool_app_files", params: { path: "flats", glob: "*", recursive: true, linearity: "unknown" } },
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_select", port: "in_files" } },
        edge_2: { from: { node: "node_select", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3"],
      rows: ["row_1", "row_2"],
      cells: { col_1: { row_1: "node_files", row_2: "node_other" }, col_2: { row_1: "node_select" }, col_3: { row_1: "node_pick" } },
    },
  };
  change(result);
  assertValid(isWorkflow, result, "workflow");
  return fingerprints(flatten(result));
}

const changed = (before: Map<string, string>, after: Map<string, string>) =>
  [...before.keys()].filter((id) => before.get(id) !== after.get(id)).sort();

test("a fingerprint changes with the step and with what is upstream of it, and with nothing else", () => {
  const before = workflow();
  assert.equal(new Set(before.values()).size, 4);
  assert.deepEqual(changed(before, workflow()), []);

  // a setting: that step and what follows it
  const select = workflow((w) => {
    w.graph.nodes.node_select = { tool: "tool_app_select", params: { imageType: "Light", filter: "R", where: [] } };
  });
  assert.deepEqual(changed(before, select), ["node_pick", "node_select"]);

  // a line: the step it ends on and what follows
  const rewired = workflow((w) => {
    w.graph.edges.edge_1 = { from: { node: "node_other", port: "out_files" }, to: { node: "node_select", port: "in_files" } };
  });
  assert.deepEqual(changed(before, rewired), ["node_pick", "node_select"]);

  // a name, a place, the title: nothing
  const cosmetic = workflow((w) => {
    w.title = "Another";
    w.graph.nodes.node_select = { tool: "tool_app_select", label: "Luminance", params: { imageType: "Light", filter: "L", where: [] } };
    w.layout.cells = {
      col_1: { row_1: "node_files" },
      col_2: { row_1: "node_select", row_2: "node_other" },
      col_3: { row_1: "node_pick" },
    };
  });
  assert.deepEqual(changed(before, cosmetic), []);
});

test("steps that are asked to do the same thing have the same fingerprint", () => {
  const prints = workflow((w) => {
    w.graph.nodes.node_other = { tool: "tool_app_files", params: { path: "lights", glob: "*", recursive: true, linearity: "unknown" } };
  });
  assert.equal(prints.get("node_other"), prints.get("node_files"));
});
