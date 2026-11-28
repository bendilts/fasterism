import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addStep as addStepOfSpan,
  addStepConnected,
  connect,
  EditError,
  groupProblem,
  groupSteps,
  insideComposite,
  interior,
  insertStepInNewRow as insertStepInNewRowOfSpan,
  insertStepInRow as insertStepInRowOfSpan,
  moveSteps,
  reconnect,
  removeItems,
  removeStep,
  renameStep,
  renameWorkflow,
  resizeStep,
  setParam,
  setParams,
  setPromoted,
  ungroupProblem,
  ungroupStep,
  type WorkflowEdit,
  type NewStep,
} from "../src/workflow/edit.ts";
import { connectIssue } from "../src/workflow/connect.ts";
import type { NodeId } from "../src/workflow/ids.ts";
import { portsOf } from "../src/workflow/ports.ts";
import { mergeFields, promotedSettings } from "../src/workflow/promoted.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);
const insertStepInRow = (step: NewStep, at: OneRow) => insertStepInRowOfSpan(step, at, 1);
const insertStepInNewRow = (step: NewStep, at: OneRow) => insertStepInNewRowOfSpan(step, at, 1);

function run(start: ReadonlyWorkflow, ...edits: WorkflowEdit[]): ReadonlyWorkflow {
  let workflow = start;
  for (const edit of edits) {
    workflow = edit(workflow).workflow;
    assert.deepEqual(isWorkflow.getErrors(workflow), []);
  }
  return workflow;
}

test("adding a step creates the columns and rows up to its cell and leaves the original alone", () => {
  const start = emptyWorkflow();
  const result = addStep("tool_app_files", { column: 1, row: 2 })(start);
  assert.equal(result.label, "Add Files");
  assert.deepEqual(start, emptyWorkflow());
  assert.deepEqual(result.workflow.layout, {
    columns: ["col_1", "col_2"],
    rows: ["row_1", "row_2", "row_3"],
    cells: { col_2: { row_3: "node_1" } },
  });
  assert.deepEqual(result.workflow.graph.nodes, {
    node_1: { tool: "tool_app_files", params: { path: "", glob: "*", recursive: true, linearity: "unknown" } },
  });

  const more = run(result.workflow, addStep("tool_app_jpeg", { column: 0, row: 0 }), addStep("tool_app_composite", { column: 1, row: 0 }));
  assert.deepEqual(more.layout.cells, { col_1: { row_1: "node_2" }, col_2: { row_3: "node_1", row_1: "node_3" } });
  // a cell holds one step
  assert.throws(() => addStep("tool_app_files", { column: 1, row: 2 })(more), /already a step in that cell/);
  assert.throws(() => addStep("tool_app_files", { column: -1, row: 0 })(start), EditError);
});

test("removing a step takes its lines and the empty far columns and rows with it", () => {
  const two = run(emptyWorkflow(), addStep("tool_app_files", { column: 0, row: 0 }), addStep("tool_app_pick", { column: 2, row: 1 }));
  const wired: ReadonlyWorkflow = {
    ...two,
    graph: { ...two.graph, edges: { edge_1: { from: { node: "node_1", port: "out_files" }, to: { node: "node_2", port: "in_files" } } } },
  };
  assert.deepEqual(isWorkflow.getErrors(wired), []);

  const result = removeStep("node_2")(wired);
  assert.equal(result.label, "Remove Pick one frame");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  assert.deepEqual(result.workflow.graph.edges, {});
  assert.deepEqual(result.workflow.layout, { columns: ["col_1"], rows: ["row_1"], cells: { col_1: { row_1: "node_1" } } });

  // a step in front of others keeps the grid as it is
  assert.deepEqual(removeStep("node_1")(wired).workflow.layout, {
    columns: ["col_1", "col_2", "col_3"],
    rows: ["row_1", "row_2"],
    cells: { col_3: { row_2: "node_2" } },
  });
  assert.deepEqual(run(wired, removeStep("node_1"), removeStep("node_2")), emptyWorkflow());
  assert.throws(() => removeStep("node_9")(wired), EditError);
});

test("a setting takes only values that are valid for its field", () => {
  const start = run(emptyWorkflow(), addStep("tool_app_jpeg", { column: 0, row: 0 }));
  const result = setParam("node_1", "quality", 55)(start);
  assert.equal(result.label, "Change Quality");
  assert.deepEqual(result.workflow.graph.nodes.node_1?.params, { name: "", quality: 55 });
  assert.equal(start.graph.nodes.node_1?.tool === "tool_app_jpeg" && start.graph.nodes.node_1.params.quality, 90);

  assert.equal(setParam("node_1", "quality", 90)(start).workflow, start);
  assert.throws(() => setParam("node_1", "quality", 101)(start), /above the maximum 100/);
  assert.throws(() => setParam("node_1", "quality", "high")(start), EditError);
  assert.throws(() => setParam("node_1", "nope", 1)(start), /no setting "nope"/);
  assert.throws(() => setParam("node_2", "quality", 1)(start), EditError);
});

test("all settings of a step are set at once, as one change with the label it is given", () => {
  const start = run(emptyWorkflow(), addStep("tool_app_jpeg", { column: 0, row: 0 }), addStep("tool_app_composite", { column: 1, row: 0 }));
  const result = setParams("node_1", { quality: 70, name: "m31" }, "Paste JPEG settings")(start);
  assert.equal(result.label, "Paste JPEG settings");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  // the tool's own settings, in the tool's order, and nothing else that was handed in
  assert.deepEqual(Object.entries(result.workflow.graph.nodes.node_1?.params ?? {}), [
    ["name", "m31"],
    ["quality", 70],
  ]);
  const extra = setParams("node_1", { name: "m31", quality: 70, compression: "none" }, "Paste")(start).workflow;
  assert.deepEqual(extra.graph.nodes.node_1, result.workflow.graph.nodes.node_1);
  // what it was given is as it was, and so is everything it did not touch
  assert.deepEqual(start.graph.nodes.node_1?.params, { name: "", quality: 90 });
  assert.equal(result.workflow.graph.nodes.node_2, start.graph.nodes.node_2);
  assert.equal(result.workflow.layout, start.layout);
  // the same settings, in whatever order: no change at all
  assert.equal(setParams("node_1", { quality: 70, name: "m31" }, "Paste")(result.workflow).workflow, result.workflow);
  assert.equal(setParams("node_1", { quality: 90, name: "" }, "Paste")(start).workflow, start);

  // every setting must be there and valid, or nothing is changed
  assert.throws(
    () => setParams("node_1", { name: "m31" }, "Paste")(start),
    (error) => error instanceof EditError && /node_1\.params\.quality is missing/.test(error.message),
  );
  assert.throws(() => setParams("node_1", { name: "m31", quality: 101 }, "Paste")(start), /above the maximum 100/);
  assert.throws(
    () => setParams("node_1", { name: 7, quality: "high" }, "Paste")(start),
    /node_1\.params\.name is not a string.*; node_1\.params\.quality is not a number/,
  );
  assert.throws(() => setParams("node_2", {}, "Paste")(start), /is a composite: it has no settings of its own/);
  assert.throws(() => setParams("node_9", { name: "", quality: 90 }, "Paste")(start), EditError);

  // lists and tables go in whole, and inside a composite it is the same edit
  const curves = run(start, insideComposite("node_2", addStep("tool_app_select", { column: 0, row: 0 })));
  const inner = insideComposite(
    "node_2",
    setParams("node_1", { imageType: "Flat", filter: "Ha", where: [{ keyword: "GAIN", value: "100" }] }, "Paste Select by header settings"),
  )(curves);
  assert.equal(inner.label, "Paste Select by header settings");
  assert.deepEqual(isWorkflow.getErrors(inner.workflow), []);
  assert.deepEqual(interior(inner.workflow, "node_2")?.graph.nodes.node_1?.params, {
    imageType: "Flat",
    filter: "Ha",
    where: [{ keyword: "GAIN", value: "100" }],
  });
});

test("a step is called by its own name wherever an edit names it, and by its tool's when it has none to speak of", () => {
  const start = run(emptyWorkflow(), addStep("tool_app_files", { column: 0, row: 0 }), addStep("tool_app_pick", { column: 1, row: 0 }));
  // a name of nothing, as a file from elsewhere may have it: valid, and no name
  const files = start.graph.nodes.node_1;
  assert.ok(files);
  for (const label of ["", "   "]) {
    const blank: ReadonlyWorkflow = { ...start, graph: { ...start.graph, nodes: { ...start.graph.nodes, node_1: { ...files, label } } } };
    assert.deepEqual(isWorkflow.getErrors(blank), []);
    assert.equal(removeStep("node_1")(blank).label, "Remove Files");
    assert.equal(removeItems({ nodes: ["node_1"], edges: [] })(blank).label, "Remove Files");
    assert.equal(moveSteps(["node_1"], "node_1", { kind: "cell", column: 0, row: 1 })(blank).label, "Move Files");
    assert.equal(
      connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" })(blank).label,
      "Connect Files to Pick one frame",
    );
    assert.equal(addStep({ ...files, label }, { column: 2, row: 0 })(start).label, "Add Files");
  }
  const named = run(start, renameStep("node_1", "Lights"));
  assert.equal(
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" })(named).label,
    "Connect Lights to Pick one frame",
  );
  const composite = run(named, addStep("tool_app_composite", { column: 0, row: 1 }), renameStep("node_3", " Calibration "));
  assert.equal(interior(composite, "node_3")?.title, "Calibration");
});

test("renaming sets, changes and removes a step's own name", () => {
  const start = run(emptyWorkflow(), addStep("tool_app_files", { column: 0, row: 0 }));
  const named = renameStep("node_1", "  Lights ")(start).workflow;
  assert.equal(named.graph.nodes.node_1?.label, "Lights");
  assert.equal(renameStep("node_1", "Lights")(named).workflow, named);
  assert.equal(removeStep("node_1")(named).label, "Remove Lights");
  const unnamed = renameStep("node_1", "")(named).workflow;
  assert.deepEqual(unnamed, start);
});

test("inserting in a row moves only that row; inserting a row moves every column", () => {
  // row 0: A B . C   row 1: D E
  const start = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_files", { column: 1, row: 0 }),
    addStep("tool_app_files", { column: 3, row: 0 }),
    addStep("tool_app_files", { column: 0, row: 1 }),
    addStep("tool_app_files", { column: 1, row: 1 }),
  );
  const grid = (workflow: ReadonlyWorkflow) =>
    workflow.layout.rows.map((row) => workflow.layout.columns.map((column) => workflow.layout.cells[column]?.[row] ?? "").join(" | "));
  assert.deepEqual(grid(start), ["node_1 | node_2 |  | node_3", "node_4 | node_5 |  | "]);

  // between A and B: the rest of row 0 moves right, into a new column; row 1 stays
  const inRow = run(start, insertStepInRow("tool_app_jpeg", { column: 1, row: 0 }));
  assert.deepEqual(grid(inRow), ["node_1 | node_6 | node_2 |  | node_3", "node_4 | node_5 |  |  | "]);
  // between D and E: the row has room at its end, so no column is added
  const roomy = run(start, insertStepInRow("tool_app_jpeg", { column: 1, row: 1 }));
  assert.deepEqual(grid(roomy), ["node_1 | node_2 |  | node_3", "node_4 | node_6 | node_5 | "]);
  assert.deepEqual(roomy.layout.columns, start.layout.columns);

  // between A and D: a whole new row, with its own id, between the two
  const newRow = run(start, insertStepInNewRow("tool_app_jpeg", { column: 0, row: 1 }));
  assert.deepEqual(grid(newRow), ["node_1 | node_2 |  | node_3", "node_6 |  |  | ", "node_4 | node_5 |  | "]);
  assert.deepEqual(newRow.layout.rows, ["row_1", "row_3", "row_2"]);
  assert.equal(insertStepInNewRow("tool_app_jpeg", { column: 0, row: 1 })(start).label, "Add JPEG");

  // past the end, both are a plain add
  assert.deepEqual(grid(run(start, insertStepInNewRow("tool_app_jpeg", { column: 0, row: 2 })))[2], "node_6 |  |  | ");
  assert.deepEqual(grid(run(start, insertStepInRow("tool_app_jpeg", { column: 5, row: 0 })))[0], "node_1 | node_2 |  | node_3 |  | node_6");
});

test("connecting draws a line where the rules allow one, and moves nothing", () => {
  const start = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 0 }),
    addStep("tool_app_files", { column: 0, row: 1 }),
  );
  const files = { node: "node_1", port: "out_files" } as const;
  const images = { node: "node_2", port: "in_files" } as const;
  const result = connect(files, images)(start);
  assert.equal(result.label, "Connect Files to Pick one frame");
  assert.deepEqual(result.workflow.graph.edges, { edge_1: { from: files, to: images } });
  assert.equal(result.workflow.layout, start.layout);

  // a fileset input takes several lines, but not the same one twice
  const both = run(result.workflow, connect({ node: "node_3", port: "out_files" }, images));
  assert.equal(Object.keys(both.graph.edges).length, 2);
  assert.throws(() => connect(files, images)(both), /already there/);
  assert.throws(() => connect(files, { node: "node_2", port: "in_nothing" })(start), /no input/);
  assert.throws(() => connect({ node: "node_9", port: "out_files" }, images)(start), EditError);
});

test("a step added from an output is connected to it in the same edit", () => {
  const start = run(emptyWorkflow(), addStep("tool_app_files", { column: 0, row: 0 }));
  const from = { node: "node_1", port: "out_files" } as const;
  const result = addStepConnected(from, addStep("tool_app_pick", { column: 1, row: 0 }))(start);
  assert.equal(result.label, "Add Pick one frame");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  assert.deepEqual(result.workflow.graph.edges, { edge_1: { from, to: { node: "node_2", port: "in_files" } } });

  // a step with no input to connect to is simply added
  const plain = addStepConnected(from, addStep("tool_app_files", { column: 1, row: 0 }))(start);
  assert.deepEqual(plain.workflow.graph.edges, {});
  assert.equal(Object.keys(plain.workflow.graph.nodes).length, 2);
});

test("a ready-made step is added as it is, under its own name", () => {
  const standard = standardWorkflows().find((workflow) => workflow.id === "standard_auto_stretch");
  assert.ok(standard);
  const added = addStep(standard.step, { column: 0, row: 0 })(emptyWorkflow());
  assert.equal(added.label, "Add Auto stretch");
  assert.deepEqual(isWorkflow.getErrors(added.workflow), []);
  assert.equal(added.workflow.graph.nodes.node_1, standard.step);

  // the other ways of adding take one too
  const more = run(
    added.workflow,
    insertStepInRow(standard.step, { column: 0, row: 0 }),
    insertStepInNewRow(standard.step, { column: 0, row: 0 }),
  );
  assert.deepEqual(more.layout.cells, { col_1: { row_1: "node_2", row_2: "node_3" }, col_2: { row_1: "node_1" } });
});

test("a promoted setting is shown once and written to every interior setting it stands for", () => {
  // A composite with two JPEG steps whose quality is one promoted setting, and one file name promoted alone.
  const start = run(
    emptyWorkflow(),
    addStep("tool_app_composite", { column: 0, row: 0 }),
    addStep("tool_app_files", { column: 1, row: 0 }),
  );
  const empty = start.graph.nodes.node_1;
  assert.ok(empty?.tool === "tool_app_composite");
  const inner = run(emptyWorkflow(), addStep("tool_app_jpeg", { column: 0, row: 0 }), addStep("tool_app_jpeg", { column: 0, row: 1 }));
  const workflow: ReadonlyWorkflow = {
    ...start,
    graph: {
      ...start.graph,
      nodes: {
        ...start.graph.nodes,
        node_1: {
          ...empty,
          params: {
            graph: inner.graph,
            layout: inner.layout,
            promoted: [
              {
                label: "Quality",
                targets: [
                  { node: "node_1", field: "quality" },
                  { node: "node_2", field: "quality" },
                ],
              },
              { targets: [{ node: "node_2", field: "name" }] },
            ],
          },
        },
      },
    },
  };
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  const settings = (document: ReadonlyWorkflow) => {
    const step = document.graph.nodes.node_1;
    assert.ok(step?.tool === "tool_app_composite");
    return promotedSettings(step.params).map(({ field, value, mixed }) => ({ label: field.label, value, mixed }));
  };
  assert.deepEqual(settings(workflow), [
    { label: "Quality", value: 90, mixed: false },
    { label: "File name (empty = the workflow's title)", value: "", mixed: false },
  ]);

  const result = setPromoted("node_1", 0, 75)(workflow);
  assert.equal(result.label, "Change Quality");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  assert.deepEqual(settings(result.workflow)[0], { label: "Quality", value: 75, mixed: false });
  const changed = result.workflow.graph.nodes.node_1;
  assert.ok(changed?.tool === "tool_app_composite");
  assert.deepEqual(
    Object.values(changed.params.graph.nodes).map((node) => node.tool === "tool_app_jpeg" && node.params.quality),
    [75, 75],
  );
  assert.deepEqual(settings(workflow)[0]?.value, 90); // the original is untouched
  assert.equal(setPromoted("node_1", 0, 75)(result.workflow).workflow, result.workflow); // nothing to change

  const named = run(result.workflow, setPromoted("node_1", 1, "out"));
  assert.deepEqual(settings(named)[1], { label: "File name (empty = the workflow's title)", value: "out", mixed: false });

  assert.throws(() => setPromoted("node_1", 0, 101)(workflow), /above the maximum 100/);
  assert.throws(() => setPromoted("node_1", 2, 1)(workflow), EditError);
  assert.throws(() => setPromoted("node_2", 0, 1)(workflow), /not a composite/);
});

test("settings shown as one accept only what each of them accepts", () => {
  const number = (min?: number, max?: number, integer = false) => ({ type: "number", label: "N", integer, min, max, default: 5 }) as const;
  assert.deepEqual(mergeFields([number(0, 10), number(2, undefined, true), number(undefined, 4)]), {
    type: "number",
    label: "N",
    integer: true,
    min: 2,
    max: 4,
    default: 4,
  });
  assert.equal(mergeFields([number(0, 1), number(2, 3)]), "joins numbers whose ranges have no value in common");
  const choice = (...values: string[]) =>
    ({ type: "enum", label: "E", options: values.map((value) => ({ value, label: value })), default: values[0] ?? "" }) as const;
  assert.deepEqual(mergeFields([choice("a", "b", "c"), choice("c", "b")]), choice("b", "c"));
  assert.equal(mergeFields([choice("a"), choice("b")]), "joins choices that have no option in common");
  assert.equal(mergeFields([number(), choice("a")]), "joins settings of different types (number and enum)");
  const folder = { type: "string", label: "Folder", chooser: "directory", default: "" } as const;
  const text = { type: "string", label: "Text", default: "" } as const;
  assert.deepEqual(mergeFields([folder, folder]), folder);
  assert.deepEqual(mergeFields([folder, text]), { type: "string", label: "Folder", default: "" });
  assert.deepEqual(mergeFields([text, folder]), text);
  assert.equal(mergeFields([]), "has no targets");
});

/** The layout as rows of node numbers (0 for an empty cell): [[1, 2], [0, 3]]. */
function grid(workflow: ReadonlyWorkflow): number[][] {
  const { layout } = workflow;
  return layout.rows.map((row) => layout.columns.map((column) => Number((layout.cells[column]?.[row] ?? "node_0").slice(5))));
}

/** A workflow of Files steps laid out as given: node numbers, 0 for an empty cell. */
function laidOut(rows: number[][]): ReadonlyWorkflow {
  const cells = rows.flatMap((row, r) => row.map((n, column) => ({ n, column, row: r }))).filter((cell) => cell.n > 0);
  cells.sort((a, b) => a.n - b.n);
  assert.deepEqual(
    cells.map((cell) => cell.n),
    cells.map((_, index) => index + 1),
  );
  return run(emptyWorkflow(), ...cells.map((cell) => addStep("tool_app_files", cell)));
}

const node = (n: number): NodeId => `node_${n}`;

test("moving a step into an empty cell changes nothing else, and trims what the move leaves empty at the far end", () => {
  const start = laidOut([
    [1, 2],
    [0, 3],
  ]);
  const moved = moveSteps([node(3)], node(3), { kind: "cell", column: 0, row: 1 })(start);
  assert.equal(moved.label, "Move Files");
  assert.deepEqual(grid(run(start, () => moved)), [
    [1, 2],
    [3, 0],
  ]);
  assert.deepEqual(grid(run(start, moveSteps([node(3)], node(3), { kind: "cell", column: 2, row: 0 }))), [[1, 2, 3]]);
  assert.deepEqual(grid(run(start, moveSteps([node(1)], node(1), { kind: "cell", column: 3, row: 2 }))), [
    [0, 2, 0, 0],
    [0, 3, 0, 0],
    [0, 0, 0, 1],
  ]);
  // onto its own cell: not a change at all
  assert.equal(moveSteps([node(3)], node(3), { kind: "cell", column: 1, row: 1 })(start).workflow, start);
  assert.equal(start.graph, moved.workflow.graph);
  assert.throws(() => moveSteps([node(9)], node(9), { kind: "cell", column: 0, row: 0 })(start), EditError);
});

test("a step dropped on another pushes it and the rest of its row to the right, in that row only", () => {
  const start = laidOut([
    [1, 2, 0, 3],
    [4, 5, 0, 0],
    [6, 0, 0, 0],
  ]);
  assert.deepEqual(grid(run(start, moveSteps([node(6)], node(6), { kind: "cell", column: 1, row: 0 }))), [
    [1, 6, 2, 0, 3],
    [4, 5, 0, 0, 0],
  ]);
  // two neighbours swap when one is dropped on the other: the cell it left is the room the other needs
  assert.deepEqual(grid(run(start, moveSteps([node(5)], node(5), { kind: "cell", column: 0, row: 1 }))), [
    [1, 2, 0, 3],
    [5, 4, 0, 0],
    [6, 0, 0, 0],
  ]);
});

test("several steps move together, keep their arrangement, and push each row only as far as it needs", () => {
  const start = laidOut([
    [1, 2, 3],
    [4, 5, 0],
    [0, 0, 0],
    [6, 7, 0],
    [0, 8, 0],
  ]);
  const chunk = [node(6), node(7), node(8)];
  // dragged by 7 onto 2: 6 lands on 1, 7 on 2, 8 on 5
  const moved = moveSteps(chunk, node(7), { kind: "cell", column: 1, row: 0 })(start);
  assert.equal(moved.label, "Move 3 steps");
  assert.deepEqual(grid(run(start, () => moved)), [
    [6, 7, 1, 2, 3],
    [4, 8, 5, 0, 0],
  ]);
  // dragged off the top left corner: the chunk as a whole stays on the grid
  assert.deepEqual(grid(run(start, moveSteps(chunk, node(8), { kind: "cell", column: 0, row: 0 }))), [
    [6, 7, 1, 2, 3],
    [4, 8, 5, 0, 0],
  ]);
  // into free space: nothing else moves
  assert.deepEqual(grid(run(start, moveSteps(chunk, node(6), { kind: "cell", column: 3, row: 0 }))), [
    [1, 2, 3, 6, 7],
    [4, 5, 0, 0, 8],
  ]);
  // shifted by one column over itself
  assert.deepEqual(grid(run(start, moveSteps(chunk, node(6), { kind: "cell", column: 1, row: 3 }))), [
    [1, 2, 3],
    [4, 5, 0],
    [0, 0, 0],
    [0, 6, 7],
    [0, 0, 8],
  ]);
});

test("steps dropped between two rows get new rows of their own, and a row they leave empty goes", () => {
  const start = laidOut([
    [1, 2],
    [3, 0],
    [4, 5],
    [0, 6],
  ]);
  assert.deepEqual(grid(run(start, moveSteps([node(3)], node(3), { kind: "rows", column: 1, row: 0 }))), [
    [0, 3],
    [1, 2],
    [4, 5],
    [0, 6],
  ]);
  assert.deepEqual(grid(run(start, moveSteps([node(2)], node(2), { kind: "rows", column: 0, row: 2 }))), [
    [1, 0],
    [3, 0],
    [2, 0],
    [4, 5],
    [0, 6],
  ]);
  // a chunk two rows high takes two new rows; its own rows, left empty, are taken out: the rows are reordered
  const chunk = [node(4), node(5), node(6)];
  assert.deepEqual(grid(run(start, moveSteps(chunk, node(4), { kind: "rows", column: 0, row: 1 }))), [
    [1, 2],
    [4, 5],
    [0, 6],
    [3, 0],
  ]);
  assert.deepEqual(grid(run(start, moveSteps(chunk, node(6), { kind: "rows", column: 2, row: 0 }))), [
    [0, 4, 5],
    [0, 0, 6],
    [1, 2, 0],
    [3, 0, 0],
  ]);
  // back where it is: no change
  assert.equal(moveSteps(chunk, node(4), { kind: "rows", column: 0, row: 2 })(start).workflow, start);
  assert.equal(moveSteps(chunk, node(4), { kind: "rows", column: 0, row: 9 })(start).workflow, start);
});

function wired(): ReadonlyWorkflow {
  // Files -> Pick one frame, and a second Files to the side
  return run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 0 }),
    addStep("tool_app_files", { column: 0, row: 1 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    connect({ node: "node_3", port: "out_files" }, { node: "node_2", port: "in_files" }),
  );
}

test("removing several steps and lines is one change", () => {
  const start = wired();
  const lines = removeItems({ nodes: [], edges: ["edge_1"] })(start);
  assert.equal(lines.label, "Remove line");
  assert.deepEqual(Object.keys(lines.workflow.graph.edges), ["edge_2"]);
  assert.equal(lines.workflow.layout, start.layout);

  const both = removeItems({ nodes: ["node_3", "node_1"], edges: ["edge_1", "edge_9"] })(start);
  assert.equal(both.label, "Remove 2 steps"); // a line that goes with its step is not counted
  assert.equal(removeItems({ nodes: ["node_3"], edges: ["edge_1"] })(start).label, "Remove Files and 1 line");
  assert.deepEqual(isWorkflow.getErrors(both.workflow), []);
  assert.deepEqual(Object.keys(both.workflow.graph.nodes), ["node_2"]);
  assert.deepEqual(both.workflow.graph.edges, {});
  assert.equal(removeItems({ nodes: ["node_3"], edges: [] })(start).label, "Remove Files");
  assert.equal(removeItems({ nodes: ["node_9"], edges: ["edge_9"] })(start).workflow, start);
});

test("an end of a line moves to another port, by the rules for drawing a line", () => {
  const start = run(wired(), removeItems({ nodes: [], edges: ["edge_2"] }), addStep("tool_app_pick", { column: 1, row: 1 }));
  const moved = reconnect("edge_1", { to: { node: "node_4", port: "in_files" } })(start);
  assert.equal(moved.label, "Reconnect Files to Pick one frame");
  assert.deepEqual(isWorkflow.getErrors(moved.workflow), []);
  assert.deepEqual(moved.workflow.graph.edges, {
    edge_1: { from: { node: "node_1", port: "out_files" }, to: { node: "node_4", port: "in_files" } },
  });
  assert.deepEqual(run(start, reconnect("edge_1", { from: { node: "node_3", port: "out_files" } })).graph.edges.edge_1?.from, {
    node: "node_3",
    port: "out_files",
  });
  // onto where it is: no change; onto a port that is not there, or a line that is not there: refused
  assert.equal(reconnect("edge_1", { to: { node: "node_2", port: "in_files" } })(start).workflow, start);
  assert.throws(() => reconnect("edge_1", { to: { node: "node_3", port: "in_files" } })(start), EditError);
  assert.throws(() => reconnect("edge_7", {})(start), EditError);
});

test("a line that would close a loop is refused, drawn or moved, and says so", () => {
  const select = "tool_app_select";
  const out = (n: number) => ({ node: node(n), port: "out_files" }) as const;
  const into = (n: number) => ({ node: node(n), port: "in_files" }) as const;
  // 1 -> 2 -> 3, and 4 on its own
  const start = run(
    emptyWorkflow(),
    ...[0, 1, 2, 3].map((column) => addStep(select, { column, row: 0 })),
    connect(out(1), into(2)),
    connect(out(2), into(3)),
  );
  assert.equal(connectIssue(start.graph, out(3), into(1))?.kind, "loop");
  assert.equal(connectIssue(start.graph, out(2), into(1))?.kind, "loop");
  assert.equal(connectIssue(start.graph, out(1), into(1))?.kind, "self");
  assert.equal(connectIssue(start.graph, out(1), into(3)), undefined);
  assert.throws(() => connect(out(3), into(1))(start), /close a loop/);

  const more = run(start, connect(out(4), into(1)));
  // either end of 4 -> 1 moved so that the line would run from the end of the chain back to its start
  assert.throws(() => reconnect("edge_3", { from: out(3) })(more), /close a loop/);
  assert.throws(() => reconnect("edge_2", { to: into(1) })(more), /close a loop/);
  assert.equal(more.graph.edges.edge_3?.from.node, "node_4");
  // moving an end is judged without the line itself: 1 -> 2 may become 1 -> 3 although 2 -> 3 is there
  assert.deepEqual(run(more, reconnect("edge_1", { to: into(3) })).graph.edges.edge_1?.to, into(3));
});

test("the workflow's title is changed by an edit", () => {
  const start = emptyWorkflow();
  assert.equal(start.title, "");
  const named = renameWorkflow("  Wizard Nebula SHO ")(start);
  assert.equal(named.label, "Rename workflow");
  assert.equal(named.workflow.title, "Wizard Nebula SHO");
  assert.deepEqual(isWorkflow.getErrors(named.workflow), []);
  assert.equal(renameWorkflow("Wizard Nebula SHO")(named.workflow).workflow, named.workflow);
  assert.equal(renameWorkflow(" ")(named.workflow).workflow.title, "");
});

/** Files -> Auto stretch -> Pick one frame, with a second Auto stretch inside the first one, next to what is there. */
function nested(): ReadonlyWorkflow {
  const stretch = standardWorkflows().find((standard) => standard.name === "Auto stretch")?.step;
  assert.ok(stretch);
  return run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep(stretch, { column: 1, row: 0 }),
    addStep("tool_app_pick", { column: 2, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_3", port: "in_files" }),
    connect({ node: "node_2", port: "out_stretched_image" }, { node: "node_3", port: "in_files" }),
    // (under the Input step, which is two rows tall)
    insideComposite("node_2", addStep(stretch, { column: 0, row: 2 })),
  );
}

test("an edit inside a composite changes the sub-workflow in it and nothing else, at any depth", () => {
  const start = nested();
  const inside = interior(start, "node_2");
  assert.ok(inside);
  assert.equal(inside.title, "Auto stretch");
  assert.deepEqual(Object.values(inside.layout.cells["col_1"] ?? {}), ["node_image", "node_5"]);
  assert.equal(interior(start, "node_1"), undefined);
  assert.equal(interior(start, "node_9"), undefined);

  const deep = insideComposite("node_2", insideComposite("node_5", setParam("node_stretched", "targetBackground", 0.3)));
  const result = deep(start);
  assert.match(result.label, /^Change /);
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  const innermost = interior(interior(result.workflow, "node_2") ?? start, "node_5");
  assert.deepEqual(innermost?.graph.nodes["node_stretched"]?.params, {
    linked: true,
    shadowsClip: -2.8,
    targetBackground: 0.3,
    starsLuminance: false,
    invertMask: false,
  });
  // the other steps are the very same objects
  assert.equal(result.workflow.graph.nodes["node_1"], start.graph.nodes["node_1"]);
  assert.equal(result.workflow.graph.edges, start.graph.edges);
  assert.equal(interior(result.workflow, "node_2")?.graph.nodes["node_stretched"], inside.graph.nodes["node_stretched"]);
  // an edit that changes nothing inside changes nothing
  assert.equal(deep(result.workflow).workflow, result.workflow);
  assert.throws(() => insideComposite("node_1", removeStep("node_1"))(start), EditError);
  assert.throws(() => insideComposite("node_2", removeStep("node_nowhere"))(start), EditError);
});

test("removing steps inside a composite takes their promoted settings and the lines to their ports along", () => {
  const start = nested();
  const settings = (workflow: ReadonlyWorkflow) => {
    const step = workflow.graph.nodes["node_2"];
    return step?.tool === "tool_app_composite" ? promotedSettings(step.params).map((setting) => setting.field.label) : [];
  };
  assert.deepEqual(settings(start), ["Shadows clipping (sigma)", "Target background", "One stretch for all channels"]);
  const unpromoted = run(start, insideComposite("node_2", removeStep("node_stretched")));
  assert.deepEqual(settings(unpromoted), []);
  assert.deepEqual(Object.keys(unpromoted.graph.edges), ["edge_1", "edge_2"]);

  // the Output step is the composite's output port: without it, the line from that port is gone
  const closed = run(start, insideComposite("node_2", removeStep("node_stretched_image")));
  assert.deepEqual(Object.keys(closed.graph.edges), ["edge_1"]);
  assert.deepEqual(settings(closed), ["Shadows clipping (sigma)", "Target background", "One stretch for all channels"]);
});

/**
 * Files -> Pick one frame -> JPEG along the first row, a second JPEG below the first reading the same picked
 * frame, and a Files step nothing is joined to:
 *
 *   node_1 Files   node_2 Pick   node_3 JPEG
 *   node_5 Files                 node_4 JPEG
 */
function chain(): ReadonlyWorkflow {
  return run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 0 }),
    addStep("tool_app_jpeg", { column: 2, row: 0 }),
    addStep("tool_app_jpeg", { column: 2, row: 1 }),
    addStep("tool_app_files", { column: 0, row: 1 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_4", port: "in_image" }),
  );
}

test("steps are combined into a composite that takes their place, with what joined them to the rest as its ports", () => {
  const start = chain();
  const result = groupSteps(["node_2", "node_3"])(start);
  assert.equal(result.label, "Combine 2 steps into a composite");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  const { graph, layout } = result.workflow;

  // outside: the composite where the first of them was, nothing else moved, and the lines to and from it the lines they were
  assert.deepEqual(layout, {
    columns: ["col_1", "col_2", "col_3"],
    rows: ["row_1", "row_2"],
    cells: { col_1: { row_1: "node_1", row_2: "node_5" }, col_2: { row_1: "node_6" }, col_3: { row_2: "node_4" } },
    // as tall as a composite with those ports is expected to be: the cell under it is free
    spans: { node_6: 2 },
  });
  assert.deepEqual(Object.keys(graph.nodes).sort(), ["node_1", "node_4", "node_5", "node_6"]);
  assert.deepEqual(graph.edges, {
    edge_1: { from: { node: "node_1", port: "out_files" }, to: { node: "node_6", port: "in_7" } },
    edge_3: { from: { node: "node_6", port: "out_8" }, to: { node: "node_4", port: "in_image" } },
  });
  const composite = graph.nodes["node_6"];
  assert.ok(composite?.tool === "tool_app_composite");
  // the ports are what they were on the steps: a set of files in, the picked frame and the JPEG out
  assert.deepEqual(portsOf(composite), {
    inputs: [{ id: "in_7", label: "Files", kind: "fileset" }],
    outputs: [
      { id: "out_8", label: "Image", kind: "file" },
      { id: "out_9", label: "JPEG", kind: "file" },
    ],
  });

  // inside: the same steps, one column to the right of the Input step, and the Output steps past them
  const inside = composite.params;
  assert.equal(inside.graph.nodes["node_2"], start.graph.nodes["node_2"]);
  assert.equal(inside.graph.nodes["node_3"], start.graph.nodes["node_3"]);
  assert.deepEqual(inside.layout, {
    columns: ["col_1", "col_2", "col_3", "col_4"],
    rows: ["row_1", "row_2", "row_3", "row_4"],
    // the picked frame is read outside and the JPEG by nothing: both are outputs, in the rows of their steps where there is room
    // (an Input or Output step is two rows tall)
    cells: {
      col_1: { row_1: "node_7" },
      col_2: { row_1: "node_2" },
      col_3: { row_1: "node_3" },
      col_4: { row_1: "node_8", row_3: "node_9" },
    },
    spans: { node_7: 2, node_8: 2, node_9: 2 },
  });
  assert.deepEqual(inside.graph.edges, {
    edge_1: { from: { node: "node_7", port: "out_value" }, to: { node: "node_2", port: "in_files" } },
    edge_2: { from: { node: "node_2", port: "out_image" }, to: { node: "node_3", port: "in_image" } },
    edge_4: { from: { node: "node_2", port: "out_image" }, to: { node: "node_8", port: "in_value" } },
    edge_5: { from: { node: "node_3", port: "out_image" }, to: { node: "node_9", port: "in_value" } },
  });
  assert.deepEqual(inside.promoted, []);
  // the original is as it was
  assert.deepEqual(start, chain());
});

test("one output read by several of the combined steps is one input, and steps with nothing before them need none", () => {
  const start = chain();
  // both JPEG steps read the picked frame: one Input step, one line outside
  const jpegs = run(start, groupSteps(["node_3", "node_4"]));
  assert.deepEqual(jpegs.graph.edges, {
    edge_1: { from: { node: "node_1", port: "out_files" }, to: { node: "node_2", port: "in_files" } },
    edge_2: { from: { node: "node_2", port: "out_image" }, to: { node: "node_6", port: "in_7" } },
  });
  const composite = jpegs.graph.nodes["node_6"];
  assert.ok(composite?.tool === "tool_app_composite");
  assert.deepEqual(composite.params.layout.cells, {
    col_1: { row_1: "node_7" },
    col_2: { row_1: "node_3", row_2: "node_4" },
    col_3: { row_1: "node_8", row_3: "node_9" },
  });
  assert.deepEqual(
    portsOf(composite).inputs.map((port) => port.kind),
    ["file"],
  );

  // nothing feeds Files: no Input step, and so nothing to make room for
  const sources = run(start, groupSteps(["node_1", "node_2", "node_5"]));
  const from = sources.graph.nodes["node_6"];
  assert.ok(from?.tool === "tool_app_composite");
  assert.deepEqual(from.params.layout.cells, {
    col_1: { row_1: "node_1", row_2: "node_5" },
    col_2: { row_1: "node_2" },
    col_3: { row_1: "node_7", row_3: "node_8" },
  });
  assert.deepEqual(portsOf(from).inputs, []);
  assert.deepEqual(
    portsOf(from).outputs.map((port) => port.label),
    ["Image", "Files"],
  );
  assert.deepEqual(sources.layout.cells, { col_1: { row_1: "node_6" }, col_3: { row_1: "node_3", row_2: "node_4" } });
});

test("steps with another step between them cannot be combined, nor fewer than two, nor the ports of a composite", () => {
  const start = chain();
  assert.equal(groupProblem(start, ["node_2", "node_3"]), undefined);
  // steps no line joins can be: nothing is between them
  assert.equal(groupProblem(start, ["node_5", "node_3"]), undefined);
  assert.match(groupProblem(start, ["node_1", "node_3"]) ?? "", /^Pick one frame is between them/);
  assert.throws(() => groupSteps(["node_1", "node_3"])(start), EditError);
  assert.match(groupProblem(start, ["node_2"]) ?? "", /two or more/);
  assert.match(groupProblem(start, ["node_2", "node_nowhere"]) ?? "", /two or more/);

  // inside a composite the same holds, and its Input and Output steps stay its own
  const outer = run(start, groupSteps(["node_2", "node_3"]));
  const inside = interior(outer, "node_6");
  assert.ok(inside);
  assert.match(groupProblem(inside, ["node_7", "node_2"]) ?? "", /^Input belongs to the composite/);
  const nested = run(outer, insideComposite("node_6", groupSteps(["node_2", "node_3"])));
  // the ports of the outer composite are the ones it had, so the lines to them are all still there
  assert.deepEqual(nested.graph.edges, outer.graph.edges);
  assert.deepEqual(Object.keys(interior(nested, "node_6")?.graph.nodes ?? {}).sort(), ["node_6", "node_7", "node_8", "node_9"]);
});

test("expanding a composite puts its steps and lines back where it is: combining and expanding leaves the workflow as it was", () => {
  const start = chain();
  for (const ids of [
    ["node_2", "node_3"],
    ["node_3", "node_4"],
    ["node_1", "node_2"],
  ] as const) {
    const grouped = run(start, groupSteps(ids));
    assert.equal(ungroupProblem(grouped, "node_6"), undefined);
    const result = ungroupStep("node_6")(grouped);
    assert.equal(result.label, "Expand Composite");
    assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
    assert.deepEqual(result.workflow.graph.nodes, start.graph.nodes);
    assert.deepEqual(result.workflow.graph.edges, start.graph.edges);
    assert.deepEqual(result.workflow.layout, start.layout);
  }
  assert.match(ungroupProblem(start, "node_1") ?? "", /^Files is not a composite/);
  assert.throws(() => ungroupStep("node_1")(start), EditError);
  const empty = run(
    start,
    addStep("tool_app_composite", { column: 3, row: 0 }),
    insideComposite("node_6", addStep("tool_app_input", { column: 0, row: 0 })),
  );
  assert.match(ungroupProblem(empty, "node_6") ?? "", /no steps inside/);
});

test("expanding a composite moves what is in the way aside by whole columns and rows, and renames what would clash", () => {
  // Files, then Pick -> JPEG over a second JPEG combined into one step, with a Files step below it and two steps right of it
  const packed = run(
    chain(),
    groupSteps(["node_2", "node_3", "node_4"]),
    // (one row tall, so that the Files step fits under it)
    resizeStep("node_6", 1),
    moveSteps(["node_5"], "node_5", { kind: "cell", column: 1, row: 1 }),
    addStep("tool_app_pick", { column: 2, row: 0 }),
    addStep("tool_app_files", { column: 2, row: 1 }),
  );
  assert.deepEqual(packed.layout.cells, {
    col_1: { row_1: "node_1" },
    col_2: { row_1: "node_6", row_2: "node_5" },
    col_3: { row_1: "node_4", row_2: "node_7" },
  });
  const result = run(packed, ungroupStep("node_6"));
  // a column for the two JPEG steps and a row for the second of them; the steps inside were node_2, node_3 and
  // node_4, and the last of those ids is taken by now
  assert.deepEqual(result.layout, {
    columns: ["col_1", "col_2", "col_3", "col_4"],
    rows: ["row_1", "row_2", "row_3"],
    cells: {
      col_1: { row_1: "node_1" },
      col_2: { row_1: "node_2", row_3: "node_5" },
      col_3: { row_1: "node_3", row_2: "node_8" },
      col_4: { row_1: "node_4", row_3: "node_7" },
    },
  });
  assert.deepEqual(
    Object.values(result.graph.edges).map((edge) => `${edge.from.node} ${edge.to.node}`),
    ["node_1 node_2", "node_2 node_3", "node_2 node_8"],
  );
  assert.equal(result.graph.nodes["node_8"]?.tool, "tool_app_jpeg");
  assert.equal(result.graph.nodes["node_4"]?.tool, "tool_app_pick");
});

test("expanding a composite draws its lines from end to end, and drops what it showed of itself", () => {
  const stretch = standardWorkflows().find((standard) => standard.name === "Auto stretch");
  if (!stretch) return; // a build without the tools it is made of
  const start = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 0 }),
    addStep(stretch.step, { column: 2, row: 0 }),
    addStep("tool_app_jpeg", { column: 3, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
  );
  const composite = start.graph.nodes["node_3"];
  assert.ok(composite?.tool === "tool_app_composite");
  const ports = portsOf(composite);
  const input = ports.inputs[0];
  const output = ports.outputs[0];
  assert.ok(input && output);
  const wired = run(
    start,
    connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: input.id }),
    connect({ node: "node_3", port: output.id }, { node: "node_4", port: "in_image" }),
  );
  const result = run(wired, ungroupStep("node_3"));
  const only = /^tool_app_(input|output|display.*)$/;
  const tools = Object.values(result.graph.nodes).map((node) => node.tool);
  assert.ok(!tools.some((tool) => only.test(tool) || tool === "tool_app_composite"));
  assert.equal(tools.length, 3 + Object.values(composite.params.graph.nodes).filter((node) => !only.test(node.tool)).length);
  // the picked frame reaches the steps inside, and the JPEG reads one of them
  const lines = Object.values(result.graph.edges);
  assert.ok(lines.some((edge) => edge.from.node === "node_2"));
  assert.ok(lines.some((edge) => edge.to.node === "node_4"));
});
