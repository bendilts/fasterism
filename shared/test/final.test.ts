import assert from "node:assert/strict";
import { test } from "node:test";
import { finalCandidates, pictureOf } from "../src/execution/final.ts";
import type { StepRecord } from "../src/generation.ts";
import { assertValid } from "../src/validator.ts";
import { newStep } from "../src/workflow/graph.ts";
import { emptyWorkflow, isWorkflow, type Workflow } from "../src/workflow/workflow.ts";

// Files → Pick → Solve → Stretch → JPEG, with a mask taken off the solved image, and a Pick that nothing follows.
function sample(): Workflow {
  const workflow: Workflow = {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_files: newStep("tool_app_files"),
        node_pick: newStep("tool_app_pick"),
        node_solve: newStep("tool_siril_platesolve"),
        node_mask: newStep("tool_app_lightnessmask"),
        node_stretch: newStep("tool_siril_mtf"),
        node_jpeg: newStep("tool_app_jpeg"),
        node_other: newStep("tool_app_pick"),
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
        edge_2: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_solve", port: "in_image" } },
        edge_3: { from: { node: "node_solve", port: "out_image" }, to: { node: "node_mask", port: "in_image" } },
        edge_4: { from: { node: "node_solve", port: "out_image" }, to: { node: "node_stretch", port: "in_image" } },
        edge_5: { from: { node: "node_stretch", port: "out_image" }, to: { node: "node_jpeg", port: "in_image" } },
        edge_6: { from: { node: "node_files", port: "out_files" }, to: { node: "node_other", port: "in_files" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3", "col_4", "col_5"],
      rows: ["row_1", "row_2"],
      cells: {
        col_1: { row_1: "node_jpeg", row_2: "node_files" },
        col_2: { row_1: "node_pick", row_2: "node_other" },
        col_3: { row_1: "node_solve" },
        col_4: { row_1: "node_mask", row_2: "node_stretch" },
        col_5: {},
      },
    },
  };
  assertValid(isWorkflow, workflow, "sample");
  return workflow;
}

test("the JPEG comes first, then the images furthest along, wherever the steps are drawn; what gives no image is left out", () => {
  const candidates = finalCandidates(sample());
  // (the mask and the stretch are equally far along: the one later in reading order goes first)
  assert.deepEqual(
    candidates.map((candidate) => candidate.step),
    ["node_jpeg", "node_stretch", "node_mask", "node_solve", "node_other", "node_pick"],
  );
  assert.deepEqual(candidates[0]?.ports, ["out_image"]);
  // (the two Picks do the same thing, and so are remembered as one)
  assert.equal(candidates[4]?.fingerprint, candidates[5]?.fingerprint);
  assert.notEqual(candidates[0]?.fingerprint, candidates[1]?.fingerprint);
});

test("a candidate's picture is that of its first output that gave an image, when it was done", () => {
  const [jpeg] = finalCandidates(sample());
  assert.ok(jpeg);
  const record = (status: StepRecord["status"], images?: Record<string, string>): StepRecord => ({ status, message: null, at: 1, images });
  assert.equal(pictureOf(jpeg, record("completed", { out_image: "abc" })), "abc");
  assert.equal(pictureOf(jpeg, record("cached", { out_image: "abc" })), "abc");
  assert.equal(pictureOf(jpeg, record("completed", { out_else: "abc" })), undefined);
  assert.equal(pictureOf(jpeg, record("completed")), undefined);
  assert.equal(pictureOf(jpeg, record("error", { out_image: "abc" })), undefined);
  assert.equal(pictureOf(jpeg, undefined), undefined);
});

test("a TIFF step stands for the workflow as a JPEG step does", () => {
  const workflow = sample();
  workflow.graph.nodes["node_other"] = newStep("tool_app_tiff");
  delete workflow.graph.edges["edge_6"];
  assertValid(isWorkflow, workflow, "sample with a TIFF");
  // (the JPEG is further along than the TIFF, which nothing is connected to)
  assert.deepEqual(
    finalCandidates(workflow)
      .slice(0, 3)
      .map((candidate) => candidate.step),
    ["node_jpeg", "node_other", "node_stretch"],
  );
});
