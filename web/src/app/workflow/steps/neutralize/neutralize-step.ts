import { Component, computed, signal } from '@angular/core';
import { NEUTRALIZE } from '@fasterism/shared/tool/custom';
import type { FieldDefinition } from '@fasterism/shared/tool/field';
import { setParams } from '@fasterism/shared/workflow/edit';
import { arrivingSize } from '../crop/arriving';
import type { Box } from '../crop/crop';
import { CropPreview } from '../crop/crop-preview';
import { isLiveAddress } from '../live-arriving';
import { Field } from '../../field';
import { PreviewedStep } from '../../previewed-step';
import { LiveFollow } from '../live-follow';
import { neutralizeSettingsOf, regionOf, type NeutralizeSettings } from './neutralize';
import { NeutralizePreview } from './neutralize-preview';

/** The input of the step: the image whose sky is made grey. */
const IMAGE_INPUT = 'in_image';

/** The setting that is set by eye: the upper limit of the background, which stars and the subject are above. */
const HIGH = 'high';

/** The settings that are the region the backgrounds are measured in (pixels of the image; a width or height of 0: the whole image). */
type RegionSetting = 'left' | 'top' | 'width' | 'height';

interface Entry {
  readonly id: string;
  readonly field: FieldDefinition;
}

/**
 * The step's settings, in the order of the tool; the upper limit as a slider over the levels a linear sky is
 * at (the box takes the rest of its range).
 */
const FIELDS: readonly Entry[] = Object.entries(NEUTRALIZE.fields).map(([id, field]: [string, FieldDefinition]) => ({
  id,
  field: id === HIGH && field.type === 'number' ? { ...field, slider: { min: 0, max: 0.25 } } : field,
}));

/**
 * The Background neutralization step (the app's own): its settings as any step shows them, the upper limit of
 * the background as a slider. Once the step has been touched, and until it is no longer selected or has been
 * generated, a large picture beside it shows the image with its sky made grey (NeutralizePreview), the
 * backgrounds found as the worker finds them, following the slider as it is dragged and every other setting as
 * it is changed. A drag changes nothing in the workflow until the slider is let go, and is then one edit. The
 * picture needs the values of the image arriving (generated as it is now, or worked out live). The picture can
 * be of a step after this one instead (LiveFollow): Remove green noise after it, say, set on what it makes of the
 * neutralized sky.
 */
@Component({
  selector: 'app-neutralize-step',
  imports: [Field, LiveFollow, NeutralizePreview, CropPreview],
  styles: `
    @use '../step' as *;

    :host {
      @include step-body;
    }
    .preview {
      @include step-preview;
    }
    .pick {
      margin: 0.2rem 0 0.4rem;
    }
    .note {
      margin: 0.4rem 0;
      opacity: 0.7;
    }
  `,
  template: `
    @for (entry of fields; track entry.id) {
      @if (entry.id === high) {
        <app-field
          [name]="entry.id"
          [field]="entry.field"
          [value]="values()[entry.id]"
          (draft)="sketch($event)"
          (commit)="commitHigh($event)"
        />
      } @else {
        <app-field [name]="entry.id" [field]="entry.field" [value]="values()[entry.id]" (commit)="setParam(entry.id, $event)" />
      }
    }
    <button type="button" class="pick" [attr.aria-pressed]="picking()" (click)="picking.set(!picking())">
      {{ picking() ? 'Done picking the region' : 'Pick the region on the picture' }}
    </button>
    @if (previewing()) {
      <aside class="preview">
        @if (picking()) {
          @let image = imageSize();
          @if (picture(); as url) {
            @if (image && image !== 'unknown') {
              <app-crop-preview
                [url]="url"
                [size]="image"
                [box]="box(image)"
                what="The region of empty sky the backgrounds are measured in"
                (sketch)="region.set($event)"
                (commit)="keepRegion($event, image)"
                (cancel)="region.set(undefined)"
              />
              <p class="note">Draw it on sky without nebula or bright stars; the picture below follows it as it is dragged.</p>
            }
          } @else {
            <p class="note">The region is picked on the picture of the image arriving: generate the step before this one first.</p>
          }
        }
        <app-live-follow [targets]="followers()" [(chosen)]="following" [chain]="followed()" [first]="ownName()" />
        @if (followed()) {
        } @else if (source(); as url) {
          <app-neutralize-preview [url]="url" [settings]="settings()" />
        } @else {
          <p>
            There is no picture of the image arriving here yet. Generate the step before this one (or connect one) to see the sky made grey
            as you change the settings.
          </p>
        }
      </aside>
    }
  `,
})
export class NeutralizeStep extends PreviewedStep {
  /** What arrives may be worked out live from steps before that are not generated (PreviewedStep.followsLive). */
  protected override readonly followsLive = true;

  /** The settings as they are now, a drag included: what a step after this one is drawn with (PreviewedStep.liveSettings). */
  protected override liveSettings(): Readonly<Record<string, unknown>> {
    return this.values();
  }

  protected readonly high = HIGH;
  protected readonly fields = FIELDS;

  /** Where the slider is while it is dragged, and the setting as it was when the drag began: once that changes (the drag's own edit, an undo) the sketch is over. */
  private readonly draft = signal<{ readonly value: unknown; readonly from: unknown } | undefined>(undefined);

  /** Whether the region is being picked on the picture of the image arriving. */
  protected readonly picking = signal(false);
  /** Where a drag of the region has it, until it is let go. */
  protected readonly region = signal<Box | undefined>(undefined);

  /** The settings as they are now, the slider being dragged included, and the region being drawn. */
  protected readonly values = computed((): Readonly<Record<string, unknown>> => {
    const params = this.params();
    const draft = this.draft();
    const withHigh = draft && params[HIGH] === draft.from ? { ...params, [HIGH]: draft.value } : params;
    const region = this.region();
    return region ? { ...withHigh, ...regionParams(region) } : withHigh;
  });
  protected readonly settings = computed((): NeutralizeSettings => neutralizeSettingsOf(this.values()), {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });

  /** The picture of the image arriving at the step, if the step before has been generated as it is now (or it is worked out live). */
  protected readonly source = computed(() => this.arriving(IMAGE_INPUT));

  /** The picture of the image arriving, if it is a generated step's (a region is drawn on a picture, not on an image worked out live). */
  protected readonly picture = computed(() => {
    const url = this.source();
    return url === undefined || isLiveAddress(url) ? undefined : url;
  });
  /** The size of the image that picture is of, asked for while the region is being picked. */
  protected readonly imageSize = arrivingSize(
    () => (this.picking() ? this.picture() : undefined),
    () => this.region.set(undefined),
  );

  /** The region the settings say (or the one being drawn), in pixels of an image of this size: all of it where they say none. */
  protected box(size: { readonly width: number; readonly height: number }): Box {
    const drawn = this.region();
    if (drawn) return drawn;
    try {
      const { left, top, right, bottom } = regionOf(this.settings(), size.width, size.height);
      return { left, top, right, bottom };
    } catch {
      return { left: 0, top: 0, right: size.width, bottom: size.height };
    }
  }

  /** The region was let go: the four settings in one edit. */
  protected keepRegion(box: Box, size: { readonly width: number; readonly height: number }): void {
    this.region.set(undefined);
    const params: Readonly<Record<string, unknown>> = this.params();
    const whole = box.left <= 0 && box.top <= 0 && box.right >= size.width && box.bottom >= size.height;
    this.apply(
      setParams(this.nodeId(), { ...params, ...(whole ? { left: 0, top: 0, width: 0, height: 0 } : regionParams(box)) }, 'Change region'),
    );
  }

  /** Where the slider is while it is dragged. */
  protected sketch(value: unknown): void {
    this.draft.set({ value, from: this.params()[HIGH] });
  }

  /** The slider was let go: the sketch is over, whatever the edit does (and an undo of it must not bring the sketch back). */
  protected commitHigh(value: unknown): void {
    this.draft.set(undefined);
    this.setParam(HIGH, value);
  }
}

/** A region as the step's settings: whole pixels, its corner and size. */
function regionParams(box: Box): Record<RegionSetting, number> {
  const left = Math.max(0, Math.round(box.left));
  const top = Math.max(0, Math.round(box.top));
  return { left, top, width: Math.max(1, Math.round(box.right) - left), height: Math.max(1, Math.round(box.bottom) - top) };
}
