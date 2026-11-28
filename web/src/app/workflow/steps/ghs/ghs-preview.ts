import { Component, computed, input, output, signal } from '@angular/core';
import { autoStretch, toRgba } from '@fasterism/shared/picture/stretch';
import { appliedTo, isLuminance, keepsLinearity, type GhsSettings } from '@fasterism/shared/tool/ghs';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';
import { readout } from './ghs-render';

/** The image the step is applied to, as loaded, and its mask if there is one. */
interface Source {
  readonly image: ValuedPicture;
  readonly mask: readonly Float32Array[] | undefined;
}

function read([image, mask]: readonly ValuedPicture[]): Source {
  if (!image) throw new Error('no picture');
  return { image, mask: mask?.values.channels };
}

/** What the last drawing found out about the result. */
interface Outcome {
  readonly pixels: number;
  readonly overWhite: number;
}

const share = (part: number, whole: number): string => {
  const percent = whole > 0 ? (part / whole) * 100 : 0;
  return percent < 0.01 ? 'under 0.01%' : `${Number(percent.toFixed(percent < 1 ? 2 : 1))}%`;
};

/**
 * The image arriving at a generalised hyperbolic stretch step with the stretch applied, redrawn whenever a
 * setting changes: what the step shows beside itself while it is being worked on. It is worked out from the real
 * values of every pixel of the image at its full size with Siril's arithmetic (ghs-render.ts, the
 * curve read from a table), by the sketch engine (../sketch/sketcher.ts), and shown as it is: the result is a
 * stretched image. Where it is still linear (a stretch factor of 0, the Linear type on a linear image, or
 * an inverse stretch of a stretched one) it is given a screen stretch, as the engine's picture of it will be.
 * Held, the picture shows the image as it arrives.
 *
 * With "Pick" on, a click on the picture reads the value the stretch is read at there (the mean of a small square
 * around it) and hands it to the step for its symmetry point.
 */
@Component({
  selector: 'app-ghs-preview',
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
      [picking]="picking()"
      hint="Hold to see the image as it arrives"
      held="As it arrives, with its screen stretch."
      (loaded)="source.set($event)"
      (picked)="pick($event)"
    />
    @for (line of notes(); track line) {
      <p class="note">{{ line }}</p>
    }
  `,
})
export class GhsPreview {
  /** Where the picture of the image the step is applied to is. */
  readonly url = input.required<string>();
  /** Where the picture of the mask is, if one arrives. */
  readonly mask = input<string>();
  /** A mask is connected to the step, whether or not there is a picture of it. */
  readonly masked = input(false);
  /** The step's "Invert mask": the mask is applied the other way round. */
  readonly inverted = input(false);
  readonly settings = input.required<GhsSettings>();
  /** A click on the picture reads a value instead of comparing. */
  readonly picking = input(false);
  /** The value the stretch is read at where the picture was clicked, while picking. */
  readonly picked = output<number>();

  protected readonly urls = computed(() => {
    const mask = this.mask();
    return mask === undefined ? [this.url()] : [this.url(), mask];
  });
  protected readonly read = read;
  protected readonly source = signal<Source | undefined>(undefined);
  private readonly outcome = signal<Outcome | undefined>(undefined);

  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);

  protected readonly draw = computed(() => {
    const settings = this.settings();
    const inverted = this.inverted();
    return ({ image, mask }: Source, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = image.statistics;
      if (comparing) return after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      const arrivedLinear = stretch !== null;
      const linear = keepsLinearity(settings) ? arrivedLinear : settings.inverse && !arrivedLinear;
      const sketched = this.sketcher.draw({ kernel: 'ghs', params: settings, images: [image], mask, inverted, statistics: linear }, target);
      return after(sketched, (done) => {
        const { shown, report, statistics } = done;
        toRgba(shown, statistics ? autoStretch(statistics) : null, target.data);
        this.health.drawn(image, done, target, linear);
        this.outcome.set({ pixels: image.values.width * image.values.height, overWhite: report['overWhite'] ?? 0 });
      });
    };
  });

  protected pick({ x, y }: { readonly x: number; readonly y: number }): void {
    const source = this.source();
    if (!source) return;
    const { channels, width, height } = source.image.values;
    // (a probe of 15 pixels of the picture a side: enough to read the level of a patch of sky, not of one noisy pixel)
    this.picked.emit(readout(channels, width, height, x, y, this.settings(), 7));
  }

  protected readonly warning = computed(() => {
    const outcome = this.outcome();
    const settings = this.settings();
    const said: string[] = [];
    if (outcome && outcome.overWhite > 0 && settings.clipMode === 'clip' && isLuminance(appliedTo(settings, 3).model)) {
      said.push(
        `${share(outcome.overWhite, outcome.pixels)} of the picture has a channel cut off at white, which turns bright star cores white or shifts their hue. The clip mode “RGB blend” or “Rescale the pixel” keeps them.`,
      );
    }
    if (this.masked() && this.mask() === undefined) {
      said.push(
        'A mask is connected, but there is no picture of it yet: the picture shows the step without it. Generate the step that makes the mask.',
      );
    }
    return said.length > 0 ? said.join(' ') : undefined;
  });

  protected readonly notes = computed(() => {
    const said: string[] = [];
    if (this.picking())
      said.push('Click the picture where the faintest signal you want to bring out is: the symmetry point is set to the level there.');
    if (this.mask() !== undefined) said.push(`With the mask that arrives applied${this.inverted() ? ', inverted' : ''}.`);
    return said;
  });
}
