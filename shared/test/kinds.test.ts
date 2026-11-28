import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprints } from "../src/execution/fingerprint.ts";
import { flatten } from "../src/execution/plan.ts";
import { AUTO_CROP, COMPOSITE, FILES, INPUT, JPEG, OUTPUT, PICK, TIFF } from "../src/tool/custom.ts";
import { isCustomTool, takes, type InputPort } from "../src/tool/definition.ts";
import { MTF } from "../src/tool/siril.ts";
import { connectIssue } from "../src/workflow/connect.ts";
import { addStep as addStepOfSpan, connect, insideComposite, removeItems, type WorkflowEdit, type NewStep } from "../src/workflow/edit.ts";
import { newStep } from "../src/workflow/graph.ts";
import type { EdgeId, NodeId } from "../src/workflow/ids.ts";
import { effectivePorts, flatKindIssues, graphKinds, kindMisfits, kindsAt } from "../src/workflow/kinds.ts";
import { portsOf } from "../src/workflow/ports.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

function made(...edits: WorkflowEdit[]): ReadonlyWorkflow {
  return edits.reduce<ReadonlyWorkflow>((workflow, edit) => {
    const next = edit(workflow).workflow;
    assert.deepEqual(isWorkflow.getErrors(next), []);
    return next;
  }, emptyWorkflow());
}
const out = (node: string, port = "out_image") => ({ node: node as NodeId, port: port as "out_image" });
const into = (node: string, port = "in_image") => ({ node: node as NodeId, port: port as "in_image" });

test("a mappable input takes a file or a set; only one input of a tool may be mappable, and only one for a file", () => {
  assert.equal(takes({ kind: "file", mappable: true }, "fileset"), true);
  assert.equal(takes({ kind: "file", mappable: true }, "file"), true);
  assert.equal(takes({ kind: "file" }, "fileset"), false);
  assert.equal(takes({ kind: "fileset" }, "file"), true);
  const mappable = (inputs: readonly InputPort[]): string[] => inputs.filter((port) => port.mappable === true).map((port) => port.id);
  for (const tool of [MTF, JPEG, TIFF]) assert.deepEqual(mappable(tool.inputs), ["in_image"]);
  assert.deepEqual(mappable(AUTO_CROP.inputs), []);
  // (sets have no order: two of them could not be paired file by file)
  const both = {
    ...AUTO_CROP,
    inputs: [
      ...AUTO_CROP.inputs.map((port) => ({ ...port, mappable: port.id === "in_image" })),
      { id: "in_more", label: "More", kind: "file", mappable: true },
    ],
  };
  assert.deepEqual(isCustomTool.getErrors(both, "tool"), ["tool.inputs has more than one mappable input (in_image, in_more)"]);
  const onSet = { ...AUTO_CROP, inputs: AUTO_CROP.inputs.map((port) => (port.id === "in_others" ? { ...port, mappable: true } : port)) };
  assert.deepEqual(isCustomTool.getErrors(onSet, "tool"), ["tool.inputs.in_others is mappable but takes a set already"]);
});

test("what a step gives is a set when a set arrives on its mappable input, all the way down; a set of one is still a set", () => {
  // Files (1) → Histogram transformation (2) → JPEG (3); Files (1) → Pick one frame (4) → Histogram transformation (5) → Auto crop (6)
  const workflow = made(
    addStep(FILES.id, { column: 0, row: 0 }),
    addStep(MTF.id, { column: 1, row: 0 }),
    addStep(JPEG.id, { column: 2, row: 0 }),
    addStep(PICK.id, { column: 1, row: 1 }),
    addStep(MTF.id, { column: 2, row: 1 }),
    addStep(AUTO_CROP.id, { column: 3, row: 1 }),
    connect(out("node_1", "out_files"), into("node_2")),
    connect(out("node_2"), into("node_3")),
    connect(out("node_1", "out_files"), into("node_4", "in_files")),
    connect(out("node_4"), into("node_5")),
    connect(out("node_5"), into("node_6")),
  );
  const kinds = graphKinds(workflow.graph);
  assert.equal(kinds.mapped("node_2"), "in_image");
  assert.equal(kinds.output("node_2", "out_image"), "fileset");
  // JPEG is given that set, and is run over it too
  assert.equal(kinds.arriving("node_3", "in_image"), "fileset");
  assert.equal(kinds.mapped("node_3"), "in_image");
  assert.equal(kinds.output("node_3", "out_image"), "fileset");
  // after Pick one frame, one file
  assert.equal(kinds.mapped("node_5"), undefined);
  assert.equal(kinds.output("node_5", "out_image"), "file");
  assert.equal(kinds.output("node_9", "out_image"), undefined);
  // the ports as the canvas draws them: only what changed is another object
  const stretch = portsOf(newStep(MTF.id));
  assert.deepEqual(
    effectivePorts(stretch, "node_2", kinds).inputs.map((port) => port.kind),
    ["fileset", "file", "file"],
  );
  assert.deepEqual(
    effectivePorts(stretch, "node_2", kinds).outputs.map((port) => port.kind),
    ["fileset", "fileset"],
  );
  assert.equal(effectivePorts(stretch, "node_5", kinds), stretch);
  // the plan says the same, and so does the fingerprint
  const flat = flatten(workflow);
  assert.equal(flat.get("node_2")?.mapped, "in_image");
  assert.equal(flat.get("node_3")?.mapped, "in_image");
  assert.equal(flat.get("node_5")?.mapped, undefined);
  assert.deepEqual(flatKindIssues(flat), []);
  const prints = fingerprints(flat);
  const once = fingerprints(new Map([...flat].map(([id, step]) => [id, { ...step, mapped: undefined }])));
  assert.notEqual(prints.get("node_2"), once.get("node_2"));
  assert.equal(prints.get("node_5"), once.get("node_5"));
  assert.deepEqual(kindMisfits(workflow.graph), new Map());
});

test("a mappable input takes any number of lines, of files and of sets: more than one line of one file is a set of all of it", () => {
  // Files (1) → Pick one frame (2) and Pick one frame (3); both, and then the set too, → Histogram transformation (4) → JPEG (5)
  const one = made(
    addStep(FILES.id, { column: 0, row: 0 }),
    addStep(PICK.id, { column: 1, row: 0 }),
    addStep(PICK.id, { column: 1, row: 1 }),
    addStep(MTF.id, { column: 2, row: 0 }),
    addStep(JPEG.id, { column: 3, row: 0 }),
    connect(out("node_1", "out_files"), into("node_2", "in_files")),
    connect(out("node_1", "out_files"), into("node_3", "in_files")),
    connect(out("node_2"), into("node_4")),
    connect(out("node_4"), into("node_5")),
  );
  // one line of one file: run once
  assert.equal(graphKinds(one.graph).mapped("node_4"), undefined);
  assert.equal(graphKinds(one.graph).output("node_5", "out_image"), "file");
  // a second file: a line that may be drawn (but not the same one twice), and the step is run over the two
  assert.equal(connectIssue(one.graph, out("node_3"), into("node_4")), undefined);
  assert.equal(connectIssue(one.graph, out("node_2"), into("node_4"))?.kind, "duplicate");
  const two = connect(out("node_3"), into("node_4"))(one).workflow;
  assert.deepEqual(isWorkflow.getErrors(two), []);
  const kinds = graphKinds(two.graph);
  assert.equal(kinds.arriving("node_4", "in_image"), "fileset");
  assert.equal(kinds.mapped("node_4"), "in_image");
  assert.equal(kinds.output("node_4", "out_image"), "fileset");
  assert.equal(kinds.mapped("node_5"), "in_image");
  const flat = flatten(two);
  assert.equal(flat.get("node_4")?.mapped, "in_image");
  assert.deepEqual(
    flat.get("node_4")?.inputs["in_image"]?.map((source) => source.step),
    ["node_2", "node_3"],
  );
  assert.deepEqual(flatKindIssues(flat), []);
  // and a set beside the files
  assert.equal(connectIssue(two.graph, out("node_1", "out_files"), into("node_4")), undefined);
  const three = connect(out("node_1", "out_files"), into("node_4"))(two).workflow;
  assert.deepEqual(isWorkflow.getErrors(three), []);
  assert.equal(flatten(three).get("node_4")?.inputs["in_image"]?.length, 3);
  // an input that is not mappable still takes its one line: the mask of the Histogram transformation
  const masked = connect(out("node_2"), into("node_4", "in_mask"))(two).workflow;
  assert.equal(connectIssue(masked.graph, out("node_3"), into("node_4", "in_mask"))?.kind, "taken");
  // with one of the two lines gone, once again
  const back = removeItems({ nodes: [], edges: ["edge_3" as EdgeId] })(two).workflow;
  assert.equal(graphKinds(back.graph).mapped("node_4"), undefined);
});

test("a line that carries a set into an input for one file is refused when drawn, and a mistake on the line when it comes to", () => {
  // Files (1), Pick one frame (2) → Histogram transformation (3) → Auto crop (4)
  const before = made(
    addStep(FILES.id, { column: 0, row: 0 }),
    addStep(PICK.id, { column: 1, row: 0 }),
    addStep(MTF.id, { column: 2, row: 0 }),
    addStep(AUTO_CROP.id, { column: 3, row: 0 }),
    connect(out("node_1", "out_files"), into("node_2", "in_files")),
    connect(out("node_2"), into("node_3")),
    connect(out("node_3"), into("node_4")),
  );
  assert.deepEqual(kindMisfits(before.graph), new Map());
  // the set onto the Histogram transformation instead of the one frame: a line that may be drawn
  const workflow = [removeItems({ nodes: [], edges: ["edge_2" as EdgeId] }), connect(out("node_1", "out_files"), into("node_3"))].reduce(
    (current, edit) => edit(current).workflow,
    before,
  );
  // the document is a document all the same: the line on to Auto crop stays
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  const misfits = kindMisfits(workflow.graph);
  assert.deepEqual([...misfits.keys()], ["edge_3"]);
  assert.match(
    misfits.get("edge_3" as EdgeId) ?? "",
    /^“Image” takes a single file, and “Image” of “Histogram transformation” gives a set of files \(it is run over the set that arrives on it/,
  );
  // and the step is not run
  assert.deepEqual(
    flatKindIssues(flatten(workflow)).map((issue) => [issue.step, issue.port]),
    [["node_4", "in_image"]],
  );
  // a line like it is not drawn now (to a set, it may be)
  assert.equal(connectIssue(workflow.graph, out("node_3"), into("node_4", "in_others"))?.kind, undefined);
  const crop = made(addStep(AUTO_CROP.id, { column: 0, row: 0 })).graph.nodes;
  const wider = { ...workflow.graph, nodes: { ...workflow.graph.nodes, node_9: crop["node_1" as NodeId] ?? newStep(AUTO_CROP.id) } };
  assert.equal(connectIssue(wider, out("node_3"), into("node_9"))?.kind, "kind");
  assert.match(connectIssue(wider, out("node_3"), into("node_9"))?.message ?? "", /is a set of files here/);
});

test("the kinds go through composites: what arrives outside counts inside, and what comes of it inside counts outside", () => {
  // a composite (1) of Input (1) → Histogram transformation (2) → Output (3); outside, Files (2), Pick one frame (3), Auto crop (4)
  const inside = (edit: WorkflowEdit) => insideComposite("node_1" as NodeId, edit);
  const single = made(
    addStep(COMPOSITE.id, { column: 1, row: 0 }),
    inside(addStep(INPUT.id, { column: 0, row: 0 })),
    inside(addStep(MTF.id, { column: 1, row: 0 })),
    inside(addStep(OUTPUT.id, { column: 2, row: 0 })),
    inside(connect(out("node_1", "out_value"), into("node_2"))),
    inside(connect(out("node_2"), into("node_3", "in_value"))),
    addStep(FILES.id, { column: 0, row: 0 }),
    addStep(PICK.id, { column: 0, row: 1 }),
    addStep(AUTO_CROP.id, { column: 2, row: 0 }),
    connect(out("node_2", "out_files"), into("node_3", "in_files")),
    connect(out("node_3"), into("node_1", "in_1")),
    connect(out("node_1", "out_3"), into("node_4")),
  );
  // the composite's input feeds a mappable input only: it is one too
  const composite = single.graph.nodes["node_1" as NodeId];
  assert.ok(composite);
  assert.deepEqual(portsOf(composite).inputs, [{ id: "in_1", label: "Image", kind: "file", mappable: true }]);
  assert.equal(graphKinds(single.graph).output("node_1", "out_3"), "file");
  assert.equal(flatten(single).get("node_1/node_2")?.mapped, undefined);
  // and takes a second file as that one does: the two are a set, which Stretch inside is run over
  const second = [addStep(PICK.id, { column: 0, row: 2 }), connect(out("node_5"), into("node_1", "in_1"))].reduce(
    (current, edit) => edit(current).workflow,
    single,
  );
  assert.deepEqual(isWorkflow.getErrors(second), []);
  assert.equal(graphKinds(second.graph).output("node_1", "out_3"), "fileset");
  assert.equal(flatten(second).get("node_1/node_2")?.mapped, "in_image");
  assert.equal(flatten(second).get("node_1/node_2")?.inputs["in_image"]?.length, 2);

  // the set itself into the composite: Stretch inside is run over it, the composite gives a set, Auto crop cannot take it
  const lines = Object.entries(single.graph.edges).filter(([, edge]) => edge.to.node === "node_1");
  const workflow = [
    removeItems({ nodes: [], edges: lines.map(([id]) => id as EdgeId) }),
    connect(out("node_2", "out_files"), into("node_1", "in_1")),
  ].reduce((current, edit) => edit(current).workflow, single);
  assert.deepEqual(isWorkflow.getErrors(workflow), []);
  const kinds = graphKinds(workflow.graph);
  assert.equal(kinds.mapped("node_1"), undefined);
  assert.equal(kinds.arriving("node_1", "in_1"), "fileset");
  assert.equal(kindsAt(kinds, ["node_1"])?.output("node_1", "out_value"), "fileset");
  assert.equal(kindsAt(kinds, ["node_1"])?.mapped("node_2"), "in_image");
  assert.equal(kinds.output("node_1", "out_3"), "fileset");
  // the Output step inside is drawn as passing on a set
  const inner = composite.tool === COMPOSITE.id ? composite.params.graph : { nodes: {}, edges: {} };
  const output = inner.nodes["node_3" as NodeId];
  assert.ok(output);
  const passing = effectivePorts(portsOf(output, { graph: inner, id: "node_3" }), "node_3", kindsAt(kinds, ["node_1"]) ?? kinds, true);
  assert.deepEqual(
    passing.inputs.map((port) => port.kind),
    ["fileset"],
  );
  assert.equal(flatten(workflow).get("node_1/node_2")?.mapped, "in_image");
  // the line on to Auto crop outside is the mistake; inside, nothing is wrong
  assert.deepEqual([...kindMisfits(workflow.graph, kinds).values()].length, 1);
  assert.equal(kindMisfits(composite.tool === COMPOSITE.id ? composite.params.graph : { nodes: {}, edges: {} }).size, 0);
  assert.deepEqual(
    flatKindIssues(flatten(workflow)).map((issue) => [issue.step, issue.port]),
    [["node_4", "in_image"]],
  );
});
