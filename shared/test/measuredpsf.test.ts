import assert from "node:assert/strict";
import { test } from "node:test";
import { psfMeasurementsOf } from "../src/execution/measuredpsf.ts";
import { flatten } from "../src/execution/plan.ts";
import { isPsfResults, isStepResults, type PsfResults } from "../src/execution/results.ts";
import { assertValid } from "../src/validator.ts";
import { newStep } from "../src/workflow/graph.ts";
import { emptyWorkflow, isWorkflow, type Workflow } from "../src/workflow/workflow.ts";

const MEASURED: PsfResults = { kind: "psf", fwhm: 3.1, along: 3.4, across: 2.8, theta: 30, model: "moffat", beta: 2.5, stars: 30 };

test("a measured PSF is a step's results: Gaussian with no beta, Moffat with one", () => {
  assert.equal(isStepResults(MEASURED), true);
  assert.equal(isPsfResults({ ...MEASURED, model: "gaussian", beta: null }), true);
  assert.equal(isPsfResults({ ...MEASURED, model: "lorentzian" }), false);
  assert.equal(isPsfResults({ ...MEASURED, fwhm: "3.1" }), false);
  const { stars: _, ...without } = MEASURED;
  assert.equal(isPsfResults(without), false);
});

// Stretch A and Stretch B; on A's image a JPEG (the step looking for a measurement), a Measure PSF, and a block
// (Input → Measure PSF) fed by A; on B's, another Measure PSF; and a JPEG with nothing connected.
function sample(): Workflow {
  const workflow: Workflow = {
    ...emptyWorkflow(),
    title: "PSF",
    graph: {
      nodes: {
        node_a: newStep("tool_siril_mtf"),
        node_b: newStep("tool_siril_mtf"),
        node_target: newStep("tool_app_jpeg"),
        node_psf: newStep("tool_app_measurepsf"),
        node_other: newStep("tool_app_measurepsf"),
        node_lonely: newStep("tool_app_jpeg"),
        node_block: {
          tool: "tool_app_composite",
          label: "Block",
          params: {
            graph: {
              nodes: {
                node_in: { tool: "tool_app_input", params: { label: "Image", progressive: false } },
                node_inner: newStep("tool_app_measurepsf"),
              },
              edges: { edge_a: { from: { node: "node_in", port: "out_value" }, to: { node: "node_inner", port: "in_image" } } },
            },
            layout: {
              columns: ["col_a", "col_b"],
              rows: ["row_a"],
              cells: { col_a: { row_a: "node_in" }, col_b: { row_a: "node_inner" } },
            },
            promoted: [],
          },
        },
      },
      edges: {
        edge_1: { from: { node: "node_a", port: "out_image" }, to: { node: "node_target", port: "in_image" } },
        edge_2: { from: { node: "node_a", port: "out_image" }, to: { node: "node_psf", port: "in_image" } },
        edge_3: { from: { node: "node_b", port: "out_image" }, to: { node: "node_other", port: "in_image" } },
        edge_4: { from: { node: "node_a", port: "out_image" }, to: { node: "node_block", port: "in_in" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3"],
      rows: ["row_1", "row_2", "row_3"],
      cells: {
        col_1: { row_1: "node_a", row_2: "node_b" },
        col_2: { row_1: "node_target", row_2: "node_psf", row_3: "node_lonely" },
        col_3: { row_1: "node_other", row_2: "node_block" },
      },
    },
  };
  assertValid(isWorkflow, workflow, "sample");
  return workflow;
}

test("the Measure PSF steps on the same image: beside the step, and inside a composite fed by it", () => {
  const steps = flatten(sample());
  assert.deepEqual(
    psfMeasurementsOf(steps, "node_target").map((step) => step.id),
    ["node_psf", "node_block/node_inner"],
  );
  // a step with nothing on its image measures nothing, and nor does a step that is not there
  assert.deepEqual(psfMeasurementsOf(steps, "node_lonely"), []);
  assert.deepEqual(psfMeasurementsOf(steps, "node_gone"), []);
});
