import assert from "node:assert/strict";
import { test } from "node:test";
import { compressedWarnings } from "../src/execution/compressed.ts";
import { flatten } from "../src/execution/plan.ts";
import { addStep, connect, type NewStep } from "../src/workflow/edit.ts";
import type { InputPortId, NodeId, OutputPortId } from "../src/workflow/ids.ts";
import { emptyWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

/** Files (node_1) → JPEG (node_2) → `tools`, each given the one before (node_3 on). */
function after(...tools: NewStep[]): ReadonlyWorkflow {
  let workflow: ReadonlyWorkflow = emptyWorkflow();
  const all: NewStep[] = ["tool_app_files", "tool_app_pick", "tool_app_jpeg", ...tools];
  all.forEach((tool, column) => (workflow = addStep(tool, { column, row: 0 })(workflow).workflow));
  workflow = connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" })(workflow).workflow;
  workflow = connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" })(workflow).workflow;
  return workflow;
}
const line = (workflow: ReadonlyWorkflow, from: [NodeId, OutputPortId], to: [NodeId, InputPortId]): ReadonlyWorkflow =>
  connect({ node: from[0], port: from[1] }, { node: to[0], port: to[1] })(workflow).workflow;

test("a JPEG into a step that works on its image is a warning; into the write-up it is none", () => {
  const resampled = line(after("tool_siril_resample"), ["node_3", "out_image"], ["node_4", "in_image"]);
  const [warning, ...more] = compressedWarnings(flatten(resampled));
  assert.deepEqual(more, []);
  assert.deepEqual([warning?.step, warning?.port, warning?.sources], ["node_4", "in_image", [{ step: "node_3", port: "out_image" }]]);
  assert.match(warning?.message ?? "", /^“JPEG” gives a JPEG, .* Resample works on what is left\. Do the processing first/);

  const written = line(after("tool_app_writeup"), ["node_3", "out_image"], ["node_4", "in_final"]);
  assert.deepEqual(compressedWarnings(flatten(written)), []);
  // nothing compressed anywhere: nothing to say
  assert.deepEqual(compressedWarnings(flatten(after())), []);
});

test("what only hands the JPEG on hands the warning on", () => {
  let workflow = line(after("tool_app_coalescefile", "tool_app_curves"), ["node_3", "out_image"], ["node_4", "in_1"]);
  workflow = line(workflow, ["node_4", "out_file"], ["node_5", "in_image"]);
  assert.deepEqual(
    compressedWarnings(flatten(workflow)).map((warning) => [warning.step, warning.port]),
    [["node_5", "in_image"]],
  );
});
