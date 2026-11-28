import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { offerMore, stepExpanded } from '../../step-expansion';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { CROP } from '@fasterism/shared/tool/siril';
import { setParams } from '@fasterism/shared/workflow/edit';
import { Field } from '../../field';
import { PreviewedStep } from '../../previewed-step';
import { arrivingSize, CropWaiting } from './arriving';
import { cropBox, marginsFor, marginsOf, sameBox, SIDES, type Box, type Margins } from './crop';
import { CropPreview } from './crop-preview';

const IMAGE_INPUT = 'in_image';

/** The settings that say what is kept, which the step always shows; the rest are there on request. */
const MAIN: readonly string[] = [...SIDES.map(({ field }) => field), 'mode'];

interface Entry {
  readonly id: string;
  readonly field: FieldDefinition;
}

/** The step's settings, in the order of the tool. */
const FIELDS: readonly Entry[] = Object.entries(CROP.fields).map(([id, field]) => ({ id, field }));

/**
 * The Crop step (Siril's crop): its settings, and the part of the image they keep marked on a large picture of the
 * image beside the step, where it is changed by dragging (CropPreview): what is cut away is darker there. The
 * picture is there once the step has been touched, and until it is no longer selected or has been generated
 * (PreviewedStep). A drag changes nothing in the workflow until the pointer comes up, and is then one edit; the
 * margins among the settings follow it as it goes.
 *
 * It needs the picture of the image arriving and the size of that image, so the step before must have been
 * generated as it is now. Only cutting away can be done: a margin above zero (which a step made by hand
 * cannot have) would add pixels, which Siril's crop cannot, and the step says that it would fail.
 */
@Component({
  selector: 'app-crop-step',
  imports: [Field, CropPreview, CropWaiting],
  styles: `
    @use 'mixins' as *;
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .buttons {
      @include row(0.3rem);
    }
    button {
      @include step-button;
      @include dim-when-disabled;
    }
    .preview {
      @include step-preview;
    }
    .preview .caution {
      margin-top: 0.4rem;
      color: var(--history);
      opacity: 1;
    }
  `,
  template: `
    @for (entry of shown(); track entry.id) {
      <app-field [name]="entry.id" [field]="entry.field" [value]="values()[entry.id]" (commit)="setParam(entry.id, $event)" />
    }
    <div class="buttons">
      <button type="button" title="Keep the whole image: every margin 0" [disabled]="whole()" (click)="reset()">Reset</button>
      @if (fields.length > shown().length || expanded()) {
        <!-- (in a step's frame, the frame's button is the one that shows all) -->
        @if (!framed) {
          <button type="button" (click)="expanded.set(!expanded())">
            {{ expanded() ? 'Show fewer' : 'Show all ' + fields.length + ' settings' }}
          </button>
        }
      }
    </div>
    @if (previewing()) {
      <aside class="preview">
        @let url = source();
        @let image = imageSize();
        @let kept = box();
        <app-crop-waiting [url]="url" [size]="size()" />
        @if (url !== undefined && image && kept) {
          <app-crop-preview
            [url]="url"
            [size]="image"
            [box]="kept"
            (sketch)="draft.set($event)"
            (commit)="keep($event)"
            (cancel)="draft.set(undefined)"
          />
          @if (adding()) {
            <p class="caution" role="status">
              A margin above zero would add pixels on that side, which Siril’s crop cannot do: the step would fail. Set it to 0.
            </p>
          }
        }
      </aside>
    }
  `,
})
export class CropStep extends PreviewedStep {
  /** Every setting is shown: with the whole step (StepExpansion), whose frame has the button for it; `framed` says there is one. */
  private readonly shownWhole = stepExpanded();
  protected readonly expanded = this.shownWhole.expanded;
  protected readonly framed = this.shownWhole.framed;
  protected readonly offered = offerMore(
    () => this.fields.filter((entry) => !MAIN.includes(entry.id)).length,
    () => 0,
  );
  /** What a drag on the picture has the kept part at: not in the workflow until the pointer comes up. */
  protected readonly draft = signal<Box | undefined>(undefined);
  /** The picture of the image arriving at the step, if the step before has been generated as it is now. */
  protected readonly source = computed(() => this.arriving(IMAGE_INPUT));
  /** The size of the image arriving, asked for when the picture is first shown and again when another image arrives. */
  protected readonly size = arrivingSize(
    () => (this.previewing() ? this.source() : undefined),
    () => this.draft.set(undefined),
  );
  protected readonly imageSize = computed(() => {
    const size = this.size();
    return size === 'unknown' ? undefined : size;
  });

  protected readonly fields = FIELDS;
  protected readonly shown = computed(() => (this.expanded() ? this.fields : this.fields.filter((entry) => MAIN.includes(entry.id))));

  /** The margins a drag in progress would give, if there is one. */
  private readonly sketched = computed((): Margins | undefined => {
    const draft = this.draft();
    const size = this.imageSize();
    return draft && size ? marginsFor(draft, this.params(), size) : undefined;
  });
  /** The settings as they are now, a drag in progress included. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => ({ ...this.params(), ...this.sketched() }));
  /** What is kept of the image, a drag in progress included; undefined until the size of the image is known. */
  protected readonly box = computed((): Box | undefined => {
    const size = this.imageSize();
    return size ? (this.draft() ?? cropBox(this.params(), size)) : undefined;
  });
  /** Nothing is cut away. */
  protected readonly whole = computed(() => Object.values(marginsOf(this.values())).every((margin) => margin === 0));
  /** A margin is above zero: it would add pixels, which the step cannot. */
  protected readonly adding = computed(() => Object.values(marginsOf(this.values())).some((margin) => margin > 0));

  constructor() {
    super();
    // a composite that shows margins of this step as its own shows them following a drag, as the step does
    effect(() => {
      const sketched = this.sketched();
      untracked(() => this.hosted()?.sketch(sketched));
    });
    inject(DestroyRef).onDestroy(() => this.hosted()?.sketch(undefined));
  }

  private change(margins: Margins): void {
    const params = this.params();
    if (SIDES.every(({ field }) => params[field] === margins[field])) return;
    this.apply(setParams(this.nodeId(), { ...params, ...margins }, 'Change crop'));
  }

  /** What is kept is now this: one edit. */
  protected keep(box: Box): void {
    const size = this.imageSize();
    this.draft.set(undefined);
    if (!size || sameBox(box, cropBox(this.params(), size))) return;
    this.change(marginsFor(box, this.params(), size));
  }

  protected reset(): void {
    this.draft.set(undefined);
    this.change({ leftMargin: 0, topMargin: 0, rightMargin: 0, bottomMargin: 0 });
  }
}
