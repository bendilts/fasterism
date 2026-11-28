import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import type { SubframeRow } from '@fasterism/shared/execution/subframes';
import { cells, columns, fwhmUnit, nextSorting, sortRows, type SortColumn, type Sorting } from './table';

/** A frame kept (true), dropped (false) or left to the rule (undefined), from a row of the table. */
export interface RowDecision {
  readonly row: SubframeRow;
  readonly keep: boolean | undefined;
}

/**
 * The measurements of every frame of a Select subframes step, one row each: sorted by any column (a click on
 * its heading, again for the other way), a dropped frame's row marked and its reason in the last column, and
 * each frame's choice of keeping or dropping it by hand whatever the rule says (`decide`; the step's setting is
 * the owner's). A click on a frame's name asks to look at it (`look`).
 */
@Component({
  selector: 'app-subframe-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    @use 'mixins' as *;

    .rows {
      max-height: 22rem;
      overflow: auto;
      user-select: text;
      font-size: 0.85em;
    }
    table {
      border-collapse: collapse;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    th,
    td {
      padding: 0.05rem 0.5rem 0.05rem 0;
      text-align: left;
    }
    th {
      position: sticky;
      top: 0;
      z-index: 1;
      background: var(--panel);
    }
    th button {
      @include ghost-button(0.05rem 0.1rem);
      @include row(0.1rem);
      font-weight: 600;
    }
    td.number {
      text-align: right;
    }
    tr.dropped td {
      color: var(--error-text);
    }
    .name {
      @include ghost-button(0);
      text-decoration: underline dotted;
    }
    .why {
      white-space: normal;
      min-width: 12rem;
    }
    select {
      font: inherit;
    }
  `,
  template: `
    <div class="rows" data-drag="own">
      <table [attr.aria-label]="label()">
        <thead>
          <tr>
            @for (column of shownColumns(); track column.id) {
              <th scope="col" [attr.aria-sort]="sorting().column === column.id ? sorting().direction : 'none'">
                <button type="button" [title]="column.title + ' (sort by it)'" (click)="sortBy(column.id)">
                  {{ column.label }}
                  @if (sorting().column === column.id) {
                    <span
                      [attr.data-icon]="sorting().direction === 'ascending' ? 'arrow_upward' : 'arrow_downward'"
                      aria-hidden="true"
                    ></span>
                  }
                </button>
              </th>
            }
            <th scope="col">By hand</th>
            <th scope="col">Why dropped</th>
          </tr>
        </thead>
        <tbody>
          @for (row of sorted(); track row.hash) {
            <tr [class.dropped]="!row.approved">
              @for (cell of cellsOf(row); track $index) {
                @if ($first) {
                  <td>
                    <button type="button" class="name" [title]="'Look at ' + row.name" (click)="look.emit(row)">{{ cell }}</button>
                  </td>
                } @else {
                  <td class="number">{{ cell }}</td>
                }
              }
              <td>
                <select [attr.aria-label]="'Keep or drop ' + row.name" [value]="choiceOf(row)" (change)="choose(row, $event)">
                  <option value="rule" [selected]="row.kept === null">As the rule says</option>
                  <option value="keep" [selected]="row.kept === true">Keep</option>
                  <option value="drop" [selected]="row.kept === false">Drop</option>
                </select>
              </td>
              <td class="why">{{ row.reasons.join('; ') }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class SubframeTable {
  readonly rows = input.required<readonly SubframeRow[]>();
  /** What the table is, for assistive technology. */
  readonly label = input('The frames measured');
  readonly decide = output<RowDecision>();
  readonly look = output<SubframeRow>();

  protected readonly sorting = signal<Sorting>({ column: 'name', direction: 'ascending' });
  protected readonly shownColumns = computed(() => columns(fwhmUnit(this.rows())));
  protected readonly sorted = computed(() => sortRows(this.rows(), this.sorting()));

  protected cellsOf(row: SubframeRow): string[] {
    return cells(row);
  }

  protected choiceOf(row: SubframeRow): string {
    return row.kept === null ? 'rule' : row.kept ? 'keep' : 'drop';
  }

  protected sortBy(column: SortColumn): void {
    this.sorting.set(nextSorting(this.sorting(), column));
  }

  protected choose(row: SubframeRow, event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.decide.emit({ row, keep: value === 'keep' ? true : value === 'drop' ? false : undefined });
  }
}
