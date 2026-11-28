import type { NodeId } from '@fasterism/shared/workflow/ids';
import type { ReadonlyLayout } from '@fasterism/shared/workflow/layout';
import { dropTarget } from './moving';

describe('dropTarget', () => {
  // two steps side by side, and room beyond them
  const layout: ReadonlyLayout = {
    columns: ['col_1', 'col_2'],
    rows: ['row_1'],
    cells: { col_1: { row_1: 'node_1' }, col_2: { row_1: 'node_2' } },
  };
  const moved = (...ids: NodeId[]) => new Set(ids);
  const middle = { fx: 0.5, fy: 0.5 };

  it('takes an empty cell as the place, wherever in it the pointer is, also one beyond the layout', () => {
    expect(dropTarget(layout, moved('node_1'), { column: 0, row: 1, fx: 0.9, fy: 0.05 })).toEqual({ kind: 'cell', column: 0, row: 1 });
    expect(dropTarget(layout, moved('node_1'), { column: 5, row: 7, ...middle })).toEqual({ kind: 'cell', column: 5, row: 7 });
  });

  it('counts the cell of a step that is itself being moved as empty', () => {
    expect(dropTarget(layout, moved('node_1', 'node_2'), { column: 1, row: 0, fx: 0.9, fy: 0.9 })).toEqual({
      kind: 'cell',
      column: 1,
      row: 0,
    });
  });

  it('makes new rows above a step that stays from the top quarter of its cell, and below it from the bottom quarter', () => {
    expect(dropTarget(layout, moved('node_1'), { column: 1, row: 0, fx: 0.5, fy: 0.2 })).toEqual({ kind: 'rows', column: 1, row: 0 });
    expect(dropTarget(layout, moved('node_1'), { column: 1, row: 0, fx: 0.5, fy: 0.8 })).toEqual({ kind: 'rows', column: 1, row: 1 });
    // the bands end at a quarter: right on the edge is the cell itself
    expect(dropTarget(layout, moved('node_1'), { column: 1, row: 0, fx: 0.2, fy: 0.25 }).kind).toBe('cell');
    expect(dropTarget(layout, moved('node_1'), { column: 1, row: 0, fx: 0.2, fy: 0.75 }).kind).toBe('cell');
  });

  it('means the cell of a step that stays from its left half, and the next cell from its right half', () => {
    expect(dropTarget(layout, moved('node_2'), { column: 0, row: 0, fx: 0.49, fy: 0.5 })).toEqual({ kind: 'cell', column: 0, row: 0 });
    expect(dropTarget(layout, moved('node_2'), { column: 0, row: 0, fx: 0.5, fy: 0.5 })).toEqual({ kind: 'cell', column: 1, row: 0 });
  });
});
