// Steps on the clipboard: what copying a selection puts there, and what a paste reads back.
//
// It is a piece of a workflow in the workflow's own form: the copied steps (with their settings; a composite
// with everything inside it), the lines that both start and end on one of them, the frames that go with them
// (the ones copied themselves, and the ones every step of which is copied), and their arrangement, moved to
// the top left corner of a grid of its own. A line to or from a step that was not copied is not part of it.
//
// On the clipboard it is JSON text, so it goes wherever text goes: into another workflow, another window,
// another machine. What comes back from there is checked like any file before it is used, and is put on the
// canvas by the edit `pasteSteps` (edit.ts), which gives the steps and lines ids that are free there.
import type { DeepReadonly } from "../tool/field.ts";
import { isEqual, isObject, refine, type ValidatedType } from "../validator.ts";
import { consistencyErrors } from "./consistency.ts";
import { isGraph, type ReadonlyStepNode } from "./graph.ts";
import type { ColumnId, FrameId, NodeId, RowId } from "./ids.ts";
import { carriedFrames, isLayout, keptSpans, movedSteps, placed, type Frame } from "./layout.ts";
import { nodeAt } from "./ports.ts";
import type { ReadonlyWorkflow } from "./workflow.ts";

export const CLIPBOARD_FORMAT = "fasterism/steps";
export const CLIPBOARD_VERSION = 2;

/** Copied steps: the right shape, and consistent the way a workflow is (every line between steps that are there, every step in one cell). */
export const isCopiedSteps = refine(
  isObject({
    format: isEqual(CLIPBOARD_FORMAT),
    version: isEqual(CLIPBOARD_VERSION),
    graph: isGraph,
    layout: isLayout,
  }),
  consistencyErrors,
);
export type CopiedSteps = ValidatedType<typeof isCopiedSteps>;
export type ReadonlyCopiedSteps = DeepReadonly<CopiedSteps>;

/**
 * The steps `ids` of a workflow as they go on the clipboard, with the lines between them; undefined if there
 * is nothing of it there. `frames` are frames that are copied too, each with every step in it; a frame whose
 * every step is copied goes with them anyway (`carriedFrames`, as when they are moved). The workflow is not
 * changed, and the copy shares its steps: both are only ever read.
 */
export function copySteps(
  workflow: ReadonlyWorkflow,
  ids: Iterable<NodeId>,
  frames: Iterable<FrameId> = [],
): ReadonlyCopiedSteps | undefined {
  const { graph, layout } = workflow;
  const named = [...frames];
  const chosen = movedSteps(layout, ids, named);
  const members = placed(layout).filter((step) => chosen.has(step.id) && nodeAt(graph, step.id) !== undefined);
  const carried = carriedFrames(
    layout,
    members.map((step) => step.id),
    named,
  );
  if (members.length === 0 && carried.size === 0) return undefined;
  const rects = [...carried.values()];
  const left = Math.min(...members.map((step) => step.column), ...rects.map((box) => box.left));
  const top = Math.min(...members.map((step) => step.row), ...rects.map((box) => box.top));
  const width = Math.max(...members.map((step) => step.column + 1), ...rects.map((box) => box.right + 1)) - left;
  const height = Math.max(...members.map((step) => step.row + step.span), ...rects.map((box) => box.bottom + 1)) - top;
  const columnAt = (column: number): ColumnId => `col_${column - left + 1}`;
  const rowAt = (row: number): RowId => `row_${row - top + 1}`;
  const nodes: Record<NodeId, ReadonlyStepNode> = {};
  const columns: ColumnId[] = Array.from({ length: width }, (_, n) => columnAt(left + n));
  const rows: RowId[] = Array.from({ length: height }, (_, n) => rowAt(top + n));
  const cells: Record<ColumnId, Record<RowId, NodeId>> = {};
  for (const { id, column, row } of members) {
    const step = nodeAt(graph, id);
    if (!step) continue;
    nodes[id] = step;
    cells[columnAt(column)] = { ...cells[columnAt(column)], [rowAt(row)]: id };
  }
  const copied = new Set<string>(Object.keys(nodes));
  const edges = Object.fromEntries(
    Object.entries(graph.edges).filter(([, edge]) => copied.has(edge.from.node) && copied.has(edge.to.node)),
  );
  const spans = keptSpans(members.map(({ id, span }) => [id, span]));
  const around: Record<FrameId, DeepReadonly<Frame>> = {};
  for (const [id, box] of carried) {
    const frame = layout.frames?.[id];
    if (!frame) continue;
    around[id] = {
      ...frame,
      columns: { first: columnAt(box.left), last: columnAt(box.right) },
      rows: { first: rowAt(box.top), last: rowAt(box.bottom) },
    };
  }
  return {
    format: CLIPBOARD_FORMAT,
    version: CLIPBOARD_VERSION,
    graph: { nodes, edges },
    layout: { columns, rows, cells, ...spans, ...(Object.keys(around).length > 0 ? { frames: around } : {}) },
  };
}

/** Copied steps as the text that goes on the clipboard. */
export function copiedText(copied: ReadonlyCopiedSteps): string {
  return JSON.stringify(copied);
}

/** The copied steps a text from the clipboard holds, or undefined if it is anything else (or names a tool this build has not). */
export function copiedFromText(text: string): CopiedSteps | undefined {
  if (!text.includes(CLIPBOARD_FORMAT)) return undefined; // most of what is pasted is not this, and need not be parsed to know
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return isCopiedSteps(value) ? value : undefined;
}
