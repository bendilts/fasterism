import assert from "node:assert/strict";
import { test } from "node:test";
import { flatten } from "../src/execution/plan.ts";
import { keepsImported, sharedCut, withImported } from "../src/execution/sharing.ts";
import { assertValid } from "../src/validator.ts";
import { connect, groupSteps, moveSteps, removeItems, removeStep, renameStep, setParam, type WorkflowEdit } from "../src/workflow/edit.ts";
import { newStep } from "../src/workflow/graph.ts";
import type { ImportedStep } from "../src/workflow/imported.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow, type Workflow } from "../src/workflow/workflow.ts";

// Lights → Register → Stack → Crop → JPEG, with a master (Darks → Stack) that only the lights' steps would read,
// and a Files step whose image is read after the masters.
function workflow(): Workflow {
  const files = (path: string) => ({
    tool: "tool_app_files" as const,
    params: { path, glob: "*", recursive: true, linearity: "unknown" as const },
  });
  const result: Workflow = {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_lights: files("lights"),
        node_register: newStep("tool_app_register"),
        node_stack: newStep("tool_app_stack"),
        node_crop: newStep("tool_app_autocrop"),
        node_jpeg: newStep("tool_app_jpeg"),
        node_extra: files("extra"),
      },
      edges: {
        edge_1: { from: { node: "node_lights", port: "out_files" }, to: { node: "node_register", port: "in_frames" } },
        edge_2: { from: { node: "node_register", port: "out_files" }, to: { node: "node_stack", port: "in_frames" } },
        edge_3: { from: { node: "node_stack", port: "out_image" }, to: { node: "node_crop", port: "in_image" } },
        edge_4: { from: { node: "node_crop", port: "out_image" }, to: { node: "node_jpeg", port: "in_image" } },
        edge_5: { from: { node: "node_extra", port: "out_files" }, to: { node: "node_crop", port: "in_others" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3", "col_4", "col_5"],
      rows: ["row_1", "row_2"],
      cells: {
        col_1: { row_1: "node_lights", row_2: "node_extra" },
        col_2: { row_1: "node_register" },
        col_3: { row_1: "node_stack" },
        col_4: { row_1: "node_crop" },
        col_5: { row_1: "node_jpeg" },
      },
    },
  };
  assertValid(isWorkflow, result, "workflow");
  return result;
}

const AS_RUN: ImportedStep = { status: "done", message: null, counts: {}, files: {} };

/** The workflow as it is once shared and imported: every step of the cut carrying what its run gave. */
function shared(): ReadonlyWorkflow {
  const made = workflow();
  const imported = withImported(made, new Map([...sharedCut(flatten(made)).kept].map((id) => [id, AS_RUN])));
  assertValid(isWorkflow, imported, "workflow");
  return imported;
}

test("a workflow is cut after its Stack steps and at its Files steps, and what is read across the cut travels", () => {
  const cut = sharedCut(flatten(workflow()));
  assert.deepEqual([...cut.kept].sort(), ["node_extra", "node_lights", "node_register", "node_stack"]);
  assert.deepEqual(cut.carried.map((source) => `${source.step}:${source.port}`).sort(), ["node_extra:out_files", "node_stack:out_image"]);
});

test("the steps that came with a shared workflow stay as they came, and everything after them is anybody's", () => {
  const before = shared();
  const after = (edit: WorkflowEdit): ReadonlyWorkflow => edit(before).workflow;
  // not removed, not set otherwise, no line into one taken away or drawn, nothing upstream of one changed
  assert.equal(keepsImported(before, after(removeStep("node_stack"))), false);
  assert.equal(keepsImported(before, after(removeStep("node_lights"))), false);
  assert.equal(keepsImported(before, after(setParam("node_register", "framing", "min"))), false);
  assert.equal(keepsImported(before, after(removeItems({ nodes: [], edges: ["edge_2"] }))), false);
  assert.equal(
    keepsImported(before, after(connect({ node: "node_extra", port: "out_files" }, { node: "node_stack", port: "in_frames" }))),
    false,
  );
  // what is after them: changed, removed, its lines from them taken away and drawn
  assert.equal(keepsImported(before, after(removeStep("node_crop"))), true);
  assert.equal(keepsImported(before, after(setParam("node_jpeg", "quality", 50))), true);
  assert.equal(keepsImported(before, after(removeItems({ nodes: [], edges: ["edge_3"] }))), true);
  assert.equal(
    keepsImported(before, after(connect({ node: "node_stack", port: "out_image" }, { node: "node_jpeg", port: "in_image" }))),
    true,
  );
  // and what changes nothing of them: a name, a place, a composite around them (whatever is in it with them)
  assert.equal(keepsImported(before, after(renameStep("node_stack", "Master"))), true);
  assert.equal(keepsImported(before, after(moveSteps(["node_stack"], "node_stack", { kind: "cell", column: 2, row: 1 }))), true);
  const grouped = after(groupSteps(["node_register", "node_stack", "node_crop"]));
  assert.equal(keepsImported(before, grouped), true);
  assert.equal([...flatten(grouped).values()].filter((step) => step.node.imported !== undefined).length, 4);
  // inside that composite the same holds
  const composite = Object.entries(grouped.graph.nodes).find(([, node]) => node.tool === "tool_app_composite");
  assert.ok(composite && composite[1].tool === "tool_app_composite");
  const inner = Object.entries(composite[1].params.graph.edges).find(([, edge]) => edge.to.node === "node_stack");
  assert.ok(inner);
  const edges = Object.fromEntries(Object.entries(composite[1].params.graph.edges).filter(([id]) => id !== inner[0]));
  const cutInside = {
    ...grouped,
    graph: {
      ...grouped.graph,
      nodes: {
        ...grouped.graph.nodes,
        [composite[0]]: { ...composite[1], params: { ...composite[1].params, graph: { ...composite[1].params.graph, edges } } },
      },
    },
  };
  assert.equal(keepsImported(grouped, cutInside as ReadonlyWorkflow), false);
  // a workflow with no such steps is changed in any way
  assert.equal(keepsImported(workflow(), removeStep("node_stack")(workflow()).workflow), true);
});
