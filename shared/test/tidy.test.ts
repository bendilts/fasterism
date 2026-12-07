import assert from "node:assert/strict";
import { test } from "node:test";
import { eligibleInputs } from "../src/workflow/connect.ts";
import {
  addStep as addStepOfSpan,
  connect,
  insideComposite,
  interior,
  positions,
  setParam,
  type WorkflowEdit,
  type NewStep,
} from "../src/workflow/edit.ts";
import { defaultFilters } from "../src/filters.ts";
import { isCompositeParams, type CompositeParams } from "../src/workflow/graph.ts";
import type { NodeId } from "../src/workflow/ids.ts";
import type { ReadonlyLayout } from "../src/workflow/layout.ts";
import { compositeDisplay, portsOf } from "../src/workflow/ports.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { tidied, tidyLayout } from "../src/workflow/tidy.ts";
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

/** The layout as text: one line per row, the steps by the number in their id, a dot for an empty cell. */
function drawn(layout: ReadonlyLayout): string[] {
  return layout.rows.map((row) => layout.columns.map((column) => layout.cells[column]?.[row]?.replace("node_", "") ?? ".").join(" "));
}

const files = (node: NodeId) => ({ node, port: "out_files" }) as const;
const image = (node: NodeId) => ({ node, port: "out_image" }) as const;
const intoPick = (node: NodeId) => ({ node, port: "in_files" }) as const;
const intoJpeg = (node: NodeId) => ({ node, port: "in_image" }) as const;

test("cleaning up puts a chain of steps on one row, left to right, whatever way it was laid out", () => {
  // Files (1) -> Pick (2) -> JPEG (3), laid out right to left and down
  const messy = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 4, row: 3 }),
    addStep("tool_app_pick", { column: 2, row: 0 }),
    addStep("tool_app_jpeg", { column: 0, row: 2 }),
    connect(files("node_1"), intoPick("node_2")),
    connect(image("node_2"), intoJpeg("node_3")),
  );
  const result = tidyLayout()(messy);
  assert.equal(result.label, "Clean up layout");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  assert.deepEqual(drawn(result.workflow.layout), ["1 2 3"]);
  // only the layout changed, and the workflow it was given is as it was
  assert.equal(result.workflow.graph, messy.graph);
  assert.deepEqual(drawn(messy.layout), [". . 2 . .", ". . . . .", "3 . . . .", ". . . . 1"]);
  // a workflow that is laid out like that already is not changed at all
  assert.equal(tidyLayout()(result.workflow).workflow, result.workflow);
  assert.equal(tidyLayout()(emptyWorkflow()).workflow.layout.columns.length, 0);
});

test("parallel chains get rows of their own, in the order they were in, and steps with no line go underneath", () => {
  // two chains Files -> Pick -> JPEG whose steps are mixed up in one column, and a JPEG step joined to nothing
  const messy = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }), // 1
    addStep("tool_app_files", { column: 0, row: 1 }), // 2
    addStep("tool_app_jpeg", { column: 0, row: 2 }), // 3, of the second chain
    addStep("tool_app_pick", { column: 0, row: 3 }), // 4, of the first
    addStep("tool_app_jpeg", { column: 0, row: 4 }), // 5, of the first
    addStep("tool_app_pick", { column: 0, row: 5 }), // 6, of the second
    addStep("tool_app_jpeg", { column: 3, row: 0 }), // 7, joined to nothing
    connect(files("node_1"), intoPick("node_4")),
    connect(image("node_4"), intoJpeg("node_5")),
    connect(files("node_2"), intoPick("node_6")),
    connect(image("node_6"), intoJpeg("node_3")),
  );
  assert.deepEqual(drawn(tidyLayout()(messy).workflow.layout), ["1 4 5", "2 6 3", "7 . ."]);
});

test("a step that is read late sits next to what reads it, and a line that forks keeps its main run straight", () => {
  // Files (1) -> Pick (2) -> Stretch (3) -> JPEG (4); Files (5) -> Pick (6) -> Stretch's mask
  const messy = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_pick", { column: 0, row: 1 }),
    addStep("tool_siril_mtf", { column: 0, row: 2 }),
    addStep("tool_app_jpeg", { column: 0, row: 3 }),
    addStep("tool_app_files", { column: 0, row: 4 }),
    addStep("tool_app_pick", { column: 0, row: 5 }),
    connect(files("node_1"), intoPick("node_2")),
    connect(image("node_2"), { node: "node_3", port: "in_image" }),
    connect(image("node_3"), intoJpeg("node_4")),
    connect(files("node_5"), intoPick("node_6")),
    connect(image("node_6"), { node: "node_3", port: "in_mask" }),
  );
  assert.deepEqual(drawn(tidyLayout()(messy).workflow.layout), ["1 2 3 4", "5 6 . ."]);
});

/** The same steps in as many cells picked at random (the same ones every time). */
function scrambled(params: CompositeParams, seed: number): CompositeParams {
  let state = seed;
  const random = (below: number): number => (state = (state * 48271) % 2147483647) % below;
  const ids = [...positions(params.layout).keys()];
  const side = Math.ceil(Math.sqrt(ids.length)) + 2;
  const columns = Array.from({ length: side }, (_, index) => `col_${index + 1}` as const);
  const rows = Array.from({ length: side }, (_, index) => `row_${index + 1}` as const);
  const cells: CompositeParams["layout"]["cells"] = {};
  for (const id of ids) {
    for (;;) {
      const column = columns[random(side)];
      const row = rows[random(side)];
      if (column === undefined || row === undefined || cells[column]?.[row] !== undefined) continue;
      (cells[column] ??= {})[row] = id;
      break;
    }
  }
  return { ...params, layout: { columns, rows, cells } };
}

test("the standard workflows, however they are laid out, come out with every line running to the right and their ports in the order they had", () => {
  for (const { name, step } of standardWorkflows()) {
    assert.equal(step.tool, "tool_app_composite", name);
    if (step.tool !== "tool_app_composite") continue;
    // they are laid out by this already (standard.ts)
    assert.deepEqual(drawn(tidied(step.params)), drawn(step.params.layout), name);
    for (let seed = 1; seed <= 20; seed++) {
      const messy = scrambled(structuredClone(step.params) as CompositeParams, seed);
      assert.deepEqual(isCompositeParams.getErrors(messy), [], name);
      const layout = tidied(messy);
      const tidy = { ...messy, layout: structuredClone(layout) as CompositeParams["layout"] };
      assert.deepEqual(isCompositeParams.getErrors(tidy), [], name);
      const at = positions(layout);
      assert.equal(at.size, Object.keys(messy.graph.nodes).length, name);
      for (const edge of Object.values(messy.graph.edges)) {
        assert.ok(
          (at.get(edge.from.node)?.column ?? 0) < (at.get(edge.to.node)?.column ?? 0),
          `${name}: ${edge.from.node} is not left of ${edge.to.node}`,
        );
      }
      // nothing empty in between or around
      for (const line of drawn(layout)) assert.match(line, /\w/, name);
      assert.ok(
        layout.columns.every((column) => Object.keys(layout.cells[column] ?? {}).length > 0),
        name,
      );
      assert.deepEqual(portsOf({ tool: "tool_app_composite", params: tidy }), portsOf({ tool: "tool_app_composite", params: messy }), name);
      assert.deepEqual(compositeDisplay(tidy), compositeDisplay(messy), name);
      // and the same again leaves it alone
      assert.deepEqual(drawn(tidied(tidy)), drawn(layout), `${name} (${seed})`);
    }
  }
});

/** A composite (node_1) with these steps inside, each in its cell and numbered from 1 in the order given, and these lines between them. */
function composite(
  cells: readonly (readonly [tool: string, column: number, row: number])[],
  lines: readonly (readonly [from: number, to: number])[],
): CompositeParams {
  const inside = (edit: WorkflowEdit): WorkflowEdit => insideComposite("node_1", edit);
  let workflow = run(
    emptyWorkflow(),
    addStep("tool_app_composite", { column: 0, row: 0 }),
    // Sound: every name here is a tool of the app; the compiler cannot know that of a string put together.
    ...cells.map(([tool, column, row]) => inside(addStep(`tool_app_${tool}` as "tool_app_files", { column, row }))),
  );
  for (const [from, to] of lines) {
    const graph = interior(workflow, "node_1")?.graph;
    const step = graph?.nodes[`node_${from}`];
    assert.ok(graph && step);
    const port = portsOf(step, { graph, id: `node_${from}` }).outputs[0];
    assert.ok(port);
    const start = { node: `node_${from}`, port: port.id } as const;
    const end = eligibleInputs(graph, start).find((input) => input.node === `node_${to}`);
    assert.ok(end, `no line from ${from} to ${to}`);
    workflow = run(workflow, inside(connect(start, end)));
  }
  const step = workflow.graph.nodes["node_1"];
  assert.ok(step?.tool === "tool_app_composite");
  return structuredClone(step.params) as CompositeParams;
}

const portIds = (params: CompositeParams) => {
  const { inputs, outputs } = portsOf({ tool: "tool_app_composite", params });
  return { inputs: inputs.map((port) => port.id), outputs: outputs.map((port) => port.id) };
};

/** What Clean up must leave as it is inside a composite, and where it must put the steps that are its ports. */
function checkPinned(params: CompositeParams, name: string): CompositeParams["layout"] {
  const layout = structuredClone(tidied(params)) as CompositeParams["layout"];
  const tidy = { ...params, layout };
  assert.deepEqual(isCompositeParams.getErrors(tidy), [], name);
  assert.deepEqual(portsOf({ tool: "tool_app_composite", params: tidy }), portsOf({ tool: "tool_app_composite", params }), name);
  assert.deepEqual(compositeDisplay(tidy), compositeDisplay(params), name);
  const at = positions(layout);
  const last = layout.columns.length - 1;
  for (const [id, step] of Object.entries(params.graph.nodes)) {
    const column = at.get(id as NodeId)?.column;
    if (step.tool === "tool_app_input") assert.equal(column, 0, `${name}: ${id} is an Input step`);
    if (step.tool === "tool_app_output" || step.tool === "tool_app_displayimage" || step.tool === "tool_app_displaystatus")
      assert.equal(column, last, `${name}: ${id} is an Output or display step`);
  }
  for (const edge of Object.values(params.graph.edges)) {
    assert.ok(
      (at.get(edge.from.node)?.column ?? 0) < (at.get(edge.to.node)?.column ?? 0),
      `${name}: ${edge.from.node} is not left of ${edge.to.node}`,
    );
  }
  assert.ok(
    layout.columns.every((column) => Object.keys(layout.cells[column] ?? {}).length > 0),
    name,
  );
  assert.deepEqual(drawn(tidied(tidy)), drawn(layout), `${name}: not the same again`);
  return layout;
}

test("an Input step with no line keeps its place among the others, and the composite's ports their order", () => {
  // Inputs 1, 2, 3 in the first column, the second joined to nothing
  const params = composite(
    [
      ["input", 0, 0],
      ["input", 0, 1],
      ["input", 0, 2],
      ["select", 1, 0],
      ["select", 1, 2],
      ["output", 2, 0],
      ["output", 2, 2],
    ],
    [
      [1, 4],
      [3, 5],
      [4, 6],
      [5, 7],
    ],
  );
  assert.deepEqual(portIds(params), { inputs: ["in_1", "in_2", "in_3"], outputs: ["out_6", "out_7"] });
  assert.deepEqual(drawn(checkPinned(params, "loose input")), ["1 4 6", "2 . .", "3 5 7"]);
  // with its Output steps unjoined as well, and all of them anywhere on the canvas, they go to their columns in the order they are read in
  const apart = composite(
    [
      ["output", 2, 0],
      ["input", 1, 1],
      ["files", 0, 0],
      ["select", 0, 1],
      ["output", 1, 0],
      ["input", 0, 2],
      ["displayimage", 2, 1],
    ],
    [[3, 4]],
  );
  assert.deepEqual(portIds(apart), { inputs: ["in_6", "in_2"], outputs: ["out_5", "out_1"] });
  assert.deepEqual(drawn(checkPinned(apart, "all apart")), ["3 4 .", "6 . 5", "2 . 1", ". . 7"]);
});

test("parts whose Input and Output steps alternate are laid out as one, and others still under each other", () => {
  // two parts: Input 1 and Input 3 into Select 4 and on to Output 6; Input 2 into Select 5 and on to Output 7
  const mixed = composite(
    [
      ["input", 0, 0],
      ["input", 0, 1],
      ["input", 0, 2],
      ["select", 1, 0],
      ["select", 1, 1],
      ["output", 2, 0],
      ["output", 2, 1],
    ],
    [
      [1, 4],
      [3, 4],
      [2, 5],
      [4, 6],
      [5, 7],
    ],
  );
  assert.deepEqual(portIds(mixed), { inputs: ["in_1", "in_2", "in_3"], outputs: ["out_6", "out_7"] });
  assert.deepEqual(drawn(checkPinned(mixed, "alternating")), ["1 4 6", "2 5 7", "3 . ."]);

  // the Input steps say the first part goes on top, the Output steps the second: one part again
  const crossed = composite(
    [
      ["input", 0, 0],
      ["input", 0, 1],
      ["select", 1, 0],
      ["select", 1, 1],
      ["output", 2, 1],
      ["output", 2, 0],
    ],
    [
      [1, 3],
      [2, 4],
      [3, 5],
      [4, 6],
    ],
  );
  assert.deepEqual(portIds(crossed), { inputs: ["in_1", "in_2"], outputs: ["out_6", "out_5"] });
  assert.deepEqual(drawn(checkPinned(crossed, "crossed")), [". . 6", "1 3 5", "2 4 ."]);

  // a long part and a short one whose ports do not alternate: under each other, and the Output steps in one column all the same
  const stacked = composite(
    [
      ["input", 0, 1],
      ["select", 0, 2],
      ["select", 0, 3],
      ["output", 0, 4],
      ["files", 2, 0],
      ["output", 3, 0],
      ["jpeg", 1, 4],
    ],
    [
      [1, 2],
      [2, 3],
      [3, 4],
      [5, 6],
    ],
  );
  assert.deepEqual(portIds(stacked), { inputs: ["in_1"], outputs: ["out_4", "out_6"] });
  assert.deepEqual(drawn(checkPinned(stacked, "stacked")), ["1 2 3 4", ". . 5 6", "7 . . ."]);
});

test("whatever is inside a composite and wherever, cleaning up keeps its ports and what it shows", () => {
  let state = 4711;
  const random = (below: number): number => (state = (state * 48271) % 2147483647) % below;
  const tools = [
    "input",
    "input",
    "output",
    "output",
    "displayimage",
    "displaystatus",
    "select",
    "select",
    "pick",
    "files",
    "lightnessmask",
    "jpeg",
  ];
  for (let trial = 0; trial < 150; trial++) {
    const count = 2 + random(12);
    const cells: [string, number, number][] = [];
    const taken = new Set<string>();
    while (cells.length < count) {
      const [column, row] = [random(6), random(6)];
      if (taken.has(`${column} ${row}`)) continue;
      taken.add(`${column} ${row}`);
      cells.push([tools[random(tools.length)] ?? "select", column, row]);
    }
    let params = composite(cells, []);
    // lines wherever the rules allow them, from a few of the outputs
    for (let line = random(2 * count); line > 0; line--) {
      const from = `node_${1 + random(count)}` as const;
      const step = params.graph.nodes[from];
      const port = step && portsOf(step, { graph: params.graph, id: from }).outputs[0];
      if (!port) continue;
      const ends = eligibleInputs(params.graph, { node: from, port: port.id });
      const to = ends[random(Math.max(1, ends.length))];
      if (to)
        params = {
          ...params,
          graph: {
            ...params.graph,
            edges: {
              ...params.graph.edges,
              [`edge_${Object.keys(params.graph.edges).length + 1}`]: { from: { node: from, port: port.id }, to },
            },
          },
        };
    }
    assert.deepEqual(isCompositeParams.getErrors(params), [], `trial ${trial}`);
    checkPinned(params, `trial ${trial}`);
  }
});

test("a workflow of a hundred steps is cleaned up in a moment", () => {
  // Select steps in a square, each line from a step to a later one: long lines, so many placeholders
  let state = 7;
  const random = (below: number): number => (state = (state * 48271) % 2147483647) % below;
  const [count, lines, side] = [100, 300, 10];
  let workflow = run(
    emptyWorkflow(),
    ...Array.from({ length: count }, (_, index) => addStep("tool_app_select", { column: index % side, row: Math.floor(index / side) })),
  );
  const edges: Record<`edge_${number}`, { from: { node: NodeId; port: "out_files" }; to: { node: NodeId; port: "in_files" } }> = {};
  const seen = new Set<string>();
  while (seen.size < lines) {
    const [a, b] = [1 + random(count), 1 + random(count)];
    if (a >= b || seen.has(`${a} ${b}`)) continue;
    seen.add(`${a} ${b}`);
    edges[`edge_${seen.size}`] = { from: { node: `node_${a}`, port: "out_files" }, to: { node: `node_${b}`, port: "in_files" } };
  }
  workflow = { ...workflow, graph: { ...workflow.graph, edges } };
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  const started = performance.now();
  const result = tidyLayout()(workflow).workflow;
  const took = performance.now() - started;
  assert.deepEqual(isWorkflow.getErrors(result), []);
  const at = positions(result.layout);
  for (const edge of Object.values(edges)) assert.ok((at.get(edge.from.node)?.column ?? 0) < (at.get(edge.to.node)?.column ?? 0));
  assert.equal(tidyLayout()(result).workflow, result);
  // About 0.1 s where this was written, and two minutes before the swaps of neighbours counted only their own
  // crossings and the number of restarts went by the size of the workflow: generous, and still far from that.
  assert.ok(took < 2500, `took ${Math.round(took)} ms`);
});

test("a step of another filter than the step it reads is in its own filter's rows, and no two steps get one cell", () => {
  // Files (1) → Select H (2) → Select R (3), Pick (5); Files (1) → Select S (4) → Pick (6). The red is read from
  // what the hydrogen is (as the red of a common crop is read from a step in the hydrogen's lane): it does not
  // carry on the hydrogen's lane, which would put it in the hydrogen's rows with the Pick of the hydrogen (5).
  const select = (node: NodeId) => ({ node, port: "in_files" }) as const;
  const messy = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }), // 1
    addStep("tool_app_select", { column: 0, row: 1 }), // 2
    addStep("tool_app_select", { column: 0, row: 2 }), // 3
    addStep("tool_app_select", { column: 0, row: 3 }), // 4
    addStep("tool_app_pick", { column: 0, row: 4 }), // 5
    addStep("tool_app_pick", { column: 0, row: 5 }), // 6
    setParam("node_2", "filter", "H"),
    setParam("node_3", "filter", "R"),
    setParam("node_4", "filter", "S"),
    connect(files("node_1"), select("node_2")),
    connect(files("node_2"), select("node_3")),
    connect(files("node_2"), intoPick("node_5")),
    connect(files("node_1"), select("node_4")),
    connect(files("node_4"), intoPick("node_6")),
  );
  const filters = defaultFilters();
  // (`run` checks that the result is a workflow: every step in a cell)
  const tidy = run(messy, tidyLayout(filters));
  assert.equal(positions(tidy.layout).size, 6);
  // the red on top, then the sulphur, then the hydrogen along one row: the order of the filters
  assert.deepEqual(drawn(tidy.layout), [". . 3", ". 4 6", "1 2 5"]);
  assert.equal(tidyLayout(filters)(tidy).workflow, tidy);
});
