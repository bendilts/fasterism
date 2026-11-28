import { Component, computed, input } from '@angular/core';
import type { ColorizeSettings } from '@fasterism/shared/tool/colorize';
import { toRgba } from '@fasterism/shared/picture/stretch';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';

function read([image]: readonly ValuedPicture[]): ValuedPicture {
  if (!image) throw new Error('no picture');
  return image;
}

/**
 * The image arriving at a Colourize step coloured as the step's settings say, redrawn whenever one of them
 * changes: what the step shows beside itself while it is being worked on. It is worked out from the real values
 * of every pixel of the image (shared/src/tool/colorize.ts has the arithmetic; ../sketch/sketcher.ts), and shown
 * as the picture of the image arriving is: through the same screen stretch, last, if the image is linear (which
 * it should not be: the step is made for a stretched image).
 *
 * Pressing on the picture shows the image as it arrives for as long as it is held.
 */
@Component({
  selector: 'app-colorize-preview',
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
      hint="Hold to see the image as it arrives"
      held="As it arrives."
    />
  `,
})
export class ColorizePreview {
  /** Where the picture of the image the step is applied to is. */
  readonly url = input.required<string>();
  readonly settings = input.required<ColorizeSettings>();

  protected readonly urls = computed(() => [this.url()]);
  protected readonly read = read;
  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);

  protected readonly draw = computed(() => {
    const settings = this.settings();
    return (image: ValuedPicture, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = image.statistics;
      if (comparing || image.values.channels.length === 2) {
        if (!comparing) this.health.cleared();
        return after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      }
      const sketched = this.sketcher.draw({ kernel: 'colorize', params: settings, images: [image], channels: 3 }, target);
      return after(sketched, (done) => {
        toRgba(done.shown, stretch, target.data);
        this.health.drawn(image, done, target, stretch !== null);
      });
    };
  });
}
