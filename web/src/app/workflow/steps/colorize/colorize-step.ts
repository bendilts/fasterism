import { Component, computed, signal } from '@angular/core';
import { colorizeSettingsOf, tintOf, type ColorizeSettings } from '@fasterism/shared/tool/colorize';
import { COLORIZE } from '@fasterism/shared/tool/custom';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { Field } from '../../field';
import { PreviewedStep } from '../../previewed-step';
import { LiveFollow } from '../live-follow';
import { ColorizePreview } from './colorize-preview';

/** The input of the step: the image that is coloured. */
const IMAGE_INPUT = 'in_image';

interface Entry {
  readonly id: string;
  readonly field: FieldDefinition;
}

const FIELDS: readonly Entry[] = Object.entries(COLORIZE.fields).map(([id, field]) => ({ id, field }));

/**
 * The Colourize step: its hue and saturation as sliders, with a swatch of the colour they make. Once the step has
 * been touched, and until it is no longer selected or has been generated, a large picture beside it shows the
 * image coloured (ColorizePreview), following either slider as it is dragged. A drag changes nothing in the
 * workflow until the slider is let go, and is then one edit.
 */
@Component({
  selector: 'app-colorize-step',
  imports: [Field, LiveFollow, ColorizePreview],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .preview {
      @include step-preview;
    }
    .swatch {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.85em;
      opacity: 0.85;
    }
    .swatch span {
      display: inline-block;
      width: 4.5rem;
      height: 0.9rem;
      border-radius: 3px;
      border: 1px solid var(--line, rgb(128 128 128 / 40%));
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
    <div class="swatch"><span [style.background]="swatch()"></span>dark to bright, as the image will have it</div>
    @if (previewing()) {
      <aside class="preview">
        <app-live-follow [targets]="followers()" [(chosen)]="following" [chain]="followed()" [first]="ownName()" />
        @if (followed()) {
        } @else if (source(); as url) {
          <app-colorize-preview [url]="url" [settings]="settings()" />
        } @else {
          <p>
            There is no picture of the image arriving here yet. Generate the step before this one (or connect one) to see the colour as you
            change it.
          </p>
        }
      </aside>
    }
  `,
})
export class ColorizeStep extends PreviewedStep {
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
  protected readonly settings = computed((): ColorizeSettings => colorizeSettingsOf(this.values()), {
    equal: (a, b) => a.hue === b.hue && a.saturation === b.saturation,
  });

  /** A gradient of the colour, from black through the tint to white, as pixels of rising brightness get it. */
  protected readonly swatch = computed(() => {
    const tint = tintOf(this.settings());
    const at = (m: number): string => {
      const most = Math.max(...tint) * m;
      const k = most > 1 ? (1 - m) / (most - m) : 1;
      const [r, g, b] = tint.map((t) => Math.round(255 * Math.min(1, m + k * (m * t - m))));
      return `rgb(${r} ${g} ${b})`;
    };
    return `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1].map(at).join(', ')})`;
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
