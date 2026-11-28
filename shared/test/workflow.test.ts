import assert from "node:assert/strict";
import { test } from "node:test";
import { ValidationError } from "../src/validator.ts";
import { parseWorkflow, serializeWorkflow, upgraded } from "../src/workflow/file.ts";
import { JPEG, SKY_MATCHING } from "../src/tool/custom.ts";
import { accepts, defaultParams } from "../src/tool/definition.ts";
import { isStepNode, newStep } from "../src/workflow/graph.ts";
import { compositeDisplay, portsOf } from "../src/workflow/ports.ts";
import { isNodeId, type ColumnId, type NodeId, type RowId } from "../src/workflow/ids.ts";
import { emptyWorkflow, isWorkflow, WORKFLOW_VERSION, type Workflow } from "../src/workflow/workflow.ts";

function sample(): Workflow {
  return {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "lights", glob: "*.fit", recursive: false, linearity: "unknown" } },
        node_pick: { tool: "tool_app_pick", params: { by: "stars", frame: "", index: 0, sample: 8 } },
        // a composite step: a Files step inside, leaving through the Output step that is the composite's port
        node_group: {
          tool: "tool_app_composite",
          label: "Calibration frames",
          params: {
            graph: {
              nodes: { node_inner: newStep("tool_app_files"), node_frames: { tool: "tool_app_output", params: { label: "Frames" } } },
              edges: { edge_a: { from: { node: "node_inner", port: "out_files" }, to: { node: "node_frames", port: "in_value" } } },
            },
            layout: {
              columns: ["col_a", "col_b"],
              rows: ["row_a"],
              cells: { col_a: { row_a: "node_inner" }, col_b: { row_a: "node_frames" } },
            },
            promoted: [{ label: "Library folder", targets: [{ node: "node_inner", field: "path" }] }],
          },
        },
        node_best: newStep("tool_app_pick"),
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
        edge_2: { from: { node: "node_group", port: "out_frames" }, to: { node: "node_best", port: "in_files" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2"],
      rows: ["row_1", "row_2"],
      cells: { col_1: { row_1: "node_files", row_2: "node_group" }, col_2: { row_1: "node_pick", row_2: "node_best" } },
    },
  };
}

test("the empty workflow and a populated one are valid", () => {
  assert.equal(isWorkflow(emptyWorkflow()), true);
  assert.deepEqual(isWorkflow.getErrors(sample()), []);
});

test("serialize then parse gives the same document", () => {
  const text = serializeWorkflow(sample());
  assert.ok(text.endsWith("}\n"));
  assert.deepEqual(parseWorkflow(text), sample());
});

test("shape errors name the offending path", () => {
  const data: unknown = { format: "fasterism/workflow", version: 2, graph: { nodes: { node_a: { tool: "" } }, edges: [] } };
  assert.equal(isWorkflow(data), false);
  assert.deepEqual(isWorkflow.getErrors(data, "workflow"), [
    "workflow.title is missing",
    "workflow.graph.nodes.node_a.params is missing",
    "workflow.graph.edges is not an object (got array)",
    "workflow.layout is missing",
  ]);
});

test("every id must carry the prefix of its kind", () => {
  const data: unknown = {
    ...emptyWorkflow(),
    graph: {
      nodes: { load: newStep("tool_app_files") },
      edges: { edge_1: { from: { node: "edge_1", port: "in_image" }, to: { node: "node_", port: "image" } } },
    },
    layout: { columns: ["row_1"], rows: [7], cells: { col_1: { col_1: "load" } } },
  };
  assert.equal(isWorkflow(data), false);
  assert.deepEqual(isWorkflow.getErrors(data, "workflow"), [
    'workflow.graph.nodes key "load" does not start with "node_" (got "load")',
    'workflow.graph.edges.edge_1.from.node does not start with "node_" (got "edge_1")',
    'workflow.graph.edges.edge_1.from.port does not start with "out_" (got "in_image")',
    'workflow.graph.edges.edge_1.to.node has nothing after "node_"',
    'workflow.graph.edges.edge_1.to.port does not start with "in_" (got "image")',
    'workflow.layout.columns[0] does not start with "col_" (got "row_1")',
    "workflow.layout.rows[0] is not a string (got number)",
    'workflow.layout.cells.col_1 key "col_1" does not start with "row_" (got "col_1")',
    'workflow.layout.cells.col_1.col_1 does not start with "node_" (got "load")',
  ]);
});

test("an id holds nothing that ids are joined with: letters, digits, _ and - only", () => {
  for (const id of ["node_1", "node_light_frames", "node_a-b", "node_A9_-"]) assert.equal(isNodeId(id), true, id);
  for (const id of ["node_a/node_b", "node_a b", "node_a.b", "node_é", "node_ ", "node_a\n"])
    assert.equal(isNodeId(id), false, JSON.stringify(id));
  assert.deepEqual(isNodeId.getErrors("node_a/node_b", "id"), [
    'id has something other than letters, digits, "_" and "-" after "node_" (got "node_a/node_b")',
  ]);
  assert.deepEqual(isNodeId.getErrors("node_", "id"), ['id has nothing after "node_"']);
  assert.deepEqual(isNodeId.getErrors(7, "id"), ["id is not a string (got number)"]);

  // so a step at the top cannot pass for one inside a composite, nor a port for another step's
  const data: unknown = {
    ...emptyWorkflow(),
    graph: {
      nodes: { "node_a/node_b": newStep("tool_app_files"), node_c: newStep("tool_app_pick") },
      edges: { "edge_1 2": { from: { node: "node_a/node_b", port: "out_files" }, to: { node: "node_c", port: "in_files x" } } },
    },
    layout: {
      columns: ["col_1", "col_2 "],
      rows: ["row_1.5"],
      cells: { col_1: { "row_1.5": "node_a/node_b" }, "col_2 ": { "row_1.5": "node_c" } },
    },
  };
  const errors = isWorkflow.getErrors(data, "workflow");
  assert.equal(errors.length, 10);
  for (const error of errors) assert.match(error, /has something other than letters, digits, "_" and "-" after "(node|edge|in|col|row)_"/);
  // every id the app makes itself is of that form: what a sample document and the edits use
  assert.deepEqual(isWorkflow.getErrors(sample()), []);
});

test("the compiler tells the kinds of id apart", () => {
  const workflow = sample();
  const column: ColumnId = "col_1";
  const row: RowId = "row_1";
  const node: NodeId = "node_files";
  assert.equal(workflow.layout.cells[column]?.[row], node);

  // Each of these is a compile error (checked by `npm run typecheck`); none of them is a valid document either.
  // @ts-expect-error a plain string is not a node id
  const unchecked: NodeId = "load";
  // @ts-expect-error a row id is not a column id
  workflow.layout.columns.push(row);
  // @ts-expect-error an edge starts at an output port
  workflow.graph.edges["edge_3"] = { from: { node, port: "in_image" }, to: { node, port: "in_mask" } };
  // @ts-expect-error nodes are keyed by node id
  workflow.graph.nodes[column] = newStep("tool_app_files");
  // @ts-expect-error params are the settings of the step's own tool
  workflow.graph.nodes[node] = { tool: "tool_app_files", params: { path: "out", format: "jpeg", quality: 90 } };
  // @ts-expect-error an enum field takes one of its options
  workflow.graph.nodes[node] = { tool: "tool_app_pick", params: { by: "luck", index: 0, sample: 8 } };
  assert.equal(isWorkflow(workflow), false);

  // A string from outside becomes an id by passing the validator.
  const fromOutside: unknown = JSON.parse('"node_files"');
  assert.ok(isNodeId(fromOutside));
  const narrowed: NodeId = fromOutside;
  assert.equal(narrowed, node);
  assert.equal(isNodeId(unchecked), false);
});

test("edges must join existing nodes", () => {
  const workflow = sample();
  workflow.graph.edges["edge_3"] = { from: { node: "node_ghost", port: "out_image" }, to: { node: "node_ghost", port: "in_image" } };
  assert.deepEqual(isWorkflow.getErrors(workflow, "workflow"), [
    'workflow.graph.edges.edge_3.from.node refers to a node that does not exist ("node_ghost")',
    'workflow.graph.edges.edge_3.to.node refers to a node that does not exist ("node_ghost")',
  ]);
});

test("every node sits in exactly one cell of an existing column and row", () => {
  const workflow = sample();
  workflow.layout.columns.push("col_1");
  workflow.layout.cells = {
    col_1: { row_1: "node_files", row_2: "node_files" },
    col_2: { row_1: "node_ghost" },
    col_9: { row_1: "node_group", row_9: "node_pick" },
  };
  assert.equal(isWorkflow(workflow), false);
  assert.deepEqual(isWorkflow.getErrors(workflow, "workflow"), [
    'workflow.layout.columns lists "col_1" more than once',
    'workflow.layout.cells.col_1.row_2 places node "node_files", which is already placed elsewhere',
    'workflow.layout.cells.col_2.row_1 refers to a node that does not exist ("node_ghost")',
    "workflow.layout.cells.col_9 is not a column in layout.columns",
    "workflow.layout.cells.col_9.row_9 is not a row in layout.rows",
    "workflow.graph.nodes.node_best is not placed in any layout cell",
  ]);
});

test("parseWorkflow throws ValidationError with every problem, SyntaxError for non-JSON", () => {
  assert.throws(() => parseWorkflow("{"), SyntaxError);
  assert.throws(
    () => parseWorkflow(JSON.stringify({ ...emptyWorkflow(), format: "something-else" })),
    (err) => {
      assert.ok(err instanceof ValidationError);
      assert.deepEqual(err.errors, ['workflow.format is not "fasterism/workflow" (got "something-else")']);
      return true;
    },
  );
});

test("a file is read as it is, with the settings its steps lack at their defaults: there is no older form to bring up to date", () => {
  // a document of another version is no workflow, older or newer
  for (const version of [1, WORKFLOW_VERSION + 1]) {
    assert.throws(
      () => parseWorkflow(JSON.stringify({ ...emptyWorkflow(), version })),
      (err) => {
        assert.ok(err instanceof ValidationError);
        assert.deepEqual(err.errors, [`workflow.version is not ${WORKFLOW_VERSION} (got ${version})`]);
        return true;
      },
    );
  }
  // what a tool has gained since is filled in, at any depth; the rest is as it was written
  const { quality: _, ...withoutQuality } = defaultParams(JPEG);
  const inner = {
    ...sample(),
    graph: { ...sample().graph, nodes: { ...sample().graph.nodes, node_jpeg: { tool: "tool_app_jpeg", params: withoutQuality } } },
  };
  inner.layout.cells["col_1" as ColumnId] = { ...inner.layout.cells["col_1" as ColumnId], ["row_9" as RowId]: "node_jpeg" as NodeId };
  inner.layout.rows.push("row_9" as RowId);
  const read = upgraded(JSON.parse(JSON.stringify(inner)));
  assert.deepEqual(isWorkflow.getErrors(read, "workflow"), []);
  assert.ok(isWorkflow(read));
  assert.deepEqual(read.graph.nodes["node_jpeg" as NodeId]?.params, defaultParams(JPEG));
  assert.deepEqual(upgraded(read), read);
  assert.deepEqual(upgraded(JSON.parse(JSON.stringify(sample()))), sample());
  // what is no workflow is handed on for the validator to speak of
  assert.equal(upgraded(null), null);
  assert.deepEqual(upgraded({ graph: { nodes: "none" } }), { graph: { nodes: "none" } });
});

test("a step of Local normalization, a tool no longer there, is read as Sky matching with its lines and its own settings", () => {
  const saved = {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_frames: newStep("tool_app_files"),
        node_reference: newStep("tool_app_pick"),
        node_ln: { tool: "tool_app_localnormalization", label: "Local normalization", params: { scale: 1024, scaleFromStars: true } },
      },
      edges: {
        edge_1: { from: { node: "node_frames", port: "out_files" }, to: { node: "node_ln", port: "in_frames" } },
        edge_2: { from: { node: "node_reference", port: "out_image" }, to: { node: "node_ln", port: "in_reference" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2"],
      rows: ["row_1", "row_2"],
      cells: { col_1: { row_1: "node_frames", row_2: "node_reference" }, col_2: { row_1: "node_ln" } },
    },
  };
  const read = parseWorkflow(JSON.stringify(saved));
  assert.deepEqual(read.graph.nodes["node_ln" as NodeId], {
    tool: "tool_app_skymatch",
    label: "Local normalization",
    params: defaultParams(SKY_MATCHING),
  });
  assert.equal(Object.keys(read.graph.edges).length, 2);
});

test("serializeWorkflow refuses an inconsistent document", () => {
  const workflow = sample();
  delete workflow.graph.nodes["node_best"];
  assert.throws(() => serializeWorkflow(workflow), ValidationError);
});

// (There is no tool import: every tool is compiled in, tool/registry.ts, and nothing the user does adds one.)
test("a step of a tool there is not is refused, and nobody is told to import tools", () => {
  for (const tool of ["tool_siril_nosuchcommand", "tool_app_nosuchtool"]) {
    const errors = isStepNode.getErrors({ tool, params: {} }, "step");
    assert.equal(errors.length, 1, tool);
    assert.ok(errors[0]?.startsWith(`step.tool is not a tool there is (got "${tool}")`), errors[0]);
    assert.doesNotMatch(errors[0] ?? "", /import/i, tool);
    assert.equal(errors[0], `step.tool is not a tool there is (got "${tool}")`);
  }
});

test("a step's params are checked against its tool", () => {
  assert.match(isStepNode.getErrors({ tool: "tool_siril_nosuchcommand", params: {} }, "step").join(), /^step\.tool is not a tool there is/);
  assert.deepEqual(isStepNode.getErrors({ tool: "tool_app_jpeg", params: { name: 7, quality: 0.5 } }, "step"), [
    "step.params.name is not a string (got number)",
    "step.params.quality is not an integer (got 0.5)",
  ]);
  assert.deepEqual(isStepNode.getErrors({ tool: "tool_app_pick", params: { by: "luck", frame: "", index: 0, sample: 8 } }, "step"), [
    'step.params.by is not one of "name", "stars", "index" (got "luck")',
  ]);
  assert.deepEqual(isStepNode.getErrors({ tool: "tool_app_jpeg", params: { name: "", quality: 101 } }, "step"), [
    "step.params.quality is above the maximum 100 (got 101)",
  ]);
  assert.deepEqual(newStep("tool_app_jpeg"), { tool: "tool_app_jpeg", params: { name: "", quality: 90 } });
  assert.equal(isStepNode(newStep("tool_app_composite")), true);
});

test("edges must join ports their steps have; a fileset input takes any number of edges", () => {
  const workflow = sample();
  workflow.graph.edges["edge_3"] = { from: { node: "node_pick", port: "out_files" }, to: { node: "node_files", port: "in_image" } };
  // a second edge into Pick's fileset input: the two sets arrive as one
  workflow.graph.edges["edge_4"] = { from: { node: "node_group", port: "out_frames" }, to: { node: "node_pick", port: "in_files" } };
  assert.deepEqual(isWorkflow.getErrors(workflow, "workflow"), [
    'workflow.graph.edges.edge_3.from.port is not an output port of node_pick ("out_files")',
    'workflow.graph.edges.edge_3.to.port is not an input port of node_files ("in_image")',
  ]);
  assert.deepEqual(
    [accepts("fileset", "file"), accepts("fileset", "fileset"), accepts("file", "file"), accepts("file", "fileset")],
    [true, true, true, false],
  );
});

test("a single-file input takes one edge and never a set of files, unless it is mappable: then any number of either", () => {
  const data: unknown = {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_files: newStep("tool_app_files"),
        node_a: { tool: "tool_siril_neg", params: { invertMask: false } },
        node_b: { tool: "tool_siril_neg", params: { invertMask: false } },
        node_c: { tool: "tool_siril_neg", params: { invertMask: false } },
        node_pick: newStep("tool_app_pick"),
        node_crop: newStep("tool_app_autocrop"),
        node_crop2: newStep("tool_app_autocrop"),
      },
      edges: {
        // a set into Invert's image, which is mappable: the step is run over it
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_a", port: "in_image" } },
        // and into Auto crop's, which is not
        edge_6: { from: { node: "node_files", port: "out_files" }, to: { node: "node_crop", port: "in_image" } },
        // two files into Invert's image make a set of them, which it is run over
        edge_2: { from: { node: "node_a", port: "out_image" }, to: { node: "node_c", port: "in_image" } },
        edge_3: { from: { node: "node_b", port: "out_image" }, to: { node: "node_c", port: "in_image" } },
        // single files into a fileset input are fine, several of them too
        edge_4: { from: { node: "node_a", port: "out_image" }, to: { node: "node_pick", port: "in_files" } },
        edge_5: { from: { node: "node_b", port: "out_image" }, to: { node: "node_pick", port: "in_files" } },
        // but not into Auto crop's image
        edge_7: { from: { node: "node_b", port: "out_image" }, to: { node: "node_crop2", port: "in_image" } },
        edge_8: { from: { node: "node_c", port: "out_image" }, to: { node: "node_crop2", port: "in_image" } },
      },
    },
    layout: {
      columns: ["col_1"],
      rows: ["row_1", "row_2", "row_3", "row_4", "row_5", "row_6", "row_7"],
      cells: {
        col_1: {
          row_1: "node_files",
          row_2: "node_a",
          row_3: "node_b",
          row_4: "node_c",
          row_5: "node_pick",
          row_6: "node_crop",
          row_7: "node_crop2",
        },
      },
    },
  };
  // (that node_c gives a set now, which node_crop2 cannot take, is a mistake said on the line, workflow/kinds.ts,
  // and no error of the document)
  assert.deepEqual(isWorkflow.getErrors(data, "workflow"), [
    'workflow.graph.edges.edge_6 carries a set of files into a port that takes a single file (node_crop "in_image")',
    "workflow.graph.edges.edge_8.to is a port that takes a single file and already has edge_7",
  ]);
});

test("a composite's ports are the Input and Output steps inside it, in layout order, typed by what they connect to", () => {
  const group = sample().graph.nodes["node_group"];
  assert.ok(group?.tool === "tool_app_composite");
  assert.deepEqual(portsOf(group), { inputs: [], outputs: [{ id: "out_frames", label: "Frames", kind: "fileset" }] });

  // Wrap a Pick: one Input feeding it, one feeding nothing yet, and an unnamed Output with nothing arriving.
  const inner = group.params;
  const nested = sample().graph.nodes["node_group"];
  assert.ok(nested);
  inner.graph.nodes = {
    node_spare: newStep("tool_app_input"),
    node_picture: newStep("tool_app_input"),
    node_pick: newStep("tool_app_pick"),
    node_result: newStep("tool_app_output"),
    node_nested: nested,
    node_passed: { tool: "tool_app_output", params: { label: "" } },
  };
  inner.graph.edges = {
    edge_a: { from: { node: "node_picture", port: "out_value" }, to: { node: "node_pick", port: "in_files" } },
    edge_b: { from: { node: "node_nested", port: "out_frames" }, to: { node: "node_passed", port: "in_value" } },
  };
  inner.layout = {
    columns: ["col_a", "col_b"],
    rows: ["row_a", "row_b", "row_c", "row_d"],
    cells: {
      col_a: { row_a: "node_picture", row_b: "node_spare" },
      col_b: { row_a: "node_pick", row_b: "node_nested", row_c: "node_passed", row_d: "node_result" },
    },
  };
  inner.promoted = [];
  assert.deepEqual(isStepNode.getErrors(group, "group"), []);
  assert.deepEqual(portsOf(group), {
    inputs: [
      { id: "in_picture", label: "Files", kind: "fileset" },
      { id: "in_spare", label: "Input", kind: "file" },
    ],
    outputs: [
      { id: "out_passed", label: "Frames", kind: "fileset" },
      { id: "out_result", label: "Output", kind: "file" },
    ],
  });
  // seen from inside, the boundary steps' own ports have the same kinds
  const passed = inner.graph.nodes["node_passed"];
  assert.ok(passed);
  assert.deepEqual(portsOf(passed, { graph: inner.graph, id: "node_passed" }).inputs, [
    { id: "in_value", label: "Value", kind: "fileset" },
  ]);

  // What the composite step shows of its run is said by steps of their own, which change nothing about its ports.
  const before = portsOf(group);
  inner.graph.nodes["node_shown"] = newStep("tool_app_displayimage");
  inner.graph.nodes["node_also_shown"] = newStep("tool_app_displayimage");
  inner.graph.nodes["node_status"] = newStep("tool_app_displaystatus");
  inner.layout.columns.push("col_c");
  inner.layout.cells["col_c"] = { row_a: "node_shown", row_b: "node_also_shown", row_c: "node_status" };
  inner.graph.edges["edge_c"] = { from: { node: "node_nested", port: "out_frames" }, to: { node: "node_status", port: "in_steps" } };
  inner.graph.edges["edge_d"] = { from: { node: "node_picture", port: "out_value" }, to: { node: "node_status", port: "in_steps" } };
  assert.deepEqual(isStepNode.getErrors(group, "group"), []);
  assert.deepEqual(portsOf(group), before);
  const status = [
    { node: "node_nested", port: "out_frames" },
    { node: "node_picture", port: "out_value" },
  ];
  assert.deepEqual(compositeDisplay(inner), { image: undefined, live: false, status });
  // one image is shown: of several Image to display steps, the first in layout order that has one
  inner.graph.nodes["node_made"] = newStep("tool_siril_mtf");
  inner.layout.cells["col_c"]["row_d"] = "node_made";
  inner.graph.edges["edge_e"] = { from: { node: "node_made", port: "out_image" }, to: { node: "node_also_shown", port: "in_image" } };
  assert.deepEqual(isStepNode.getErrors(group, "group"), []);
  assert.deepEqual(compositeDisplay(inner), { image: { node: "node_made", port: "out_image" }, live: false, status });
  inner.graph.edges["edge_f"] = { from: { node: "node_made", port: "out_image" }, to: { node: "node_shown", port: "in_image" } };
  inner.graph.edges["edge_e"] = { from: { node: "node_picture", port: "out_value" }, to: { node: "node_also_shown", port: "in_image" } };
  assert.deepEqual(compositeDisplay(inner).image, { node: "node_made", port: "out_image" });
  // where the step whose image is shown says so, the picture beside the composite follows its settings (the editor's)
  assert.equal(compositeDisplay(inner).live, false);
  inner.graph.nodes["node_shown"] = { tool: "tool_app_displayimage", params: { live: true } };
  assert.equal(compositeDisplay(inner).live, true);
  delete inner.graph.edges["edge_e"];
  // the image to show is one file, or a set, whose first image is shown
  inner.graph.edges["edge_f"] = { from: { node: "node_nested", port: "out_frames" }, to: { node: "node_shown", port: "in_image" } };
  assert.deepEqual(isStepNode.getErrors(group, "group"), []);
  // a step that shows nothing takes one file only
  inner.graph.nodes["node_crop"] = newStep("tool_app_autocrop");
  inner.layout.rows.push("row_e");
  inner.layout.cells["col_c"]["row_e"] = "node_crop";
  inner.graph.edges["edge_g"] = { from: { node: "node_nested", port: "out_frames" }, to: { node: "node_crop", port: "in_image" } };
  assert.deepEqual(isStepNode.getErrors(group, "group"), [
    'group.params.graph.edges.edge_g carries a set of files into a port that takes a single file (node_crop "in_image")',
  ]);
});

test("the inside of a composite step is checked like a workflow; Input, Output and display steps belong only there", () => {
  const workflow = sample();
  const group = workflow.graph.nodes["node_group"];
  assert.ok(group?.tool === "tool_app_composite");
  group.params.layout.cells = { col_a: { row_a: "node_inner" } };
  group.params.promoted.push(
    { targets: [{ node: "node_ghost", field: "path" }] },
    {
      targets: [
        { node: "node_frames", field: "label" },
        { node: "node_inner", field: "quality" },
      ],
    },
    {
      targets: [
        { node: "node_inner", field: "path" },
        { node: "node_inner", field: "recursive" },
      ],
    },
    { targets: [] },
  );
  assert.deepEqual(isWorkflow.getErrors(workflow, "workflow"), [
    "workflow.graph.nodes.node_group.params.graph.nodes.node_frames is not placed in any layout cell",
    'workflow.graph.nodes.node_group.params.promoted[1].targets[0].node refers to a node that does not exist ("node_ghost")',
    'workflow.graph.nodes.node_group.params.promoted[2].targets[0].node is not a step with settings to show ("node_frames")',
    'workflow.graph.nodes.node_group.params.promoted[2].targets[1].field is not a field of Files ("quality")',
    "workflow.graph.nodes.node_group.params.promoted[3] joins settings of different types (string and boolean)",
    'workflow.graph.nodes.node_group.params.promoted[3].targets[0] is promoted more than once (node_inner "path")',
    "workflow.graph.nodes.node_group.params.promoted[4] has no targets",
  ]);

  const stray = sample();
  stray.graph.nodes["node_stray"] = newStep("tool_app_input");
  stray.layout.rows.push("row_3");
  stray.layout.cells["col_1"] = { row_1: "node_files", row_2: "node_group", row_3: "node_stray" };
  stray.graph.nodes["node_status"] = newStep("tool_app_displaystatus");
  stray.layout.rows.push("row_4");
  stray.layout.cells["col_1"]["row_4"] = "node_status";
  assert.deepEqual(isWorkflow.getErrors(stray, "workflow"), [
    "workflow.graph.nodes.node_stray is an Input step, which belongs inside a composite",
    "workflow.graph.nodes.node_status is a Status to display step, which belongs inside a composite",
  ]);
});

test("a workflow whose lines close a loop is not one", () => {
  const looped = (edges: Record<string, { from: { node: string; port: string }; to: { node: string; port: string } }>): unknown => ({
    ...emptyWorkflow(),
    graph: {
      nodes: { node_a: newStep("tool_app_select"), node_b: newStep("tool_app_select") },
      edges,
    },
    layout: { columns: ["col_1", "col_2"], rows: ["row_1"], cells: { col_1: { row_1: "node_a" }, col_2: { row_1: "node_b" } } },
  });
  const ab = { from: { node: "node_a", port: "out_files" }, to: { node: "node_b", port: "in_files" } };
  const ba = { from: { node: "node_b", port: "out_files" }, to: { node: "node_a", port: "in_files" } };
  assert.deepEqual(isWorkflow.getErrors(looped({ edge_1: ab }), "workflow"), []);
  assert.match(
    isWorkflow.getErrors(looped({ edge_1: ab, edge_2: ba }), "workflow").join("\n"),
    /close a loop \(through "node_a", "node_b"\)/,
  );
  assert.match(
    isWorkflow.getErrors(looped({ edge_1: { from: ab.from, to: ba.to } }), "workflow").join("\n"),
    /close a loop \(through "node_a"\)/,
  );
});
