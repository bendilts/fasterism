import assert from "node:assert/strict";
import { test } from "node:test";
import { copiedFromText, copiedText, copySteps, isCopiedSteps } from "../src/workflow/clipboard.ts";
import {
  addStep as addStepOfSpan,
  connect,
  groupSteps,
  insideComposite,
  pasteSteps,
  type WorkflowEdit,
  type NewStep,
} from "../src/workflow/edit.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

function run(start: ReadonlyWorkflow, ...edits: WorkflowEdit[]): ReadonlyWorkflow {
  let workflow = start;
  for (const edit of edits) {
    workflow = edit(workflow).workflow;
    assert.deepEqual(isWorkflow.getErrors(workflow), []);
  }
  return workflow;
}

/** The layout as rows of node ids, null for an empty cell. */
function grid(workflow: ReadonlyWorkflow): (string | null)[][] {
  const { layout } = workflow;
  return layout.rows.map((row) => layout.columns.map((column) => layout.cells[column]?.[row] ?? null));
}

const out = (n: number) => ({ node: `node_${n}`, port: "out_files" }) as const;
const into = (n: number) => ({ node: `node_${n}`, port: "in_files" }) as const;

// Files → Select → Select in a row, and a Files under the second step
//   1 2 3
//   . 4 .
const start = run(
  emptyWorkflow(),
  addStep("tool_app_files", { column: 0, row: 0 }),
  addStep("tool_app_select", { column: 1, row: 0 }),
  addStep("tool_app_select", { column: 2, row: 0 }),
  addStep("tool_app_files", { column: 1, row: 1 }),
  connect(out(1), into(2)),
  connect(out(2), into(3)),
);

function copy(workflow: ReadonlyWorkflow, ...ids: `node_${number}`[]) {
  const copied = copySteps(workflow, ids);
  assert.ok(copied);
  return copied;
}

test("copying takes the steps, the lines between them and their arrangement, from the top left corner", () => {
  const copied = copy(start, "node_3", "node_2", "node_4");
  assert.deepEqual(isCopiedSteps.getErrors(copied), []);
  assert.deepEqual(Object.keys(copied.graph.nodes).sort(), ["node_2", "node_3", "node_4"]);
  // the line from the step that was not copied is not part of it
  assert.deepEqual(Object.values(copied.graph.edges), [{ from: out(2), to: into(3) }]);
  assert.deepEqual(copied.layout, {
    columns: ["col_1", "col_2"],
    rows: ["row_1", "row_2"],
    cells: { col_1: { row_1: "node_2", row_2: "node_4" }, col_2: { row_1: "node_3" } },
  });
  assert.equal(copySteps(start, []), undefined);
  assert.equal(copySteps(start, ["node_9"]), undefined);
});

test("copied steps go through text and back, and other text is not taken for them", () => {
  const copied = copy(start, "node_1", "node_2");
  assert.deepEqual(copiedFromText(copiedText(copied)), copied);
  assert.equal(copiedFromText("just some text"), undefined);
  assert.equal(copiedFromText("rmgreen 0 1"), undefined);
  assert.equal(copiedFromText('{"format":"fasterism/steps"'), undefined);
  assert.equal(copiedFromText(JSON.stringify({ ...copied, version: 1 })), undefined);
  // a line to a step that is not there, a tool there is not
  const stray = { ...copied, graph: { ...copied.graph, edges: { edge_9: { from: out(1), to: into(7) } } } };
  assert.equal(copiedFromText(JSON.stringify(stray)), undefined);
  const unknown = {
    ...copied,
    graph: { ...copied.graph, nodes: { ...copied.graph.nodes, node_1: { tool: "tool_siril_Nope", params: {} } } },
  };
  assert.equal(copiedFromText(JSON.stringify(unknown)), undefined);
});

test("pasting with no place puts the steps in new rows below everything, with ids and lines of their own", () => {
  const result = pasteSteps(copy(start, "node_2", "node_3", "node_4"), { inside: false })(start);
  assert.equal(result.label, "Paste 3 steps");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  assert.deepEqual(grid(result.workflow), [
    ["node_1", "node_2", "node_3"],
    [null, "node_4", null],
    ["node_5", "node_7", null],
    ["node_6", null, null],
  ]);
  assert.deepEqual(result.workflow.graph.nodes.node_5, start.graph.nodes.node_2);
  assert.deepEqual(result.workflow.graph.edges, {
    ...start.graph.edges,
    edge_3: { from: { node: "node_5", port: "out_files" }, to: { node: "node_7", port: "in_files" } },
  });
  // what was there is as it was
  assert.equal(result.workflow.graph.nodes.node_2, start.graph.nodes.node_2);
  assert.equal(pasteSteps(copy(start, "node_1"), { inside: false })(start).label, "Paste Files");
});

test("pasting at a cell puts the top left corner there when the cells are free", () => {
  const copied = copy(start, "node_2", "node_3", "node_4");
  const result = run(start, pasteSteps(copied, { at: { column: 3, row: 1 }, inside: false }));
  assert.deepEqual(grid(result), [
    ["node_1", "node_2", "node_3", null, null],
    [null, "node_4", null, "node_5", "node_7"],
    [null, null, null, "node_6", null],
  ]);
  // far out on the empty canvas: the columns and rows up to there are made
  const far = run(start, pasteSteps(copy(start, "node_1"), { at: { column: 4, row: 3 }, inside: false }));
  assert.deepEqual(grid(far)[3], [null, null, null, null, "node_5"]);
  assert.equal(far.layout.rows.length, 4);
});

test("pasting at a cell where something is in the way makes new rows under that row, and moves no column", () => {
  const copied = copy(start, "node_2", "node_3");
  // on a step itself: the copy goes under it
  const under = run(start, pasteSteps(copied, { at: { column: 1, row: 0 }, inside: false }));
  assert.deepEqual(grid(under), [
    ["node_1", "node_2", "node_3"],
    [null, "node_5", "node_6"],
    [null, "node_4", null],
  ]);
  // on a free cell, with the second step landing on one that is taken
  const beside = run(start, pasteSteps(copied, { at: { column: 0, row: 1 }, inside: false }));
  assert.deepEqual(grid(beside), [
    ["node_1", "node_2", "node_3"],
    [null, "node_4", null],
    ["node_5", "node_6", null],
  ]);
});

test("pasting into an empty workflow, and what only a composite can hold", () => {
  const copied = copy(start, "node_1", "node_2");
  const fresh = run(emptyWorkflow(), pasteSteps(copied, { inside: false }));
  assert.deepEqual(grid(fresh), [["node_1", "node_2"]]);
  assert.deepEqual(Object.values(fresh.graph.edges), [{ from: out(1), to: into(2) }]);

  // a composite is copied with everything inside it
  const grouped = run(start, groupSteps(["node_2", "node_3"]));
  const composite = Object.entries(grouped.graph.nodes).find(([, step]) => step.tool === "tool_app_composite");
  assert.ok(composite);
  const [compositeId, step] = composite as [`node_${number}`, (typeof composite)[1]];
  const twice = run(grouped, pasteSteps(copy(grouped, compositeId), { inside: false }));
  assert.deepEqual(
    Object.values(twice.graph.nodes).filter((node) => node.tool === "tool_app_composite"),
    [step, step],
  );

  // its Input and Output steps can be pasted inside a composite, and nowhere else
  assert.equal(step.tool, "tool_app_composite");
  if (step.tool !== "tool_app_composite") return;
  const inner = { ...grouped, graph: step.params.graph, layout: step.params.layout };
  const all = copySteps(inner, Object.keys(inner.graph.nodes) as `node_${number}`[]);
  assert.ok(all);
  const count = Object.keys(inner.graph.nodes).length;
  const outside = pasteSteps(all, { inside: false })(emptyWorkflow());
  assert.deepEqual(isWorkflow.getErrors(outside.workflow), []);
  assert.equal(outside.label, "Paste 2 steps");
  assert.equal(Object.keys(outside.workflow.graph.edges).length, 1);
  const within = run(grouped, insideComposite(compositeId, pasteSteps(all, { inside: true })));
  const after = within.graph.nodes[compositeId];
  assert.ok(after?.tool === "tool_app_composite");
  assert.equal(Object.keys(after.params.graph.nodes).length, count * 2);
  assert.equal(Object.keys(after.params.graph.edges).length, Object.keys(inner.graph.edges).length * 2);

  // nothing to put down: nothing changes
  const boundary = copySteps(
    inner,
    (Object.keys(inner.graph.nodes) as `node_${number}`[]).filter((id) => id !== "node_2" && id !== "node_3"),
  );
  assert.ok(boundary);
  assert.equal(pasteSteps(boundary, { inside: false })(start).workflow, start);
});
