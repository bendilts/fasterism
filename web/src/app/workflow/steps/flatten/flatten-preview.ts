import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toRgba } from '@fasterism/shared/picture/stretch';
import type { PictureValues } from '@fasterism/shared/picture/values';
import { FLATTEN } from '@fasterism/shared/tool/custom';
import type { FlattenDrawing, FlattenSettings } from '@fasterism/shared/tool/flatten';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { PictureData } from '../picture-values';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';
import { liveStageOf } from '../sketch/stages';

function read([image]: readonly ValuedPicture[]): ValuedPicture {
  if (!image) throw new Error('no picture');
  return image;
}

/**
 * The image arriving at a Flatten large scales step flattened as its settings say, redrawn whenever one changes:
 * what the step shows beside itself while it is being worked on. Its large scales are of the whole image at its
 * full size (fetched once, even while the picture is zoomed in, and kept for each blur: ../sketch/stages.ts), so
 * a part zoomed in on is flattened as the step flattens it. Shown through the screen stretch of the image
 * arriving, as a linear image is.
 */
@Component({
  selector: 'app-flatten-preview',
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
      [warning]="failed()"
      hint="Hold to see the image as it arrives"
      held="As it arrives."
    />
  `,
})
export class FlattenPreview {
  private readonly data = inject(PictureData);
  /** Where the picture of the image the step is applied to is. */
  readonly url = input.required<string>();
  readonly settings = input.required<FlattenSettings>();

  protected readonly urls = computed(() => [this.url()]);
  protected readonly read = read;
  private readonly sketcher = new Sketcher();
  protected readonly health = new LiveHealth(this.sketcher);
  protected readonly failed = signal<string | undefined>(undefined);
  /** The whole image arriving at its full size, once fetched: what the large scales are made of. */
  private readonly whole = signal<{ readonly url: string; readonly values: PictureValues } | undefined>(undefined);

  constructor() {
    effect(() => {
      const url = this.url();
      if (untracked(this.whole)?.url === url) return;
      this.data.whole(url).then(
        (values) => {
          if (this.url() === url) this.whole.set({ url, values });
        },
        (error: unknown) =>
          this.failed.set(`${error instanceof Error ? error.message : String(error)}: the picture shows the image as it arrives.`),
      );
    });
  }

  protected readonly draw = computed(() => {
    const settings = this.settings();
    const had = this.whole();
    const whole = had?.url === this.url() ? had.values : undefined;
    return (image: ValuedPicture, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = image.statistics;
      const arriving = (): Maybe<void> => after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      if (comparing || !whole) {
        if (!comparing) this.health.cleared();
        return arriving();
      }
      let params: FlattenDrawing;
      try {
        const request = liveStageOf(FLATTEN.id)?.request({ ...settings }, image.statistics, whole, [], image.place);
        if (!request) throw new Error('Flatten large scales is not drawn live');
        params = request.params as FlattenDrawing; // (the stage pairs the flatten kernel with its drawing: stages.ts `stage`)
      } catch (error) {
        this.failed.set(error instanceof Error ? error.message : String(error));
        return arriving();
      }
      this.failed.set(undefined);
      return after(this.sketcher.draw({ kernel: 'flatten', params, images: [image] }, target), (done) => {
        toRgba(done.shown, stretch, target.data);
        this.health.drawn(image, done, target, stretch !== null);
      });
    };
  });
}
