import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultFilters } from "../src/filters.ts";
import { AUTO_CROP, BLEND, COALESCE_FILE, COMPOSITE, FILES, PICK, SELECT } from "../src/tool/custom.ts";
import { besideTheImage, carried, carriedAt } from "../src/workflow/carried.ts";
import {
  addStep as addStepOfSpan,
  connect,
  groupSteps,
  promoteSetting,
  setParam,
  setPromoted,
  type WorkflowEdit,
  type NewStep,
} from "../src/workflow/edit.ts";
import type { NodeId } from "../src/workflow/ids.ts";
import { portsOf } from "../src/workflow/ports.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";
import { MTF } from "../src/tool/siril.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about what the lines carry.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

function changed(start: ReadonlyWorkflow, ...edits: WorkflowEdit[]): ReadonlyWorkflow {
  return edits.reduce<ReadonlyWorkflow>((workflow, edit) => {
    const next = edit(workflow).workflow;
    assert.deepEqual(isWorkflow.getErrors(next), []);
    return next;
  }, start);
}
const made = (...edits: WorkflowEdit[]): ReadonlyWorkflow => changed(emptyWorkflow(), ...edits);
const out = (node: string, port = "out_image") => ({ node: node as NodeId, port: port as "out_image" });
const into = (node: string, port = "in_image") => ({ node: node as NodeId, port: port as "in_image" });
const filters = defaultFilters();

/** Files (1) → Select H (2) → Pick (3) → Stretch (4); Files (1) → Select O (5) → Pick (6) → Stretch (7); both → Blend (8) → Stretch (9). */
function twoChannels(): ReadonlyWorkflow {
  return made(
    addStep(FILES.id, { column: 0, row: 0 }),
    addStep(SELECT.id, { column: 1, row: 0 }),
    addStep(PICK.id, { column: 2, row: 0 }),
    addStep(MTF.id, { column: 3, row: 0 }),
    addStep(SELECT.id, { column: 1, row: 1 }),
    addStep(PICK.id, { column: 2, row: 1 }),
    addStep(MTF.id, { column: 3, row: 1 }),
    addStep(BLEND.id, { column: 4, row: 0 }),
    addStep(MTF.id, { column: 5, row: 0 }),
    setParam("node_2", "filter", "H"),
    setParam("node_5", "filter", "O"),
    connect(out("node_1", "out_files"), into("node_2", "in_files")),
    connect(out("node_2", "out_files"), into("node_3", "in_files")),
    connect(out("node_3"), into("node_4")),
    connect(out("node_1", "out_files"), into("node_5", "in_files")),
    connect(out("node_5", "out_files"), into("node_6", "in_files")),
    connect(out("node_6"), into("node_7")),
    connect(out("node_4"), into("node_8", "in_a")),
    connect(out("node_7"), into("node_8", "in_b")),
    connect(out("node_8"), into("node_9")),
  );
}

test("a filter is carried on from the step that says it, through the steps that work on one image, and ends where channels are combined", () => {
  const names = carried(twoChannels().graph, filters);
  assert.deepEqual(names.output("node_1", "out_files"), []);
  assert.deepEqual(names.output("node_2", "out_files"), ["H"]);
  assert.deepEqual(names.input("node_3", "in_files"), ["H"]);
  assert.deepEqual(names.output("node_4", "out_image"), ["H"]);
  assert.deepEqual(names.output("node_7", "out_image"), ["O"]);
  // what is combined says which channel arrives where, and gives both, in the order of the user's filters
  assert.deepEqual(names.input("node_8", "in_a"), ["H"]);
  assert.deepEqual(names.input("node_8", "in_b"), ["O"]);
  assert.deepEqual(names.output("node_8", "out_image"), ["H", "O"]);
  assert.deepEqual(names.input("node_9", "in_image"), ["H", "O"]);
  assert.deepEqual(carried(twoChannels().graph, [...filters].reverse()).output("node_8", "out_image"), ["O", "H"]);
  // the same filter on two inputs is said once
  const twice = changed(twoChannels(), connect(out("node_4"), into("node_8", "in_c")));
  assert.deepEqual(carried(twice.graph, filters).output("node_8", "out_image"), ["H", "O"]);
  // a filter the user has not is none, and without filters nothing is carried
  assert.deepEqual(
    carried(made(addStep(SELECT.id, { column: 0, row: 0 }), setParam("node_1", "filter", "X")).graph, filters).output(
      "node_1",
      "out_files",
    ),
    [],
  );
  assert.deepEqual(carried(twoChannels().graph, []).output("node_2", "out_files"), []);
});

test("a mask of another filter adds nothing to the image's, and an input with lines of two filters carries both", () => {
  const masked = changed(twoChannels(), connect(out("node_7"), into("node_4", "in_mask")));
  const names = carried(masked.graph, filters);
  assert.deepEqual(names.input("node_4", "in_mask"), ["O"]);
  assert.deepEqual(names.output("node_4", "out_image"), ["H"]);
  const both = changed(twoChannels(), connect(out("node_5", "out_files"), into("node_3", "in_files")));
  assert.deepEqual(carried(both.graph, filters).input("node_3", "in_files"), ["H", "O"]);
  assert.deepEqual(carried(both.graph, filters).output("node_3", "out_image"), ["H", "O"]);
});

test("a composite gives what its inside makes of what arrives, and inside its Input steps carry what arrives outside", () => {
  const grouped = changed(twoChannels(), groupSteps(["node_3", "node_4"] as NodeId[]));
  const [id, composite] = Object.entries(grouped.graph.nodes).find(([, node]) => node.tool === COMPOSITE.id) ?? [];
  assert.ok(id !== undefined && composite !== undefined);
  const { inputs, outputs } = portsOf(composite);
  const names = carried(grouped.graph, filters);
  assert.deepEqual(names.input(id, inputs[0]?.id ?? ""), ["H"]);
  assert.deepEqual(names.output(id, outputs[0]?.id ?? ""), ["H"]);
  assert.deepEqual(names.input("node_8", "in_a"), ["H"]);
  const inside = carriedAt(grouped.graph, [id], filters);
  assert.deepEqual(inside?.output("node_4", "out_image"), ["H"]);
  // by itself, the inside knows of no filter
  assert.deepEqual(composite.tool === COMPOSITE.id && carried(composite.params.graph, filters).output("node_4", "out_image"), []);
  assert.equal(carriedAt(grouped.graph, ["node_9"], filters), undefined);
});

test("a composite with no filter choice is for no one filter: it gives all that arrive", () => {
  const block = standardWorkflows().find((standard) => standard.id === "standard_linear_colour");
  assert.ok(block);
  // Select S, H, O (1 to 3) → Pick (4 to 6) → the red, green and blue of the block (7)
  const channels = ["S", "H", "O"];
  const workflow = made(
    ...channels.map((_, row) => addStep(SELECT.id, { column: 0, row })),
    ...channels.map((_, row) => addStep(PICK.id, { column: 1, row })),
    addStep(block.step, { column: 2, row: 0 }),
    ...channels.map((filter, index) => setParam(`node_${index + 1}` as NodeId, "filter", filter)),
    ...channels.map((_, index) => connect(out(`node_${index + 1}`, "out_files"), into(`node_${index + 4}`, "in_files"))),
  );
  const composite = workflow.graph.nodes["node_7" as NodeId];
  assert.ok(composite);
  const { inputs, outputs } = portsOf(composite);
  const joined = changed(
    workflow,
    ...channels.map((_, index) => connect(out(`node_${index + 4}`), into("node_7", inputs[index]?.id ?? ""))),
  );
  const names = carried(joined.graph, filters);
  assert.deepEqual(names.input("node_7", inputs[0]?.id ?? ""), ["S"]);
  assert.deepEqual(names.output("node_7", outputs[0]?.id ?? ""), ["S", "H", "O"]);
  // and inside, each channel carries its own up to where they are combined
  const inside = carriedAt(joined.graph, ["node_7"], filters);
  assert.deepEqual(inside?.input("node_combined", "in_r"), ["S"]);
  assert.deepEqual(inside?.input("node_combined", "in_b"), ["O"]);
  assert.deepEqual(inside?.output("node_denoised", "out_image"), ["S", "H", "O"]);
});

test("a composite with one filter choice is for that filter, whatever arrives; with one for each channel it is looked into", () => {
  // the Channel block says its filter: what it gives was taken through it
  const channel = standardWorkflows().find((standard) => standard.id === "standard_channel");
  assert.ok(channel);
  const placed = made(addStep(channel.step, { column: 0, row: 0 }));
  const block = placed.graph.nodes["node_1" as NodeId];
  assert.ok(block);
  const stacked = portsOf(block).outputs[0]?.id ?? "";
  assert.deepEqual(carried(placed.graph, filters).output("node_1", stacked), ["L"]);
  assert.deepEqual(carried(changed(placed, setPromoted("node_1", 0, "O", filters)).graph, filters).output("node_1", stacked), ["O"]);
  assert.deepEqual(carried(placed.graph, []).output("node_1", stacked), []);

  // the two channels and their blend as one composite: with the filter of one of them shown it is for that one,
  // and with the filter of each shown for neither, so what it gives is what its inside makes
  const grouped = changed(twoChannels(), groupSteps(["node_2", "node_3", "node_4", "node_5", "node_6", "node_7", "node_8"] as NodeId[]));
  const [id, composite] = Object.entries(grouped.graph.nodes).find(([, node]) => node.tool === COMPOSITE.id) ?? [];
  assert.ok(id !== undefined && composite !== undefined);
  const result = portsOf(composite).outputs[0]?.id ?? "";
  assert.deepEqual(carried(grouped.graph, filters).output(id, result), ["H", "O"]);
  const one = changed(grouped, promoteSetting(id as NodeId, { node: "node_2", field: "filter" }, "First filter"));
  assert.deepEqual(carried(one.graph, filters).output(id, result), ["H"]);
  const each = changed(one, promoteSetting(id as NodeId, { node: "node_5", field: "filter" }, "Second filter"));
  assert.deepEqual(carried(each.graph, filters).output(id, result), ["H", "O"]);
});

test("the channels a crop is made to fit and the mask of a stretch add nothing, and a Coalesce combines nothing", () => {
  // Auto crop (10) of H to fit O; Stretch (4) of H under a mask from O; Coalesce (11) of H or O, then of H or H
  const workflow = changed(
    twoChannels(),
    addStep(AUTO_CROP.id, { column: 4, row: 2 }),
    addStep(COALESCE_FILE.id, { column: 4, row: 3 }),
    connect(out("node_4"), into("node_10")),
    connect(out("node_7"), into("node_10", "in_others")),
    connect(out("node_7"), into("node_4", "in_mask")),
    connect(out("node_4"), into("node_11", "in_1")),
    connect(out("node_7"), into("node_11", "in_2")),
  );
  const names = carried(workflow.graph, filters);
  assert.deepEqual(names.input("node_10", "in_others"), ["O"]);
  assert.deepEqual(names.output("node_10", "out_image"), ["H"]);
  assert.deepEqual(names.output("node_4", "out_image"), ["H"]);
  assert.deepEqual(names.output("node_11", "out_file"), []);
  const same = changed(
    workflow,
    addStep(COALESCE_FILE.id, { column: 4, row: 4 }),
    connect(out("node_4"), into("node_12", "in_1")),
    connect(out("node_3"), into("node_12", "in_2")),
  );
  assert.deepEqual(carried(same.graph, filters).output("node_12", "out_file"), ["H"]);
});

test("an input beside the image is told from one the result is made of", () => {
  assert.ok(besideTheImage("tool_siril_ght", "in_mask"));
  assert.ok(besideTheImage("tool_app_register", "in_reference"));
  assert.ok(besideTheImage("tool_app_skymatch", "in_reference"));
  assert.ok(besideTheImage("tool_siril_linear_match", "in_reference"));
  assert.ok(besideTheImage("tool_siril_rl", "in_psf"));
  assert.ok(besideTheImage("tool_app_autocrop", "in_others"));
  assert.ok(!besideTheImage("tool_siril_ght", "in_image"));
  // (of one tool only: the frames a library is matched to)
  assert.ok(besideTheImage("tool_app_matchcalibration", "in_frames"));
  assert.ok(!besideTheImage("tool_app_stack", "in_frames"));
  assert.ok(!besideTheImage("tool_app_calibrate", "in_frames"));
  // what a result is made of: the channels of a combination, the images of a blend, a formula's I2 … I10
  for (const port of ["in_r", "in_g", "in_b"]) assert.ok(!besideTheImage("tool_siril_rgbcomp", port), port);
  for (const port of ["in_l", "in_rgb"]) assert.ok(!besideTheImage("tool_siril_lrgb", port), port);
  for (const port of ["in_i2", "in_i3", "in_i10"]) assert.ok(!besideTheImage("tool_siril_pm", port), port);
  assert.ok(!besideTheImage("tool_app_blend", "in_h"));
});

// FAILS: shared/src/workflow/carried.ts ASIDE still lists the masters by the old port names (in_masterBias,
// in_masterDark, in_masterFlat); the Calibrate tool's are in_bias, in_dark and in_flat (tool/custom.ts), which
// are not in it. So a calibration master counts as an image the result is made of, against what the file's own
// comment says ("Inputs that are beside the image ... a calibration master ... do not count").
test("a calibration master is beside the frames: calibrated frames carry the filter of the frames alone", () => {
  for (const port of ["in_bias", "in_dark", "in_flat"]) assert.ok(besideTheImage("tool_app_calibrate", port), port);
  // lights of H calibrated with a master made of frames of O: the result is of H
  const workflow = changed(
    twoChannels(),
    addStep("tool_app_calibrate", { column: 4, row: 2 }),
    connect(out("node_2", "out_files"), into("node_10", "in_frames")),
    connect(out("node_7"), into("node_10", "in_flat")),
  );
  assert.deepEqual(carried(workflow.graph, filters).output("node_10", "out_files"), ["H"]);
});
