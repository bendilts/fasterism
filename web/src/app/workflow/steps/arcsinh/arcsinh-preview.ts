import { Component, computed, input, signal } from '@angular/core';
import { keepsLinear } from '@fasterism/shared/execution/linearity';
import { autoStretch, toRgba } from '@fasterism/shared/picture/stretch';
import { ASINH } from '@fasterism/shared/tool/siril';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';
import { share, type ArcsinhSettings } from './arcsinh';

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
  readonly clippedWhite: number;
}

/**
 * The image arriving at an Arcsinh stretch step with the stretch applied, redrawn whenever a setting changes:
 * what the step shows beside itself while it is being worked on. It is worked out from the real values of every
 * pixel of the image (arcsinh.ts has the formula; ../sketch/sketcher.ts) and shown as it is, with no screen
 * stretch: the result is a stretched image. Pressing on the picture shows the image as it arrives, through its
 * screen stretch, for as long as it is held.
 *
 * The picture also says what cannot be seen in it: that highlights are cut off at white, which shifts the
 * colour of what is brightest.
 */
@Component({
  selector: 'app-arcsinh-preview',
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
      held="As it arrives, with its screen stretch."
    />
    @for (line of notes(); track line) {
      <p class="note">{{ line }}</p>
    }
  `,
})
export class ArcsinhPreview {
  /** Where the picture of the image the step is applied to is. */
  readonly url = input.required<string>();
  /** Where the picture of the mask is, if one arrives. */
  readonly mask = input<string>();
  /** A mask is connected to the step, whether or not there is a picture of it. */
  readonly masked = input(false);
  /** The step's "Invert mask" (shared/src/tool/mask.ts): the mask is applied the other way round. */
  readonly inverted = input(false);
  readonly settings = input.required<ArcsinhSettings>();
  /** Something more to say under the picture (what the black point clips, where the settings are not beside it). */
  readonly note = input<string>();

  protected readonly urls = computed(() => {
    const mask = this.mask();
    return mask === undefined ? [this.url()] : [this.url(), mask];
  });
  protected readonly read = read;
  private readonly outcome = signal<Outcome | undefined>(undefined);
  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);
  protected readonly draw = computed(() => {
    const settings = this.settings();
    const inverted = this.inverted();
    const linear = keepsLinear(ASINH.id, { stretch: settings.stretch });
    return ({ image, mask }: Source, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = image.statistics;
      if (comparing) return after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      const sketched = this.sketcher.draw(
        { kernel: 'arcsinh', params: settings, images: [image], mask, inverted, statistics: linear && stretch !== null },
        target,
      );
      return after(sketched, (done) => {
        const { shown, report, statistics } = done;
        toRgba(shown, statistics ? autoStretch(statistics) : null, target.data);
        this.health.drawn(image, done, target, linear && stretch !== null);
        this.outcome.set({ pixels: image.values.width * image.values.height, clippedWhite: report['clippedWhite'] ?? 0 });
      });
    };
  });

  /** What the picture does not show and the user should know; undefined if there is nothing. */
  protected readonly warning = computed(() => {
    const outcome = this.outcome();
    const said: string[] = [];
    if (outcome && outcome.clippedWhite > 0) {
      said.push(
        `Highlights are clipped: ${share(outcome.clippedWhite, outcome.pixels)} of the picture has a channel cut off at white, which shifts the colour there. Lower the stretch to keep them.`,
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
    const note = this.note();
    if (note !== undefined) said.push(note);
    if (this.mask() !== undefined) said.push(`With the mask that arrives applied${this.inverted() ? ', inverted' : ''}.`);
    return said;
  });
}
