// The layout half of a workflow: where each step sits on the canvas, as structure rather than x/y. Ordered
// columns and rows, and in each (column, row) cell one step or nothing; pixel positions and sizes are
// computed from this. Nothing here is read by the executor, and no edit to an edge changes it.
//
// Every row is of one height, and a step is as many rows tall as its span says (docs/canvas.md, "Rows and
// spans"): its cell is the top one, and the cells under it, as far as it spans, are covered by it and hold
// nothing else.
import { isArray, isEqual, isInteger, isKeyedRecord, isObject, isOption, isSome, isString, type ValidatedType } from "../validator.ts";
import type { DeepReadonly } from "../tool/field.ts";
import { isColumnId, isFrameId, isNodeId, isRowId, type FrameId, type NodeId } from "./ids.ts";

/** The most rows a step may span. */
export const MAX_SPAN = 60;

/** The colours a frame can be: names, which the editor draws in the colours of its theme. */
export const FRAME_COLOURS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "grey"] as const;
export type FrameColour = (typeof FRAME_COLOURS)[number];
export const isFrameColour = isSome(
  isEqual("red"),
  isEqual("orange"),
  isEqual("yellow"),
  isEqual("green"),
  isEqual("teal"),
  isEqual("blue"),
  isEqual("purple"),
  isEqual("grey"),
);

/** The longest title a frame can have. */
export const MAX_FRAME_TITLE = 80;

/**
 * A frame: a rectangle of the canvas with a title and a colour, which says what the steps in it are there for
 * (docs/canvas.md, "Frames"). It is the cells from its first column and row to its last, and what is in those
 * cells is in the frame: nothing else says which steps are.
 */
export const isFrame = isObject({
  title: isString,
  colour: isFrameColour,
  columns: isObject({ first: isColumnId, last: isColumnId }),
  rows: isObject({ first: isRowId, last: isRowId }),
});
export type Frame = ValidatedType<typeof isFrame>;

export const isLayout = isObject({
  /** Column ids, left to right. */
  columns: isArray(isColumnId),
  /** Row ids, top to bottom. */
  rows: isArray(isRowId),
  /** cells[column][row] is the node whose top cell that is. A cell holds one node or none: an empty cell has no entry. */
  cells: isKeyedRecord(isColumnId, isKeyedRecord(isRowId, isNodeId)),
  /**
   * How many rows each step spans, from its cell down: a whole number from 1 to MAX_SPAN. A step with no entry
   * spans one row, and a layout in which every step does needs none of this.
   */
  spans: isOption(isKeyedRecord(isNodeId, isInteger)),
  /**
   * The frames, by id. No two share a cell, and a step is in a frame with all the rows it spans or with none
   * (consistency.ts). A layout without frames has none of this.
   */
  frames: isOption(isKeyedRecord(isFrameId, isFrame)),
});
export type Layout = ValidatedType<typeof isLayout>;

/** A layout that may be read but not changed: what the editor holds (edit.ts makes changed copies). */
export type ReadonlyLayout = DeepReadonly<Layout>;

/** How many rows a step spans: what the layout says, or one. */
export function spanOf(layout: Pick<ReadonlyLayout, "spans">, id: NodeId): number {
  const spans: Readonly<Record<string, number>> = layout.spans ?? {};
  const span = Object.hasOwn(spans, id) ? spans[id] : undefined;
  return span !== undefined && Number.isInteger(span) && span >= 1 ? Math.min(span, MAX_SPAN) : 1;
}

/** `spans` as a layout keeps them: only those above one, and nothing at all if there is none. */
export function keptSpans(spans: Iterable<readonly [NodeId, number]>): { spans?: Record<NodeId, number> } {
  const kept: Record<NodeId, number> = {};
  for (const [id, span] of spans) if (span > 1) kept[id] = Math.min(span, MAX_SPAN);
  return Object.keys(kept).length > 0 ? { spans: kept } : {};
}

/** A step in its place: its top cell, counted from 0, and how many rows it spans from there. */
export interface Placed {
  id: NodeId;
  column: number;
  row: number;
  span: number;
}

/**
 * The steps a layout places, in reading order: column by column, and top to bottom within a column. That is
 * the order in which lists of steps are shown, and the order of a composite's ports (ports.ts). Each comes
 * with its position, counted from 0, and its span.
 */
export function placed(layout: ReadonlyLayout): Placed[] {
  const steps: Placed[] = [];
  layout.columns.forEach((columnId, column) => {
    layout.rows.forEach((rowId, row) => {
      const id = layout.cells[columnId]?.[rowId];
      if (id !== undefined) steps.push({ id, column, row, span: spanOf(layout, id) });
    });
  });
  return steps;
}

/** The key of a cell by its position, for sets and maps of cells. */
export const cellKey = (column: number, row: number): string => `${column}:${row}`;

/** What is in every cell that is not free, by `cellKey`: a step's own cell and the cells it covers below it. */
export function occupants(layout: ReadonlyLayout): Map<string, NodeId> {
  const taken = new Map<string, NodeId>();
  for (const { id, column, row, span } of placed(layout)) {
    for (let covered = row; covered < row + span; covered++) taken.set(cellKey(column, covered), id);
  }
  return taken;
}

/** A frame's rectangle by position, counted from 0: its first and last column and row, all four inside it. */
export interface FrameBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The frames of a layout, in the order they are kept in. */
export function framesOf(layout: Pick<ReadonlyLayout, "frames">): [FrameId, DeepReadonly<Frame>][] {
  // sound: the keys of `frames` are frame ids; Object.entries widens them to string
  return Object.entries(layout.frames ?? {}) as [FrameId, DeepReadonly<Frame>][];
}

/** Where each frame of a layout is, by position. (A frame that names a column or row the layout has not is left out: there should be none.) */
export function frameBoxes(layout: ReadonlyLayout): Map<FrameId, FrameBox> {
  const boxes = new Map<FrameId, FrameBox>();
  for (const [id, frame] of framesOf(layout)) {
    const box = {
      left: layout.columns.indexOf(frame.columns.first),
      right: layout.columns.indexOf(frame.columns.last),
      top: layout.rows.indexOf(frame.rows.first),
      bottom: layout.rows.indexOf(frame.rows.last),
    };
    if (box.left >= 0 && box.right >= box.left && box.top >= 0 && box.bottom >= box.top) boxes.set(id, box);
  }
  return boxes;
}

/** Whether the cell at a column and row is in a frame's rectangle. */
export const inFrame = (box: Readonly<FrameBox>, column: number, row: number): boolean =>
  column >= box.left && column <= box.right && row >= box.top && row <= box.bottom;

/** The frame the cell at a column and row is in, if it is in one. */
export function frameAt(boxes: ReadonlyMap<FrameId, Readonly<FrameBox>>, column: number, row: number): FrameId | undefined {
  for (const [id, box] of boxes) if (inFrame(box, column, row)) return id;
  return undefined;
}

/** The frame each step of a layout is in; a step that is in none has no entry. */
export function framedSteps(layout: ReadonlyLayout): Map<NodeId, FrameId> {
  const boxes = frameBoxes(layout);
  const framed = new Map<NodeId, FrameId>();
  if (boxes.size === 0) return framed;
  for (const { id, column, row } of placed(layout)) {
    const frame = frameAt(boxes, column, row);
    if (frame !== undefined) framed.set(id, frame);
  }
  return framed;
}

/** The steps in each frame of a layout, in reading order; a frame with nothing in it has an empty list. */
export function frameMembers(layout: ReadonlyLayout): Map<FrameId, NodeId[]> {
  const members = new Map<FrameId, NodeId[]>(framesOf(layout).map(([id]) => [id, []]));
  const boxes = frameBoxes(layout);
  for (const { id, column, row } of placed(layout)) {
    const frame = frameAt(boxes, column, row);
    if (frame !== undefined) members.get(frame)?.push(id);
  }
  return members;
}

/**
 * The frames that go with steps that are moved, and where they are now: every frame that has steps in it, all
 * of which are among `ids` (moving all that is in a frame moves the frame: `moveSteps`), and the frames
 * `frames`, which are moved themselves.
 */
export function carriedFrames(layout: ReadonlyLayout, ids: Iterable<NodeId>, frames: Iterable<FrameId> = []): Map<FrameId, FrameBox> {
  const moved = new Set(ids);
  const named = new Set(frames);
  const boxes = frameBoxes(layout);
  const carried = new Map<FrameId, FrameBox>();
  for (const [id, members] of frameMembers(layout)) {
    const box = boxes.get(id);
    if (box && (named.has(id) || (members.length > 0 && members.every((member) => moved.has(member))))) carried.set(id, box);
  }
  return carried;
}

/** The steps that are moved when the steps `ids` and the frames `frames` are: those, and every step in one of the frames. */
export function movedSteps(layout: ReadonlyLayout, ids: Iterable<NodeId>, frames: Iterable<FrameId> = []): Set<NodeId> {
  const moved = new Set(ids);
  const named = new Set(frames);
  if (named.size > 0) for (const [id, frame] of framedSteps(layout)) if (named.has(frame)) moved.add(id);
  return moved;
}

/**
 * Why a rectangle cannot be a frame of this layout, or undefined if it can: it must be on the grid, share no
 * cell with another frame (`except`: the frame it is to be, which does not count), and cut no step in two (a
 * step that spans several rows is in it with all of them or with none).
 */
export function frameProblem(layout: ReadonlyLayout, box: Readonly<FrameBox>, except?: FrameId): string | undefined {
  for (const edge of [box.left, box.right, box.top, box.bottom]) {
    if (!Number.isInteger(edge) || edge < 0) return "a frame is a rectangle of whole cells";
  }
  if (box.right < box.left || box.bottom < box.top) return "a frame is at least one cell";
  for (const [id, other] of frameBoxes(layout)) {
    if (id === except) continue;
    if (box.left <= other.right && other.left <= box.right && box.top <= other.bottom && other.top <= box.bottom) {
      const title = layout.frames?.[id]?.title ?? "";
      return `it would overlap the frame ${title === "" ? id : `“${title}”`}`;
    }
  }
  for (const step of placed(layout)) {
    if (step.column < box.left || step.column > box.right) continue;
    const end = step.row + step.span - 1;
    const inside = step.row >= box.top && end <= box.bottom;
    const outside = end < box.top || step.row > box.bottom;
    if (!inside && !outside) return "it would cut a step in two: a step is in a frame with all of its rows";
  }
  return undefined;
}
