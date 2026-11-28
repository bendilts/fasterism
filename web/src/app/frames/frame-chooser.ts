import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { FrameList } from '@fasterism/shared/generation';

type Frame = FrameList['frames'][number];

/** The content hash of a frame of a list: its own, or else the last part of the address of its picture (framePictureUrl). */
export function frameHash(frame: Frame): string | undefined {
  if (frame.hash !== undefined) return frame.hash;
  const last = frame.picture.split('/').at(-1);
  return last === undefined || last === '' ? undefined : decodeURIComponent(last);
}

/**
 * The frame chosen among the frames of a set, for what is shown of one frame of it (a step's real preview):
 * a drop-down of the frames by name, in the order of their positions in the set, with buttons to the one before
 * and the one after. It holds no choice of its own: the owner gives `frames` (as GET framesUrl lists them) and
 * `chosen`, the content hash of the frame chosen (undefined, or a hash not among the frames: the first), and is
 * told of another choice by `chosenChange` (so `[(chosen)]` binds it to a signal). `label` names it.
 */
@Component({
  selector: 'app-frame-chooser',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    @use 'mixins' as *;

    :host {
      @include row(0.3rem);
      min-width: 0;
    }
    .label {
      flex: none;
      opacity: 0.8;
    }
    select {
      @include control;
      @include dim-when-disabled;
      flex: 1;
      min-width: 0;
      padding: 0.1rem 0.2rem;
      border: 1px solid var(--border);
      font-variant-numeric: tabular-nums;
    }
    button {
      @include outline-button(0 0.2rem);
      @include dim-when-disabled;
      flex: none;
      line-height: 1.2;
    }
  `,
  template: `
    @let at = index();
    @let count = frames().length;
    <span class="label" [id]="labelId">{{ label() }}</span>
    <button type="button" aria-label="Previous frame" title="Previous frame" [disabled]="at <= 0" (click)="choose(at - 1)">
      <span data-icon="chevron_left" aria-hidden="true"></span>
    </button>
    <select [attr.aria-labelledby]="labelId" [disabled]="count < 2" (change)="picked($event)">
      @for (frame of frames(); track frame.picture; let position = $index) {
        <option [value]="position" [selected]="position === at">{{ position + 1 }} of {{ count }} · {{ frame.name }}</option>
      }
    </select>
    <button type="button" aria-label="Next frame" title="Next frame" [disabled]="at >= count - 1" (click)="choose(at + 1)">
      <span data-icon="chevron_right" aria-hidden="true"></span>
    </button>
  `,
})
export class FrameChooser {
  /** The frames to choose among, in the order of their positions in the set. */
  readonly frames = input.required<readonly Frame[]>();
  /** The content hash of the frame chosen; undefined (or not among the frames): the first. */
  readonly chosen = input<string | undefined>(undefined);
  /** What the chooser is called beside it. */
  readonly label = input('Frame');
  /** The content hash of the frame chosen instead. */
  readonly chosenChange = output<string>();

  private static count = 0;
  protected readonly labelId = `frame-chooser-${++FrameChooser.count}`;

  /** The position of the frame chosen, 0 when it is not among the frames; -1 when there are none. */
  protected readonly index = computed(() => {
    const frames = this.frames();
    const chosen = this.chosen();
    const at = chosen === undefined ? -1 : frames.findIndex((frame) => frameHash(frame) === chosen);
    return at >= 0 ? at : frames.length > 0 ? 0 : -1;
  });

  protected choose(position: number): void {
    const frame = this.frames()[position];
    const hash = frame && frameHash(frame);
    if (hash !== undefined && position !== this.index()) this.chosenChange.emit(hash);
  }

  protected picked(event: Event): void {
    if (event.target instanceof HTMLSelectElement) this.choose(Number(event.target.value));
  }
}
