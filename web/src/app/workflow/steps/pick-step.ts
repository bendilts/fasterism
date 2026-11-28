import { Component, computed, effect, signal } from '@angular/core';
import { framesUrl, isFrameList, type FrameList } from '@fasterism/shared/generation';
import { PICK } from '@fasterism/shared/tool/custom';
import { frameStem, pickByName } from '@fasterism/shared/tool/pick';
import { setParams } from '@fasterism/shared/workflow/edit';
import { apiGet, errorMessage } from '../../api';
import { Field } from '../field';
import { PreviewedStep } from '../previewed-step';
import type { StepFor } from '../step-body';

const FILES_INPUT = PICK.inputs[0].id;

/** How many pictures are asked for at a time: each is made by the engine's worker when first wanted, one after the other. */
const AT_A_TIME = 2;

type Frame = FrameList['frames'][number];

/**
 * The "Pick one frame" step: its settings, and beside the step the frames arriving at it as small pictures, to
 * choose the one to pick by looking at them. A click on a frame sets "Choose by" to Named frame and the frame to
 * that file's name, as one edit: a name stays the same frame when the steps before are worked out again, where a
 * position (a place among the files sorted by content hash: a set has no order of its own) does not.
 *
 * The pictures are of what the step before gave at its last
 * attempt as it is now, so that step must have been generated; a picture of a frame is made by the worker the
 * first time it is asked for, and they are asked for a few at a time so that the rest of the app is not kept
 * waiting behind them.
 */
@Component({
  selector: 'app-pick-step',
  imports: [Field],
  styles: `
    @use 'mixins' as *;
    @use 'step' as *;

    :host {
      @include step-body;
    }
    .preview {
      @include step-preview;
      max-height: 34rem;
      overflow: hidden auto;
    }
    .preview .hint {
      margin-bottom: 0.4rem;
    }
    .frames {
      display: grid;
      // (not a plain 1fr, which is never narrower than the unwrapped name of a frame)
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.4rem;
    }
    .frame {
      @include column(0.15rem);
      min-width: 0;
      padding: 0.2rem;
      border: 2px solid transparent;
      border-radius: 4px;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;

      &:hover {
        background: var(--fill-hover);
      }
      &.on {
        border-color: var(--accent);
        background: translucent(var(--accent), 25%);
      }
    }
    .picture {
      display: block;
      width: 100%;
      aspect-ratio: 3 / 2;
      background: var(--fill-hover);
      object-fit: contain;
    }
    .name {
      overflow: hidden;
      font-size: 0.75em;
      text-overflow: ellipsis;
      white-space: nowrap;
      opacity: 0.8;
    }
  `,
  template: `
    @let values = params();
    <app-field name="by" [field]="fields.by" [value]="values['by']" (commit)="setParam('by', $event)" />
    <app-field name="frame" [field]="fields.frame" [value]="values['frame']" (commit)="setParam('frame', $event)" />
    <app-field name="index" [field]="fields.index" [value]="values['index']" (commit)="setParam('index', $event)" />
    <app-field name="sample" [field]="fields.sample" [value]="values['sample']" (commit)="setParam('sample', $event)" />
    @if (previewing()) {
      <aside class="preview">
        @let list = frames();
        @if (sources() === undefined) {
          <p>
            The frames arriving here are not known yet. Generate the step before this one (or connect one) to choose a frame by looking at
            them.
          </p>
        } @else if (failed(); as reason) {
          <p role="alert">The frames arriving here could not be listed: {{ reason }}</p>
        } @else if (list === undefined) {
          <p>Loading the frames…</p>
        } @else if (list.length === 0) {
          <p>No frames arrive here.</p>
        } @else {
          <p class="hint">
            {{ list.length }} frames arrive here. Click one to pick it
            @if (values['by'] !== 'name') {
              (that sets “Choose by” to Named frame)
            }
            .
          </p>
          <div class="frames" role="listbox" aria-label="The frame to pick">
            @for (frame of list; track frame.picture; let position = $index) {
              <button
                type="button"
                class="frame"
                role="option"
                [class.on]="position === chosen()"
                [attr.aria-selected]="position === chosen()"
                [title]="frame.name + ' (position ' + position + ')'"
                (click)="choose(position)"
              >
                @if (position < allowed()) {
                  <img class="picture" [src]="frame.picture" [alt]="frame.name" draggable="false" (load)="next()" (error)="next()" />
                } @else {
                  <span class="picture"></span>
                }
                <span class="name">{{ position }} · {{ shortName(frame) }}</span>
              </button>
            }
          </div>
        }
      </aside>
    }
  `,
})
export class PickStep extends PreviewedStep<StepFor<typeof PICK.id>> {
  protected readonly fields = PICK.fields;

  /** The outputs the frames come from, if what is before the step has been generated as it is now. */
  protected readonly sources = computed(() => this.arrivingFrom(FILES_INPUT));
  /** Where the frames are listed: another address whenever other frames arrive. */
  private readonly address = computed(() => {
    const sources = this.sources();
    return sources === undefined ? undefined : framesUrl(sources);
  });

  /** The frames arriving, in the order of their positions; undefined until the server has said. */
  protected readonly frames = signal<readonly Frame[] | undefined>(undefined);
  protected readonly failed = signal<string | undefined>(undefined);
  /** How many of the pictures have been asked for so far: the first few, and one more for each that has arrived. */
  protected readonly allowed = signal(AT_A_TIME);

  /** The position, among the frames listed, of the one that is picked: by name or by position. */
  protected readonly chosen = computed((): number | undefined => {
    const { by, index, frame } = this.params();
    if (by === 'index') return typeof index === 'number' ? index : undefined;
    const list = this.frames();
    if (by !== 'name' || typeof frame !== 'string' || list === undefined) return undefined;
    const picked = pickByName(list, frame);
    return 'file' in picked ? list.indexOf(picked.file) : undefined;
  });

  constructor() {
    super();
    // the frames are asked for when the pictures are first shown, and again when other frames arrive
    effect((onCleanup) => {
      const address = this.previewing() ? this.address() : undefined;
      this.frames.set(undefined);
      this.failed.set(undefined);
      this.allowed.set(AT_A_TIME);
      if (address === undefined) return;
      let current = true;
      onCleanup(() => (current = false));
      apiGet(isFrameList, address).then(
        (list) => {
          if (current) this.frames.set(list.frames);
        },
        (err: unknown) => {
          if (current) this.failed.set(errorMessage(err));
        },
      );
    });
  }

  /** A picture has arrived (or will not): the next one may be asked for. */
  protected next(): void {
    this.allowed.update((count) => count + 1);
  }

  /** The name without what every frame of a session shares, as far as that is easy to tell: its extension. */
  protected shortName(frame: Frame): string {
    return frameStem(frame.name);
  }

  /** This frame is the one to pick, by its name: one edit. */
  protected choose(position: number): void {
    const params = this.params();
    const picked = this.frames()?.[position];
    if (picked === undefined) return;
    const frame = frameStem(picked.name);
    if (params['by'] === 'name' && params['frame'] === frame) return;
    this.apply(setParams(this.nodeId(), { ...params, by: 'name', frame }, 'Choose frame'));
  }
}
