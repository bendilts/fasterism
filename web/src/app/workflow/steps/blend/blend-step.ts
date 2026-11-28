import { Component, computed, signal } from '@angular/core';
import type { Linearity } from '@fasterism/shared/execution/linearity';
import { BLEND_SLOTS, blendExpression, blendSettingsOf } from '@fasterism/shared/tool/blend';
import { BLEND } from '@fasterism/shared/tool/custom';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { pmSettingsOf, type PmSettings } from '@fasterism/shared/tool/sirilpm';
import { Field } from '../../field';
import { PreviewedStep } from '../../previewed-step';
import type { StepFor } from '../../step-body';
import { arrivingSize } from '../crop/arriving';
import { valueOf } from '../picture-values';
import { PixelMathPreview, type PmImage } from '../pixelmath/pixelmath-preview';
import { isConnected } from '../connected';
import { LiveFollow } from '../live-follow';

/** The image the blend is made on: its picture is the one the sketch is drawn on, and the others are brought to its size. */
const TARGET = { port: 'in_a', label: 'A' } as const;
/** The images blended with it, and what each is called in the sketch's expression (A is I1, B I2, and so on). */
const OTHERS = BLEND_SLOTS.slice(1).map((slot, index) => ({ port: `in_${slot}`, label: slot.toUpperCase(), name: `I${index + 2}` }));
const B = { port: 'in_b', label: 'B' } as const;
/** Setting id → the input whose image it is the weight of, for the images a blend need not have (C to H): shown while one is connected. */
const WEIGHT_OF: ReadonlyMap<string, string> = new Map(BLEND_SLOTS.slice(2).map((slot) => [`w${slot}`, `in_${slot}`]));

const FIELDS: readonly { readonly id: string; readonly field: FieldDefinition }[] = Object.entries(BLEND.fields).map(([id, field]) => ({
  id,
  field,
}));

/**
 * The Blend images step: its settings as any step shows them, the weights as sliders (their definitions say so:
 * custom.ts), one for A, for B and for each further image that is connected (as the step shows the inputs in
 * use and one more: shared/src/workflow/shown.ts).
 *
 * Once the step has been touched, and until it is no longer selected or has been generated, a large picture
 * beside it shows the blend, following a weight as it is dragged: a drag changes nothing in the workflow until
 * the slider is let go, and is then one edit. The blend is written as an expression of Siril's PixelMath
 * (shared/src/tool/blend.ts: the arithmetic the worker does), so the picture is the Pixel math step's sketch of
 * that expression (PixelMathPreview), cut off at black and white as the blend is: worked out from every pixel of
 * the images arriving, and shown with a screen stretch where they are linear. It needs the picture of every image connected, so the steps before must have been generated
 * as they are now.
 */
@Component({
  selector: 'app-blend-step',
  imports: [Field, LiveFollow, PixelMathPreview],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .preview {
      @include step-preview;
    }
  `,
  template: `
    @for (entry of fields(); track entry.id) {
      <app-field
        [name]="entry.id"
        [field]="entry.field"
        [value]="values()[entry.id]"
        (draft)="sketch(entry.id, $event)"
        (commit)="commit(entry.id, $event)"
      />
    }
    @if (previewing()) {
      <aside class="preview">
        <app-live-follow [targets]="followers()" [(chosen)]="following" [chain]="followed()" [first]="ownName()" />
        @if (followed()) {
        } @else if (unconnected(); as port) {
          <p>A blend is of the images on “A” and “B”: nothing is connected to “{{ port }}” yet.</p>
        } @else if (source()) {
          @if (mismatch(); as why) {
            <p>{{ why }}</p>
          } @else {
            <app-pixelmath-preview [images]="images()" [settings]="settings()" [clip]="true" [kind]="kind()" />
          }
        } @else {
          <p>
            There is no picture of the image on “A” yet. Generate the steps before this one (or connect them) to see the blend as you change
            it.
          </p>
        }
      </aside>
    }
  `,
})
export class BlendStep extends PreviewedStep<StepFor<typeof BLEND.id>> {
  /** The settings as they are now, a drag included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    return this.values();
  }

  /** The settings shown: all but the weights of the images that are not connected. */
  protected readonly fields = computed(() =>
    FIELDS.filter(({ id }) => {
      const port = WEIGHT_OF.get(id);
      return port === undefined || this.connected(port);
    }),
  );

  /** Where a slider is while it is dragged, and the setting as it was when the drag began: once that changes (the drag's own edit, an undo) the sketch is over. */
  private readonly draft = signal<{ readonly id: string; readonly value: unknown; readonly from: unknown } | undefined>(undefined);

  /** The settings as they are now, a slider being dragged included. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => {
    const params = this.params();
    const draft = this.draft();
    return draft && params[draft.id] === draft.from ? { ...params, [draft.id]: draft.value } : params;
  });

  private connected(port: string): boolean {
    return isConnected(this.around(), this.nodeId(), port);
  }
  /** The first of A and B that has no line to it: the step cannot be run, and there is nothing to sketch. */
  protected readonly unconnected = computed(() =>
    !this.connected(TARGET.port) ? TARGET.label : !this.connected(B.port) ? B.label : undefined,
  );
  /** The images blended with A that are connected: B, and each of the others that is. */
  private readonly blended = computed(() => OTHERS.filter((other) => this.connected(other.port)));

  /** The picture of the image on A, if the step before has been generated as it is now. */
  protected readonly source = computed(() => this.arriving(TARGET.port));
  private readonly statistics = this.arrivingStatistics(TARGET.port);
  /** How many channels the image on A has, once that is known. */
  protected readonly channels = computed(() => valueOf(this.statistics())?.channels.length);

  /** What is known of each of the other images, while the preview is open: its statistics (and so its channels) and its size. */
  private readonly portImages = OTHERS.map((other) => ({
    ...other,
    statistics: this.arrivingStatistics(other.port),
    size: arrivingSize(() => (this.previewing() ? this.arriving(other.port) : undefined)),
  }));
  private readonly size = arrivingSize(() => (this.previewing() ? this.source() : undefined));
  /** The images connected besides A, with the pictures of what arrives on them where there are any. */
  private readonly others = computed(
    (): readonly PmImage[] =>
      this.portImages
        .filter(({ port }) => this.connected(port))
        .map(({ port, name, statistics }) => {
          const channels = valueOf(statistics())?.channels.length;
          return { name, url: this.arriving(port), ...(channels === undefined ? {} : { channels }) };
        }),
    {
      equal: (a, b) =>
        a.length === b.length &&
        a.every((image, index) => image.name === b[index]?.name && image.url === b[index]?.url && image.channels === b[index]?.channels),
    },
  );
  /** Why the images cannot be blended: one is not the size of A (the step stops with an error then). */
  protected readonly mismatch = computed((): string | undefined => {
    const own = this.size();
    if (typeof own !== 'object') return undefined;
    for (const { port, label, size } of this.portImages) {
      const other = size();
      if (!this.connected(port) || typeof other !== 'object') continue;
      if (other.width !== own.width || other.height !== own.height)
        return `The image on “${label}” is ${other.width} × ${other.height} pixels and the one on “A” ${own.width} × ${own.height}: the step stops with an error, as the images of a blend have to be of one size.`;
    }
    return undefined;
  });

  /** The images of the sketch: A (I1) and the others connected. */
  protected readonly images = computed((): readonly PmImage[] => {
    const channels = this.channels();
    return [{ name: 'I1', url: this.source(), ...(channels === undefined ? {} : { channels }) }, ...this.others()];
  });

  /**
   * The blend as the settings of a Pixel math step the sketch works out: the worker's arithmetic as an
   * expression, with A as the image it is drawn on (I1) and the others by their slots (I2 …).
   */
  protected readonly settings = computed((): PmSettings => {
    // (by slot, as the worker gives them: none where nothing is connected)
    const names = ['I1', ...OTHERS.map((other) => (this.connected(other.port) ? other.name : undefined))];
    return pmSettingsOf({ expression: blendExpression(blendSettingsOf(this.values()), names) });
  });

  /** What the blend gives, as far as the workflow says: what all the images blended are, if they are of one kind. */
  protected readonly kind = computed((): Linearity => {
    const kinds = [TARGET.port, ...this.blended().map((other) => other.port)].map((port) => this.arrivingKind(port));
    const [first] = kinds;
    return first !== undefined && kinds.every((kind) => kind === first) ? first : 'unknown';
  });

  protected sketch(id: string, value: unknown): void {
    this.draft.set({ id, value, from: this.params()[id] });
  }

  /** A slider let go, or a setting changed: the sketch of a drag is over, whatever the edit does. */
  protected commit(id: string, value: unknown): void {
    this.draft.set(undefined);
    this.setParam(id, value);
  }
}
