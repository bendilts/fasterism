// Every change the editor can make to a workflow, as an edit: a function from the document as it is to the
// changed document plus a few words saying what changed (shown as "Undo ..."). An edit never modifies what it
// is given; it builds a copy that shares every part it did not touch, so keeping the earlier documents for
// undo costs little. The editor applies edits through its WorkflowStore and has no other way to change the
// workflow, which is what makes undo and redo cover everything.
//
// An edit that cannot be applied (the step is gone, the value does not fit the field) throws EditError and
// changes nothing. An edit that turns out to change nothing returns the very document it was given.
import { canonicalJson } from "../delta.ts";
import type { UserFilter } from "../filters.ts";
import { COMPOSITE, INPUT, OUTPUT } from "../tool/custom.ts";
import { takes } from "../tool/definition.ts";
import { fieldsValidator, fieldValidator, type DeepReadonly, type FieldDefinition } from "../tool/field.ts";
import { shownField } from "../tool/layout.ts";
import { toolById, type ToolId } from "../tool/registry.ts";
import type { ReadonlyCopiedSteps } from "./clipboard.ts";
import { connectProblem, eligibleInputs } from "./connect.ts";
import {
  nameOf,
  newStep,
  type CompositeParams,
  type InputRef,
  type OutputRef,
  type PromotedTarget,
  type ReadonlyStepNode,
} from "./graph.ts";
import type { ColumnId, EdgeId, FrameId, InputPortId, NodeId, OutputPortId, RowId } from "./ids.ts";
import {
  cellKey,
  carriedFrames,
  FRAME_COLOURS,
  frameAt,
  frameBoxes,
  frameProblem,
  framesOf,
  keptSpans,
  MAX_FRAME_TITLE,
  MAX_SPAN,
  movedSteps,
  occupants,
  placed,
  type Frame,
  type FrameBox,
  type FrameColour,
  type ReadonlyLayout,
} from "./layout.ts";
import { boundaryInputPort, boundaryOutputPort, isCompositeOnly, nodeAt, portsOf } from "./ports.ts";
import { promote, promotedIndex, resolvePromoted, standingPromoted, withRange, type FilterTake, type PromotedRange } from "./promoted.ts";
import { withParameterValue } from "../tool/sirilpm.ts";
import { expectedSpan } from "./span.ts";
import { WORKFLOW_FORMAT, WORKFLOW_VERSION, type ReadonlyWorkflow } from "./workflow.ts";

export interface EditResult {
  readonly workflow: ReadonlyWorkflow;
  /** What the edit did, as it reads after "Undo": "Add Files", "Change Folder". */
  readonly label: string;
}

export type WorkflowEdit = (workflow: ReadonlyWorkflow) => EditResult;

/** An edit that does not apply to the workflow it was given. */
export class EditError extends Error {
  override readonly name = "EditError";
}

/** The first of `prefix1`, `prefix2`, ... that is not taken. */
export function freshId<P extends string>(prefix: P, taken: Iterable<string>): `${P}${number}` {
  const used = new Set(taken);
  for (let n = used.size + 1; ; n++) {
    const id = `${prefix}${n}` as const;
    if (!used.has(id)) return id;
  }
}

/** `ids`, with new ones appended until position `index` exists. */
export function extended<P extends string>(ids: readonly `${P}${string}`[], index: number, prefix: P): readonly `${P}${string}`[] {
  const all = [...ids];
  while (all.length <= index) all.push(freshId(prefix, all));
  return all;
}

function stepAt(workflow: ReadonlyWorkflow, id: NodeId): ReadonlyStepNode {
  const step = Object.hasOwn(workflow.graph.nodes, id) ? workflow.graph.nodes[id] : undefined;
  if (!step) throw new EditError(`there is no step ${id}`);
  return step;
}

function withStep(workflow: ReadonlyWorkflow, id: NodeId, step: ReadonlyStepNode): ReadonlyWorkflow {
  return { ...workflow, graph: { ...workflow.graph, nodes: { ...workflow.graph.nodes, [id]: step } } };
}

type Cells = ReadonlyLayout["cells"];

function checkPosition(at: { column: number; row: number }): void {
  for (const index of [at.column, at.row]) {
    if (!Number.isInteger(index) || index < 0) throw new EditError(`not a grid position: ${index}`);
  }
}

/** `cells` with `node` as the content of one cell; undefined empties the cell (and drops a column left with no cells). */
function withCell(cells: Cells, column: ColumnId, row: RowId, node: NodeId | undefined): Cells {
  const { [row]: _old, ...others } = cells[column] ?? {};
  const inColumn = node !== undefined ? { ...others, [row]: node } : others;
  const { [column]: _replaced, ...rest } = cells;
  return Object.keys(inColumn).length > 0 ? { ...rest, [column]: inColumn } : rest;
}

/**
 * What a new step is made from: a tool, for a step with every setting at its default, or a step that is ready
 * as it is (a standard workflow, see standard.ts), which is put in unchanged.
 */
export type NewStep = ToolId | ReadonlyStepNode;

interface At {
  column: number;
  row: number;
}

/** A step's place and size: its top cell, counted from 0, and how many rows it spans from there. */
interface Box extends At {
  span: number;
}

/** Something that is pushed as a whole: a step, or a frame with what is in it, which is `width` columns wide. */
interface Rect extends Box {
  width?: number;
}

/** Where each step is, counted from 0; in reading order (see `placed`). */
export function positions(layout: ReadonlyLayout): Map<NodeId, At> {
  return new Map(placed(layout).map(({ id, column, row }) => [id, { column, row }]));
}

/** Where each step is and how many rows it spans; in reading order (see `placed`). */
export function boxes(layout: ReadonlyLayout): Map<NodeId, Box> {
  return new Map(placed(layout).map(({ id, column, row, span }) => [id, { column, row, span }]));
}

const overlaps = (a: Readonly<Rect>, b: Readonly<Rect>): boolean =>
  a.column < b.column + (b.width ?? 1) && b.column < a.column + (a.width ?? 1) && a.row < b.row + b.span && b.row < a.row + a.span;

/**
 * Makes way for what has been put somewhere (`settled`) among what was there (`staying`, which is changed): in
 * a row where something settled lies on something that stays, that and all that stays to its right in that row
 * move right, just far enough to be clear. What is moved so is settled in turn, so what it comes to lie on in
 * the other rows it spans makes way the same. Each moves at most once.
 */
function makeWay(settled: Rect[], staying: ReadonlyMap<string, Rect>): void {
  const waiting = new Map(staying);
  for (;;) {
    // the topmost row, and in it the leftmost step, where one that has not moved is under one that is settled
    let hit: At | undefined;
    for (const box of waiting.values()) {
      for (const other of settled) {
        if (!overlaps(box, other)) continue;
        const row = Math.max(box.row, other.row);
        if (!hit || row < hit.row || (row === hit.row && box.column < hit.column)) hit = { row, column: box.column };
      }
    }
    if (!hit) return;
    const { row, column } = hit;
    const pushed = [...waiting].filter(([, box]) => box.row <= row && row < box.row + box.span && box.column >= column);
    let by = 1;
    while (pushed.some(([, box]) => settled.some((other) => overlaps({ ...box, column: box.column + by }, other)))) by++;
    for (const [id, box] of pushed) {
      box.column += by;
      waiting.delete(id);
      settled.push(box);
    }
  }
}

/**
 * A layout by position, as an edit changes it: where every step is, where every frame is, and the ids of the
 * rows (which an edit that puts rows in gives new ones to, so that the rows that were there keep theirs).
 *
 * The frames are part of every change to where steps are (docs/canvas.md, "Frames"). A frame is its rectangle,
 * so a step is in it by being in its cells, and what an edit must not do is carry a step over a frame's edge
 * that it was not told to. So what is pushed aside is pushed within its frame, which grows where there is no
 * room left in it; and among what is in no frame, a frame is pushed as a whole, with what is in it.
 */
interface Grid {
  readonly steps: Map<NodeId, Box>;
  readonly frames: Map<FrameId, FrameBox>;
  readonly columns: readonly ColumnId[];
  rows: readonly RowId[];
  /** The layout it was read from: what its frames are called, and their colours. */
  readonly layout: ReadonlyLayout;
}

function gridOf(layout: ReadonlyLayout): Grid {
  return { steps: boxes(layout), frames: frameBoxes(layout), columns: layout.columns, rows: layout.rows, layout };
}

/**
 * The layout a grid describes: the columns and rows given, with new ones after them as far as the steps and
 * the frames reach, and without the empty ones at the far end (they are not there until something is put in
 * them). `frames` has what frames that the layout it was read from has not are called.
 */
function laidOut(grid: Grid, frames: ReadonlyLayout["frames"] = grid.layout.frames): ReadonlyLayout {
  const all = [...grid.steps.values()];
  const rects = [...grid.frames.values()];
  const width = Math.max(0, ...all.map((box) => box.column + 1), ...rects.map((box) => box.right + 1));
  const height = Math.max(0, ...all.map((box) => box.row + box.span), ...rects.map((box) => box.bottom + 1));
  const columns: readonly ColumnId[] = extended<"col_">(grid.columns.slice(0, width), width - 1, "col_");
  const rows: readonly RowId[] = extended<"row_">(grid.rows.slice(0, height), height - 1, "row_");
  let cells: Cells = {};
  for (const [id, box] of grid.steps) {
    const column = columns[box.column];
    const row = rows[box.row];
    if (column === undefined || row === undefined) throw new EditError("not a grid position");
    cells = withCell(cells, column, row, id);
  }
  const kept: Record<FrameId, DeepReadonly<Frame>> = {};
  for (const [id, box] of grid.frames) {
    const frame = frames?.[id];
    const [first, last, top, bottom] = [columns[box.left], columns[box.right], rows[box.top], rows[box.bottom]];
    if (!frame || first === undefined || last === undefined || top === undefined || bottom === undefined) continue;
    const same = frame.columns.first === first && frame.columns.last === last && frame.rows.first === top && frame.rows.last === bottom;
    kept[id] = same ? frame : { ...frame, columns: { first, last }, rows: { first: top, last: bottom } };
  }
  return {
    columns,
    rows,
    cells,
    ...keptSpans([...grid.steps].map(([id, box]) => [id, box.span])),
    ...(Object.keys(kept).length > 0 ? { frames: kept } : {}),
  };
}

/** The frame a step is in, by where its cell is. */
const frameOf = (grid: Grid, box: Readonly<At>): FrameId | undefined => frameAt(grid.frames, box.column, box.row);

/**
 * Puts `count` rows in at a row position: every step from that row on moves down, a frame from there on moves
 * down with them, and a frame the position is inside of is that much taller. `into` is a frame that is to have
 * the new rows where they are put right at its edge (above its first row, or under its last), which they
 * would otherwise be outside of. `except` is a step that stays where it is (the one the room is made for).
 * `ids`: whether the new rows get ids of their own there (`taken`: ids not to give them), which keeps the ids
 * of the rows that move; without, the rows are counted on from the end.
 */
function insertRows(
  grid: Grid,
  at: number,
  count: number,
  options: { into?: FrameId | null | undefined; except?: NodeId; ids?: "always" | "inside" | "never"; taken?: readonly string[] } = {},
): void {
  if (count <= 0) return;
  for (const [id, box] of grid.steps) if (id !== options.except && box.row >= at) box.row += count;
  for (const [id, frame] of grid.frames) {
    if (id === options.into && (frame.top === at || frame.bottom === at - 1)) frame.bottom += count;
    else if (frame.top >= at) {
      frame.top += count;
      frame.bottom += count;
    } else if (frame.bottom >= at) frame.bottom += count;
  }
  const ids = options.ids ?? "inside";
  if (ids === "never" || (ids === "inside" && at >= grid.rows.length)) return;
  const added: RowId[] = [];
  for (let n = 0; n < count; n++) added.push(freshId("row_", [...grid.rows, ...(options.taken ?? []), ...added]));
  grid.rows = [...grid.rows.slice(0, at), ...added, ...grid.rows.slice(at)];
}

/** Puts `count` columns in at a column position, as `insertRows` puts rows in. (Columns are counted on from the end: the steps move to the next ones.) */
function insertColumns(grid: Grid, at: number, count: number): void {
  for (const box of grid.steps.values()) if (box.column >= at) box.column += count;
  for (const frame of grid.frames.values()) {
    if (frame.left >= at) {
      frame.left += count;
      frame.right += count;
    } else if (frame.right >= at) frame.right += count;
  }
}

/** Which frame each step is in; a step that is in none has no entry. */
type Membership = ReadonlyMap<NodeId, FrameId>;

/**
 * Which frame each step is in, by where it is now. Read before a frame is made wider or moved, this is what
 * says afterwards which steps are in it: the ones it then lies on are not, and make way for it.
 */
function membership(grid: Grid): Map<NodeId, FrameId> {
  const member = new Map<NodeId, FrameId>();
  for (const [id, box] of grid.steps) {
    const frame = frameOf(grid, box);
    if (frame !== undefined) member.set(id, frame);
  }
  return member;
}

/**
 * What is pushed as a whole among what is in no frame: every step that is in none, and every frame, with what
 * is in it. `commit` moves the frames, and the steps in them, to where their rectangles were pushed.
 */
function bodiesOf(grid: Grid, member: Membership = membership(grid)): { readonly bodies: Map<string, Rect>; readonly commit: () => void } {
  const bodies = new Map<string, Rect>();
  const inside = new Map<FrameId, Box[]>([...grid.frames.keys()].map((id) => [id, []]));
  for (const [id, box] of grid.steps) {
    const frame = member.get(id);
    if (frame === undefined) bodies.set(id, box);
    else inside.get(frame)?.push(box);
  }
  const rects = new Map<FrameId, Rect>();
  for (const [id, frame] of grid.frames) {
    const rect = { column: frame.left, row: frame.top, span: frame.bottom - frame.top + 1, width: frame.right - frame.left + 1 };
    rects.set(id, rect);
    bodies.set(id, rect);
  }
  const commit = (): void => {
    for (const [id, rect] of rects) {
      const frame = grid.frames.get(id);
      const by = frame ? rect.column - frame.left : 0;
      if (!frame || by === 0) continue;
      frame.left += by;
      frame.right += by;
      for (const box of inside.get(id) ?? []) box.column += by;
    }
  };
  return { bodies, commit };
}

/**
 * Makes way among what is in no frame for what has been put there: the steps and frames `fixed` names, and the
 * cells `rects`, stay, and what they lie on moves right (`makeWay`), a frame as a whole.
 */
function pushOutside(
  grid: Grid,
  fixed: { readonly ids?: Iterable<string>; readonly rects?: readonly Rect[] },
  member: Membership = membership(grid),
): void {
  const { bodies, commit } = bodiesOf(grid, member);
  const stay = new Set(fixed.ids ?? []);
  const settled: Rect[] = (fixed.rects ?? []).map((rect) => ({ ...rect }));
  const waiting = new Map<string, Rect>();
  for (const [id, body] of bodies) {
    if (stay.has(id)) settled.push({ ...body });
    else waiting.set(id, body);
  }
  makeWay(settled, waiting);
  commit();
}

/** The steps in a frame, by where they are. */
function membersOf(grid: Grid, frame: FrameId): [NodeId, Box][] {
  return [...grid.steps].filter(([, box]) => frameOf(grid, box) === frame);
}

/**
 * A frame as wide as what is in it: where a step of it was pushed past its right edge, the frame reaches that
 * far, and what is outside it there makes way for it (`member`: which steps are in which frame, as it was
 * before anything was pushed).
 */
function grownToFit(grid: Grid, frame: FrameId, members: readonly [NodeId, Box][], member: Membership): void {
  const box = grid.frames.get(frame);
  if (!box) return;
  const far = Math.max(box.right, ...members.map(([, inside]) => inside.column));
  if (far === box.right) return;
  box.right = far;
  pushOutside(grid, { ids: [frame] }, member);
}

/**
 * Makes way for steps that have been put where they are to be (`landed`, which are in the grid): a step that
 * landed in a frame is in it, and the steps of that frame make way for it within the frame, which grows to the
 * right where one of them is pushed past its edge; a step that landed outside every frame is among what is in
 * none, where a frame makes way as a whole. A step that landed across the edge of a frame gets rows put in
 * there, so that it is in the frame its own cell is in (or in none) with all the rows it spans. `fixed` are
 * frames that were put where they are too, and stay there: what is pushed their way goes past them.
 */
function settleLanded(grid: Grid, landed: readonly NodeId[], fixed: readonly FrameId[] = []): void {
  const boxOf = (id: NodeId): Box | undefined => grid.steps.get(id);
  for (const id of [...landed].sort((a, b) => (boxOf(a)?.row ?? 0) - (boxOf(b)?.row ?? 0))) {
    const box = boxOf(id);
    if (box) clearOfEdges(grid, box, id);
  }
  const member = membership(grid);
  const outside: NodeId[] = [];
  const within = new Map<FrameId, Set<NodeId>>();
  for (const id of landed) {
    const frame = member.get(id);
    if (frame === undefined) outside.push(id);
    else within.set(frame, (within.get(frame) ?? new Set<NodeId>()).add(id));
  }
  const grown: FrameId[] = [];
  for (const [frame, ids] of within) {
    const members = [...grid.steps].filter(([id]) => member.get(id) === frame);
    makeWay(
      members.filter(([id]) => ids.has(id)).map(([, box]) => ({ ...box })),
      new Map(members.filter(([id]) => !ids.has(id))),
    );
    const box = grid.frames.get(frame);
    const far = Math.max(...members.map(([, member]) => member.column));
    if (box && far > box.right) {
      box.right = far;
      grown.push(frame);
    }
  }
  const done: string[] = [...outside, ...fixed];
  pushOutside(grid, { ids: done }, member);
  for (const frame of grown) {
    done.push(frame);
    pushOutside(grid, { ids: done }, member);
  }
}

/**
 * Rows for a step that reaches down over the edge of a frame: it is in the frame its own cell is in, or in
 * none, so where the cells under it are another frame's (or outside its own), as many rows as it still needs
 * are put in there, into its own frame if it is in one.
 */
function clearOfEdges(grid: Grid, box: Readonly<Box>, id: NodeId): void {
  const own = frameOf(grid, box);
  for (let row = box.row + 1; row < box.row + box.span; row++) {
    if (frameAt(grid.frames, box.column, row) === own) continue;
    insertRows(grid, row, box.row + box.span - row, { into: own, except: id });
    return;
  }
}

/**
 * Makes room under a step for the rows it spans: where a cell it is to cover is taken (by a step whose own cell
 * that is, the cell above being free) or is on the other side of a frame's edge, as many new rows are put in
 * there as the step still needs, moving everything from that row on down, in every column; under the last row
 * of the frame the step is in, they are rows of that frame. `id` is the step itself, if it is in the grid.
 */
function makeRoomBelow(grid: Grid, box: Readonly<Box>, id?: NodeId): void {
  const own = frameOf(grid, box);
  for (let row = box.row + 1; row < box.row + box.span; row++) {
    const taken = [...grid.steps].some(([other, at]) => other !== id && overlaps(at, { column: box.column, row, span: 1 }));
    if (!taken && frameAt(grid.frames, box.column, row) === own) continue;
    insertRows(grid, row, box.row + box.span - row, { into: own, ...(id === undefined ? {} : { except: id }) });
    return;
  }
}

/**
 * Says of the cell a step is about to be put in which side of a frame's edge it is on, where the place alone
 * does not say what was meant (`inside`; undefined leaves it at what the place says). null: outside every
 * frame, so a frame the cell is in makes way for it as a whole. A frame: in that frame, so where the cell is
 * the one right of the frame's last column, in one of its rows, the frame grows by that column, and what is
 * there makes way for it. Returns whether that was done: the cell is then free.
 */
function claimCell(grid: Grid, at: Readonly<At>, inside: FrameId | null | undefined): boolean {
  if (inside === undefined) return false;
  const here = frameAt(grid.frames, at.column, at.row);
  if (inside === null) {
    if (here === undefined) return false;
    pushOutside(grid, { rects: [{ column: at.column, row: at.row, span: 1 }] });
    return true;
  }
  const frame = grid.frames.get(inside);
  if (!frame) throw new EditError(`there is no frame ${inside}`);
  if (here === inside || at.column !== frame.right + 1 || at.row < frame.top || at.row > frame.bottom) return false;
  const member = membership(grid);
  frame.right++;
  pushOutside(grid, { ids: [inside] }, member);
  return true;
}

/** The workflow with a new step in the cell `box` says, which must be free, in a layout that is otherwise as `grid` says. */
function withNewStep(workflow: ReadonlyWorkflow, step: ReadonlyStepNode, id: NodeId, box: Readonly<Box>, grid: Grid): EditResult {
  const { graph } = workflow;
  grid.steps.set(id, { ...box });
  return {
    workflow: { ...workflow, graph: { ...graph, nodes: { ...graph.nodes, [id]: step } }, layout: laidOut(grid) },
    label: `Add ${nameOf(step)}`,
  };
}

/** The rows a new step spans: as many as it is told to (`span`), or else as many as it is expected to need. */
function spanGiven(step: ReadonlyStepNode, span: number | undefined): number {
  if (span === undefined) return expectedSpan(step);
  if (!Number.isInteger(span) || span < 1 || span > MAX_SPAN) throw new EditError(`not a number of rows a step can span: ${span}`);
  return span;
}

const stepFrom = (from: NewStep): ReadonlyStepNode => (typeof from === "string" ? newStep(from) : from);

/**
 * Adds a step (for a tool, every setting at its default, or a ready-made one) to the empty cell at a column and row position
 * (counted from 0). A position beyond the last column or row creates the columns and rows up to it. The step
 * spans `span` rows, or without that as many as it is expected to need (`expectedSpan`, span.ts); where a cell
 * under it is taken, new rows are put in there to make the room, moving what is from there on down. A cell of
 * a frame puts the step in that frame.
 */
export function addStep(from: NewStep, at: { column: number; row: number }, span?: number): WorkflowEdit {
  return (workflow) => {
    checkPosition(at);
    const { layout } = workflow;
    if (occupants(layout).has(cellKey(at.column, at.row))) throw new EditError("there is already a step in that cell");
    const step = stepFrom(from);
    const box = { column: at.column, row: at.row, span: spanGiven(step, span) };
    const grid = gridOf(layout);
    makeRoomBelow(grid, box);
    return withNewStep(workflow, step, freshId("node_", Object.keys(workflow.graph.nodes)), box, grid);
  };
}

/**
 * Adds a step at a position in a row by making room in that row only: what is in the row at that column and
 * everything to its right moves one column to the right (a column is added at the far end if the row needs
 * it), and the new step takes the cell that came free. No other row changes, but for what a step that spans
 * several rows comes to lie on when it moves: that makes way to the right in turn. Room for the rows the new
 * step spans is made as `addStep` makes it.
 *
 * In a frame, that is the row as far as the frame goes: the steps of the frame move, and the frame grows by a
 * column where its last cell in that row is taken, what is outside making way for the frame as a whole.
 * Outside every frame, a frame further along the row is moved as a whole, with everything in it. `inside`
 * says which is meant where the position is at a frame's edge (see `claimCell`).
 */
export function insertStepInRow(from: NewStep, at: { column: number; row: number }, span?: number, inside?: FrameId | null): WorkflowEdit {
  return (workflow) => {
    checkPosition(at);
    const { layout } = workflow;
    if (at.row >= layout.rows.length) return addStep(from, at, span)(workflow); // a row that does not exist yet has nothing to move
    const step = stepFrom(from);
    const box = { column: at.column, row: at.row, span: spanGiven(step, span) };
    const grid = gridOf(layout);
    if (!claimCell(grid, at, inside)) pushRowFrom(grid, at);
    makeRoomBelow(grid, box);
    return withNewStep(workflow, step, freshId("node_", Object.keys(workflow.graph.nodes)), box, grid);
  };
}

/** Moves what is in a row at a column, and everything to its right there, one column right: in the frame that cell is in, or among what is in none (see `insertStepInRow`). */
function pushRowFrom(grid: Grid, at: Readonly<At>): void {
  const covers = (box: Readonly<Rect>): boolean => box.row <= at.row && at.row < box.row + box.span && box.column >= at.column;
  const frame = frameAt(grid.frames, at.column, at.row);
  if (frame !== undefined) {
    const member = membership(grid);
    const members = membersOf(grid, frame);
    const pushed = members.filter(([, box]) => covers(box));
    for (const [, box] of pushed) box.column++;
    makeWay(
      pushed.map(([, box]) => box),
      new Map(members.filter((inside) => !pushed.includes(inside))),
    );
    grownToFit(grid, frame, members, member);
    return;
  }
  const { bodies, commit } = bodiesOf(grid);
  const all = [...bodies];
  const pushed = all.filter(([, box]) => covers(box));
  for (const [, box] of pushed) box.column++;
  makeWay(
    pushed.map(([, box]) => box),
    new Map(all.filter((body) => !pushed.includes(body))),
  );
  commit();
}

/**
 * Adds a step in rows of its own: as many new rows as it spans are put in at a row position, moving that row
 * and all below it down in every column, and the step goes into them at the given column. (A step of that
 * column that reaches down past the position from above is in the way there, and moves right.) Rows put in
 * between two rows of a frame are rows of it; right above its first row or under its last they are outside
 * it, unless `inside` names the frame.
 */
export function insertStepInNewRow(
  from: NewStep,
  at: { column: number; row: number },
  span?: number,
  inside?: FrameId | null,
): WorkflowEdit {
  return (workflow) => {
    checkPosition(at);
    const { layout } = workflow;
    if (at.row >= layout.rows.length && (inside === undefined || inside === null)) return addStep(from, at, span)(workflow); // below everything: nothing to move
    const step = stepFrom(from);
    const box = { column: at.column, row: at.row, span: spanGiven(step, span) };
    const grid = gridOf(layout);
    const id = freshId("node_", Object.keys(workflow.graph.nodes));
    insertRows(grid, at.row, box.span, { into: inside, ids: at.row < layout.rows.length ? "always" : "never" });
    grid.steps.set(id, { ...box });
    settleLanded(grid, [id]);
    return withNewStep(workflow, step, id, grid.steps.get(id) ?? box, grid);
  };
}

/** `layout` without the nodes `ids` and the frames `frames`. Empty columns and rows at the far end go too: they are not there until something is put in them. */
function layoutWithout(layout: ReadonlyLayout, ids: ReadonlySet<NodeId>, frames: ReadonlySet<FrameId> = new Set()): ReadonlyLayout {
  const grid = gridOf(layout);
  for (const id of ids) grid.steps.delete(id);
  for (const id of frames) grid.frames.delete(id);
  return laidOut(grid);
}

/** Removes a step, and with it every line that starts or ends on it. */
export function removeStep(id: NodeId): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    return { workflow: removeItems({ nodes: [id], edges: [] })(workflow).workflow, label: `Remove ${nameOf(step)}` };
  };
}

const counted = (count: number, one: string): string => (count === 1 ? `1 ${one}` : `${count} ${one}s`);

/**
 * Removes several steps, lines and frames as one change (what the Delete key does to the selection): the
 * steps, every line that starts or ends on one of them, the lines named, and the frames named, which leaves
 * the steps in them where they are. What is not there is skipped.
 */
export function removeItems(items: {
  readonly nodes: Iterable<NodeId>;
  readonly edges: Iterable<EdgeId>;
  readonly frames?: Iterable<FrameId>;
}): WorkflowEdit {
  return (workflow) => {
    const { graph } = workflow;
    const gone = new Set([...items.nodes].filter((id) => Object.hasOwn(graph.nodes, id)));
    const unframed = new Set([...(items.frames ?? [])].filter((id) => Object.hasOwn(workflow.layout.frames ?? {}, id)));
    const lines = new Set<string>(items.edges);
    const goneIds = new Set<string>(gone);
    const nodes = Object.fromEntries(Object.entries(graph.nodes).filter(([id]) => !goneIds.has(id)));
    let named = 0;
    const edges = Object.fromEntries(
      Object.entries(graph.edges).filter(([id, edge]) => {
        if (gone.has(edge.from.node) || gone.has(edge.to.node)) return false;
        if (!lines.has(id)) return true;
        named++;
        return false;
      }),
    );
    const only = gone.size === 1 ? [...gone][0] : undefined;
    const parts = [
      ...(only !== undefined ? [nameOf(stepAt(workflow, only))] : gone.size > 0 ? [counted(gone.size, "step")] : []),
      ...(named > 0 ? [named === 1 && gone.size === 0 ? "line" : counted(named, "line")] : []),
      ...(unframed.size > 0 ? [unframed.size === 1 && gone.size === 0 && named === 0 ? "frame" : counted(unframed.size, "frame")] : []),
    ];
    const label = `Remove ${parts.join(" and ") || "nothing"}`;
    if (gone.size === 0 && named === 0 && unframed.size === 0) return { workflow, label };
    const layout = gone.size > 0 || unframed.size > 0 ? layoutWithout(workflow.layout, gone, unframed) : workflow.layout;
    return { workflow: { ...workflow, graph: { nodes, edges }, layout }, label };
  };
}

/**
 * Where a move puts the step that is being dragged (the others that move with it keep their places relative to
 * it). `inside` says which side of a frame's edge is meant where the place is at one: a frame, for in it (the
 * frame grows by the column right of it, or by the new rows right above or under it); null, for outside every
 * frame (a frame the cell is in makes way). Without it, the place says.
 */
export type MoveTarget =
  /** Into the cell at this position. A step that is in the way there makes room: it and the rest of its row move right. */
  | { readonly kind: "cell"; readonly column: number; readonly row: number; readonly inside?: FrameId | null }
  /** Into new rows of their own, put in above the row at this position; the dragged step goes into this column. */
  | { readonly kind: "rows"; readonly column: number; readonly row: number; readonly inside?: FrameId | null };

/**
 * How far steps and the frames that go with them (`carriedFrames`) move when they are to go `right` and
 * `down`: that far, or as far that way as leaves none of them off the left or top edge of the grid.
 */
function onGrid(
  layout: ReadonlyLayout,
  moved: ReadonlySet<NodeId>,
  carried: ReadonlyMap<FrameId, Readonly<FrameBox>>,
  [right, down]: readonly [number, number],
): [number, number] {
  const at = [...positions(layout)].filter(([id]) => moved.has(id)).map(([, cell]) => cell);
  const frames = [...carried.values()];
  return [
    Math.max(right, ...at.map((cell) => -cell.column), ...frames.map((box) => -box.left)),
    Math.max(down, ...at.map((cell) => -cell.row), ...frames.map((box) => -box.top)),
  ];
}

/**
 * The cells the steps `ids` are dropped on when the one being dragged, `anchor`, goes to `column`, `row`: each
 * as far from the anchor as it is now, and all of them together moved back onto the grid if that leaves some
 * of them, or a frame that goes with them (`carriedFrames`), off its left or top edge. `frames` are frames
 * that are moved with them: the steps in those are among what is dropped. Steps that are not in the layout
 * are left out.
 */
export function landing(
  layout: ReadonlyLayout,
  ids: Iterable<NodeId>,
  anchor: NodeId,
  to: { column: number; row: number },
  frames: Iterable<FrameId> = [],
): Map<NodeId, { column: number; row: number }> {
  const at = positions(layout);
  const from = at.get(anchor);
  const landed = new Map<NodeId, At>();
  if (!from) return landed;
  const named = [...frames];
  const moved = movedSteps(layout, ids, named).add(anchor);
  const [right, down] = onGrid(layout, moved, carriedFrames(layout, moved, named), [to.column - from.column, to.row - from.row]);
  for (const id of moved) {
    const cell = at.get(id);
    if (cell) landed.set(id, { column: cell.column + right, row: cell.row + down });
  }
  return landed;
}

/**
 * A layout with steps, and the frames that go with them, taken up to be put down elsewhere: `grid` is without
 * them. `order` is the order the frames were in and `within` the frame each step was in.
 */
interface Lifted {
  readonly grid: Grid;
  readonly carried: ReadonlyMap<FrameId, Readonly<FrameBox>>;
  readonly order: readonly FrameId[];
  readonly within: Membership;
}

function lifted(layout: ReadonlyLayout, moved: ReadonlySet<NodeId>, carried: ReadonlyMap<FrameId, Readonly<FrameBox>>): Lifted {
  const grid = gridOf(layout);
  const order = [...grid.frames.keys()];
  const within = membership(grid);
  for (const id of moved) grid.steps.delete(id);
  for (const id of carried.keys()) grid.frames.delete(id);
  return { grid, carried, order, within };
}

/**
 * Puts what was taken up down again: the steps where `places` says, and the frames `right` and `down` of where
 * they were (as far as their steps went). The frames and what is in them are put down first, and what they lie
 * on makes way; then the other steps, among what is there then.
 */
function land({ grid, carried, order, within }: Lifted, places: readonly (readonly [NodeId, Box])[], right: number, down: number): void {
  const member = membership(grid);
  for (const [id, box] of carried) {
    grid.frames.set(id, { left: box.left + right, right: box.right + right, top: box.top + down, bottom: box.bottom + down });
  }
  const frames = new Map(grid.frames);
  grid.frames.clear();
  for (const id of order) {
    const box = frames.get(id);
    if (box) grid.frames.set(id, box);
  }
  const loose: (readonly [NodeId, Box])[] = [];
  for (const place of places) {
    const [id, box] = place;
    const frame = within.get(id);
    if (frame === undefined || !carried.has(frame)) {
      loose.push(place);
      continue;
    }
    grid.steps.set(id, box);
    member.set(id, frame);
  }
  if (carried.size > 0) pushOutside(grid, { ids: carried.keys() }, member);
  for (const [id, box] of loose) grid.steps.set(id, box);
  settleLanded(
    grid,
    loose.map(([id]) => id),
    [...carried.keys()],
  );
}

/** Whether two layouts have every step and every frame in the same place. */
function samePlaces(a: ReadonlyLayout, b: ReadonlyLayout): boolean {
  const [before, after] = [boxes(a), boxes(b)];
  const [framesBefore, framesAfter] = [frameBoxes(a), frameBoxes(b)];
  return (
    [...before].every(([id, box]) => after.get(id)?.column === box.column && after.get(id)?.row === box.row) &&
    framesBefore.size === framesAfter.size &&
    [...framesBefore].every(([id, box]) => {
      const other = framesAfter.get(id);
      return other?.left === box.left && other.right === box.right && other.top === box.top && other.bottom === box.bottom;
    })
  );
}

/**
 * Moves steps to another place on the canvas, all by the same distance: `anchor`, the one that is dragged, goes
 * to `target` and the rest of `ids` stay where they are relative to it. Only the layout changes.
 *
 * What is in the way is pushed aside the way adding a step does it, and no further:
 *  - into cells ("cell"): in a row where a moved step lands on one that stays, that one and all that stays to
 *    its right in that row move right, just far enough to be clear of the moved steps. No other row changes.
 *  - into new rows ("rows"): as many rows as the moved steps span are put in at the target row, moving
 *    everything from there on down. A row the move leaves with nothing in it is taken out, so dragging whole
 *    rows elsewhere reorders the rows rather than leaving empty ones behind.
 * A step keeps the number of rows it spans, and is in every row it spans: one that stays makes way for a moved
 * step that lands on any of its cells, and what it then comes to lie on makes way for it (see `makeWay`).
 *
 * A step is in the frame whose cell it lands in, and leaves the one it was in by landing elsewhere; the frames
 * stay where they are, but for what making way does to them (see `settleLanded`). A row that is taken out is
 * taken out of the frames it was in, though never the last row of one.
 *
 * But a frame whose every step is moved goes with them (`carriedFrames`), and so do the frames `frames`, each
 * with every step in it (they are what is selected with the steps): by the same distance and as it is, its
 * empty cells too: what it comes to lie on makes way for it as for a frame that is moved (`moveFrame`), and
 * into new rows it takes as many as it has. What carries a frame is not put into another: `inside` naming a
 * frame is then not heeded.
 */
export function moveSteps(ids: Iterable<NodeId>, anchor: NodeId, target: MoveTarget, frames: Iterable<FrameId> = []): WorkflowEdit {
  return (workflow) => {
    checkPosition(target);
    const { layout } = workflow;
    const named = [...new Set(frames)];
    for (const id of named) frameIn(workflow, id);
    const moved = movedSteps(layout, ids, named).add(anchor);
    for (const id of moved) stepAt(workflow, id);
    const before = boxes(layout);
    const label = moved.size === 1 ? `Move ${nameOf(stepAt(workflow, anchor))}` : `Move ${moved.size} steps`;
    const spanned = (id: NodeId): number => before.get(id)?.span ?? 1;

    const carried = carriedFrames(layout, moved, named);
    const up = lifted(layout, moved, carried);
    const { grid } = up;
    const inside = carried.size > 0 && target.inside != null ? undefined : target.inside;
    const after = grid.steps;
    /** Puts the moved steps where `places` says, and the frames that go with them as far from where they were as the dragged step is. */
    const put = (places: readonly (readonly [NodeId, Box])[]): void => {
      const [from, to] = [before.get(anchor), places.find(([id]) => id === anchor)?.[1]];
      land(up, places, from && to ? to.column - from.column : 0, from && to ? to.row - from.row : 0);
    };

    if (target.kind === "cell") {
      claimCell(grid, target, inside);
      put([...landing(layout, moved, anchor, target, named)].map(([id, cell]) => [id, { ...cell, span: spanned(id) }] as const));
    } else {
      // Rows that only moved steps, and frames that go with them, are in come out; then the new rows go in, as
      // many as the moved steps and those frames span.
      const covers = (box: Readonly<Box>, row: number): boolean => box.row <= row && row < box.row + box.span;
      const kept = layout.rows.map(
        (_, row) =>
          [...after.values()].some((box) => covers(box, row)) ||
          !(
            [...moved].some((id) => {
              const box = before.get(id);
              return box !== undefined && covers(box, row);
            }) || [...carried.values()].some((box) => box.top <= row && row <= box.bottom)
          ),
      );
      // (a frame keeps a row, whatever goes: its first, if none of its rows is kept otherwise)
      for (const frame of grid.frames.values()) {
        if (!kept.slice(frame.top, frame.bottom + 1).some(Boolean)) kept[frame.top] = true;
      }
      const newIndex = (row: number): number => kept.slice(0, row).filter(Boolean).length;
      const remaining = layout.rows.filter((_, row) => kept[row]);
      const at = Math.min(newIndex(Math.min(target.row, layout.rows.length)), remaining.length);
      const landed = [...landing(layout, moved, anchor, { column: target.column, row: 0 }, named)];
      // (the frames that go with them, in rows counted as the landed steps' are)
      const [from, to] = [before.get(anchor), landed.find(([id]) => id === anchor)?.[1]];
      const down = from && to ? to.row - from.row : 0;
      const top = Math.min(...landed.map(([, cell]) => cell.row), ...[...carried.values()].map((box) => box.top + down));
      const span =
        Math.max(...landed.map(([id, cell]) => cell.row + spanned(id)), ...[...carried.values()].map((box) => box.bottom + down + 1)) - top;
      for (const box of after.values()) box.row = newIndex(box.row);
      for (const frame of grid.frames.values()) {
        const height = kept.slice(frame.top, frame.bottom + 1).filter(Boolean).length;
        frame.top = newIndex(frame.top);
        frame.bottom = frame.top + height - 1;
      }
      grid.rows = remaining;
      insertRows(grid, at, span, { into: inside, ids: "always", taken: layout.rows });
      // (a step that stays and reaches down past where the new rows went in is in them: it makes way)
      put(landed.map(([id, cell]) => [id, { column: cell.column, row: at + cell.row - top, span: spanned(id) }] as const));
    }

    const result = laidOut(grid);
    if (samePlaces(layout, result)) return { workflow, label };
    return { workflow: { ...workflow, layout: result }, label };
  };
}

/**
 * Makes a step span another number of rows, from its own cell down (from 1 to MAX_SPAN). Only the layout
 * changes. A step that grows onto a cell that is taken gets new rows put in there, as many as it still needs:
 * what is from there on moves down, in every column, so that what was aligned stays aligned. A step that
 * shrinks leaves the rows it covered free; nothing closes up. A step in a frame stays in it: where it grows
 * past the frame's last row, the frame gets the rows.
 */
export function resizeStep(id: NodeId, span: number): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    if (!Number.isInteger(span) || span < 1 || span > MAX_SPAN) throw new EditError(`not a number of rows a step can span: ${span}`);
    const label = `Resize ${nameOf(step)}`;
    const { layout } = workflow;
    const grid = gridOf(layout);
    const box = grid.steps.get(id);
    if (!box) throw new EditError(`${id} is not on the canvas`);
    if (box.span === span) return { workflow, label };
    box.span = span;
    makeRoomBelow(grid, box, id);
    return { workflow: { ...workflow, layout: laidOut(grid) }, label };
  };
}

/** What a frame is called where an edit says what it did: its title in quotes, or nothing. */
const frameName = (frame: { readonly title: string } | undefined): string => (frame && frame.title !== "" ? ` “${frame.title}”` : "");

function frameIn(workflow: ReadonlyWorkflow, id: FrameId): DeepReadonly<Frame> {
  const frames = workflow.layout.frames ?? {};
  const frame = Object.hasOwn(frames, id) ? frames[id] : undefined;
  if (!frame) throw new EditError(`there is no frame ${id}`);
  return frame;
}

function checkTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length > MAX_FRAME_TITLE) throw new EditError(`a frame's title is at most ${MAX_FRAME_TITLE} characters`);
  return trimmed;
}

/** The rectangle of cells around the steps `ids`: what a frame around them is. Undefined if none of them is on the canvas. */
export function frameAround(layout: ReadonlyLayout, ids: Iterable<NodeId>): FrameBox | undefined {
  const chosen = new Set(ids);
  const members = placed(layout).filter((step) => chosen.has(step.id));
  if (members.length === 0) return undefined;
  return {
    left: Math.min(...members.map((step) => step.column)),
    right: Math.max(...members.map((step) => step.column)),
    top: Math.min(...members.map((step) => step.row)),
    bottom: Math.max(...members.map((step) => step.row + step.span - 1)),
  };
}

/**
 * Puts a frame around a rectangle of cells (counted from 0, all four edges inside it): every step in those
 * cells is in the frame from then on. No step moves. The rectangle may reach past the last column and row,
 * which are then made; it may not share a cell with another frame, nor cut a step in two (`frameProblem`).
 */
export function addFrame(box: Readonly<FrameBox>, look: { readonly title?: string; readonly colour?: FrameColour } = {}): WorkflowEdit {
  return (workflow) => {
    const { layout } = workflow;
    const problem = frameProblem(layout, box);
    if (problem !== undefined) throw new EditError(`there cannot be a frame there: ${problem}`);
    const title = checkTitle(look.title ?? "");
    const id: FrameId = freshId("frame_", Object.keys(layout.frames ?? {}));
    // (the colour that the fewest frames have, the first of those: so that frames next to each other differ)
    const used = framesOf(layout).map(([, frame]) => frame.colour);
    const count = (colour: FrameColour): number => used.filter((other) => other === colour).length;
    const colour = look.colour ?? [...FRAME_COLOURS].sort((a, b) => count(a) - count(b))[0] ?? "blue";
    const grid = gridOf(layout);
    grid.frames.set(id, { ...box });
    // (its columns and rows are named once the layout has them all: laidOut puts them in)
    const first = layout.columns[0] ?? "col_1";
    const top = layout.rows[0] ?? "row_1";
    const made = { title, colour, columns: { first, last: first }, rows: { first: top, last: top } };
    return {
      workflow: { ...workflow, layout: laidOut(grid, { ...layout.frames, [id]: made }) },
      label: `Add frame${frameName(made)}`,
    };
  };
}

/** Gives a frame another rectangle of cells: the steps in those cells are in it from then on, and no step moves. The rules are `addFrame`'s. */
export function resizeFrame(id: FrameId, box: Readonly<FrameBox>): WorkflowEdit {
  return (workflow) => {
    const frame = frameIn(workflow, id);
    const { layout } = workflow;
    const label = `Resize frame${frameName(frame)}`;
    const problem = frameProblem(layout, box, id);
    if (problem !== undefined) throw new EditError(`the frame cannot be there: ${problem}`);
    const grid = gridOf(layout);
    const now = grid.frames.get(id);
    if (now && now.left === box.left && now.right === box.right && now.top === box.top && now.bottom === box.bottom)
      return { workflow, label };
    grid.frames.set(id, { ...box });
    return { workflow: { ...workflow, layout: laidOut(grid) }, label };
  };
}

/** Gives a frame another title (an empty one: none), another colour, or both. */
export function setFrame(id: FrameId, look: { readonly title?: string; readonly colour?: FrameColour }): WorkflowEdit {
  return (workflow) => {
    const frame = frameIn(workflow, id);
    const title = look.title === undefined ? frame.title : checkTitle(look.title);
    const colour = look.colour ?? frame.colour;
    const label = title !== frame.title ? (colour !== frame.colour ? "Change frame" : "Rename frame") : `Recolour frame${frameName(frame)}`;
    if (title === frame.title && colour === frame.colour) return { workflow, label };
    const frames = { ...workflow.layout.frames, [id]: { ...frame, title, colour } };
    return { workflow: { ...workflow, layout: { ...workflow.layout, frames } }, label };
  };
}

/** Removes a frame. The steps in it stay where they are. */
export function removeFrame(id: FrameId): WorkflowEdit {
  return (workflow) => {
    const frame = frameIn(workflow, id);
    return { workflow: removeItems({ nodes: [], edges: [], frames: [id] })(workflow).workflow, label: `Remove frame${frameName(frame)}` };
  };
}

/**
 * Where the frames `ids` are put when the one that is dragged, `anchor`, has its first cell go to a column and
 * row position: each as far from the anchor as it is now, and all of them together moved back onto the grid if
 * that leaves some of them off its left or top edge. `steps` are steps that are moved with them: they stay on
 * the grid too, and a frame that goes with those (`carriedFrames`) is among what is put. Frames that are not
 * in the layout are left out.
 */
export function framesLanding(
  layout: ReadonlyLayout,
  ids: Iterable<FrameId>,
  anchor: FrameId,
  to: { readonly column: number; readonly row: number },
  steps: Iterable<NodeId> = [],
): Map<FrameId, FrameBox> {
  const from = frameBoxes(layout).get(anchor);
  const landed = new Map<FrameId, FrameBox>();
  if (!from) return landed;
  const named = [...new Set(ids).add(anchor)];
  const moved = movedSteps(layout, steps, named);
  const carried = carriedFrames(layout, moved, named);
  const [right, down] = onGrid(layout, moved, carried, [to.column - from.left, to.row - from.top]);
  for (const [id, box] of carried) {
    landed.set(id, { left: box.left + right, right: box.right + right, top: box.top + down, bottom: box.bottom + down });
  }
  return landed;
}

/**
 * Moves frames, each with every step in it, all by the same distance: `anchor`, the one that is dragged, has
 * its first cell go to the one at a column and row position, and the rest of `ids` stay where they are
 * relative to it (`framesLanding`). `steps` are steps that move with them, by that distance too (they are what
 * is selected with the frames), and are then in the frame whose cell they land in, as steps that are moved are
 * (`moveSteps`). What all of it comes to lie on makes way to the right: a step in no frame, and another frame
 * as a whole.
 */
export function moveFrames(
  ids: Iterable<FrameId>,
  anchor: FrameId,
  to: { readonly column: number; readonly row: number },
  steps: Iterable<NodeId> = [],
): WorkflowEdit {
  return (workflow) => {
    const named = new Set(ids).add(anchor);
    for (const id of named) frameIn(workflow, id);
    const loose = [...new Set(steps)];
    for (const id of loose) stepAt(workflow, id);
    checkPosition(to);
    const things = named.size + loose.length;
    const label =
      things === 1
        ? `Move frame${frameName(frameIn(workflow, anchor))}`
        : loose.length > 0
          ? `Move ${things} things`
          : `Move ${things} frames`;
    const { layout } = workflow;
    const landed = framesLanding(layout, named, anchor, to, loose);
    const [from, at] = [frameBoxes(layout).get(anchor), landed.get(anchor)];
    if (!from || !at) throw new EditError(`the frame ${anchor} is not on the canvas`);
    const [right, down] = [at.left - from.left, at.top - from.top];
    if (right === 0 && down === 0) return { workflow, label };
    const moved = movedSteps(layout, loose, named);
    const up = lifted(layout, moved, carriedFrames(layout, moved, named));
    land(
      up,
      [...boxes(layout)]
        .filter(([id]) => moved.has(id))
        .map(([id, box]) => [id, { ...box, column: box.column + right, row: box.row + down }] as const),
      right,
      down,
    );
    const result = laidOut(up.grid);
    return { workflow: samePlaces(layout, result) ? workflow : { ...workflow, layout: result }, label };
  };
}

/** Moves one frame, with every step in it, so that its first cell is the one at a column and row position (`moveFrames`). */
export function moveFrame(id: FrameId, to: { readonly column: number; readonly row: number }): WorkflowEdit {
  return moveFrames([id], id, to);
}

/**
 * Puts copied steps (clipboard.ts) on the canvas, with the lines between them and the frames copied with them,
 * as new steps, lines and frames with ids of their own, arranged as they were when copied. Nothing that is there is changed, and no column of it moves:
 *  - with `at`, a cell: their top left corner goes there if every cell they need is free (cells beyond the last
 *    column and row are). If one is taken, they go into new rows of their own put in just below that cell's
 *    row, from its column on, and what is below moves down;
 *  - without it: into new rows below everything, from the first column on.
 *
 * `inside` says whether the canvas is the inside of a composite: only there can Input, Output and display
 * steps be, so elsewhere those are left out (with their lines). A line that cannot be drawn here is left out
 * too; between steps copied from a workflow there is none. With nothing to put down nothing changes.
 */
export function pasteSteps(
  copied: ReadonlyCopiedSteps,
  where: { readonly at?: { readonly column: number; readonly row: number }; readonly inside: boolean },
): WorkflowEdit {
  return (workflow) => {
    const { at } = where;
    if (at) checkPosition(at);
    const { graph, layout } = workflow;
    const members = placed(copied.layout).flatMap((member) => {
      const step = nodeAt(copied.graph, member.id);
      return step && (where.inside || !isCompositeOnly(step)) ? [{ ...member, step }] : [];
    });
    const copiedFrames = framesOf(copied.layout);
    const rects = frameBoxes(copied.layout);
    const first = members[0];
    const label = `Paste ${
      first && members.length === 1
        ? nameOf(first.step)
        : first || rects.size === 0
          ? counted(members.length, "step")
          : counted(rects.size, "frame")
    }`;
    if (!first && rects.size === 0) return { workflow, label };
    const left = Math.min(...members.map((member) => member.column), ...[...rects.values()].map((box) => box.left));
    const top = Math.min(...members.map((member) => member.row), ...[...rects.values()].map((box) => box.top));

    // The steps, under ids that are free here, in rows below everything; and the frames, likewise.
    const nodeIds: string[] = Object.keys(graph.nodes);
    const renamed = new Map<string, NodeId>();
    const nodes: Record<NodeId, ReadonlyStepNode> = { ...graph.nodes };
    const grid = gridOf(layout);
    for (const member of members) {
      const id: NodeId = freshId("node_", nodeIds);
      nodeIds.push(id);
      renamed.set(member.id, id);
      nodes[id] = member.step;
      grid.steps.set(id, { column: member.column - left, row: layout.rows.length + member.row - top, span: member.span });
    }
    const frames: Record<FrameId, DeepReadonly<Frame>> = { ...layout.frames };
    const framed: FrameId[] = [];
    for (const [copiedId, frame] of copiedFrames) {
      const box = rects.get(copiedId);
      if (!box) continue;
      const id: FrameId = freshId("frame_", Object.keys(frames));
      // (its columns and rows are named once the layout has them all: laidOut puts them in)
      frames[id] = frame;
      framed.push(id);
      const down = layout.rows.length - top;
      grid.frames.set(id, { left: box.left - left, right: box.right - left, top: box.top + down, bottom: box.bottom + down });
    }
    const edges: Record<EdgeId, ReadonlyWorkflow["graph"]["edges"][EdgeId]> = { ...graph.edges };
    for (const edge of Object.values(copied.graph.edges)) {
      const from = renamed.get(edge.from.node);
      const to = renamed.get(edge.to.node);
      if (from === undefined || to === undefined) continue;
      const line = { from: { node: from, port: edge.from.port }, to: { node: to, port: edge.to.port } };
      if (connectProblem({ nodes, edges }, line.from, line.to) !== undefined) continue;
      edges[freshId("edge_", Object.keys(edges))] = line;
    }
    const below: ReadonlyWorkflow = { ...workflow, graph: { nodes, edges }, layout: laidOut(grid, frames) };
    if (!at) return { workflow: below, label };

    // From there to the cell asked for, as a move: the rows they were put in go as they are left empty.
    const taken = occupants(layout);
    const here = frameBoxes(layout);
    const free =
      members.every((member) =>
        Array.from({ length: member.span }, (_, covered) =>
          cellKey(at.column + member.column - left, at.row + member.row - top + covered),
        ).every((cell) => !taken.has(cell)),
      ) &&
      [...rects.values()].every((box) => {
        for (let column = box.left; column <= box.right; column++) {
          for (let row = box.top; row <= box.bottom; row++) {
            const [toColumn, toRow] = [at.column + column - left, at.row + row - top];
            if (taken.has(cellKey(toColumn, toRow)) || frameAt(here, toColumn, toRow) !== undefined) return false;
          }
        }
        return true;
      });
    const anchor = first && renamed.get(first.id);
    if (!first || anchor === undefined) {
      // frames with nothing in them: where they are asked for if all of it is free, and else left below everything
      const [frame] = framed;
      const box = frame === undefined ? undefined : grid.frames.get(frame);
      if (!free || frame === undefined || !box) return { workflow: below, label };
      const to = { column: at.column + box.left, row: at.row + box.top - layout.rows.length };
      return { workflow: moveFrames(framed, frame, to)(below).workflow, label };
    }
    // just below that cell's row: below the whole of the step in it, if there is one
    const inCell = taken.get(cellKey(at.column, at.row));
    const under = inCell === undefined ? undefined : boxes(layout).get(inCell);
    const column = at.column + first.column - left;
    const target: MoveTarget = free
      ? { kind: "cell", column, row: at.row + first.row - top }
      : { kind: "rows", column, row: under ? under.row + under.span : at.row + 1 };
    return { workflow: moveSteps(renamed.values(), anchor, target, framed)(below).workflow, label };
  };
}

/** Sets one setting of a step. The value must be a valid one for that field of the step's tool. */
export function setParam(id: NodeId, field: string, value: unknown): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    if (step.tool === COMPOSITE.id) throw new EditError(`${id} is a composite: it has no settings of its own`);
    const tool = toolById(step.tool);
    const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
    const definition = Object.hasOwn(fields, field) ? fields[field] : undefined;
    if (!definition) throw new EditError(`${tool.name} has no setting "${field}"`);
    const errors = fieldValidator(definition).getErrors(value, `${id}.params.${field}`);
    if (errors.length > 0) throw new EditError(errors.join("; "));
    // (called what its control is called: tool/layout.ts, `names`)
    const label = `Change ${(shownField(tool, field) ?? definition).label}`;
    const params: Readonly<Record<string, unknown>> = step.params;
    // Settings are JSON values, so their text form (whatever order their keys are in) tells whether anything changed.
    if (canonicalJson(params[field]) === canonicalJson(value)) return { workflow, label };
    // Sound: the step keeps its tool, and the one value that changed was just checked against that tool's
    // field; the compiler cannot follow that through the union of all tools.
    const changed = { ...step, params: { ...params, [field]: value } } as ReadonlyStepNode;
    return { workflow: withStep(workflow, id, changed), label };
  };
}

/**
 * Sets every setting of a step at once, as one change: what a step body does that changes several of them
 * together (the margins of a crop, the frame picked by name), and the assistant's change of a step's settings
 * (server/src/assistant/operations.ts). `params` must be valid settings of the step's tool.
 */
export function setParams(id: NodeId, params: Readonly<Record<string, unknown>>, label: string): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    if (step.tool === COMPOSITE.id) throw new EditError(`${id} is a composite: it has no settings of its own`);
    const fields: Readonly<Record<string, FieldDefinition>> = toolById(step.tool).fields;
    const errors = fieldsValidator(fields).getErrors(params, `${id}.params`);
    if (errors.length > 0) throw new EditError(errors.join("; "));
    // only the tool's own settings, in the tool's order
    const kept = Object.fromEntries(Object.keys(fields).map((field) => [field, params[field]]));
    if (canonicalJson(kept) === canonicalJson(step.params)) return { workflow, label };
    // Sound: the step keeps its tool, and the values were just checked against that tool's fields.
    const changed = { ...step, params: kept } as ReadonlyStepNode;
    return { workflow: withStep(workflow, id, changed), label };
  };
}

/**
 * Sets a promoted setting of a composite step (by its position in `promoted`): the value goes into every
 * interior setting it stands for, so they agree afterwards even if they did not before. For a filter choice the
 * value is the name of one of `filters` (the user's, from the app's settings), and each interior setting gets
 * the part of that filter that it takes.
 */
export function setPromoted(id: NodeId, index: number, value: unknown, filters: readonly UserFilter[] = []): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    if (step.tool !== COMPOSITE.id) throw new EditError(`${id} is not a composite: it has no promoted settings`);
    const { params } = step;
    const setting = resolvePromoted(params, index, `${id}.promoted[${index}]`, filters);
    if (Array.isArray(setting)) throw new EditError(setting.join("; "));
    const errors = fieldValidator(setting.field).getErrors(value, `${id}.promoted[${index}]`);
    if (errors.length > 0) {
      if (!setting.filter) throw new EditError(errors.join("; "));
      const offered = setting.field.type === "enum" ? setting.field.options.map((option) => `"${option.value}"`).join(", ") : "";
      throw new EditError(
        `${id}.promoted[${index}] (${setting.field.label}) is set by choosing one of the filters in the app's settings that has a value for everything it sets (${offered || "there is none"}); got ${JSON.stringify(value)}`,
      );
    }
    const label = `Change ${setting.field.label}`;
    const filter = setting.filter ? filters.find((candidate) => candidate.name === value) : undefined;
    const changed = withPromotedValue(params, index, value, filter);
    return changed === params ? { workflow, label } : { workflow: withStep(workflow, id, { ...step, params: changed }), label };
  };
}

/**
 * `edit`, a change made inside the composite step `id` (to a step in it: `insideComposite`), and with it every
 * setting the composite shows whose interior settings the change left different from each other: each of those
 * set everywhere it stands for to the value the change gave the one it changed. What a step's picture hosted on
 * the composite does (a crop drawn on the picture of the first channel's crop) so reaches every step the
 * composite's control sets (the crops of the other channels), as a change of the control itself would. Only
 * settings of steps directly inside the composite are followed, neither a parameter of a Pixel math step nor a
 * part of a filter choice; a change that leaves them all alike is the change alone.
 */
export function insideCompositeTogether(id: NodeId, edit: WorkflowEdit): WorkflowEdit {
  return (workflow) => {
    const result = insideComposite(id, edit)(workflow);
    const before = workflow.graph.nodes[id];
    const after = result.workflow.graph.nodes[id];
    if (before?.tool !== COMPOSITE.id || after?.tool !== COMPOSITE.id || after === before) return result;
    const valueAt = (params: DeepReadonly<CompositeParams>, target: Readonly<PromotedTarget>): unknown => {
      const inner = Object.hasOwn(params.graph.nodes, target.node) ? params.graph.nodes[target.node] : undefined;
      if (!inner || inner.tool === COMPOSITE.id) return undefined;
      const values: Readonly<Record<string, unknown>> = inner.params;
      return values[target.field];
    };
    let params = after.params;
    params.promoted.forEach((setting, index) => {
      const plain = setting.targets.filter((target) => target.of === undefined && target.parameter === undefined);
      if (plain.length < 2 || plain.length !== setting.targets.length) return;
      const changed = plain.find(
        (target) =>
          canonicalJson(valueAt(before.params, target)) !== canonicalJson(valueAt(params, target)) && valueAt(params, target) !== undefined,
      );
      if (!changed) return;
      const value = valueAt(params, changed);
      if (plain.every((target) => canonicalJson(valueAt(params, target)) === canonicalJson(value))) return;
      params = withPromotedValue(params, index, value, undefined);
    });
    if (params === after.params) return result;
    return { workflow: withStep(result.workflow, id, { ...after, params }), label: result.label };
  };
}

/**
 * The inside of a composite with `value` in every interior setting its promoted setting `index` stands for;
 * where that is a setting of a composite inside, in what that one stands for in turn. A setting that takes a
 * part of a filter gets that part of `filter`. `params` itself if they all hold what they should already.
 */
function withPromotedValue(
  params: DeepReadonly<CompositeParams>,
  index: number,
  value: unknown,
  filter: UserFilter | undefined,
): DeepReadonly<CompositeParams> {
  const nodes: Record<string, ReadonlyStepNode> = { ...params.graph.nodes };
  let changed = false;
  for (const target of params.promoted[index]?.targets ?? []) {
    const inner = nodes[target.node];
    if (!inner) continue;
    const whole = target.of === "filter";
    if (target.of !== undefined && !filter) continue;
    const wanted: unknown = target.of === undefined || target.of === "filter" ? value : filter?.[target.of];
    if (inner.tool === COMPOSITE.id) {
      const within = withPromotedValue(inner.params, promotedIndex(inner.params, target.field), wanted, whole ? filter : undefined);
      if (within === inner.params) continue;
      nodes[target.node] = { ...inner, params: within };
    } else {
      const values: Readonly<Record<string, unknown>> = inner.params;
      if (target.parameter !== undefined) {
        // one parameter of the step: written into the text, the rest of which stays as it was typed
        const text = values[target.field];
        const written =
          typeof text === "string" && typeof wanted === "number" ? withParameterValue(text, target.parameter, wanted) : undefined;
        if (written === undefined || written === text) continue;
        nodes[target.node] = { ...inner, params: { ...values, [target.field]: written } } as ReadonlyStepNode;
        changed = true;
        continue;
      }
      if (canonicalJson(values[target.field]) === canonicalJson(wanted)) continue;
      // Sound: the interior step keeps its tool, and the value is valid for the field: the merged field accepts
      // only what each target's own field accepts (mergeFields), and a filter is offered only if each of the
      // settings it sets can take its part of it (promoted.ts).
      nodes[target.node] = { ...inner, params: { ...values, [target.field]: wanted } } as ReadonlyStepNode;
    }
    changed = true;
  }
  return changed ? { ...params, graph: { ...params.graph, nodes } } : params;
}

/**
 * Shows one setting of a step inside the composite step `id` on the composite itself, under `name` (empty: the
 * name the setting has in its step), or, with no name, stops showing it there. Settings shown under one name
 * are one setting of the composite where they can be, and get names of their own where they cannot: see
 * `promote` (promoted.ts), also for `of`: what the setting takes of the filter chosen on the composite, where it
 * is part of a filter choice (null: it is not). The setting's value is not changed.
 */
export function promoteSetting(
  id: NodeId,
  target: Readonly<PromotedTarget>,
  name: string | undefined,
  of?: FilterTake | null,
): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    if (step.tool !== COMPOSITE.id) throw new EditError(`${id} is not a composite: it has no promoted settings`);
    const promoted = promote(step.params, target, name, of);
    if (typeof promoted === "string") throw new EditError(promoted);
    const label = name === undefined ? `Stop showing a setting on ${nameOf(step)}` : `Show a setting on ${nameOf(step)}`;
    if (promoted === step.params.promoted) return { workflow, label };
    return { workflow: withStep(workflow, id, { ...step, params: { ...step.params, promoted } }), label };
  };
}

/**
 * Gives the control that the composite step `id` shows for one setting of a step inside the ends of its slider
 * (a number: `withRange` in promoted.ts), or with no range takes them away. The setting's value is not changed.
 */
export function setPromotedRange(id: NodeId, target: Readonly<PromotedTarget>, range: PromotedRange | undefined): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    if (step.tool !== COMPOSITE.id) throw new EditError(`${id} is not a composite: it has no promoted settings`);
    const promoted = withRange(step.params, target, range);
    if (typeof promoted === "string") throw new EditError(promoted);
    const label = `Change the range of a setting on ${nameOf(step)}`;
    if (promoted === step.params.promoted) return { workflow, label };
    return { workflow: withStep(workflow, id, { ...step, params: { ...step.params, promoted } }), label };
  };
}

/** Gives a step a name of the user's own; an empty one takes it away, and the step shows its tool's name again. */
export function renameStep(id: NodeId, name: string): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    const label = name.trim();
    if ((step.label ?? "") === label) return { workflow, label: "Rename step" };
    // (what a step of a shared workflow carries of its run stays with it: imported.ts)
    const kept = {
      tool: step.tool,
      params: step.params,
      ...(step.tool !== COMPOSITE.id && step.imported !== undefined ? { imported: step.imported } : {}),
    };
    // Sound: same tool, same params; only the label differs.
    const renamed = (label === "" ? kept : { ...kept, label }) as ReadonlyStepNode;
    return { workflow: withStep(workflow, id, renamed), label: label === "" ? "Remove step name" : "Rename step" };
  };
}

function withEdge(workflow: ReadonlyWorkflow, from: Readonly<OutputRef>, to: Readonly<InputRef>): ReadonlyWorkflow {
  const problem = connectProblem(workflow.graph, from, to);
  if (problem !== undefined) throw new EditError(problem);
  const id: EdgeId = freshId("edge_", Object.keys(workflow.graph.edges));
  const edge = { from: { node: from.node, port: from.port }, to: { node: to.node, port: to.port } };
  return { ...workflow, graph: { ...workflow.graph, edges: { ...workflow.graph.edges, [id]: edge } } };
}

/** Draws a line from an output port to an input port. Only the graph changes: no step moves. See connect.ts for what is allowed. */
export function connect(from: Readonly<OutputRef>, to: Readonly<InputRef>): WorkflowEdit {
  return (workflow) => ({
    workflow: withEdge(workflow, from, to),
    label: `Connect ${nameOf(stepAt(workflow, from.node))} to ${nameOf(stepAt(workflow, to.node))}`,
  });
}

/**
 * An edit that adds a step (`add`: addStep, insertStepInRow, ...) and, as part of the same change, draws a
 * line from `from` to the new step's first input that can take one. A step with no such input is just added.
 */
export function addStepConnected(from: Readonly<OutputRef>, add: WorkflowEdit): WorkflowEdit {
  return (workflow) => {
    const added = add(workflow);
    const to = eligibleInputs(added.workflow.graph, from).find((input) => !Object.hasOwn(workflow.graph.nodes, input.node));
    return to ? { workflow: withEdge(added.workflow, from, to), label: added.label } : added;
  };
}

/** `graph` without one line: what the other end of that line may be moved to is decided as if it were not there. */
export function withoutEdge(graph: ReadonlyWorkflow["graph"], id: EdgeId): ReadonlyWorkflow["graph"] {
  const { [id]: _removed, ...edges } = graph.edges;
  return { ...graph, edges };
}

/**
 * Moves one end of a line, or both, to another port: the line stays the same line. The ends it gets must be
 * ones a new line could be drawn between if this one were not there (connect.ts), so it cannot close a loop.
 */
export function reconnect(id: EdgeId, ends: { readonly from?: Readonly<OutputRef>; readonly to?: Readonly<InputRef> }): WorkflowEdit {
  return (workflow) => {
    const edge = Object.hasOwn(workflow.graph.edges, id) ? workflow.graph.edges[id] : undefined;
    if (!edge) throw new EditError(`there is no line ${id}`);
    const from = ends.from ?? edge.from;
    const to = ends.to ?? edge.to;
    const label = `Reconnect ${nameOf(stepAt(workflow, from.node))} to ${nameOf(stepAt(workflow, to.node))}`;
    const same = from.node === edge.from.node && from.port === edge.from.port && to.node === edge.to.node && to.port === edge.to.port;
    if (same) return { workflow, label };
    const problem = connectProblem(withoutEdge(workflow.graph, id), from, to);
    if (problem !== undefined) throw new EditError(problem);
    const moved = { from: { node: from.node, port: from.port }, to: { node: to.node, port: to.port } };
    return { workflow: { ...workflow, graph: { ...workflow.graph, edges: { ...workflow.graph.edges, [id]: moved } } }, label };
  };
}

/** Gives the workflow its title (surrounding spaces dropped); an empty one leaves it untitled. */
export function renameWorkflow(title: string): WorkflowEdit {
  return (workflow) => {
    const trimmed = title.trim();
    const label = "Rename workflow";
    return trimmed === workflow.title ? { workflow, label } : { workflow: { ...workflow, title: trimmed }, label };
  };
}

/**
 * The sub-workflow inside the composite step `id`, in the form of a workflow of its own, titled with the
 * step's name: what the editor shows, and edits, once the step is opened. Undefined if there is no such step
 * or it is not a composite.
 */
export function interior(workflow: ReadonlyWorkflow, id: NodeId): ReadonlyWorkflow | undefined {
  const step = Object.hasOwn(workflow.graph.nodes, id) ? workflow.graph.nodes[id] : undefined;
  if (step?.tool !== COMPOSITE.id) return undefined;
  return { format: WORKFLOW_FORMAT, version: WORKFLOW_VERSION, title: nameOf(step), graph: step.params.graph, layout: step.params.layout };
}

/**
 * The lines of `graph` that still fit the ports of the composite step `id` after it changed inside: a line
 * to or from a port that is gone does not, nor one that now carries a set of files into a single-file port,
 * nor a second line into an input that now takes one file (the first one, in the order the lines are kept in,
 * stays). All other lines are kept as they are.
 *
 * A port changes its kind without being touched: it is read from the lines inside (ports.ts), so drawing a
 * line from an Input step to a single-file port makes the composite's port a single-file one, and a second
 * line into an Output step, or one that carries a set, makes its port a set. What is left is a consistent
 * graph whatever was taken away: the lines judged here are the only ones whose ends changed, and an Input or
 * Output step of this level that one of them ended on takes its kind from what is still there.
 */
function fittingEdges(graph: ReadonlyWorkflow["graph"], id: NodeId): ReadonlyWorkflow["graph"]["edges"] {
  const nodes = new Map<string, ReadonlyStepNode>(Object.entries(graph.nodes));
  const portsAt = (node: string) => {
    const step = nodes.get(node);
    return step && portsOf(step, { graph, id: node });
  };
  const taken = new Set<string>();
  const all = Object.entries(graph.edges);
  const kept = all.filter(([, edge]) => {
    if (edge.from.node !== id && edge.to.node !== id) return true;
    const source = portsAt(edge.from.node)?.outputs.find((port) => port.id === edge.from.port);
    const target = portsAt(edge.to.node)?.inputs.find((port) => port.id === edge.to.port);
    if (!source || !target || !takes(target, source.kind)) return false;
    if (edge.to.node !== id || takes(target, "fileset")) return true;
    if (taken.has(edge.to.port)) return false;
    taken.add(edge.to.port);
    return true;
  });
  return kept.length === all.length ? graph.edges : Object.fromEntries(kept);
}

const OUTSIDE = / \((\d+) lines? outside removed\)$/;

/** `label` saying also that `lines` lines outside the composite went with the edit, added to those it says went already (further in). */
function withOutside(label: string, lines: number): string {
  if (lines === 0) return label;
  const earlier = Number(OUTSIDE.exec(label)?.[1] ?? 0);
  return `${label.replace(OUTSIDE, "")} (${counted(earlier + lines, "line")} outside removed)`;
}

/**
 * An edit made inside the composite step `id`: `edit` is applied to the sub-workflow in it (see interior),
 * and the result is the workflow with that step changed. Nested, this reaches any depth:
 * `insideComposite(a, insideComposite(b, edit))` edits the inside of `b`, which is inside `a`.
 *
 * What is outside the step and depends on what was changed follows, as part of the same change: a promoted
 * setting loses the interior steps that were removed, and the settings of a composite inside that it no longer
 * shows under that name (and goes when none is left: standingPromoted), and a line to the step
 * goes if its port did (the Input or Output step was removed) or no longer takes it (see fittingEdges: a
 * line drawn or removed inside can be enough for that). Undoing the edit brings those lines back, and since
 * they are nowhere to be seen while the composite is open, the label says how many went: "Connect Input to
 * Pick one frame (2 lines outside removed)".
 * The title of the sub-workflow is the step's name and is not changed this way (renameStep does that).
 */
export function insideComposite(id: NodeId, edit: WorkflowEdit): WorkflowEdit {
  return (workflow) => {
    const step = stepAt(workflow, id);
    const inside = interior(workflow, id);
    if (step.tool !== COMPOSITE.id || !inside) throw new EditError(`${id} is not a composite: there is nothing inside it`);
    const { workflow: after, label } = edit(inside);
    if (after.graph === inside.graph && after.layout === inside.layout) return { workflow, label };
    const promoted = standingPromoted({ graph: after.graph, layout: after.layout, promoted: step.params.promoted });
    const changed = withStep(workflow, id, { ...step, params: { graph: after.graph, layout: after.layout, promoted } });
    const edges = fittingEdges(changed.graph, id);
    const removed = Object.keys(changed.graph.edges).length - Object.keys(edges).length;
    return { workflow: { ...changed, graph: { ...changed.graph, edges } }, label: withOutside(label, removed) };
  };
}

/** The steps of `ids` that are in the workflow. */
function present(workflow: ReadonlyWorkflow, ids: Iterable<NodeId>): Set<NodeId> {
  return new Set([...ids].filter((id) => Object.hasOwn(workflow.graph.nodes, id)));
}

/**
 * Why the steps `ids` cannot be made into one composite step (groupSteps), or undefined if they can. They can
 * when there are two or more, none is an Input, Output or display step (those are the ports of the composite
 * they are in already, and what it shows), and no other step is between them: one that reads from one of them
 * and feeds another, directly or through others, would both feed the composite and be fed by it, which is a loop.
 * They need not be joined to each other.
 */
export function groupProblem(workflow: ReadonlyWorkflow, ids: Iterable<NodeId>): string | undefined {
  const { graph } = workflow;
  const chosen = present(workflow, ids);
  const members = new Set<string>(chosen);
  if (chosen.size < 2) return "it takes two or more steps to make a composite";
  for (const id of chosen) {
    const step = stepAt(workflow, id);
    if (isCompositeOnly(step)) return `${nameOf(step)} belongs to the composite it is in`;
  }
  const feeds = new Map<string, string[]>();
  for (const edge of Object.values(graph.edges)) {
    const targets = feeds.get(edge.from.node);
    if (targets) targets.push(edge.to.node);
    else feeds.set(edge.from.node, [edge.to.node]);
  }
  // From the chosen steps onwards through steps that are not chosen: arriving at a chosen one again is the loop.
  const seen = new Set<string>();
  const queue = [...chosen].flatMap((id) => feeds.get(id) ?? []).filter((id) => !members.has(id));
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    for (const target of feeds.get(next) ?? []) {
      if (!members.has(target)) queue.push(target);
      else {
        const between = nodeAt(graph, next);
        return `${between ? nameOf(between) : next} is between them and is not one of them`;
      }
    }
  }
  return undefined;
}

/** A port of the composite that groupSteps makes: the Input or Output step that stands for it inside, and the row it is wanted in. */
interface Boundary {
  readonly id: NodeId;
  readonly row: number;
}

/** The rows the boundary steps of one column get, each spanning `span` rows: each the row it wants, or the first free one below it. In the order given. */
function boundaryRows(steps: readonly Boundary[], span: number): Map<NodeId, number> {
  const rows = new Map<NodeId, number>();
  let free = 0;
  for (const step of [...steps].sort((a, b) => a.row - b.row)) {
    const row = Math.max(step.row, free);
    free = row + span;
    rows.set(step.id, row);
  }
  return rows;
}

/**
 * Makes one composite step of the steps `ids` (see groupProblem for which steps that can be done with): they
 * and the lines between them move into a new composite step, which takes the place of the first of them (in
 * the layout's reading order); nothing else on the canvas moves. Throws EditError if they cannot be grouped.
 *
 * Inside, the steps keep their ids, their settings and their arrangement. What joined them to the rest becomes
 * the composite's ports:
 *  - every output outside that one or more of them read is an Input step, in a new first column (which is why
 *    the steps sit one column further right than they did), in the row of the first step it feeds;
 *  - every output of theirs that is read outside is an Output step, in a new last column, in the row of the
 *    step it comes from. So is the first output of a step that feeds nothing at all: it is the end of what
 *    was grouped, and its result is what the composite is most likely for.
 * The lines outside stay the lines they were, now to and from those ports (several from one output into the
 * group are one line to its Input step). Every port has the kind it had: ports.ts reads it from the lines inside.
 */
export function groupSteps(ids: Iterable<NodeId>): WorkflowEdit {
  return (workflow) => {
    const problem = groupProblem(workflow, ids);
    if (problem !== undefined) throw new EditError(problem);
    const { graph, layout } = workflow;
    const chosen = present(workflow, ids);
    const at = positions(layout);
    const members = placed(layout).filter((step) => chosen.has(step.id));
    const first = members[0];
    if (!first) throw new EditError("the steps are not on the canvas");
    const inputStep = newStep(INPUT.id);
    const outputStep = newStep(OUTPUT.id);
    const inputSpan = expectedSpan(inputStep);
    const outputSpan = expectedSpan(outputStep);
    const left = Math.min(...members.map((step) => step.column));
    const top = Math.min(...members.map((step) => step.row));
    const rowOf = (id: NodeId): number => (at.get(id)?.row ?? top) - top;

    const nodeIds: string[] = Object.keys(graph.nodes);
    const newNode = (): NodeId => {
      const id: NodeId = freshId("node_", nodeIds);
      nodeIds.push(id);
      return id;
    };
    const edgeIds: string[] = Object.keys(graph.edges);
    const newEdge = (): EdgeId => {
      const id: EdgeId = freshId("edge_", edgeIds);
      edgeIds.push(id);
      return id;
    };
    const composite = newNode();
    const inPort: OutputPortId = INPUT.outputs[0].id;
    const outPort: InputPortId = OUTPUT.inputs[0].id;

    // Sound: the keys of graph.edges are edge ids; Object.entries widens them to string.
    const lines = Object.entries(graph.edges) as [EdgeId, ReadonlyWorkflow["graph"]["edges"][EdgeId]][];
    const inner: Record<EdgeId, ReadonlyWorkflow["graph"]["edges"][EdgeId]> = {};
    const outer: Record<EdgeId, ReadonlyWorkflow["graph"]["edges"][EdgeId]> = {};
    /** By the output they stand for: one outside for an Input step, one of the chosen steps' for an Output step. */
    const inputs = new Map<string, Boundary>();
    const outputs = new Map<string, Boundary>();
    const outputFor = (from: Readonly<OutputRef>): Boundary => {
      const key = `${from.node} ${from.port}`;
      let output = outputs.get(key);
      if (!output) {
        output = { id: newNode(), row: rowOf(from.node) };
        outputs.set(key, output);
        inner[newEdge()] = { from, to: { node: output.id, port: outPort } };
      }
      return output;
    };
    for (const [id, edge] of lines) {
      const fromInside = chosen.has(edge.from.node);
      const toInside = chosen.has(edge.to.node);
      if (fromInside && toInside) inner[id] = edge;
      else if (toInside) {
        const key = `${edge.from.node} ${edge.from.port}`;
        let input = inputs.get(key);
        if (!input) {
          input = { id: newNode(), row: rowOf(edge.to.node) };
          inputs.set(key, input);
          outer[id] = { from: edge.from, to: { node: composite, port: boundaryInputPort(input.id) } };
        }
        inner[id] = { from: { node: input.id, port: inPort }, to: edge.to };
      } else if (fromInside) {
        outer[id] = { from: { node: composite, port: boundaryOutputPort(outputFor(edge.from).id) }, to: edge.to };
      } else outer[id] = edge;
    }
    for (const { id } of members) {
      if (lines.some(([, edge]) => edge.from.node === id)) continue;
      const port = portsOf(stepAt(workflow, id)).outputs[0];
      if (port) outputFor({ node: id, port: port.id });
    }

    const shift = inputs.size > 0 ? 1 : 0;
    const last = shift + Math.max(...members.map((step) => step.column)) - left + 1;
    const inputRows = boundaryRows([...inputs.values()], inputSpan);
    const outputRows = boundaryRows([...outputs.values()], outputSpan);
    const nodes: Record<NodeId, ReadonlyStepNode> = {};
    const inside = new Map<NodeId, Box>();
    const put = (id: NodeId, step: ReadonlyStepNode, column: number, row: number, span: number): void => {
      nodes[id] = step;
      inside.set(id, { column, row, span });
    };
    for (const [id, row] of inputRows) put(id, inputStep, 0, row, inputSpan);
    for (const step of members) put(step.id, stepAt(workflow, step.id), shift + step.column - left, step.row - top, step.span);
    for (const [id, row] of outputRows) put(id, outputStep, last, row, outputSpan);

    const grouped: ReadonlyStepNode = {
      tool: COMPOSITE.id,
      params: {
        graph: { nodes, edges: inner },
        layout: laidOut({ steps: inside, frames: new Map(), columns: [], rows: [], layout: { columns: [], rows: [], cells: {} } }),
        promoted: [],
      },
    };
    // In the place of the first of them, as tall as it is expected to be if what is under it leaves it the room
    // (and the frame it is in, or the one under it: it is in a frame with all its rows or with none).
    const grid = gridOf(layout);
    const around = grid.steps;
    for (const id of chosen) around.delete(id);
    const taken = [...around.values()];
    const own = frameOf(grid, first);
    let span = 1;
    const wanted = expectedSpan(grouped);
    while (
      span < wanted &&
      !taken.some((other) => overlaps(other, { column: first.column, row: first.row + span, span: 1 })) &&
      frameAt(grid.frames, first.column, first.row + span) === own
    )
      span++;
    around.set(composite, { column: first.column, row: first.row, span });
    const gone = new Set<string>(chosen);
    const kept = Object.fromEntries(Object.entries(graph.nodes).filter(([id]) => !gone.has(id)));
    return {
      workflow: {
        ...workflow,
        graph: { nodes: { ...kept, [composite]: grouped }, edges: outer },
        layout: laidOut(grid),
      },
      label: `Combine ${chosen.size} steps into a composite`,
    };
  };
}

/**
 * Why the step `id` cannot be expanded into the steps inside it (ungroupStep), or undefined if it can: it must
 * be a composite with at least one step inside that is not one of its ports or what it shows.
 */
export function ungroupProblem(workflow: ReadonlyWorkflow, id: NodeId): string | undefined {
  const step = nodeAt(workflow.graph, id);
  if (!step) return `there is no step ${id}`;
  if (step.tool !== COMPOSITE.id) return `${nameOf(step)} is not a composite`;
  if (Object.values(step.params.graph.nodes).every(isCompositeOnly)) return `there are no steps inside ${nameOf(step)}`;
  return undefined;
}

/** One end of a line that ungroupStep draws, and the line outside the composite it came along, if it did. */
interface End<Ref> {
  readonly ref: Ref;
  readonly via?: EdgeId;
}

/**
 * Puts the steps inside the composite step `id` in its place (the opposite of groupSteps): they and the lines
 * between them move out into the workflow around it, and the composite is gone. Throws EditError if `id` is
 * not a composite with steps inside.
 *
 * Its ports go with it, and the lines through them become lines from end to end: what fed an input of the
 * composite now feeds every step its Input step fed, and what read an output now reads whatever was connected
 * to its Output step (so a line from an Input step straight to an Output step joins what was outside on both
 * sides). The same line is not drawn twice. What the composite showed of itself (its display steps and its
 * promoted settings) goes too; the settings keep the values they have, in the steps. A step keeps its id
 * unless a step outside has it, and a line the id of the line it was or continues, where that is free.
 *
 * The steps keep their arrangement, the top left of it where the composite was. What is in the way is moved
 * as a whole, so that what was aligned stays aligned: where a column the steps need has something in their
 * rows, a new column is put in there, moving everything from there on right, and likewise a new row for a row
 * that has something in their columns. Cells that are free are used as they are.
 */
export function ungroupStep(id: NodeId): WorkflowEdit {
  return (workflow) => {
    const problem = ungroupProblem(workflow, id);
    const step = stepAt(workflow, id);
    if (problem !== undefined || step.tool !== COMPOSITE.id) throw new EditError(problem ?? `${id} is not a composite`);
    const { graph, layout } = workflow;
    const inside = step.params;
    const toolOf = (node: string): string | undefined => nodeAt(inside.graph, node)?.tool;
    const members = placed(inside.layout).filter((member) => {
      const node = nodeAt(inside.graph, member.id);
      return node !== undefined && !isCompositeOnly(node);
    });

    // The steps, under ids that nothing outside has.
    const nodeIds: string[] = [...Object.keys(graph.nodes), ...members.map((member) => member.id)];
    const renamed = new Map<string, NodeId>();
    const nodes: Record<NodeId, ReadonlyStepNode> = {};
    for (const member of members) {
      let name = member.id;
      if (Object.hasOwn(graph.nodes, name)) {
        name = freshId("node_", nodeIds);
        nodeIds.push(name);
      }
      renamed.set(member.id, name);
      nodes[name] = stepAt({ ...workflow, graph: inside.graph }, member.id);
    }

    // The lines: those that have nothing to do with the composite as they are, then every line inside, from
    // what its start stands for out here to what its end stands for.
    // Sound: the keys of `edges` are edge ids; Object.entries widens them to string.
    type Edge = ReadonlyWorkflow["graph"]["edges"][EdgeId];
    const outside = Object.entries(graph.edges) as [EdgeId, Edge][];
    const edges: Record<EdgeId, Edge> = {};
    const drawn = new Set<string>();
    const lineKey = (edge: Edge): string => `${edge.from.node} ${edge.from.port} ${edge.to.node} ${edge.to.port}`;
    for (const [edgeId, edge] of outside) {
      if (edge.from.node === id || edge.to.node === id) continue;
      edges[edgeId] = edge;
      drawn.add(lineKey(edge));
    }
    const sourcesOf = (from: Readonly<OutputRef>): End<Readonly<OutputRef>>[] => {
      if (toolOf(from.node) === INPUT.id) {
        const port = boundaryInputPort(from.node);
        return outside.filter(([, edge]) => edge.to.node === id && edge.to.port === port).map(([via, edge]) => ({ ref: edge.from, via }));
      }
      const node = renamed.get(from.node);
      return node === undefined ? [] : [{ ref: { node, port: from.port } }];
    };
    const targetsOf = (to: Readonly<InputRef>): End<Readonly<InputRef>>[] => {
      if (toolOf(to.node) === OUTPUT.id) {
        const port = boundaryOutputPort(to.node);
        return outside.filter(([, edge]) => edge.from.node === id && edge.from.port === port).map(([via, edge]) => ({ ref: edge.to, via }));
      }
      const node = renamed.get(to.node);
      return node === undefined ? [] : [{ ref: { node, port: to.port } }];
    };
    for (const [edgeId, edge] of Object.entries(inside.graph.edges) as [EdgeId, Edge][]) {
      for (const source of sourcesOf(edge.from)) {
        for (const target of targetsOf(edge.to)) {
          const line = { from: source.ref, to: target.ref };
          if (drawn.has(lineKey(line))) continue;
          drawn.add(lineKey(line));
          const free = [target.via, source.via, edgeId].find((candidate) => candidate !== undefined && !Object.hasOwn(edges, candidate));
          edges[free ?? freshId("edge_", Object.keys(edges))] = line;
        }
      }
    }

    // The layout: room is made where the composite is, and the steps go there as they are arranged inside.
    const grid = gridOf(layout);
    const at = grid.steps;
    const place = at.get(id);
    const first = members[0];
    if (!place || !first) throw new EditError(`${id} is not on the canvas`);
    at.delete(id);
    const left = Math.min(...members.map((member) => member.column));
    const top = Math.min(...members.map((member) => member.row));
    const width = Math.max(...members.map((member) => member.column)) - left + 1;
    const height = Math.max(...members.map((member) => member.row + member.span)) - top;
    // In a frame, the steps are in it: it grows to the right and down as far as they need, what is there making way.
    const own = frameOf(grid, place);
    const frame = own === undefined ? undefined : grid.frames.get(own);
    if (own !== undefined && frame) {
      if (place.column + width - 1 > frame.right) {
        const member = membership(grid);
        frame.right = place.column + width - 1;
        pushOutside(grid, { ids: [own] }, member);
      }
      insertRows(grid, frame.bottom + 1, place.row + height - 1 - frame.bottom, { into: own, ids: "never" });
    }
    // (another frame is in the way like a step: one that starts in their columns moves right, one that starts in their rows down)
    const others = (): Box[] => [...at.values()];
    const frames = (): [FrameId, FrameBox][] => [...grid.frames].filter(([other]) => other !== own);
    for (let column = place.column + 1; column < place.column + width; column++) {
      const step = others().some((cell) => overlaps(cell, { column, row: place.row, span: height }));
      const framed = frames().some(([, box]) => box.left === column && box.top < place.row + height && place.row <= box.bottom);
      if (step || framed) insertColumns(grid, column, 1);
    }
    for (let row = place.row + 1; row < place.row + height; row++) {
      const step = others().some((cell) => cell.row === row && cell.column >= place.column && cell.column < place.column + width);
      const framed = frames().some(([, box]) => box.top === row && box.left < place.column + width && place.column <= box.right);
      if (step || framed) insertRows(grid, row, 1, { ids: "never" });
    }
    const out: NodeId[] = [];
    for (const member of members) {
      const name = renamed.get(member.id);
      if (name === undefined) continue;
      out.push(name);
      at.set(name, { column: place.column + member.column - left, row: place.row + member.row - top, span: member.span });
    }
    // (what is still in the way, a step that reaches down into their rows from above them, moves right)
    settleLanded(grid, out);

    const kept = Object.fromEntries(Object.entries(graph.nodes).filter(([node]) => node !== id));
    return {
      workflow: { ...workflow, graph: { nodes: { ...kept, ...nodes }, edges }, layout: laidOut(grid) },
      label: `Expand ${nameOf(step)}`,
    };
  };
}
