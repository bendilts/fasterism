import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toRgba } from '@fasterism/shared/picture/stretch';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { PictureData } from '../picture-values';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';
import { greenStatistics, saturationDrawing, type GreenStatistics, type SaturationSettings } from './satu';

/** The image the step is applied to, as loaded, and its mask if there is one. */
interface Source {
  readonly image: ValuedPicture;
  /** It is in colour: a greyscale image the step does not take. */
  readonly colour: boolean;
  readonly mask: readonly Float32Array[] | undefined;
}

function read([image, mask]: readonly ValuedPicture[]): Source {
  if (!image) throw new Error('no picture');
  return { image, colour: image.values.channels.length === 3, mask: mask?.values.channels };
}

/** The statistics of green the threshold is made of, as they are being worked out from the whole image. */
type Green = { readonly state: 'pending' } | { readonly state: 'done'; readonly of: string; readonly green: GreenStatistics | undefined };

/**
 * The image arriving at a Saturation step with its saturation changed as the step's settings say, redrawn
 * whenever one of them changes: what the step shows beside itself while it is being worked on. It is worked
 * out from the real values of every pixel of the image (satu.ts has the arithmetic; ../sketch/sketcher.ts),
 * through the mask that arrives with it if there is one, and shown the way the picture of the image arriving is:
 * through the same screen stretch, last, if the image is linear. The threshold of a background factor is made
 * of the median and the standard deviation of the green of the whole image at its full size, worked out here as
 * Siril works them out (shared/src/tool/sirilpm-statistics.ts), once for an image.
 *
 * Pressing on the picture shows the image as it arrives for as long as it is held.
 */
@Component({
  selector: 'app-saturation-preview',
  imports: [LiveValuesPicture],
  styles: `
    :host {
      display: block;
    }
    p {
      margin: 0.4rem 0 0;
      opacity: 0.7;
    }
  `,
  template: `
    <app-live-values-picture
      [urls]="urls()"
      [read]="read"
      [draw]="draw()"
      [health]="health"
      [warning]="warning()"
      hint="Hold to see the image as it arrives"
      held="As it arrives."
      (loaded)="greyscale.set(!$event.colour)"
    />
    @if (threshold(); as said) {
      <p class="note">{{ said }}</p>
    }
    @if (mask() !== undefined) {
      <p class="note">With the mask that arrives applied{{ inverted() ? ', inverted' : '' }}.</p>
    }
  `,
})
export class SaturationPreview {
  private readonly data = inject(PictureData);

  /** Where the picture of the image the step is applied to is. */
  readonly url = input.required<string>();
  /** Where the picture of the mask is, if one arrives. */
  readonly mask = input<string>();
  /** A mask is connected to the step, whether or not there is a picture of it. */
  readonly masked = input(false);
  /** The step's "Invert mask" (shared/src/tool/mask.ts): the mask is applied the other way round. */
  readonly inverted = input(false);
  readonly settings = input.required<SaturationSettings>();

  /** The image that is shown has one channel. */
  protected readonly greyscale = signal(false);
  /** The statistics of the green of the image arriving, once they are worked out. */
  private readonly green = signal<Green>({ state: 'pending' });
  /** Whether the statistics are wanted: only with a background factor. */
  private readonly thresholded = computed(() => this.settings().backgroundFactor !== 0);

  constructor() {
    effect(() => {
      const url = this.url();
      if (!this.thresholded()) return;
      untracked(() => {
        const known = this.green();
        if (known.state === 'done' && known.of === url) return;
        this.green.set({ state: 'pending' });
        void this.data
          .whole(url)
          .then((whole) => {
            const values = whole.channels[1];
            const green =
              values && whole.channels.length === 3 ? greenStatistics({ values, width: whole.width, height: whole.height }) : undefined;
            if (this.url() === url) this.green.set({ state: 'done', of: url, green });
          })
          .catch(() => {
            if (this.url() === url) this.green.set({ state: 'done', of: url, green: undefined });
          });
      });
    });
  }

  protected readonly urls = computed(() => {
    const mask = this.mask();
    return mask === undefined ? [this.url()] : [this.url(), mask];
  });
  protected readonly read = read;
  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);

  /** The statistics of green that go into the drawing: none without a background factor, or while they are worked out. */
  private readonly greenNow = computed((): GreenStatistics | undefined | 'pending' => {
    if (!this.thresholded()) return undefined;
    const green = this.green();
    return green.state === 'done' && green.of === this.url() ? green.green : 'pending';
  });

  protected readonly draw = computed(() => {
    const settings = this.settings();
    const inverted = this.inverted();
    const green = this.greenNow();
    return ({ image, colour, mask }: Source, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = image.statistics;
      if (comparing || !colour || green === 'pending') {
        // (an image the step does nothing to, or a threshold not known yet: the image as it arrives)
        if (!comparing) this.health.cleared();
        return after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      }
      const drawing = saturationDrawing(settings, green);
      const sketched = this.sketcher.draw({ kernel: 'saturation', params: drawing, images: [image], mask, inverted }, target);
      return after(sketched, (done) => {
        toRgba(done.shown, stretch, target.data);
        this.health.drawn(image, done, target, stretch !== null);
      });
    };
  });

  /** What the threshold is, in words. */
  protected readonly threshold = computed((): string | undefined => {
    const settings = this.settings();
    const green = this.greenNow();
    if (settings.backgroundFactor === 0) return 'Every pixel is changed: the background factor is 0.';
    if (green === 'pending') return 'Working out the median and the deviation of green…';
    if (!green) return undefined;
    const level = saturationDrawing(settings, green).threshold;
    return `Only pixels of a lightness above ${level.toPrecision(4)} are changed (${settings.backgroundFactor} × (median ${green.median.toPrecision(4)} + sigma ${green.sdev.toPrecision(4)}) of green).`;
  });

  /** What the picture does not show and the user should know; undefined if there is nothing. */
  protected readonly warning = computed(() => {
    const said: string[] = [];
    if (this.greyscale()) said.push('This image is greyscale (one channel): Siril’s satu takes colour images only, and the step fails.');
    if (this.masked() && this.mask() === undefined) {
      said.push(
        'A mask is connected, but there is no picture of it yet: the picture shows the step without it. Generate the step that makes the mask.',
      );
    }
    return said.length > 0 ? said.join(' ') : undefined;
  });
}
