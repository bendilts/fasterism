import { Component, computed, input, signal } from '@angular/core';
import { autoStretch, toRgba } from '@fasterism/shared/picture/stretch';
import { curvesDoNothing, type CurvesSettings } from '@fasterism/shared/tool/curves';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';

/** The image the curve is applied to, as loaded, and its mask if one arrives. */
interface Source {
  readonly image: ValuedPicture;
  readonly mask: readonly Float32Array[] | undefined;
}

function read([image, mask]: readonly ValuedPicture[]): Source {
  if (!image) throw new Error('no picture');
  return { image, mask: mask?.values.channels };
}

/**
 * An image with the curve of a Curves step applied to it, redrawn whenever the settings change: what the step
 * shows beside itself while its curve is being worked on. It is worked out from the real values of every pixel
 * of the image arriving at the step (`url`) by the sketch engine (../sketch/sketcher.ts), the curve worked out
 * as Siril's pm works out the expression the step is run as (shared/src/tool/curves.ts, curves-render.ts), so
 * it is what the step will give, a linear image too. A mask on the step is applied as the engine applies it
 * (masked.ts). The result is shown as it is (a curve makes a stretched image), unless the curve changes
 * nothing and a linear image passes through unchanged: it then has its screen stretch, as the engine's
 * picture of it will. With `applied` off (the step's Preview), and while the picture is held, it is the image
 * as it arrives.
 */
@Component({
  selector: 'app-curves-preview',
  imports: [LiveValuesPicture],
  styles: `
    :host {
      display: block;
    }
  `,
  template: `
    <app-live-values-picture
      [urls]="urls()"
      [read]="read"
      [draw]="draw()"
      [health]="health"
      [warning]="warning()"
      hint="Hold to see the image without the curve"
      held="Without the curve."
      (loaded)="greyscale.set($event.image.values.channels.length < 3)"
    />
  `,
})
export class CurvesPreview {
  /** Where the picture of the image the curve is applied to is. */
  readonly url = input.required<string>();
  readonly settings = input.required<CurvesSettings>();
  /** The curve is applied (the step's Preview): otherwise the image is shown as it arrives. */
  readonly applied = input(true);
  /** Where the picture of the mask is, if one arrives. */
  readonly mask = input<string>();
  /** A mask is connected to the step, whether or not there is a picture of it. */
  readonly masked = input(false);
  /** The step's "Invert mask" (shared/src/tool/mask.ts): the mask is applied the other way round. */
  readonly inverted = input(false);

  protected readonly urls = computed(() => {
    const mask = this.mask();
    return mask === undefined ? [this.url()] : [this.url(), mask];
  });
  protected readonly read = read;
  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);
  protected readonly draw = computed(() => {
    const settings = this.settings();
    const applied = this.applied();
    const inverted = this.inverted();
    return ({ image, mask }: Source, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = image.statistics;
      if (comparing || !applied) return after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      const straight = curvesDoNothing(settings, image.values.channels.length);
      const sketched = this.sketcher.draw(
        { kernel: 'curves', params: settings, images: [image], mask, inverted, statistics: straight && stretch !== null },
        target,
      );
      return after(sketched, (done) => {
        toRgba(done.shown, done.statistics ? autoStretch(done.statistics) : null, target.data);
        // (a curve on a linear image makes of it what a picture of it shows as it is: only blown and crushed are said then)
        this.health.drawn(image, done, target, stretch !== null);
      });
    };
  });
  /** The image is greyscale (one channel). */
  protected readonly greyscale = signal(false);
  /** What the picture does not show as the step will do it, or what does nothing; undefined if there is nothing. */
  protected readonly warning = computed(() => {
    const said: string[] = [];
    const settings = this.settings();
    if (!this.applied()) said.push('Preview is off: this is the image as it arrives.');
    if (this.greyscale() && !(settings.red && settings.green && settings.blue))
      said.push('This image is greyscale: the curve is applied to its one channel, whichever of red, green and blue are switched off.');
    if (this.masked() && this.mask() === undefined)
      said.push(
        'A mask is connected, but there is no picture of it yet: the picture shows the curve without it. Generate the step that makes the mask.',
      );
    return said.length > 0 ? said.join(' ') : undefined;
  });
}
