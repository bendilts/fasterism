import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { EdgeId } from '@fasterism/shared/workflow/ids';
import type { Point } from './routing/draw';

/**
 * The line being dragged, as the path it is drawn along; `blocked` when it is over a port it may not end on,
 * `warned` when over one it may end on with a warning.
 */
export interface LinkPreview {
  readonly d: string;
  readonly blocked: boolean;
  readonly warned?: boolean;
}

/** The two ends of the one selected line. */
export interface LinkHandles {
  readonly id: EdgeId;
  readonly from: Point;
  readonly to: Point;
}

/** A press on the handle at one end of the selected line. */
export interface HandlePress {
  readonly id: EdgeId;
  readonly end: 'from' | 'to';
  readonly event: PointerEvent;
}

/**
 * What is drawn over the steps: the line being dragged, and a handle at each end of the one selected line,
 * by which that end is dragged to another port (`reconnect` says that one was pressed; the editor does the rest).
 */
@Component({
  selector: 'app-link-overlay',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './link-overlay.scss',
  template: `
    <svg>
      @if (preview(); as line) {
        <path class="preview" [class.blocked]="line.blocked" [class.warned]="line.warned" [attr.d]="line.d" />
      }
      @if (handles(); as h) {
        <circle
          class="handle"
          data-end="from"
          r="6"
          [attr.cx]="h.from.x"
          [attr.cy]="h.from.y"
          (pointerdown)="reconnect.emit({ id: h.id, end: 'from', event: $event })"
        >
          <title>Drag to another output</title>
        </circle>
        <circle
          class="handle"
          data-end="to"
          r="6"
          [attr.cx]="h.to.x"
          [attr.cy]="h.to.y"
          (pointerdown)="reconnect.emit({ id: h.id, end: 'to', event: $event })"
        >
          <title>Drag to another input</title>
        </circle>
      }
    </svg>
  `,
  host: { class: 'lines over', 'aria-hidden': 'true', '[class.passive]': 'passive()' },
})
export class LinkOverlay {
  readonly preview = input<LinkPreview>();
  readonly handles = input<LinkHandles>();
  /** Something is being dragged: the handles are not in the way of what the pointer is over. */
  readonly passive = input(false);
  readonly reconnect = output<HandlePress>();
}
