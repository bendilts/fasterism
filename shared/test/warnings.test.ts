import assert from "node:assert/strict";
import { test } from "node:test";
import { flatten } from "../src/execution/plan.ts";
import { arrivedOn, attemptWarnings, type AttemptCounts } from "../src/execution/warnings.ts";
import { newStep } from "../src/workflow/graph.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { emptyWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

/** Lights and flats into a Channel block. */
function channel(): ReadonlyWorkflow {
  const block = standardWorkflows().find((workflow) => workflow.id === "standard_channel")?.step;
  assert.ok(block);
  return {
    ...emptyWorkflow(),
    graph: {
      nodes: { node_lights: newStep("tool_app_files"), node_flats: newStep("tool_app_files"), node_channel: block },
      edges: {
        edge_1: { from: { node: "node_lights", port: "out_files" }, to: { node: "node_channel", port: "in_lights" } },
        edge_2: { from: { node: "node_flats", port: "out_files" }, to: { node: "node_channel", port: "in_flats" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2"],
      rows: ["row_1", "row_2"],
      cells: { col_1: { row_1: "node_lights", row_2: "node_flats" }, col_2: { row_1: "node_channel" } },
    },
  };
}

test("a Select by header given files that picks none, and a Calibrate to which no master flat arrives, are warned of", () => {
  const steps = flatten(channel());
  // the flats arrive, and a row of "Other keywords" brought from another night matches none of them
  const attempts: Record<string, AttemptCounts> = {
    node_lights: { status: "completed", counts: { out_files: 40 } },
    node_flats: { status: "completed", counts: { out_files: 30 } },
    "node_channel/node_light_frames": { status: "cached", counts: { out_files: 10 } },
    "node_channel/node_flat_frames": { status: "completed", counts: { out_files: 0 } },
    "node_channel/node_calibrated_flats": { status: "skipped", counts: {} },
    "node_channel/node_master_flat": { status: "skipped" },
    "node_channel/node_master_dark": { status: "cached", counts: { out_image: 1 } },
    "node_channel/node_calibrated": { status: "completed", counts: { out_files: 10 } },
  };
  const of = (id: string): AttemptCounts | undefined => attempts[id];
  assert.deepEqual(attemptWarnings(steps, of), [
    {
      step: "node_channel/node_flat_frames",
      message:
        "“Flats” picks none of the 30 files that arrive, so the steps after it get nothing: check its filter and its “Other keywords” rows",
    },
    { step: "node_channel/node_calibrated", message: "“Calibrated” calibrated without flats: no master flat arrives on “Master flat”" },
  ]);

  // with the master flat there, and the flats picked, nothing to say
  const fine = {
    ...attempts,
    "node_channel/node_flat_frames": { status: "completed", counts: { out_files: 30 } },
    "node_channel/node_master_flat": { status: "cached", counts: { out_image: 1 } },
  } satisfies Record<string, AttemptCounts>;
  assert.deepEqual(
    attemptWarnings(steps, (id) => fine[id as keyof typeof fine]),
    [],
  );
  // a folder that gave nothing: the Select is skipped itself, and says so; nothing arrived to pick from
  const empty = { ...attempts, node_flats: { status: "completed", counts: { out_files: 0 } } } satisfies Record<string, AttemptCounts>;
  assert.deepEqual(
    attemptWarnings(steps, (id) => empty[id as keyof typeof empty]).map(({ step }) => step),
    ["node_channel/node_calibrated"],
  );
  // what is not known is not warned of: a source with no attempt as it is now, or none counted
  const calibrated = steps.get("node_channel/node_calibrated");
  assert.ok(calibrated);
  assert.equal(
    arrivedOn(calibrated, "in_flat", (id) => (id.endsWith("master_flat") ? undefined : of(id))),
    undefined,
  );
  assert.equal(
    arrivedOn(calibrated, "in_flat", (id) => (id.endsWith("master_flat") ? { status: "completed" } : of(id))),
    undefined,
  );
  assert.equal(arrivedOn(calibrated, "in_bias", of), undefined); // (nothing connected)
  // the flats' own Calibrate has no line to its Master flat: calibrating flats without a flat is no news
  assert.equal(
    attemptWarnings(steps, (id) => (id.endsWith("calibrated_flats") ? { status: "completed", counts: { out_files: 30 } } : of(id))).some(
      ({ step }) => step.endsWith("calibrated_flats"),
    ),
    false,
  );
});
