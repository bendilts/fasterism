import assert from "node:assert/strict";
import { test } from "node:test";
import { canConnect, connectIssue, connectProblem, eligibleInputs, isOutputConnected } from "../src/workflow/connect.ts";
import {
  addStep as addStepOfSpan,
  connect,
  insideComposite,
  interior,
  reconnect,
  removeItems,
  type WorkflowEdit,
  type NewStep,
} from "../src/workflow/edit.ts";
import type { NodeId } from "../src/workflow/ids.ts";
import { portsOf } from "../src/workflow/ports.ts";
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

const node = (n: number): NodeId => `node_${n}`;
const files = (n: number) => ({ node: node(n), port: "out_files" }) as const;
const image = (n: number) => ({ node: node(n), port: "out_image" }) as const;
const value = (n: number) => ({ node: node(n), port: "out_value" }) as const;
const intoFiles = (n: number) => ({ node: node(n), port: "in_files" }) as const;
const intoImage = (n: number) => ({ node: node(n), port: "in_image" }) as const;
const intoValue = (n: number) => ({ node: node(n), port: "in_value" }) as const;

/** Steps for these tools in one row, numbered from 1 in the order given. */
function steps(...tools: string[]): WorkflowEdit[] {
  // Sound: every name here is a tool of the app; the compiler cannot know that of a string put together.
  return tools.map((tool, column) => addStep(`tool_app_${tool}` as "tool_app_files", { column, row: 0 }));
}

test("every rule about a line has its own answer, in words too", () => {
  // Files (1), Select (2), Pick (3), Auto crop (4), Pick (5), Select (6)
  const start = run(
    emptyWorkflow(),
    ...steps("files", "select", "pick", "autocrop", "pick", "select"),
    connect(files(1), intoFiles(2)),
    connect(image(3), intoImage(4)),
  );
  const { graph } = start;
  const kinds = (from: Parameters<typeof connectIssue>[1], to: Parameters<typeof connectIssue>[2]) => connectIssue(graph, from, to)?.kind;

  assert.equal(connectIssue(graph, files(2), intoFiles(3)), undefined);
  assert.equal(canConnect(graph, files(2), intoFiles(3)), true);
  assert.equal(connectProblem(graph, files(2), intoFiles(3)), undefined);

  // a port or a step that is not there, on either end
  assert.deepEqual(connectIssue(graph, { node: "node_9", port: "out_files" }, intoFiles(2)), {
    kind: "missing",
    message: "there is no output out_files on node_9",
  });
  assert.deepEqual(connectIssue(graph, { node: "node_1", port: "out_image" }, intoFiles(2)), {
    kind: "missing",
    message: "there is no output out_image on node_1",
  });
  assert.deepEqual(connectIssue(graph, files(1), intoImage(2)), { kind: "missing", message: "there is no input in_image on node_2" });
  assert.equal(kinds(files(1), intoFiles(9)), "missing");
  // onto the step it starts on
  assert.deepEqual(connectIssue(graph, files(2), intoFiles(2)), { kind: "self", message: "a step cannot feed itself" });
  // a set of files into a port for one file; one file into a port for a set is fine
  assert.deepEqual(connectIssue(graph, files(1), intoImage(4)), {
    kind: "kind",
    message: '"Image" takes a single file, and "Files" is a set of files',
  });
  assert.equal(kinds(image(3), intoFiles(6)), undefined);
  // a port for one file that has its line, whatever the second one comes from; a port for a set takes more
  assert.deepEqual(connectIssue(graph, image(5), intoImage(4)), {
    kind: "taken",
    message: '"Image" takes a single file and already has a line',
  });
  assert.equal(kinds(image(3), intoImage(4)), "taken");
  assert.equal(kinds(files(6), intoFiles(2)), undefined);
  // the very same line again
  assert.deepEqual(connectIssue(graph, files(1), intoFiles(2)), { kind: "duplicate", message: "that line is already there" });
  // back to a step the line's own start reads, directly or not
  const chain = run(start, connect(files(2), intoFiles(6)), connect(files(6), intoFiles(3))).graph;
  assert.deepEqual(connectIssue(chain, files(6), intoFiles(2)), { kind: "loop", message: "the line would close a loop" });
  assert.equal(connectIssue(chain, image(3), intoFiles(2))?.kind, "loop");
  assert.equal(connectProblem(chain, image(3), intoFiles(2)), "the line would close a loop");
  assert.equal(canConnect(chain, image(3), intoFiles(2)), false);
  // forward past steps is no loop
  assert.equal(connectIssue(chain, files(1), intoFiles(3)), undefined);
});

test("eligibleInputs is every port the line may end on, and isOutputConnected whether one starts there", () => {
  // Files (1) -> Select (2) -> Select (3) -> Pick (4) -> JPEG (5); Curves (6), Select (7) and Files (8) on their own
  const start = run(
    emptyWorkflow(),
    ...steps("files", "select", "select", "pick", "jpeg", "curves", "select", "files"),
    connect(files(1), intoFiles(2)),
    connect(files(2), intoFiles(3)),
    connect(files(3), intoFiles(4)),
    connect(image(4), intoImage(5)),
  );
  const { graph } = start;
  const ends = (from: Parameters<typeof eligibleInputs>[1]) =>
    eligibleInputs(graph, from)
      .map((to) => `${to.node}.${to.port}`)
      .sort();

  // a set: every fileset input but the one it is on already, its own step's, and those upstream of it; and the
  // mappable inputs (Curves' image, which a set runs it over, and JPEG's, which has a line and takes more)
  assert.deepEqual(ends(files(3)), ["node_5.in_image", "node_6.in_image", "node_7.in_files"]);
  assert.deepEqual(ends(files(2)), ["node_4.in_files", "node_5.in_image", "node_6.in_image", "node_7.in_files"]);
  assert.deepEqual(ends(files(8)), [
    "node_2.in_files",
    "node_3.in_files",
    "node_4.in_files",
    "node_5.in_image",
    "node_6.in_image",
    "node_7.in_files",
  ]);
  // a file: the free single-file inputs too (the ports of a step in the order it shows them), but not JPEG's, where that line is already
  assert.deepEqual(
    eligibleInputs(graph, image(4))
      .filter((to) => to.node === "node_6")
      .map((to) => to.port),
    ["in_image", "in_stars", "in_mask"],
  );
  assert.deepEqual(ends(image(4)), ["node_6.in_image", "node_6.in_mask", "node_6.in_stars", "node_7.in_files"]);
  // it agrees with connectIssue port by port
  for (const from of [files(1), files(3), image(4), image(5), files(8)]) {
    for (const [id, step] of Object.entries(graph.nodes)) {
      for (const port of portsOf(step, { graph, id }).inputs) {
        const to = { node: id as NodeId, port: port.id };
        assert.equal(
          eligibleInputs(graph, from).some((end) => end.node === to.node && end.port === to.port),
          canConnect(graph, from, to),
          `${from.node} to ${id}.${port.id}`,
        );
      }
    }
  }
  // nothing for an output that is not there
  assert.deepEqual(eligibleInputs(graph, { node: "node_1", port: "out_image" }), []);
  assert.deepEqual(eligibleInputs(graph, { node: "node_99", port: "out_files" }), []);

  assert.equal(isOutputConnected(graph, files(1)), true);
  assert.equal(isOutputConnected(graph, image(5)), false);
  assert.equal(isOutputConnected(graph, { node: "node_1", port: "out_image" }), false);
  assert.equal(isOutputConnected(run(start, removeItems({ nodes: [], edges: ["edge_1"] })).graph, files(1)), false);
});

/** A composite (node_1) with these steps inside, in one row, and Files (2), Files (3), Pick (4), Auto crop (5), Select (6) around it. */
function composite(...tools: string[]): ReadonlyWorkflow {
  return run(
    emptyWorkflow(),
    ...steps("composite", "files", "files", "pick", "autocrop", "select"),
    ...steps(...tools).map((edit) => insideComposite("node_1", edit)),
  );
}

const inside = (workflow: ReadonlyWorkflow): ReadonlyWorkflow["graph"] => {
  const inner = interior(workflow, "node_1");
  assert.ok(inner);
  return inner.graph;
};

const ports = (workflow: ReadonlyWorkflow) => {
  const step = workflow.graph.nodes["node_1"];
  assert.ok(step);
  const { inputs, outputs } = portsOf(step);
  return { inputs: inputs.map((port) => `${port.id}: ${port.kind}`), outputs: outputs.map((port) => `${port.id}: ${port.kind}`) };
};

test("an Output step takes any number of lines, of files and of sets, and becomes what they make it", () => {
  // inside: Files (1), Pick (2), Output (3), Pick (4), Input (5)
  const start = composite("files", "pick", "output", "pick", "input");
  assert.deepEqual(ports(start).outputs, ["out_3: file"]);
  // a set into the empty Output step, which stands for one file only for want of a line
  assert.equal(connectIssue(inside(start), files(1), intoValue(3)), undefined);
  const set = run(start, insideComposite("node_1", connect(files(1), intoValue(3))));
  assert.deepEqual(ports(set).outputs, ["out_3: fileset"]);
  // one file makes it a file, a second line a set, and a third is as welcome
  const one = run(start, insideComposite("node_1", connect(image(2), intoValue(3))));
  assert.deepEqual(ports(one).outputs, ["out_3: file"]);
  assert.equal(connectIssue(inside(one), image(4), intoValue(3)), undefined);
  const two = run(one, insideComposite("node_1", connect(image(4), intoValue(3))));
  assert.deepEqual(ports(two).outputs, ["out_3: fileset"]);
  const three = run(
    two,
    insideComposite("node_1", connect(files(1), intoValue(3))),
    insideComposite("node_1", connect(value(5), intoValue(3))),
  );
  assert.deepEqual(ports(three).outputs, ["out_3: fileset"]);
  // but not the same line twice
  assert.equal(connectIssue(inside(three), image(2), intoValue(3))?.kind, "duplicate");
  assert.equal(connectIssue(inside(three), value(5), intoValue(3))?.kind, "duplicate");
  // every input a set may go to includes it
  assert.ok(eligibleInputs(inside(one), files(1)).some((to) => to.node === "node_3"));
  // and with lines taken away again it is a file again
  assert.deepEqual(ports(run(two, insideComposite("node_1", removeItems({ nodes: [], edges: ["edge_2"] })))).outputs, ["out_3: file"]);
});

test("an Input step feeds ports for a file and ports for a set, in whichever order they are connected", () => {
  // inside: Input (1), Select (2), Auto crop (3), Select (4), Output (5)
  const start = composite("input", "select", "autocrop", "select", "output");
  assert.deepEqual(ports(start).inputs, ["in_1: file"]);
  const setFirst = run(start, insideComposite("node_1", connect(value(1), intoFiles(2))));
  assert.deepEqual(ports(setFirst).inputs, ["in_1: fileset"]);
  // it is a set now, and may still become the one file a port needs
  assert.equal(connectIssue(inside(setFirst), value(1), intoImage(3)), undefined);
  assert.ok(eligibleInputs(inside(setFirst), value(1)).some((to) => to.node === "node_3"));
  const both = run(setFirst, insideComposite("node_1", connect(value(1), intoImage(3))));
  assert.deepEqual(ports(both).inputs, ["in_1: file"]);
  // the other order ends in the same place
  const fileFirst = run(
    start,
    insideComposite("node_1", connect(value(1), intoImage(3))),
    insideComposite("node_1", connect(value(1), intoFiles(2))),
  );
  assert.deepEqual(ports(fileFirst).inputs, ["in_1: file"]);
  assert.deepEqual(
    Object.values(inside(fileFirst).edges)
      .map((edge) => edge.to.node)
      .sort(),
    Object.values(inside(both).edges)
      .map((edge) => edge.to.node)
      .sort(),
  );
  // the rules of the port it goes to still hold: Auto crop's input for its image is taken now
  assert.equal(connectIssue(inside(both), image(3), intoImage(3))?.kind, "self");
  assert.equal(connectIssue(inside(both), files(2), intoImage(3))?.kind, "kind");
  const other = run(both, insideComposite("node_1", addStep("tool_app_input", { column: 0, row: 1 })));
  assert.equal(connectIssue(inside(other), value(6), intoImage(3))?.kind, "taken");
  // straight through to an Output step: what goes in comes out, a set while the Input step is one
  const through = run(setFirst, insideComposite("node_1", connect(value(1), intoValue(5))));
  assert.deepEqual(ports(through), { inputs: ["in_1: fileset"], outputs: ["out_5: fileset"] });
  const narrowed = run(through, insideComposite("node_1", connect(value(1), intoImage(3))));
  assert.deepEqual(ports(narrowed), { inputs: ["in_1: file"], outputs: ["out_5: file"] });
  // an end of a line is moved by the same rules
  const moved = run(setFirst, insideComposite("node_1", reconnect("edge_1", { to: intoImage(3) })));
  assert.deepEqual(ports(moved).inputs, ["in_1: file"]);
});

test("a line inside that changes what a port of the composite is takes the lines outside that no longer fit, and says so", () => {
  // inside: Input (1), Select (2), Auto crop (3), Output (4), Pick (5)
  const start = run(
    composite("input", "select", "autocrop", "output", "pick"),
    insideComposite("node_1", connect(value(1), intoFiles(2))),
    insideComposite("node_1", connect(image(3), intoValue(4))),
    // outside: two sets of files into the composite's input, its output into Auto crop (5) and Select (6)
    connect(files(2), { node: "node_1", port: "in_1" }),
    connect(files(3), { node: "node_1", port: "in_1" }),
    connect({ node: "node_1", port: "out_4" }, intoImage(5)),
    connect({ node: "node_1", port: "out_4" }, intoFiles(6)),
  );
  assert.deepEqual(ports(start), { inputs: ["in_1: fileset"], outputs: ["out_4: file"] });
  assert.deepEqual(Object.keys(start.graph.edges), ["edge_1", "edge_2", "edge_3", "edge_4"]);

  // the Input step to a single-file port: the composite's input takes one file now, and what came in were sets
  const narrowed = insideComposite("node_1", connect(value(1), intoImage(3)))(start);
  assert.equal(narrowed.label, "Connect Input to Auto crop (2 lines outside removed)");
  assert.deepEqual(isWorkflow.getErrors(narrowed.workflow), []);
  assert.deepEqual(ports(narrowed.workflow).inputs, ["in_1: file"]);
  assert.deepEqual(Object.keys(narrowed.workflow.graph.edges), ["edge_3", "edge_4"]);
  // of two single files coming in, the first stays
  const picks = run(
    start,
    removeItems({ nodes: [], edges: ["edge_1", "edge_2"] }),
    addStep("tool_app_pick", { column: 0, row: 2 }),
    connect(image(4), { node: "node_1", port: "in_1" }),
    connect(image(7), { node: "node_1", port: "in_1" }),
  );
  const one = insideComposite("node_1", connect(value(1), intoImage(3)))(picks);
  assert.equal(one.label, "Connect Input to Auto crop (1 line outside removed)");
  assert.deepEqual(isWorkflow.getErrors(one.workflow), []);
  assert.deepEqual(
    Object.values(one.workflow.graph.edges)
      .filter((edge) => edge.to.node === "node_1")
      .map((edge) => edge.from.node),
    ["node_4"],
  );

  // a second line into the Output step: the composite's output is a set now, which Auto crop outside cannot take
  const widened = insideComposite("node_1", connect(image(5), intoValue(4)))(start);
  assert.equal(widened.label, "Connect Pick one frame to Output (1 line outside removed)");
  assert.deepEqual(isWorkflow.getErrors(widened.workflow), []);
  assert.deepEqual(ports(widened.workflow).outputs, ["out_4: fileset"]);
  assert.deepEqual(Object.keys(widened.workflow.graph.edges), ["edge_1", "edge_2", "edge_4"]);

  // a line that changes nothing outside says nothing about it, and neither does one that makes a port take more
  assert.equal(insideComposite("node_1", connect(files(2), intoFiles(5)))(start).label, "Connect Select by header to Pick one frame");
  const back = insideComposite("node_1", removeItems({ nodes: [], edges: ["edge_3"] }))(narrowed.workflow);
  assert.equal(back.label, "Remove line");
  assert.deepEqual(ports(back.workflow).inputs, ["in_1: fileset"]);
});

test("what an edit deep inside changes is followed out through every composite around it", () => {
  // a composite (1) in a composite (1): the inner one has Input (1) -> Select (2), the outer one passes its own Input (2) to it
  const start = run(
    emptyWorkflow(),
    ...steps("composite", "files", "files"),
    insideComposite("node_1", addStep("tool_app_composite", { column: 1, row: 0 })),
    insideComposite("node_1", addStep("tool_app_input", { column: 0, row: 0 })),
    insideComposite("node_1", addStep("tool_app_files", { column: 0, row: 1 })),
    ...[...steps("input", "select", "autocrop")].map((edit) => insideComposite("node_1", insideComposite("node_1", edit))),
    insideComposite("node_1", insideComposite("node_1", connect(value(1), intoFiles(2)))),
    insideComposite("node_1", connect(value(2), { node: "node_1", port: "in_1" })),
    insideComposite("node_1", connect(files(3), { node: "node_1", port: "in_1" })),
    connect(files(2), { node: "node_1", port: "in_2" }),
    connect(files(3), { node: "node_1", port: "in_2" }),
  );
  assert.deepEqual(ports(start).inputs, ["in_2: fileset"]);
  // innermost, the Input step is given a single-file port to feed: the inner composite's port takes one file,
  // so the set from Files beside it goes; the outer Input step feeds a single-file port now, so the outer
  // composite's port takes one file, and the two sets from outside go as well
  const result = insideComposite("node_1", insideComposite("node_1", connect(value(1), intoImage(3))))(start);
  assert.equal(result.label, "Connect Input to Auto crop (3 lines outside removed)");
  assert.deepEqual(isWorkflow.getErrors(result.workflow), []);
  assert.deepEqual(ports(result.workflow).inputs, ["in_2: file"]);
  assert.deepEqual(result.workflow.graph.edges, {});
  assert.deepEqual(
    Object.values(inside(result.workflow).edges).map((edge) => edge.from.node),
    ["node_2"],
  );
});
