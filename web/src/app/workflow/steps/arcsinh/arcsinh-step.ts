import { Component, computed, signal } from '@angular/core';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { maskInverted, withoutMaskInversion } from '@fasterism/shared/tool/mask';
import { ASINH } from '@fasterism/shared/tool/siril';
import { Field } from '../../field';
import { LiveFollow } from '../live-follow';
import { PreviewedStep } from '../../previewed-step';
import { valueOf } from '../picture-values';
import type { ScaledBy } from '../scaled-slider';
import { arcsinhSettingsOf, BLACK_POINT_SLIDER, clippedBlack, clippedBlackText, STRETCH_SLIDER, type ArcsinhSettings } from './arcsinh';
import { ArcsinhPreview } from './arcsinh-preview';

/** The inputs of the step: the image that is stretched, and the mask that says where. */
const IMAGE_INPUT = 'in_image';
const MASK_INPUT = 'in_mask';

/** The two settings that have a slider of their own here. */
const SLID = ['stretch', 'blackPoint'] as const;
type Slid = (typeof SLID)[number];

interface Entry {
  readonly id: string;
  readonly field: FieldDefinition;
}

/** The step's settings, in the order of the tool, without "Invert mask" (the frame shows it, beside the mask). */
const FIELDS: readonly Entry[] = Object.entries(withoutMaskInversion(ASINH.fields)).map(([id, field]) => ({ id, field }));

/**
 * The Arcsinh stretch step (Siril's asinh): its settings as any step shows them, with a slider on the row of
 * each of the two that decide the result, between its name and its box. The stretch's is logarithmic (the
 * stretch that suits an image may be 5 or 500), the black point's is finer the nearer it is to black, and under
 * it is said how much of the image the black point cuts off: counted in the histogram of the whole image, not
 * in its picture.
 *
 * Once the step has been touched, and until it is no longer selected or has been generated, a large picture
 * beside it shows the stretched image (ArcsinhPreview), following a slider as it is dragged: a drag changes
 * nothing in the workflow until the slider is let go, and is then one edit. The picture needs the values of
 * the image arriving, so the step before must have been generated as it is now.
 */
@Component({
  selector: 'app-arcsinh-step',
  imports: [ArcsinhPreview, Field, LiveFollow],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .note {
      @include step-note;
      font-variant-numeric: tabular-nums;
    }
    .preview {
      @include step-preview;
    }
  `,
  template: `
    @let now = settings();
    <app-field
      name="stretch"
      [field]="stretchField"
      [value]="now.stretch"
      [scaled]="stretchScale"
      (draft)="sketch('stretch', $event)"
      (commit)="commit('stretch', $event)"
    />
    <app-field
      name="blackPoint"
      [field]="blackPointField"
      [value]="now.blackPoint"
      [scaled]="blackPointScale"
      (draft)="sketch('blackPoint', $event)"
      (commit)="commit('blackPoint', $event)"
    />
    @if (clipped(); as text) {
      <p class="note clipped" role="status">{{ text }}</p>
    }
    @for (entry of others; track entry.id) {
      @if (entry.id !== 'starsLuminance' || starsArrive()) {
        <app-field [name]="entry.id" [field]="entry.field" [value]="values()[entry.id]" (commit)="setParam(entry.id, $event)" />
      }
    }
    @if (previewing()) {
      <aside class="preview">
        <app-live-follow [targets]="followers()" [(chosen)]="following" [chain]="followed()" [first]="ownName()" />
        @if (followed()) {
        } @else if (source(); as url) {
          <app-arcsinh-preview
            [url]="url"
            [mask]="mask()"
            [masked]="masked()"
            [inverted]="inverted()"
            [settings]="now"
            [note]="previewOnly() ? clipped() : undefined"
          />
        } @else {
          <p>
            There is no picture of the image arriving here yet. Generate the step before this one (or connect one) to see the stretch as you
            change it.
          </p>
        }
      </aside>
    }
  `,
})
export class ArcsinhStep extends PreviewedStep {
  /** What arrives may be worked out live from steps before that are not generated (PreviewedStep.followsLive). */
  protected override readonly followsLive = true;

  /** The settings as they are now, a drag included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    return this.values();
  }

  /** The sliders of the two settings that decide the result, each on its setting's row. */
  protected readonly stretchScale: ScaledBy = {
    scale: STRETCH_SLIDER,
    label: 'Stretch, on a logarithmic scale',
    hint: 'Stretch: how hard the faintest parts are brightened. The slider is logarithmic: the same distance multiplies it by the same',
  };
  protected readonly blackPointScale: ScaledBy = {
    scale: BLACK_POINT_SLIDER,
    label: 'Black point, finer towards black',
    hint: 'Black point: what is taken away from every pixel before the stretch. The slider is finer the nearer it is to black',
  };

  /** Where a slider is while it is dragged, and the setting as it was when the drag began: once that changes (the drag's own edit, an undo) the sketch is over. */
  private readonly draft = signal<{ readonly id: Slid; readonly value: number; readonly from: unknown } | undefined>(undefined);
  /** The histogram of the image arriving, at its full size: fetched once the step is being worked on. */
  private readonly histogram = this.arrivingHistogram(IMAGE_INPUT);

  protected readonly stretchField = ASINH.fields.stretch;
  protected readonly blackPointField = ASINH.fields.blackPoint;
  /** The rest of the step's settings, as any step shows them. */
  protected readonly others = FIELDS.filter((entry) => !SLID.some((id) => id === entry.id));

  /** The settings as they are now, a slider being dragged included. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => {
    const params = this.params();
    const draft = this.draft();
    return draft && params[draft.id] === draft.from ? { ...params, [draft.id]: draft.value } : params;
  });
  protected readonly settings = computed((): ArcsinhSettings => arcsinhSettingsOf(this.values()), {
    equal: (a, b) => a.stretch === b.stretch && a.blackPoint === b.blackPoint && a.human === b.human,
  });

  /** The picture of the image arriving at the step, if the step before has been generated as it is now. */
  protected readonly source = computed(() => this.arriving(IMAGE_INPUT));
  /** The picture of the mask arriving, likewise. */
  protected readonly mask = computed(() => this.arriving(MASK_INPUT));
  /** Something is connected to the mask input. */
  protected readonly masked = computed(() =>
    Object.values(this.around()?.graph.edges ?? {}).some((edge) => edge.to.node === this.nodeId() && edge.to.port === MASK_INPUT),
  );
  /** The step's "Invert mask" (shared/src/tool/mask.ts): the sketch applies the mask the other way round too. */
  protected readonly inverted = computed(() => maskInverted(this.params()));

  /** How much of the image the black point cuts off, in words; undefined until its histogram is there. */
  protected readonly clipped = computed(() => {
    const histogram = valueOf(this.histogram());
    return histogram ? clippedBlackText(clippedBlack(histogram, this.settings().blackPoint)) : undefined;
  });

  /** Where a slider is while it is dragged. */
  protected sketch(id: Slid, value: unknown): void {
    if (typeof value === 'number') this.draft.set({ id, value, from: this.params()[id] });
  }

  /** A slider was let go, or a number typed: the sketch is over, and the setting is changed if it is another now. */
  protected commit(id: Slid, value: unknown): void {
    this.draft.set(undefined);
    if (value !== this.params()[id]) this.setParam(id, value);
  }
}
