import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { FrameId, NodeId } from '@fasterism/shared/workflow/ids';

/**
 * A + in the gap between a step's cell and the next one, to its right or below it. Where the two are on the
 * same side of every frame's edge there is one, in the middle of the gap; where a frame's edge runs between
 * them there is one on each side of it that a step can be added on, since the place alone does not say which
 * side is meant: `near` on the step's own side, `far` on the other.
 */
export interface GapAdd {
  readonly side: 'mid' | 'near' | 'far';
  /** Which side of the frame's edge the step goes on: what the edit that adds it is told (edit.ts, `claimCell`). */
  readonly inside: FrameId | null | undefined;
  readonly title: string;
}

export interface Cell {
  readonly key: string;
  /** Position in the grid, from 0. */
  readonly column: number;
  readonly row: number;
  /** How many rows it takes up: those the step in it spans (the cells it covers below are not drawn), or one. */
  readonly span: number;
  /** The step in this cell, if there is one. */
  readonly node: NodeId | undefined;
  /** This cell and the one to its right both hold steps, so there is no empty cell between them to add into. */
  readonly crowdedRight: boolean;
  /** The same for the cell below the step's last row. */
  readonly crowdedBelow: boolean;
  /** The +s in the gap to the right of the step, and in the gap below it: none where there is nothing to add between. */
  readonly right: readonly GapAdd[];
  readonly below: readonly GapAdd[];
  /** The padding of the cell around its step, as CSS: more than the usual on a side where many lines pass. None for an empty cell. */
  readonly padding: string | null;
}

/**
 * One of a cell's places to add a step: the empty cell itself ('in'), or the boundary between it and the
 * occupied cell to its right or below it.
 */
export type PickPlace = 'in' | 'right' | 'below';

/** A + of a cell was pressed: which, and the button itself (the tool search opens next to it). */
export interface PickRequest {
  readonly where: PickPlace;
  readonly target: HTMLElement;
  /** For a + in a gap: which of them. */
  readonly add?: GapAdd;
}

/** The key of a + in a gap, after the cell's: `right` and `below` for the one in the middle, as it always was. */
export const gapKey = (where: 'right' | 'below', add: GapAdd): string => (add.side === 'mid' ? where : `${where}-${add.side}`);

/**
 * One cell of the canvas's grid, at its place in it. The step in it, if any, is the content the editor gives
 * it; what is the cell's own is around that: the + of an empty cell (which a double-click opens), the + in the
 * gap to a neighbouring step, and the mark that shows where dragged steps would get rows of their own. The cell of a step is as many rows
 * tall as the step spans.
 */
@Component({
  selector: 'app-cell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './grid-cell.scss',
  templateUrl: './grid-cell.html',
  host: {
    class: 'cell',
    '[attr.data-cell]': 'cell().key',
    '[style.grid-column]': 'cell().column + 1',
    '[style.grid-row]': "cell().row + 1 + ' / span ' + cell().span",
    '[class.empty]': 'cell().node === undefined',
    '[class.drop-above]': 'dropAbove()',
    '[class.drop-below]': 'dropBelow()',
  },
})
export class GridCell {
  readonly cell = input.required<Cell>();
  /** Dragged steps would get new rows of their own above this cell's row ('above'), or under the last row of the step in it ('below'). */
  readonly dropAbove = input(false);
  readonly dropBelow = input(false);
  /** The key of the place the tool search is open for, here or elsewhere: `<cell key>:<place>`. */
  readonly picking = input<string>();
  readonly pick = output<PickRequest>();
  protected readonly gapKey = gapKey;

  /**
   * A click on an empty cell is a click on the empty canvas (it clears the selection, or the step shown in the
   * preview), so it is a double-click that opens the tool search there. Enter or Space on the focused + is a
   * click too, with no count of presses (`detail` 0): that opens it at once.
   */
  protected clicked(event: MouseEvent, target: HTMLElement): void {
    if (event.detail === 0) this.pick.emit({ where: 'in', target });
  }
}
