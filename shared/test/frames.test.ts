import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addFrame,
  addStep,
  connect,
  frameAround,
  groupSteps,
  insertStepInNewRow,
  insertStepInRow,
  moveFrame,
  moveFrames,
  moveSteps,
  pasteSteps,
  removeFrame,
  removeItems,
  resizeFrame,
  resizeStep,
  setFrame,
  setParam,
  ungroupStep,
  EditError,
  type WorkflowEdit,
} from "../src/workflow/edit.ts";
import { defaultFilters } from "../src/filters.ts";
import { copySteps, isCopiedSteps } from "../src/workflow/clipboard.ts";
import type { FrameId, NodeId } from "../src/workflow/ids.ts";
import { frameBoxes, framedSteps, placed, type FrameBox } from "../src/workflow/layout.ts";
import { rebase } from "../src/workflow/rebase.ts";
import { tidyLayout } from "../src/workflow/tidy.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

const FILES = "tool_app_files";

function run(start: ReadonlyWorkflow, ...edits: WorkflowEdit[]): ReadonlyWorkflow {
  let workflow = start;
  for (const edit of edits) {
    workflow = edit(workflow).workflow;
    assert.deepEqual(isWorkflow.getErrors(workflow), []);
  }
  return workflow;
}

/** The canvas as text: a row per line, each cell the number of its step, in brackets of the frame it is in. */
function picture(workflow: ReadonlyWorkflow): string[] {
  const { layout } = workflow;
  const frames = frameBoxes(layout);
  const at = new Map(placed(layout).map((step) => [`${step.column}:${step.row}`, step.id.replace("node_", "")]));
  return layout.rows.map((_, row) =>
    layout.columns
      .map((_, column) => {
        const frame = [...frames].find(([, box]) => column >= box.left && column <= box.right && row >= box.top && row <= box.bottom);
        const cell = at.get(`${column}:${row}`) ?? ".";
        return frame ? `[${cell}]` : ` ${cell} `;
      })
      .join(""),
  );
}

const box = (left: number, top: number, right: number, bottom: number): FrameBox => ({ left, right, top, bottom });

/** Three steps in a row, the first two in a frame. */
function framedRow(): ReadonlyWorkflow {
  return run(
    emptyWorkflow(),
    addStep(FILES, { column: 0, row: 0 }, 1),
    addStep(FILES, { column: 1, row: 0 }, 1),
    addStep(FILES, { column: 2, row: 0 }, 1),
    addFrame(box(0, 0, 1, 0), { title: "Sulphur", colour: "red" }),
  );
}

test("a frame is a rectangle of cells, and the steps in them are in it", () => {
  const workflow = framedRow();
  assert.deepEqual(workflow.layout.frames, {
    frame_1: { title: "Sulphur", colour: "red", columns: { first: "col_1", last: "col_2" }, rows: { first: "row_1", last: "row_1" } },
  });
  assert.deepEqual(
    [...framedSteps(workflow.layout)],
    [
      ["node_1", "frame_1"],
      ["node_2", "frame_1"],
    ],
  );
  assert.deepEqual(frameAround(workflow.layout, ["node_2", "node_3"]), box(1, 0, 2, 0));
});

test("a frame may reach past the last column and row, which are kept for it", () => {
  const workflow = run(framedRow(), resizeFrame("frame_1", box(0, 0, 4, 2)));
  assert.equal(workflow.layout.columns.length, 5);
  assert.equal(workflow.layout.rows.length, 3);
  const without = run(workflow, removeItems({ nodes: ["node_1", "node_2", "node_3"], edges: [] }));
  assert.deepEqual(picture(without), ["[.][.][.][.][.]", "[.][.][.][.][.]", "[.][.][.][.][.]"]);
  assert.deepEqual(picture(run(without, removeFrame("frame_1"))), []);
});

test("frames share no cell and cut no step in two", () => {
  const workflow = run(framedRow(), addStep(FILES, { column: 0, row: 1 }, 2));
  assert.throws(() => addFrame(box(1, 0, 2, 0))(workflow), EditError);
  assert.throws(() => addFrame(box(0, 1, 0, 1))(workflow), /cut a step in two/);
  assert.throws(() => resizeFrame("frame_1", box(0, 0, 1, 1))(workflow), /cut a step in two/);
  run(workflow, resizeFrame("frame_1", box(0, 0, 1, 2)), addFrame(box(2, 0, 2, 0)));
});

test("a new frame gets a colour the others have not, and a title and colour can be changed", () => {
  const workflow = run(framedRow(), addFrame(box(2, 0, 2, 0)), setFrame("frame_2", { title: " Oxygen " }));
  assert.equal(workflow.layout.frames?.frame_2?.colour, "orange");
  assert.equal(workflow.layout.frames?.frame_2?.title, "Oxygen");
  assert.equal(setFrame("frame_2", { title: "Oxygen" })(workflow).workflow, workflow);
  assert.equal(setFrame("frame_2", { colour: "teal" })(workflow).label, "Recolour frame “Oxygen”");
});

test("a step added in a row of a frame moves the steps of the frame, which grows when it is full", () => {
  const workflow = run(framedRow(), insertStepInRow(FILES, { column: 0, row: 0 }, 1));
  // the frame grew by a column, and the step outside made way for the frame
  assert.deepEqual(picture(workflow), ["[4][1][2] 3 "]);
  const roomy = run(framedRow(), resizeFrame("frame_1", box(0, 0, 1, 1)), addStep(FILES, { column: 2, row: 1 }, 1));
  // (what was beside the frame in its other rows makes way for the frame too)
  assert.deepEqual(picture(run(roomy, insertStepInRow(FILES, { column: 1, row: 0 }, 1))), ["[1][5][2] 3 ", "[.][.][.] 4 "]);
});

test("at a frame's edge, a step goes inside or outside as it is told", () => {
  // right of the last column: outside by where it is, inside when told
  assert.deepEqual(picture(run(framedRow(), insertStepInRow(FILES, { column: 2, row: 0 }, 1))), ["[1][2] 4  3 "]);
  assert.deepEqual(picture(run(framedRow(), insertStepInRow(FILES, { column: 2, row: 0 }, 1, "frame_1"))), ["[1][2][4] 3 "]);
  // on its first column: inside by where it is, outside when told (the frame makes way as a whole)
  assert.deepEqual(picture(run(framedRow(), insertStepInRow(FILES, { column: 0, row: 0 }, 1, null))), [" 4 [1][2] 3 "]);
  // new rows above and below: outside, unless told
  assert.deepEqual(picture(run(framedRow(), insertStepInNewRow(FILES, { column: 0, row: 0 }, 1))), [" 4  .  . ", "[1][2] 3 "]);
  assert.deepEqual(picture(run(framedRow(), insertStepInNewRow(FILES, { column: 0, row: 0 }, 1, "frame_1"))), ["[4][.] . ", "[1][2] 3 "]);
  assert.deepEqual(picture(run(framedRow(), insertStepInNewRow(FILES, { column: 1, row: 1 }, 1, "frame_1"))), ["[1][2] 3 ", "[.][4] . "]);
  assert.deepEqual(picture(run(framedRow(), insertStepInNewRow(FILES, { column: 1, row: 1 }, 1))), ["[1][2] 3 ", " .  4  . "]);
});

test("a step that grows past its frame's last row takes the frame with it; one above a frame moves the frame down", () => {
  assert.deepEqual(picture(run(framedRow(), resizeStep("node_1", 2))), ["[1][2] 3 ", "[.][.] . "]);
  const above = run(
    emptyWorkflow(),
    addStep(FILES, { column: 0, row: 0 }, 1),
    addStep(FILES, { column: 0, row: 1 }, 1),
    addFrame(box(0, 1, 0, 1)),
  );
  assert.deepEqual(picture(run(above, resizeStep("node_1", 3))), [" 1 ", " . ", " . ", "[2]"]);
  // a new step that is tall is given the room the same way
  assert.deepEqual(picture(run(framedRow(), resizeFrame("frame_1", box(0, 0, 2, 0)), addStep(FILES, { column: 3, row: 0 }, 2))), [
    "[1][2][3] 4 ",
    " .  .  .  . ",
  ]);
});

test("a step is in the frame it is dropped in, and out of the one it is dragged from", () => {
  const out = run(framedRow(), moveSteps(["node_2"], "node_2", { kind: "cell", column: 4, row: 0 }));
  assert.deepEqual(picture(out), ["[1][.] 3  .  2 "]);
  const into = run(framedRow(), moveSteps(["node_3"], "node_3", { kind: "cell", column: 1, row: 0 }));
  assert.deepEqual(picture(into), ["[1][3][2]"]);
  // dropped on the cell after the frame: outside, or in it when told
  const after = run(out, moveSteps(["node_2"], "node_2", { kind: "cell", column: 2, row: 0, inside: "frame_1" }));
  assert.deepEqual(picture(after), ["[1][.][2] 3 "]);
});

test("rows a move leaves empty go out of a frame too, but never its last", () => {
  const two = run(
    framedRow(),
    resizeFrame("frame_1", box(0, 0, 1, 1)),
    moveSteps(["node_2"], "node_2", { kind: "cell", column: 1, row: 1 }),
  );
  assert.deepEqual(picture(two), ["[1][.] 3 ", "[.][2] . "]);
  const moved = run(two, moveSteps(["node_2"], "node_2", { kind: "rows", column: 3, row: 0 }));
  assert.deepEqual(picture(moved), [" .  .  .  2 ", "[1][.] 3  . "]);
  // (an empty frame: one with steps that are all moved goes with them)
  const emptied = run(
    moved,
    removeItems({ nodes: ["node_1"], edges: [] }),
    moveSteps(["node_3"], "node_3", { kind: "rows", column: 2, row: 0 }),
  );
  assert.deepEqual(picture(emptied), [" .  .  3  . ", " .  .  .  2 ", "[.][.] .  . "]);
  const carried = run(moved, moveSteps(["node_1", "node_3"], "node_1", { kind: "rows", column: 0, row: 0 }));
  assert.deepEqual(picture(carried), ["[1][.] 3  . ", " .  .  .  2 "]);
});

test("a frame is moved with what is in it, and what it lands on makes way", () => {
  const workflow = run(framedRow(), addStep(FILES, { column: 3, row: 0 }, 1), addFrame(box(3, 0, 3, 0)));
  assert.deepEqual(picture(workflow), ["[1][2] 3 [4]"]);
  assert.deepEqual(picture(run(workflow, moveFrame("frame_1", { column: 1, row: 0 }))), [" . [1][2] 3 [4]"]);
  assert.deepEqual(picture(run(workflow, moveFrame("frame_2", { column: 0, row: 0 }))), ["[4][1][2] 3 "]);
  assert.deepEqual(picture(run(workflow, moveFrame("frame_1", { column: 0, row: 2 }))), [" .  .  3 [4]", " .  .  .  . ", "[1][2] .  . "]);
});

test("frames moved together keep their places beside each other, and stay on the grid", () => {
  const workflow = run(framedRow(), addStep(FILES, { column: 3, row: 0 }, 1), addFrame(box(3, 0, 3, 0)));
  assert.deepEqual(picture(workflow), ["[1][2] 3 [4]"]);
  const both: FrameId[] = ["frame_1", "frame_2"];
  // the step between them is in neither: it makes way where one of them lands on it
  assert.deepEqual(picture(run(workflow, moveFrames(both, "frame_1", { column: 1, row: 0 }))), [" . [1][2] 3 [4]"]);
  assert.deepEqual(picture(run(workflow, moveFrames(both, "frame_2", { column: 3, row: 1 }))), [" .  .  3  . ", "[1][2] . [4]"]);
  // the one that is dragged goes no further than the others can
  assert.deepEqual(picture(run(workflow, moveFrames(both, "frame_2", { column: 0, row: 0 }))), picture(workflow));
  assert.equal(moveFrames(both, "frame_1", { column: 0, row: 1 })(workflow).label, "Move 2 frames");
});

test("steps and frames that are selected together are moved together, whichever of them is dragged", () => {
  const workflow = run(
    framedRow(),
    addStep(FILES, { column: 3, row: 0 }, 1),
    addFrame(box(3, 0, 3, 0)),
    addFrame(box(0, 2, 1, 2), { title: "Empty" }),
  );
  assert.deepEqual(picture(workflow), ["[1][2] 3 [4]", " .  .  .  . ", "[.][.] .  . "]);
  // by a step: the frames named go too, the empty one as well, and node_4 stays
  const byStep = run(workflow, moveSteps(["node_3"], "node_3", { kind: "cell", column: 2, row: 1 }, ["frame_1", "frame_3"]));
  assert.deepEqual(picture(byStep), [" .  .  . [4]", "[1][2] 3  . ", " .  .  .  . ", "[.][.] .  . "]);
  // by a frame's title: the same, with the step that is in none
  const byFrame = run(workflow, moveFrames(["frame_1", "frame_3"], "frame_1", { column: 0, row: 1 }, ["node_3"]));
  assert.deepEqual(picture(byFrame), picture(byStep));
  assert.equal(moveFrames(["frame_1"], "frame_1", { column: 0, row: 1 }, ["node_3"])(workflow).label, "Move 2 things");
  // a step that goes with frames lands in the frame its cell is in
  const into = run(workflow, moveFrames(["frame_3"], "frame_3", { column: 0, row: 3 }, ["node_3"]));
  assert.deepEqual(picture(into), ["[1][2] . [4]", " .  .  3  . ", " .  .  .  . ", "[.][.] .  . "]);
});

test("copying takes the frames along, and pasting puts them down as new ones", () => {
  const workflow = run(framedRow(), resizeFrame("frame_1", box(0, 0, 1, 1)));
  // the frame alone: everything in it, and its empty cells
  const copied = copySteps(workflow, [], ["frame_1"]);
  assert.ok(copied);
  assert.deepEqual(isCopiedSteps.getErrors(copied), []);
  const pasted = run(workflow, pasteSteps(copied, { at: { column: 3, row: 0 }, inside: false }));
  assert.deepEqual(picture(pasted), ["[1][2] 3 [4][5]", "[.][.] . [.][.]"]);
  assert.deepEqual(
    Object.values(pasted.layout.frames ?? {}).map((frame) => frame.title),
    ["Sulphur", "Sulphur"],
  );
  // every step of it: the frame too; one of them: none
  assert.deepEqual(Object.keys(copySteps(workflow, ["node_1", "node_2"])?.layout.frames ?? {}), ["frame_1"]);
  assert.equal(copySteps(workflow, ["node_1"])?.layout.frames, undefined);
  // where it is not all free, into rows of their own just below (here between two rows of the frame, which grows)
  const under = run(workflow, pasteSteps(copied, { at: { column: 2, row: 0 }, inside: false }));
  assert.deepEqual(picture(under), ["[1][2] 3  . ", "[.][.][4][5]", "[.][.][.][.]", "[.][.] .  . "]);
  // a frame with nothing in it
  const empty = run(workflow, addFrame(box(3, 0, 3, 0), { title: "Empty" }));
  const hollow = copySteps(empty, [], ["frame_2"]);
  assert.ok(hollow);
  assert.deepEqual(picture(run(empty, pasteSteps(hollow, { at: { column: 4, row: 1 }, inside: false }))), [
    "[1][2] 3 [.] . ",
    "[.][.] .  . [.]",
  ]);
});

test("moving every step of a frame moves the frame, as it is, and what it lands on makes way", () => {
  const workflow = run(
    framedRow(),
    resizeFrame("frame_1", box(0, 0, 2, 1)),
    addStep(FILES, { column: 4, row: 0 }, 1),
    addFrame(box(4, 0, 4, 0)),
  );
  assert.deepEqual(picture(workflow), ["[1][2][3] . [4]", "[.][.][.] .  . "]);
  // one of them alone leaves the frame; all of them take it along, by as far as the dragged one goes
  const all: NodeId[] = ["node_1", "node_2", "node_3"];
  assert.deepEqual(picture(run(workflow, moveSteps(["node_3"], "node_3", { kind: "cell", column: 3, row: 0 }))), [
    "[1][2][.] 3 [4]",
    "[.][.][.] .  . ",
  ]);
  assert.deepEqual(picture(run(workflow, moveSteps(all, "node_2", { kind: "cell", column: 2, row: 0 }))), [
    " . [1][2][3][4]",
    " . [.][.][.] . ",
  ]);
  assert.deepEqual(picture(run(workflow, moveSteps(all, "node_1", { kind: "cell", column: 0, row: 2 }))), [
    " .  .  .  . [4]",
    " .  .  .  .  . ",
    "[1][2][3] .  . ",
    "[.][.][.] .  . ",
  ]);
  // onto another frame: that one makes way as a whole
  assert.deepEqual(picture(run(workflow, moveSteps(all, "node_1", { kind: "cell", column: 2, row: 0 }))), [
    " .  . [1][2][3][4]",
    " .  . [.][.][.] . ",
  ]);
  // a step in no frame that is moved with them stays as far from them as it was
  const beside = run(workflow, addStep(FILES, { column: 3, row: 1 }, 1));
  assert.deepEqual(picture(run(beside, moveSteps([...all, "node_5"], "node_1", { kind: "cell", column: 1, row: 0 }))), [
    " . [1][2][3][4]",
    " . [.][.][.] 5 ",
  ]);
  // never off the grid: the frame's own first cell is as far as it goes
  const inner = run(workflow, moveSteps(["node_1"], "node_1", { kind: "cell", column: 1, row: 1 }));
  assert.deepEqual(picture(run(inner, moveSteps(all, "node_1", { kind: "cell", column: 0, row: 0 }))), picture(inner));
  // into new rows: as many as the frame has
  assert.deepEqual(picture(run(beside, moveSteps(all, "node_1", { kind: "rows", column: 1, row: 2 }))), [
    " .  .  .  . [4]",
    " .  .  .  5  . ",
    " . [1][2][3] . ",
    " . [.][.][.] . ",
  ]);
  // and the frame of the selection is carried with a frame it is dropped beside, not put into it
  const told = run(workflow, moveSteps(["node_4"], "node_4", { kind: "cell", column: 3, row: 0, inside: "frame_1" }));
  assert.deepEqual(picture(told), ["[1][2][3][4]", "[.][.][.] . "]);
  assert.deepEqual(framedSteps(told.layout).get("node_4"), "frame_2");
});

test("grouping leaves the frame, and expanding in a frame grows it", () => {
  const grouped = run(framedRow(), groupSteps(["node_1", "node_2"]));
  const composite = placed(grouped.layout).find((step) => step.column === 0)?.id;
  assert.ok(composite);
  assert.equal(framedSteps(grouped.layout).get(composite), "frame_1");
  const narrow = run(grouped, resizeFrame("frame_1", box(0, 0, 0, 0)));
  const expanded = run(narrow, ungroupStep(composite));
  assert.deepEqual(picture(expanded), ["[1][2] 3 "]);
});

test("rebasing keeps the frames of both, mine under another id where both added one, and leaves out one of mine that no longer fits", () => {
  const base = run(framedRow(), addStep(FILES, { column: 0, row: 1 }, 1), addStep(FILES, { column: 2, row: 1 }, 1));
  const theirs = run(base, addFrame(box(2, 0, 2, 0), { title: "Theirs" }), insertStepInNewRow(FILES, { column: 0, row: 1 }, 1));
  const mine = run(base, addFrame(box(0, 1, 0, 1), { title: "Mine" }), setFrame("frame_1", { colour: "green" }));
  const merged = rebase(base, mine, theirs);
  assert.deepEqual(isWorkflow.getErrors(merged), []);
  const titles = Object.fromEntries(
    Object.entries(merged.layout.frames ?? {}).map(([id, frame]) => [id, `${frame.title} ${frame.colour}`]),
  );
  assert.deepEqual(titles, { frame_1: "Sulphur green", frame_2: "Theirs orange", frame_3: "Mine orange" });
  // mine is around the step it was around, under the row they put in
  assert.deepEqual(
    [...framedSteps(merged.layout)].filter(([, frame]) => frame === "frame_3"),
    [["node_4", "frame_3"]],
  );

  const clash = run(base, addFrame(box(2, 0, 2, 1), { title: "Mine" }));
  const kept = rebase(base, clash, theirs);
  assert.deepEqual(isWorkflow.getErrors(kept), []);
  assert.deepEqual(
    Object.values(kept.layout.frames ?? {}).map((frame) => frame.title),
    ["Sulphur", "Theirs"],
  );
  // and a frame either removed is gone
  assert.deepEqual(Object.keys(rebase(base, run(base, removeFrame("frame_1")), theirs).layout.frames ?? {}), ["frame_2"]);
});

// What comes next is by chance, the same chance every time.
function chance(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

test("whatever is done to steps, the frames stay frames and keep what was in them", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const random = chance(seed);
    const pick = (count: number): number => Math.floor(random() * count);
    let workflow: ReadonlyWorkflow = emptyWorkflow();
    for (let n = 0; n < 4 + pick(8); n++) {
      try {
        workflow = run(workflow, addStep(FILES, { column: pick(5), row: pick(6) }, 1 + pick(3)));
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    }
    for (let n = 0; n < 3; n++) {
      const [left, top] = [pick(5), pick(6)];
      try {
        workflow = run(workflow, addFrame(box(left, top, left + pick(3), top + pick(3))));
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    }
    for (let step = 0; step < 12; step++) {
      const ids = placed(workflow.layout).map((placedStep) => placedStep.id);
      const frames = Object.keys(workflow.layout.frames ?? {}) as FrameId[];
      const some = (): NodeId => ids[pick(ids.length)] ?? "node_1";
      const frame = (): FrameId | null | undefined => [undefined, null, ...frames][pick(frames.length + 2)];
      const at = { column: pick(6), row: pick(7) };
      const moved = new Set<NodeId>();
      let edit: WorkflowEdit;
      switch (pick(9)) {
        case 0:
          edit = addStep(FILES, at, 1 + pick(3));
          break;
        case 1:
          edit = insertStepInRow(FILES, at, 1 + pick(3), frame());
          break;
        case 2:
          edit = insertStepInNewRow(FILES, at, 1 + pick(3), frame());
          break;
        case 3:
          edit = resizeStep(some(), 1 + pick(4));
          break;
        case 4:
        case 5: {
          moved.add(some()).add(some());
          const anchor = [...moved][0] ?? "node_1";
          edit = moveSteps(moved, anchor, {
            kind: pick(2) === 0 ? "cell" : "rows",
            ...at,
            ...(pick(2) === 0 ? {} : { inside: frame() ?? null }),
          });
          break;
        }
        case 6:
          edit = frames.length > 0 ? moveFrame(frames[pick(frames.length)] ?? "frame_1", at) : addStep(FILES, at, 1);
          break;
        case 7:
          edit = removeItems({ nodes: [some()], edges: [] });
          break;
        default:
          edit = pick(2) === 0 && ids.length > 1 ? groupSteps([some(), some()]) : addStep(FILES, at, 1);
      }
      const before = framedSteps(workflow.layout);
      let after: ReadonlyWorkflow;
      try {
        after = edit(workflow).workflow;
      } catch (error) {
        if (error instanceof EditError) continue;
        throw error;
      }
      const context = `seed ${seed}, step ${step}:\n${picture(workflow).join("\n")}\n->\n${picture(after).join("\n")}`;
      assert.deepEqual(isWorkflow.getErrors(after), [], context);
      assert.deepEqual(Object.keys(after.layout.frames ?? {}), frames, context);
      // a step that was not moved is in the frame it was in (or in none, as before)
      const now = framedSteps(after.layout);
      for (const { id } of placed(workflow.layout)) {
        if (moved.has(id) || !Object.hasOwn(after.graph.nodes, id)) continue;
        assert.equal(now.get(id), before.get(id), `${id}: ${context}`);
      }
      workflow = after;
    }
  }
});

const files = (node: NodeId) => ({ node, port: "out_files" }) as const;
const image = (node: NodeId) => ({ node, port: "out_image" }) as const;
const intoPick = (node: NodeId) => ({ node, port: "in_files" }) as const;
const intoJpeg = (node: NodeId) => ({ node, port: "in_image" }) as const;

test("cleaning up keeps what is in a frame in it, and the frame is the rectangle around it", () => {
  // two chains Files -> Pick -> JPEG; the Files and Pick of the first in one frame, of the second in another
  const messy = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 3, row: 0 }, 1), // 1
    addStep("tool_app_pick", { column: 3, row: 1 }, 1), // 2
    addStep("tool_app_jpeg", { column: 0, row: 4 }, 1), // 3
    addStep("tool_app_files", { column: 0, row: 2 }, 1), // 4
    addStep("tool_app_pick", { column: 1, row: 2 }, 1), // 5
    addStep("tool_app_jpeg", { column: 0, row: 5 }, 1), // 6
    addStep("tool_app_jpeg", { column: 2, row: 2 }, 1), // 7, joined to nothing, in the second frame
    connect(files("node_1"), intoPick("node_2")),
    connect(image("node_2"), intoJpeg("node_3")),
    connect(files("node_4"), intoPick("node_5")),
    connect(image("node_5"), intoJpeg("node_6")),
    addFrame(box(3, 0, 3, 1), { title: "First" }),
    addFrame(box(0, 2, 2, 2), { title: "Second" }),
    addFrame(box(4, 4, 5, 5), { title: "Empty" }),
  );
  const tidy = run(messy, tidyLayout());
  assert.deepEqual(picture(tidy), ["[1][2] 3 ", "[4][5] 6 ", "[7][.] . ", "[.][.] . ", "[.][.] . "]);
  assert.deepEqual(
    [...frameBoxes(tidy.layout)],
    [
      ["frame_1", box(0, 0, 1, 0)],
      ["frame_2", box(0, 1, 1, 2)],
      ["frame_3", box(0, 3, 1, 4)],
    ],
  );
  assert.equal(tidyLayout()(tidy).workflow, tidy);
});

test("whatever the lines and the frames, cleaning up leaves frames with what was in them and no line back to the left", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const random = chance(seed);
    const pick = (count: number): number => Math.floor(random() * count);
    let workflow: ReadonlyWorkflow = emptyWorkflow();
    const tools = ["tool_app_files", "tool_app_pick", "tool_app_jpeg"] as const;
    for (let n = 0; n < 5 + pick(10); n++) {
      try {
        workflow = run(workflow, addStep(tools[pick(3)] ?? FILES, { column: pick(5), row: pick(7) }, 1 + pick(2)));
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    }
    const ids = placed(workflow.layout).map((step) => step.id);
    for (let n = 0; n < 12; n++) {
      const [from, to] = [ids[pick(ids.length)] ?? "node_1", ids[pick(ids.length)] ?? "node_1"];
      for (const edit of [connect(files(from), intoPick(to)), connect(image(from), intoJpeg(to))]) {
        try {
          workflow = run(workflow, edit);
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
        }
      }
    }
    for (let n = 0; n < 4; n++) {
      const [left, top] = [pick(5), pick(7)];
      try {
        workflow = run(workflow, addFrame(box(left, top, left + pick(3), top + pick(3))));
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    }
    const tidy = tidyLayout()(workflow).workflow;
    const context = `seed ${seed}:\n${picture(workflow).join("\n")}\n->\n${picture(tidy).join("\n")}`;
    assert.deepEqual(isWorkflow.getErrors(tidy), [], context);
    assert.deepEqual([...framedSteps(tidy.layout)].sort(), [...framedSteps(workflow.layout)].sort(), context);
    const column = new Map(placed(tidy.layout).map((step) => [step.id, step.column]));
    for (const edge of Object.values(tidy.graph.edges)) {
      assert.ok((column.get(edge.from.node) ?? 0) < (column.get(edge.to.node) ?? 0), `a line runs back: ${context}`);
    }
    assert.equal(tidyLayout()(tidy).workflow, tidy, `cleaning up twice: ${context}`);
  }
});

test("cleaning up puts the frames that are each for one filter under each other, in the order of the filters", () => {
  // Files (1) → Select H (2) → Pick (3) → Stretch (4) → Blend (9); Select H (2) → Select O (5) → Pick (6) → Stretch (7)
  // → Stretch (8) → Blend (9): the oxygen is read from what the hydrogen is, so it is a column further on all along.
  // The frames: the channels (1, 2, 5), the hydrogen (3, 4), the oxygen's frames (6) and the oxygen (7, 8).
  const select = (node: NodeId) => ({ node, port: "in_files" }) as const;
  const stretch = (node: NodeId) => ({ node, port: "in_image" }) as const;
  const workflow = run(
    emptyWorkflow(),
    addStep("tool_app_files", { column: 0, row: 0 }, 1), // 1
    addStep("tool_app_select", { column: 1, row: 0 }, 1), // 2
    addStep("tool_app_pick", { column: 3, row: 0 }, 1), // 3
    addStep("tool_siril_mtf", { column: 4, row: 0 }, 1), // 4
    addStep("tool_app_select", { column: 2, row: 0 }, 1), // 5
    addStep("tool_app_pick", { column: 5, row: 0 }, 1), // 6
    addStep("tool_siril_mtf", { column: 6, row: 0 }, 1), // 7
    addStep("tool_siril_mtf", { column: 7, row: 0 }, 1), // 8
    addStep("tool_app_blend", { column: 8, row: 0 }, 1), // 9
    setParam("node_2", "filter", "H"),
    setParam("node_5", "filter", "O"),
    connect(files("node_1"), select("node_2")),
    connect(files("node_2"), intoPick("node_3")),
    connect(image("node_3"), stretch("node_4")),
    connect(image("node_4"), { node: "node_9", port: "in_a" }),
    connect(files("node_2"), select("node_5")),
    connect(files("node_5"), intoPick("node_6")),
    connect(image("node_6"), stretch("node_7")),
    connect(image("node_7"), stretch("node_8")),
    connect(image("node_8"), { node: "node_9", port: "in_b" }),
    addFrame(box(0, 0, 2, 0), { title: "Channels" }),
    addFrame(box(3, 0, 4, 0), { title: "Hydrogen" }),
    addFrame(box(5, 0, 5, 0), { title: "Oxygen frames" }),
    addFrame(box(6, 0, 7, 0), { title: "Oxygen" }),
  );
  const filters = defaultFilters();
  const under = run(workflow, tidyLayout(filters));
  assert.deepEqual(picture(under), [" .  . [3][4] .  .  9 ", "[1][2][5][6][7][8] . "]);
  assert.equal(tidyLayout(filters)(under).workflow, under);
  // and with the oxygen before the hydrogen among the filters, its frames are above
  const swapped = [...filters].sort((a, b) => Number(a.name === "H") - Number(b.name === "H"));
  assert.deepEqual(picture(run(workflow, tidyLayout(swapped))), ["[1][2][5][6][7][8] . ", " .  . [3][4] .  .  9 "]);
});
