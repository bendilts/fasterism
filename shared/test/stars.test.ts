// Whether images still have their stars (execution/stars.ts): what a stack, a star removal and a blend give,
// what passes through other steps, and the warning on a step meant for a starless image.
import assert from "node:assert/strict";
import { test } from "node:test";
import { flatten } from "../src/execution/plan.ts";
import { starrinessOf, starWarnings } from "../src/execution/stars.ts";
import { BLEND, FILES, FLATTEN, PICK, REDUCE_STARS, STACK } from "../src/tool/custom.ts";
import { MTF } from "../src/tool/siril.ts";
import { addStep as addStepOfSpan, connect, type NewStep, type WorkflowEdit } from "../src/workflow/edit.ts";
import { emptyWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

const addStep = (step: NewStep, at: { column: number; row: number }) => addStepOfSpan(step, at, 1);
const made = (...edits: WorkflowEdit[]): ReadonlyWorkflow =>
  edits.reduce<ReadonlyWorkflow>((workflow, edit) => edit(workflow).workflow, emptyWorkflow());

// Files → Stack → Separate stars; its starless through a stretch, its stars apart; a blend of the two; a
// flatten on each kind
const workflow = made(
  addStep(FILES.id, { column: 0, row: 0 }),
  addStep(STACK.id, { column: 1, row: 0 }),
  addStep(REDUCE_STARS.id, { column: 2, row: 0 }),
  addStep(MTF.id, { column: 3, row: 0 }),
  addStep(BLEND.id, { column: 4, row: 0 }),
  addStep(FLATTEN.id, { column: 5, row: 0 }),
  addStep(FLATTEN.id, { column: 5, row: 1 }),
  addStep(PICK.id, { column: 1, row: 1 }),
  connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_frames" }),
  connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }),
  connect({ node: "node_3", port: "out_starless" }, { node: "node_4", port: "in_image" }),
  connect({ node: "node_4", port: "out_image" }, { node: "node_5", port: "in_a" }),
  connect({ node: "node_3", port: "out_stars" }, { node: "node_5", port: "in_b" }),
  connect({ node: "node_4", port: "out_image" }, { node: "node_6", port: "in_image" }),
  connect({ node: "node_5", port: "out_image" }, { node: "node_7", port: "in_image" }),
  connect({ node: "node_1", port: "out_files" }, { node: "node_8", port: "in_files" }),
);

test("a stack has stars, a star removal says which of its images have them, a stretch passes on what arrives, a blend puts them back", () => {
  const of = starrinessOf(flatten(workflow));
  assert.equal(of({ step: "node_1", port: "out_files" }), "unknown");
  assert.equal(of({ step: "node_8", port: "out_image" }), "unknown");
  assert.equal(of({ step: "node_2", port: "out_image" }), "stars");
  assert.equal(of({ step: "node_3", port: "out_starless" }), "starless");
  assert.equal(of({ step: "node_3", port: "out_stars" }), "stars");
  assert.equal(of({ step: "node_4", port: "out_image" }), "starless");
  assert.equal(of({ step: "node_5", port: "out_image" }), "stars");
});

test("a step meant for a starless image is warned of one with its stars, not of a starless one", () => {
  const warnings = starWarnings(flatten(workflow));
  assert.deepEqual(
    warnings.map((warning) => [warning.step, warning.port, warning.sources.map((source) => source.step)]),
    [["node_7", "in_image", ["node_5"]]],
  );
  assert.match(warnings[0]?.message ?? "", /meant for a starless image, and “Blend images” gives one with its stars/);
});
