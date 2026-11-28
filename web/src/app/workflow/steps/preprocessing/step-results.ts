import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { StepResults } from '@fasterism/shared/execution/results';
import { describeResults } from './describe';

let ids = 0;

/**
 * What the last run of a step measured (StepStatuses.results): a few lines that say what matters for judging it
 * (how much was rejected, which frames failed to register), and, folded away under a heading that says how many
 * rows there are, the figures of every frame as a table, which can be long.
 */
@Component({
  selector: 'app-step-results',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    @use 'mixins' as *;

    :host {
      @include column(0.15rem);
      font-size: 0.85em;
    }
    p {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .warning {
      color: var(--error-text);
    }
    .heading {
      @include ghost-button(0.1rem 0.2rem 0.1rem 0);
      @include row(0.25rem);
      width: 100%;
      font-weight: 600;
      text-align: left;
    }
    .rows {
      max-height: 16rem;
      overflow: auto;
      user-select: text;
    }
    table {
      border-collapse: collapse;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    th,
    td {
      padding: 0.05rem 0.4rem 0.05rem 0;
      text-align: left;
    }
    th {
      position: sticky;
      top: 0;
      background: var(--panel);
      font-weight: 600;
    }
    tr.failed td {
      color: var(--error-text);
    }
  `,
  template: `
    @let described = description();
    @for (line of described.lines; track $index) {
      <p [class.warning]="line.warning" [attr.role]="line.warning ? 'note' : null">{{ line.text }}</p>
    }
    @if (described.table; as table) {
      <button type="button" class="heading" [attr.aria-expanded]="open()" [attr.aria-controls]="id" (click)="open.set(!open())">
        <span [attr.data-icon]="open() ? 'keyboard_arrow_down' : 'chevron_right'" aria-hidden="true"></span>
        {{ table.caption }}
      </button>
      @if (open()) {
        <div class="rows" [id]="id" data-drag="own">
          <table [attr.aria-label]="table.caption">
            <thead>
              <tr>
                @for (column of table.columns; track $index) {
                  <th scope="col">{{ column }}</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of table.rows; track $index) {
                <tr [class.failed]="row.failed">
                  @for (cell of row.cells; track $index) {
                    <td>{{ cell }}</td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    }
  `,
})
export class StepResultsPanel {
  readonly results = input.required<StepResults>();

  protected readonly id = `step-results-${++ids}`;
  protected readonly open = signal(false);
  protected readonly description = computed(() => describeResults(this.results()));
}
