import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addStep as addStepOfSpan,
  connect,
  insideComposite,
  moveSteps,
  removeStep,
  renameStep,
  setParam,
  type WorkflowEdit,
  type NewStep,
} from "../src/workflow/edit.ts";
import type { NodeId } from "../src/workflow/ids.ts";
import { placed } from "../src/workflow/layout.ts";
import { rebase, rebaseAll } from "../src/workflow/rebase.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

function run(start: ReadonlyWorkflow, ...edits: WorkflowEdit[]): ReadonlyWorkflow {
  let workflow = start;
  for (const edit of edits) workflow = edit(workflow).workflow;
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  return workflow;
}

/** Files in the first column, Pick one frame fed by it in the second, a JPEG of that in the third. */
const base = run(
  { ...emptyWorkflow(), title: "W" },
  addStep("tool_app_files", { column: 0, row: 0 }),
  addStep("tool_app_pick", { column: 1, row: 0 }),
  addStep("tool_app_jpeg", { column: 2, row: 0 }),
  connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
  connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }),
);

/** The tools of the steps, in reading order. */
const edge1 = { from: { node: "node_1", port: "out_files" }, to: { node: "node_2", port: "in_files" } } as const;

const tools = (workflow: ReadonlyWorkflow): string[] => placed(workflow.layout).map(({ id }) => workflow.graph.nodes[id]?.tool ?? "?");

function setting(workflow: ReadonlyWorkflow | undefined, id: NodeId, field: string): unknown {
  const params: Readonly<Record<string, unknown>> = workflow?.graph.nodes[id]?.params ?? {};
  return params[field];
}

function rebased(mine: ReadonlyWorkflow, theirs: ReadonlyWorkflow): ReadonlyWorkflow {
  const result = rebase(base, mine, theirs);
  assert.deepEqual(isWorkflow.getErrors(result), []);
  return result;
}

test("with changes on one side only, the result is that side: theirs itself if I changed nothing", () => {
  const theirs = run(base, setParam("node_3", "quality", 50));
  assert.equal(rebase(base, base, theirs), theirs);
  const mine = run(base, setParam("node_1", "glob", "*.fit"));
  assert.deepEqual(rebased(mine, base), mine);
  // (the title is the file's name, and so theirs)
  assert.equal(rebased(mine, { ...base, title: "Renamed" }).title, "Renamed");
});

test("changes to different steps, and to different settings of one step, are all kept; of the same setting, mine", () => {
  const mine = run(base, setParam("node_1", "glob", "*.fit"), setParam("node_3", "quality", 40), renameStep("node_2", "Best"));
  const theirs = run(base, setParam("node_1", "path", "lights"), setParam("node_3", "quality", 90), renameStep("node_3", "Out"));
  const { nodes } = rebased(mine, theirs).graph;
  assert.deepEqual(nodes.node_1?.params, { path: "lights", glob: "*.fit", recursive: true, linearity: "unknown" });
  assert.deepEqual(nodes.node_3, { tool: "tool_app_jpeg", params: { name: "", quality: 40 }, label: "Out" });
  assert.equal(nodes.node_2?.label, "Best");
});

test("steps that both added under the same id are both there: mine gets another id, and its lines and cell follow", () => {
  const mine = run(
    base,
    addStep("tool_app_jpeg", { column: 2, row: 1 }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_image" }),
  );
  const theirs = run(
    base,
    addStep("tool_siril_mtf", { column: 3, row: 0 }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_image" }),
  );
  const result = rebased(mine, theirs);
  assert.equal(result.graph.nodes.node_4?.tool, "tool_siril_mtf");
  assert.equal(result.graph.nodes.node_5?.tool, "tool_app_jpeg");
  assert.deepEqual(result.graph.edges.edge_3, theirs.graph.edges.edge_3);
  assert.deepEqual(result.graph.edges.edge_4, { from: { node: "node_2", port: "out_image" }, to: { node: "node_5", port: "in_image" } });
  assert.deepEqual(tools(result), ["tool_app_files", "tool_app_pick", "tool_app_jpeg", "tool_app_jpeg", "tool_siril_mtf"]);
});

test("a step either side deleted is gone with its lines, whatever the other did to it", () => {
  const gone = rebased(run(base, setParam("node_3", "quality", 40)), run(base, removeStep("node_3")));
  assert.deepEqual(Object.keys(gone.graph.nodes), ["node_1", "node_2"]);
  assert.deepEqual(Object.keys(gone.graph.edges), ["edge_1"]);
  const mine = rebased(run(base, removeStep("node_3")), run(base, setParam("node_3", "quality", 40), setParam("node_1", "path", "x")));
  assert.deepEqual(Object.keys(mine.graph.nodes), ["node_1", "node_2"]);
  assert.equal(setting(mine, "node_1", "path"), "x");
  // a line of mine to a step they deleted has nowhere to go
  const line = rebased(
    run(
      base,
      addStep("tool_app_jpeg", { column: 2, row: 1 }),
      connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_image" }),
    ),
    run(base, removeStep("node_2")),
  );
  assert.deepEqual(Object.keys(line.graph.nodes), ["node_1", "node_3", "node_4"]);
  assert.deepEqual(line.graph.edges, {});
});

test("a step is where I moved it, or else where they have it; into a cell that is taken by now, mine goes below", () => {
  const down: WorkflowEdit = moveSteps(["node_3"], "node_3", { kind: "cell", column: 2, row: 1 });
  const moved = rebased(run(base, down), run(base, setParam("node_3", "quality", 50)));
  assert.deepEqual(moved.layout.cells["col_3"], { row_2: "node_3" });
  assert.equal(setting(moved, "node_3", "quality"), 50);
  assert.deepEqual(rebased(run(base, setParam("node_3", "quality", 50)), run(base, down)).layout.cells["col_3"], { row_2: "node_3" });

  // both put a new step into the same cell
  const both = rebased(
    run(base, addStep("tool_app_jpeg", { column: 0, row: 1 })),
    run(base, addStep("tool_siril_mtf", { column: 0, row: 1 })),
  );
  assert.deepEqual(both.layout.rows, ["row_1", "row_2", "row_3"]);
  assert.deepEqual(both.layout.cells["col_1"], { row_1: "node_1", row_2: "node_4", row_3: "node_5" });
  assert.equal(both.graph.nodes.node_5?.tool, "tool_app_jpeg");
});

test("columns either side added are all there, mine after what they followed", () => {
  const mine = run(base, addStep("tool_app_jpeg", { column: 3, row: 0 }));
  const theirs = run(base, removeStep("node_3"), addStep("tool_siril_mtf", { column: 4, row: 2 }));
  const result = rebased(mine, theirs);
  for (const id of [...theirs.layout.columns, ...mine.layout.columns]) assert.ok(result.layout.columns.includes(id), id);
  assert.deepEqual(tools(result).sort(), ["tool_app_files", "tool_app_jpeg", "tool_app_pick", "tool_siril_mtf"]);
});

test("lines of mine that no longer fit beside theirs are left out, and the rest of what I did stays", () => {
  // an Auto crop step's image, which takes one line, is free, and both connect something to it
  const open = run(
    base,
    (workflow) => ({ workflow: { ...workflow, graph: { ...workflow.graph, edges: { edge_1: edge1 } } }, label: "" }),
    addStep("tool_app_autocrop", { column: 2, row: 1 }),
  );
  const mine = run(
    open,
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_image" }),
    setParam("node_3", "quality", 40),
  );
  const theirs = run(
    open,
    addStep("tool_app_pick", { column: 1, row: 1 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_5", port: "in_files" }),
    connect({ node: "node_5", port: "out_image" }, { node: "node_4", port: "in_image" }),
  );
  const result = rebase(open, mine, theirs);
  assert.deepEqual(isWorkflow.getErrors(result), []);
  assert.deepEqual(result.graph.edges, theirs.graph.edges);
  assert.equal(setting(result, "node_3", "quality"), 40);
});

test("a composite both changed is merged inside like a workflow", () => {
  const inside = (edit: WorkflowEdit): WorkflowEdit => insideComposite("node_4", edit);
  const grouped = run(base, addStep("tool_app_composite", { column: 0, row: 1 }), inside(addStep("tool_app_files", { column: 0, row: 0 })));
  const mine = run(grouped, inside(addStep("tool_app_pick", { column: 1, row: 0 })), inside(setParam("node_1", "glob", "*.fit")));
  const theirs = run(grouped, inside(addStep("tool_siril_mtf", { column: 1, row: 1 })), inside(setParam("node_1", "path", "darks")));
  const result = rebase(grouped, mine, theirs);
  assert.deepEqual(isWorkflow.getErrors(result), []);
  const composite = result.graph.nodes.node_4;
  assert.ok(composite?.tool === "tool_app_composite");
  const { nodes } = composite.params.graph;
  assert.deepEqual(nodes.node_1?.params, { path: "darks", glob: "*.fit", recursive: true, linearity: "unknown" });
  assert.equal(nodes.node_2?.tool, "tool_siril_mtf");
  assert.equal(nodes.node_3?.tool, "tool_app_pick");
});

test("the documents of an undo history are rebased together: a step has one id in all of them, and each keeps its own distance to theirs", () => {
  const first = run(base, addStep("tool_app_jpeg", { column: 2, row: 1 }));
  const second = run(first, setParam("node_4", "quality", 30));
  // `first` is what was saved last; `base` is before it in the history, `second` the unsaved present
  const [before, now] = rebaseAll(first, run(first, addStep("tool_siril_mtf", { column: 3, row: 0 })), [base, second]);
  assert.ok(before && now);
  assert.deepEqual(isWorkflow.getErrors(before), []);
  assert.deepEqual(isWorkflow.getErrors(now), []);
  // undoing my first change takes my step out of theirs, and theirs stays
  assert.deepEqual(tools(before), ["tool_app_files", "tool_app_pick", "tool_app_jpeg", "tool_siril_mtf"]);
  assert.equal(setting(now, "node_4", "quality"), 30);

  const [one, two] = rebaseAll(base, run(base, addStep("tool_siril_mtf", { column: 3, row: 0 })), [first, second]);
  assert.equal(setting(one, "node_5", "quality"), 90);
  assert.equal(setting(two, "node_5", "quality"), 30);
});
