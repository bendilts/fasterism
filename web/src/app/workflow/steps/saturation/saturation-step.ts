import { Component, computed, signal } from '@angular/core';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { maskInverted, withoutMaskInversion } from '@fasterism/shared/tool/mask';
import { SATU } from '@fasterism/shared/tool/siril';
import { Field } from '../../field';
import { LiveFollow } from '../live-follow';
import { PreviewedStep } from '../../previewed-step';
import { saturationSettingsOf, type SaturationSettings } from './satu';
import { SaturationPreview } from './saturation-preview';

/** The inputs of the step: the image whose colour is changed, and the mask that says where. */
const IMAGE_INPUT = 'in_image';
const MASK_INPUT = 'in_mask';

/** The setting that is set by eye: its slider is followed by the picture as it is dragged. */
const AMOUNT = 'amount';

interface Entry {
  readonly id: string;
  readonly field: FieldDefinition;
}

/** The step's settings, in the order of the tool, without "Invert mask" (the frame shows it, beside the mask). */
const FIELDS: readonly Entry[] = Object.entries(withoutMaskInversion(SATU.fields)).map(([id, field]) => ({ id, field }));

/**
 * The Saturation step (Siril's `satu amount [background_factor [hue_range_index]]`): its settings as any step
 * shows them, the amount as a slider. Once the step has been touched, and until it is no longer selected or has
 * been generated, a large picture beside it shows the image with its saturation changed (SaturationPreview),
 * following the amount as it is dragged and every other setting as it is changed. A drag changes nothing in the
 * workflow until the slider is let go, and is then one edit. The picture needs the values of the image arriving
 * (generated as it is now, or worked out live); a mask that arrives is applied in it.
 */
@Component({
  selector: 'app-saturation-step',
  imports: [Field, LiveFollow, SaturationPreview],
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
    @for (entry of fields; track entry.id) {
      @if (entry.id === amount) {
        <app-field
          [name]="entry.id"
          [field]="entry.field"
          [value]="values()[entry.id]"
          (draft)="sketch($event)"
          (commit)="commitAmount($event)"
        />
      } @else {
        <app-field [name]="entry.id" [field]="entry.field" [value]="values()[entry.id]" (commit)="setParam(entry.id, $event)" />
      }
    }
    @if (previewing()) {
      <aside class="preview">
        <app-live-follow [targets]="followers()" [(chosen)]="following" [chain]="followed()" [first]="ownName()" />
        @if (followed()) {
        } @else if (source(); as url) {
          <app-saturation-preview [url]="url" [mask]="mask()" [masked]="masked()" [inverted]="inverted()" [settings]="settings()" />
        } @else {
          <p>
            There is no picture of the image arriving here yet. Generate the step before this one (or connect one) to see the colour change
            as you change the settings.
          </p>
        }
      </aside>
    }
  `,
})
export class SaturationStep extends PreviewedStep {
  /** What arrives may be worked out live from steps before that are not generated (PreviewedStep.followsLive). */
  protected override readonly followsLive = true;

  /** The settings as they are now, a drag included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    return this.values();
  }

  protected readonly amount = AMOUNT;
  protected readonly fields = FIELDS;

  /** Where the amount's slider is while it is dragged, and the setting as it was when the drag began: once that changes (the drag's own edit, an undo) the sketch is over. */
  private readonly draft = signal<{ readonly value: unknown; readonly from: unknown } | undefined>(undefined);

  /** The settings as they are now, the slider being dragged included. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => {
    const params = this.params();
    const draft = this.draft();
    return draft && params[AMOUNT] === draft.from ? { ...params, [AMOUNT]: draft.value } : params;
  });
  protected readonly settings = computed((): SaturationSettings => saturationSettingsOf(this.values()), {
    equal: (a, b) => a.amount === b.amount && a.backgroundFactor === b.backgroundFactor && a.hueRange === b.hueRange,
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

  /** Where the slider is while it is dragged. */
  protected sketch(value: unknown): void {
    this.draft.set({ value, from: this.params()[AMOUNT] });
  }

  /** The slider was let go: the sketch is over, whatever the edit does (and an undo of it must not bring the sketch back). */
  protected commitAmount(value: unknown): void {
    this.draft.set(undefined);
    this.setParam(AMOUNT, value);
  }
}
