import assert from "node:assert/strict";
import { test } from "node:test";
import { arrivingAt, coveringTargets, flatten, planFor, PlanError, shownOn, stepsBehind } from "../src/execution/plan.ts";
import { assertValid } from "../src/validator.ts";
import { isCompositeParams, newStep, type Graph } from "../src/workflow/graph.ts";
import { emptyWorkflow, isWorkflow, type Workflow } from "../src/workflow/workflow.ts";

// Files → [Block: Input → Select → Output, and a Files of its own that nothing reads] → Select, and a Pick beside it.
function sample(): Workflow {
  const workflow: Workflow = {
    ...emptyWorkflow(),
    title: "Sample",
    graph: {
      nodes: {
        node_files: { ...newStep("tool_app_files"), label: "Night" },
        node_block: {
          tool: "tool_app_composite",
          label: "Block",
          params: {
            graph: {
              nodes: {
                node_in: { tool: "tool_app_input", params: { label: "Frames", progressive: false } },
                node_select: newStep("tool_app_select"),
                node_library: { ...newStep("tool_app_files"), label: "Library" },
                node_out: { tool: "tool_app_output", params: { label: "Chosen" } },
              },
              edges: {
                edge_a: { from: { node: "node_in", port: "out_value" }, to: { node: "node_select", port: "in_files" } },
                edge_b: { from: { node: "node_select", port: "out_files" }, to: { node: "node_out", port: "in_value" } },
              },
            },
            layout: {
              columns: ["col_a", "col_b", "col_c"],
              rows: ["row_a", "row_b"],
              cells: { col_a: { row_a: "node_in", row_b: "node_library" }, col_b: { row_a: "node_select" }, col_c: { row_a: "node_out" } },
            },
            promoted: [],
          },
        },
        node_last: newStep("tool_app_select"),
        node_pick: newStep("tool_app_pick"),
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_block", port: "in_in" } },
        edge_2: { from: { node: "node_block", port: "out_out" }, to: { node: "node_last", port: "in_files" } },
        edge_3: { from: { node: "node_block", port: "out_out" }, to: { node: "node_pick", port: "in_files" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3"],
      rows: ["row_1", "row_2"],
      cells: { col_1: { row_1: "node_files" }, col_2: { row_1: "node_block" }, col_3: { row_1: "node_last", row_2: "node_pick" } },
    },
  };
  assertValid(isWorkflow, workflow, "sample");
  return workflow;
}

const ids = (workflow: Workflow, ...target: `node_${string}`[]) => planFor(workflow, target).steps.map((step) => step.id);

test("flatten takes composites apart and follows lines through their ports", () => {
  const steps = flatten(sample());
  assert.deepEqual([...steps.keys()], ["node_files", "node_block/node_library", "node_block/node_select", "node_last", "node_pick"]);
  assert.deepEqual(steps.get("node_block/node_select")?.inputs, { in_files: [{ step: "node_files", port: "out_files" }] });
  assert.deepEqual(steps.get("node_last")?.inputs, { in_files: [{ step: "node_block/node_select", port: "out_files" }] });
  assert.equal(steps.get("node_block/node_select")?.label, "Block › Select by header");
});

test("a plan is the step and everything it reads, producers first, and nothing else", () => {
  const workflow = sample();
  assert.deepEqual(ids(workflow, "node_last"), ["node_files", "node_block/node_select", "node_last"]);
  assert.deepEqual(ids(workflow, "node_files"), ["node_files"]);
  assert.equal(planFor(workflow, ["node_last"]).label, "Select by header");
});

test("a composite is everything inside it; a step inside is named by its path; ports are what they lead to", () => {
  const workflow = sample();
  assert.deepEqual(ids(workflow, "node_block"), ["node_block/node_library", "node_files", "node_block/node_select"]);
  assert.deepEqual(ids(workflow, "node_block", "node_select"), ["node_files", "node_block/node_select"]);
  assert.equal(planFor(workflow, ["node_block", "node_select"]).label, "Block › Select by header");
  assert.deepEqual(ids(workflow, "node_block", "node_out"), ["node_files", "node_block/node_select"]);
  assert.deepEqual(ids(workflow, "node_block", "node_in"), ["node_files"]);
});

test("the fewest targets that generate all of them: a step goes with the one that reads it", () => {
  const workflow = sample();
  const covering = (...targets: `node_${string}`[][]) => coveringTargets(workflow, targets).map((target) => target.join("/"));
  // one flows into the other, directly or through a composite
  assert.deepEqual(covering(["node_files"], ["node_last"]), ["node_last"]);
  assert.deepEqual(covering(["node_last"], ["node_files"]), ["node_last"]);
  assert.deepEqual(covering(["node_block", "node_in"], ["node_block", "node_select"], ["node_block", "node_out"]), [
    "node_block/node_select",
  ]);
  // neither reads the other: both, in the order given
  assert.deepEqual(covering(["node_pick"], ["node_last"]), ["node_pick", "node_last"]);
  assert.deepEqual(covering(["node_files"], ["node_last"], ["node_pick"]), ["node_last", "node_pick"]);
  // a composite is everything inside it: its Library leads nowhere, so the step after it does not do all of it
  assert.deepEqual(covering(["node_files"], ["node_block"], ["node_last"]), ["node_block", "node_last"]);
  // the same steps asked for twice are generated once
  assert.deepEqual(covering(["node_block", "node_select"], ["node_block", "node_out"]), ["node_block/node_select"]);
  assert.deepEqual(covering(["node_last"]), ["node_last"]);
  assert.deepEqual(covering(), []);
  assert.throws(() => coveringTargets(workflow, [["node_gone"]]), PlanError);
});

test("a target that is not there is a PlanError", () => {
  assert.throws(() => planFor(sample(), ["node_gone"]), PlanError);
  assert.throws(() => planFor(sample(), ["node_files", "node_select"]), PlanError);
  assert.throws(() => planFor(sample(), []), PlanError);
});

// Files → [Block: Input → Pick → Separate stars → Output, with the picked frame's status and the starless image on display] → JPEG
function displaying(): Workflow {
  const workflow: Workflow = {
    ...emptyWorkflow(),
    title: "Displaying",
    graph: {
      nodes: {
        node_files: newStep("tool_app_files"),
        node_block: {
          tool: "tool_app_composite",
          params: {
            graph: {
              nodes: {
                node_in: { tool: "tool_app_input", params: { label: "", progressive: false } },
                node_pick: newStep("tool_app_pick"),
                node_reduce: newStep("tool_app_reducestars"),
                node_out: { tool: "tool_app_output", params: { label: "" } },
                node_image: newStep("tool_app_displayimage"),
                node_status: newStep("tool_app_displaystatus"),
              },
              edges: {
                edge_a: { from: { node: "node_in", port: "out_value" }, to: { node: "node_pick", port: "in_files" } },
                edge_b: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_reduce", port: "in_image" } },
                edge_c: { from: { node: "node_reduce", port: "out_image" }, to: { node: "node_out", port: "in_value" } },
                edge_d: { from: { node: "node_reduce", port: "out_starless" }, to: { node: "node_image", port: "in_image" } },
                edge_e: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_status", port: "in_steps" } },
                edge_f: { from: { node: "node_reduce", port: "out_stars" }, to: { node: "node_status", port: "in_steps" } },
                edge_g: { from: { node: "node_in", port: "out_value" }, to: { node: "node_status", port: "in_steps" } },
              },
            },
            layout: {
              columns: ["col_a", "col_b", "col_c", "col_d"],
              rows: ["row_a", "row_b", "row_c"],
              cells: {
                col_a: { row_a: "node_in" },
                col_b: { row_a: "node_pick" },
                col_c: { row_a: "node_reduce" },
                col_d: { row_a: "node_out", row_b: "node_image", row_c: "node_status" },
              },
            },
            promoted: [],
          },
        },
        node_jpeg: newStep("tool_app_jpeg"),
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_block", port: "in_in" } },
        edge_2: { from: { node: "node_block", port: "out_out" }, to: { node: "node_jpeg", port: "in_image" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3"],
      rows: ["row_1"],
      cells: { col_1: { row_1: "node_files" }, col_2: { row_1: "node_block" }, col_3: { row_1: "node_jpeg" } },
    },
  };
  assertValid(isWorkflow, workflow, "displaying");
  return workflow;
}

test("display steps are not steps of a plan: they stand for what is connected to them", () => {
  const workflow = displaying();
  assert.deepEqual([...flatten(workflow).keys()], ["node_files", "node_block/node_pick", "node_block/node_reduce", "node_jpeg"]);
  assert.deepEqual(ids(workflow, "node_block"), ["node_files", "node_block/node_pick", "node_block/node_reduce"]);
  assert.deepEqual(ids(workflow, "node_block", "node_image"), ["node_files", "node_block/node_pick", "node_block/node_reduce"]);
  assert.deepEqual(stepsBehind(workflow, ["node_block", "node_status"]).wanted, [
    "node_block/node_pick",
    "node_block/node_reduce",
    "node_files",
  ]);
});

test("what a step shows of its run: its own line and image, or what a composite's display steps say", () => {
  const workflow = displaying();
  assert.deepEqual(shownOn(workflow, ["node_files"]), { status: ["node_files"], image: { step: "node_files", port: undefined } });
  // the composite: the lines of the steps connected to its Status to display step (through its own port too), and the image on display
  const block = {
    status: ["node_block/node_pick", "node_block/node_reduce", "node_files"],
    image: { step: "node_block/node_reduce", port: "out_starless" },
  };
  assert.deepEqual(shownOn(workflow, ["node_block"]), block);
  // inside, the display steps show the same, each its part; a port shows the image passing through it
  assert.deepEqual(shownOn(workflow, ["node_block", "node_image"]), { status: [], image: block.image });
  assert.deepEqual(shownOn(workflow, ["node_block", "node_status"]), { status: block.status, image: undefined });
  assert.deepEqual(shownOn(workflow, ["node_block", "node_out"]), {
    status: [],
    image: { step: "node_block/node_reduce", port: "out_image" },
  });
  assert.deepEqual(shownOn(workflow, ["node_block", "node_in"]), { status: [], image: { step: "node_files", port: "out_files" } });
  assert.throws(() => shownOn(workflow, ["node_gone"]), PlanError);
});

/** The block of `displaying`, changed by `change`, which gets the inside graph. */
function displayingWith(change: (inside: Graph) => void): Workflow {
  const workflow = displaying();
  const params = workflow.graph.nodes["node_block"]?.params;
  assertValid(isCompositeParams, params, "the block");
  change(params.graph);
  return workflow;
}

function withoutImageOnDisplay(inside: Graph): void {
  delete inside.nodes["node_image"];
  delete inside.edges["edge_d"];
}

test("a composite with no image on display shows the image leaving through its only Output step", () => {
  const workflow = displayingWith(withoutImageOnDisplay);
  assert.deepEqual(shownOn(workflow, ["node_block"]).image, { step: "node_block/node_reduce", port: "out_image" });
});

test("an image on display wins over the image leaving through the only Output step", () => {
  assert.deepEqual(shownOn(displaying(), ["node_block"]).image, { step: "node_block/node_reduce", port: "out_starless" });
});

test("a composite with two Output steps, or whose only port out is no image, shows no image without a display step", () => {
  const two = displayingWith((inside: Graph) => {
    withoutImageOnDisplay(inside);
    inside.nodes["node_out2"] = { tool: "tool_app_output", params: { label: "" } };
    inside.edges["edge_h"] = { from: { node: "node_reduce", port: "out_stars" }, to: { node: "node_out2", port: "in_value" } };
  });
  assert.equal(shownOn(two, ["node_block"]).image, undefined);

  const parameters = displayingWith((inside: Graph) => {
    withoutImageOnDisplay(inside);
    inside.nodes["node_auto"] = newStep("tool_app_writeup");
    inside.edges["edge_c"] = { from: { node: "node_auto", port: "out_writeup" }, to: { node: "node_out", port: "in_value" } };
  });
  assert.equal(shownOn(parameters, ["node_block"]).image, undefined);
});

test("what arrives at a step is said by port, lines through composite ports followed; of a composite, what arrives on its own ports", () => {
  const workflow = sample();
  // a step outside, fed by a composite: the step inside that gives it
  assert.deepEqual([...arrivingAt(workflow, ["node_last"])], [["in_files", [{ step: "node_block/node_select", port: "out_files" }]]]);
  // the composite itself: what arrives from outside it
  assert.deepEqual([...arrivingAt(workflow, ["node_block"])], [["in_in", [{ step: "node_files", port: "out_files" }]]]);
  // a step inside, fed through the composite's port
  assert.deepEqual([...arrivingAt(workflow, ["node_block", "node_select"])], [["in_files", [{ step: "node_files", port: "out_files" }]]]);
  // nothing connected: nothing
  assert.deepEqual([...arrivingAt(workflow, ["node_files"])], []);
  assert.throws(() => arrivingAt(workflow, ["node_gone"]), PlanError);
});
