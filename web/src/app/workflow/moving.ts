import type { MoveTarget } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { cellKey, frameAt, frameBoxes, occupants, spanOf, type ReadonlyLayout } from '@fasterism/shared/workflow/layout';

/** How much of a step's cell, from its top and from its bottom, means "in a new row above / below this one". */
const ROW_BAND = 0.25;

/**
 * Where dragged steps go when dropped with the pointer in the cell at `column`, `row`, at (`fx`, `fy`) of the
 * way across and down it.
 *
 * An empty cell (one of the dragged steps' own counts as empty) is simply the place. A cell with a step that
 * stays is three places: its top and bottom quarters are the lines above and below it, where a drop makes new
 * rows; the rest is the cell itself for its left half and the next cell for its right half, where a drop pushes
 * what is there to the right. So the gap between two neighbours means "between them" from either side.
 *
 * The cell is the one a step is drawn in, so of a step that spans several rows it is all of them, `row` being
 * the first: `fy` is of the way down the whole step, and the line below it is under its last row. (Asked about
 * a row the step only covers, the step's own cell is what is meant.)
 *
 * At a frame's edge the cell under the pointer says which side is meant (`inside`, see `MoveTarget`): from a
 * cell of a frame, the place beside it or the rows above or below it are in that frame, which grows; from a
 * cell outside, the place beside it stays outside, and a frame that is there makes way.
 */
export function dropTarget(
  layout: ReadonlyLayout,
  moved: ReadonlySet<NodeId>,
  at: { readonly column: number; readonly row: number; readonly fx: number; readonly fy: number },
): MoveTarget {
  const { column } = at;
  const occupant = occupants(layout).get(cellKey(column, at.row));
  if (occupant === undefined || moved.has(occupant)) return { kind: 'cell', column, row: at.row };
  const columnId = layout.columns[column];
  const top = layout.rows.findIndex((rowId) => columnId !== undefined && layout.cells[columnId]?.[rowId] === occupant);
  const row = top < 0 ? at.row : top;
  const frames = frameBoxes(layout);
  const here = frameAt(frames, column, row);
  const within = here === undefined ? {} : { inside: here };
  if (at.fy < ROW_BAND) return { kind: 'rows', column, row, ...within };
  if (at.fy > 1 - ROW_BAND) return { kind: 'rows', column, row: row + spanOf(layout, occupant), ...within };
  if (at.fx < 0.5) return { kind: 'cell', column, row };
  const beside = frameAt(frames, column + 1, row);
  return { kind: 'cell', column: column + 1, row, ...(beside === here ? {} : { inside: here ?? null }) };
}
