import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, signal } from '@angular/core';
import type { EdgeId } from '@fasterism/shared/workflow/ids';
import type { LabelSpot, Point } from './routing/draw';

/** A line between two ports, as the path it is drawn along. */
export interface DrawnLine {
  readonly id: EdgeId;
  readonly d: string;
  /** What the line is called where it is not seen: the two ports it joins. */
  readonly label: string;
  /** What is wrong with the line, if it brings a step something its tool is not made for: it is drawn as a mistake, and says this when pointed at. */
  readonly mistake?: string;
  /**
   * A warning about the line, if it brings a step the kind of image its tool is not meant for by convention
   * (and is no mistake): it is drawn in the warning colour, and says this when pointed at.
   */
  readonly warning?: string;
}

/** What is written on a line that carries a set of files: how many files were sent along it. */
export interface LineLabel extends LabelSpot {
  readonly files: number;
}

/**
 * The lines between the ports, drawn over the whole grid, a dot wherever the lines from one output fork, and
 * on the lines that carry a set of files the number of files that was sent along them.
 * Each line is there twice: as it looks (`data-edge`), and wider and not drawn (`data-hit`), which is what a
 * click on it lands on. What a click then does is the editor's business.
 *
 * The second is also what the keyboard reaches: a button that says which ports the line joins, and whether it
 * is selected. The lines are one stop of the Tab key between them (the line the focus was on last), and the
 * arrow keys go from line to line; what Enter and Delete do there is, again, the editor's business. So these
 * are kept in one order, whatever is selected: a button that moved within the page would lose the focus.
 */
@Component({
  selector: 'app-lines',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './lines.scss',
  template: `
    <svg>
      <g aria-hidden="true">
        @for (line of drawn(); track line.id) {
          <path
            [class.selected]="selected().has(line.id)"
            [class.detached]="detached() === line.id"
            [class.mistake]="line.mistake !== undefined"
            [class.warned]="line.warning !== undefined"
            [attr.d]="line.d"
            [attr.data-edge]="line.id"
          />
        }
        @for (dot of dots(); track $index) {
          <circle [attr.cx]="dot.x" [attr.cy]="dot.y" r="3.5" />
        }
        @for (label of labels(); track $index) {
          <text
            [attr.x]="label.x"
            [attr.y]="label.y"
            [attr.transform]="label.vertical ? 'rotate(-90 ' + label.x + ' ' + label.y + ')' : null"
            [attr.data-files]="label.files"
          >
            {{ label.files }}
          </text>
        }
      </g>
      <g role="group" aria-label="Lines">
        @for (line of lines(); track line.id) {
          <path
            class="hit"
            role="button"
            [attr.tabindex]="line.id === tabStop() ? 0 : -1"
            [attr.aria-label]="
              line.mistake ? line.label + ': ' + line.mistake : line.warning ? line.label + '. Warning: ' + line.warning : line.label
            "
            [attr.aria-pressed]="selected().has(line.id)"
            [attr.d]="line.d"
            [attr.data-hit]="line.id"
            (focus)="current.set(line.id)"
            (keydown)="onKey($event, $index)"
          >
            @if (line.mistake; as mistake) {
              <title>{{ mistake }}</title>
            } @else if (line.warning; as warning) {
              <title>Warning: {{ warning }}</title>
            }
          </path>
        }
      </g>
    </svg>
  `,
  host: { class: 'lines', '[class.passive]': 'passive()' },
})
export class Lines {
  readonly lines = input.required<readonly DrawnLine[]>();
  readonly dots = input.required<readonly Point[]>();
  readonly labels = input<readonly LineLabel[]>([]);
  readonly selected = input.required<ReadonlySet<EdgeId>>();
  /** The line whose end is being dragged to another port. */
  readonly detached = input<EdgeId>();
  /** Something is being dragged: the lines are not in the way of what the pointer is over. */
  readonly passive = input(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** The lines in the order they are drawn: the selected ones last, so that they lie on top where lines share a stretch. */
  protected readonly drawn = computed(() => {
    const selected = this.selected();
    const lines = this.lines();
    return [...lines.filter((line) => !selected.has(line.id)), ...lines.filter((line) => selected.has(line.id))];
  });

  /** The line the keyboard focus is on, or was on last. */
  protected readonly current = signal<EdgeId | undefined>(undefined);
  /** The one line the Tab key stops at: the one the focus was on last, or else the first. */
  protected readonly tabStop = computed(() => {
    const lines = this.lines();
    const current = this.current();
    return lines.some((line) => line.id === current) ? current : lines[0]?.id;
  });

  /** An arrow key with the focus on a line: on to the next line, or back to the one before; Home and End to the first and the last. */
  protected onKey(event: KeyboardEvent, index: number): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const count = this.lines().length;
    const to =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? index + 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? count - 1
              : undefined;
    if (to === undefined) return;
    event.preventDefault(); // the arrow keys would scroll the canvas
    this.host.querySelectorAll<SVGElement>('path.hit').item(to)?.focus();
  }
}
