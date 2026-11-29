import assert from "node:assert/strict";
import { test } from "node:test";
import { withFollowingSettings } from "../src/execution/following.ts";
import { COMPOSITE, FILES, INPUT, PICK, REDUCE_STARS } from "../src/tool/custom.ts";
import { addStep as addStepOfSpan, connect, insideComposite, setParam, type NewStep, type WorkflowEdit } from "../src/workflow/edit.ts";
import type { NodeId } from "../src/workflow/ids.ts";
import { boundaryInputPort } from "../src/workflow/ports.ts";
import { emptyWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

const addStep = (step: NewStep, at: { column: number; row: number }) => addStepOfSpan(step, at, 1);
const made = (...edits: WorkflowEdit[]): ReadonlyWorkflow =>
  edits.reduce<ReadonlyWorkflow>((workflow, edit) => edit(workflow).workflow, emptyWorkflow());

// Files (node_1, of the kind given) → Pick one frame (node_2), and Separate stars (node_3) not yet connected
const waiting = (kind: "linear" | "stretched" | "unknown", linear?: boolean): ReadonlyWorkflow =>
  made(
    addStep(FILES.id, { column: 0, row: 0 }),
    setParam("node_1", "linearity", kind),
    addStep(PICK.id, { column: 1, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    addStep(REDUCE_STARS.id, { column: 2, row: 0 }),
    ...(linear === undefined ? [] : [setParam("node_3", "linear", linear)]),
  );
const line = withFollowingSettings(connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }));
const linearOf = (workflow: ReadonlyWorkflow, id: NodeId = "node_3"): unknown => {
  const step = workflow.graph.nodes[id];
  return step && step.tool !== COMPOSITE.id ? (step.params as Readonly<Record<string, unknown>>)["linear"] : undefined;
};

test("a line into Separate stars sets Linear input to what the line brings", () => {
  const on = line(waiting("linear"));
  assert.equal(linearOf(on.workflow), true);
  assert.equal(on.label, "Connect Pick one frame to Separate stars (Linear input on)");
  const off = line(waiting("stretched", true));
  assert.equal(linearOf(off.workflow), false);
  assert.equal(off.label, "Connect Pick one frame to Separate stars (Linear input off)");
});

test("a setting already right, or an image of no known kind, leaves the setting as it is", () => {
  const right = line(waiting("linear", true));
  assert.equal(linearOf(right.workflow), true);
  assert.equal(right.label, "Connect Pick one frame to Separate stars");
  assert.equal(linearOf(line(waiting("unknown", true)).workflow), true);
  assert.equal(linearOf(line(waiting("unknown", false)).workflow), false);
});

test("a change that brings an input nothing new leaves its setting as it is, wrong or not", () => {
  // connected to a linear image with Linear input turned off by hand afterwards
  const by = setParam("node_3", "linear", false)(line(waiting("linear")).workflow).workflow;
  const other = withFollowingSettings(setParam("node_2", "index", 2))(by);
  assert.equal(linearOf(other.workflow), false);
});

test("a line into a composite sets the setting of the step inside that it leads to", () => {
  // a composite (node_3) holding an Input step (node_1 in there) that feeds Separate stars (node_2 in there)
  const before = made(
    addStep(FILES.id, { column: 0, row: 0 }),
    setParam("node_1", "linearity", "linear"),
    addStep(PICK.id, { column: 1, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    addStep(COMPOSITE.id, { column: 3, row: 0 }),
    insideComposite("node_3", addStep(INPUT.id, { column: 0, row: 0 })),
    insideComposite("node_3", addStep(REDUCE_STARS.id, { column: 1, row: 0 })),
    insideComposite("node_3", connect({ node: "node_1", port: INPUT.outputs[0].id }, { node: "node_2", port: "in_image" })),
  );
  const after = withFollowingSettings(
    connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: boundaryInputPort("node_1") }),
  )(before).workflow;
  const composite = after.graph.nodes["node_3"];
  assert.equal(composite?.tool, COMPOSITE.id);
  const inner = composite?.tool === COMPOSITE.id ? composite.params.graph.nodes["node_2"] : undefined;
  assert.equal(inner && (inner.params as Readonly<Record<string, unknown>>)["linear"], true);
});
