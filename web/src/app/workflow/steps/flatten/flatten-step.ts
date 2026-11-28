import { Component, computed, signal } from '@angular/core';
import { FLATTEN } from '@fasterism/shared/tool/custom';
import { flattenSettingsOf, type FlattenSettings } from '@fasterism/shared/tool/flatten';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { Field } from '../../field';
import { PreviewedStep } from '../../previewed-step';
import { LiveFollow } from '../live-follow';
import { FlattenPreview } from './flatten-preview';

/** The input of the step: the starless linear image flattened. */
const IMAGE_INPUT = 'in_image';

interface Entry {
  readonly id: string;
  readonly field: FieldDefinition;
}

const FIELDS: readonly Entry[] = Object.entries(FLATTEN.fields).map(([id, field]) => ({ id, field }));

/**
 * The Flatten large scales step: the share taken out as a slider, and the blur. Once the step has been touched, and
 * until it is no longer selected or has been generated, a large picture beside it shows the image flattened
 * (FlattenPreview), following either setting as it is changed; or the result of a step after it (the stretches),
 * drawn through every step between (LiveFollow). A drag changes nothing in the workflow until the slider is let go.
 */
@Component({
  selector: 'app-flatten-step',
  imports: [Field, LiveFollow, FlattenPreview],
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
        } @else if (source(); as url) {
          <app-flatten-preview [url]="url" [settings]="settings()" />
        } @else {
          <p>
            There is no picture of the image arriving here yet. Generate the step before this one (or connect one) to see it flattened as
            you change it.
          </p>
        }
      </aside>
    }
  `,
})
export class FlattenStep extends PreviewedStep {
  /** What arrives may be worked out live from steps before that are not generated (PreviewedStep.followsLive). */
  protected override readonly followsLive = true;

  /** The settings as they are now, a drag included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    return this.values();
  }

  protected readonly fields = FIELDS;

  /** The slider being dragged, where it is, and the setting as it was when the drag began. */
  private readonly draft = signal<{ readonly id: string; readonly value: unknown; readonly from: unknown } | undefined>(undefined);

  /** The settings as they are now, the slider being dragged included. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => {
    const params = this.params();
    const draft = this.draft();
    return draft && params[draft.id] === draft.from ? { ...params, [draft.id]: draft.value } : params;
  });
  protected readonly settings = computed((): FlattenSettings => flattenSettingsOf(this.values()), {
    equal: (a, b) => a.share === b.share && a.sigma === b.sigma,
  });

  /** The picture of the image arriving at the step, if the step before has been generated as it is now. */
  protected readonly source = computed(() => this.arriving(IMAGE_INPUT));

  protected sketch(id: string, value: unknown): void {
    this.draft.set({ id, value, from: this.params()[id] });
  }

  /** A slider was let go, or a number typed: the sketch is over, whatever the edit does. */
  protected commit(id: string, value: unknown): void {
    this.draft.set(undefined);
    this.setParam(id, value);
  }
}
