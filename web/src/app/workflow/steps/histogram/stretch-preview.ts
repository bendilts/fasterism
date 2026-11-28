import { Component, computed, input } from '@angular/core';
import { levelsStretch } from '@fasterism/shared/execution/linearity';
import { autoStretch, toRgba } from '@fasterism/shared/picture/stretch';
import type { MtfSettings } from '@fasterism/shared/tool/mtf';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';

/** The image the step is applied to, as loaded. */
function read([picture]: readonly ValuedPicture[]): ValuedPicture {
  if (!picture) throw new Error('no picture');
  return picture;
}

@Component({
  selector: 'app-stretch-preview',
  imports: [LiveValuesPicture],
  styles: `
    :host {
      display: block;
    }
  `,
  template: `
    <app-live-values-picture
      [urls]="[url()]"
      [read]="read"
      [draw]="draw()"
      [health]="health"
      [warning]="warning()"
      hint="Hold to see the image as it arrives"
      held="As it arrives, as its own picture shows it."
    />
  `,
})
export class StretchPreview {
  /** Where the picture of the image the step is applied to is. */
  readonly url = input.required<string>();
  /** The step's settings (shared/src/tool/mtf.ts). */
  readonly settings = input.required<MtfSettings>();
  /** A mask is connected to the step: the picture cannot show what it does. */
  readonly masked = input(false);

  protected readonly read = read;
  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);
  protected readonly draw = computed(() => {
    const settings = this.settings();
    const stretches = levelsStretch(settings);
    return (picture: ValuedPicture, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = picture.statistics;
      if (comparing) return after(this.sketcher.arriving(picture, target), (shown) => toRgba(shown, stretch, target.data));
      const linear = !stretches && stretch !== null;
      const sketched = this.sketcher.draw({ kernel: 'histogram', params: settings, images: [picture], statistics: linear }, target);
      return after(sketched, (done) => {
        toRgba(done.shown, done.statistics ? autoStretch(done.statistics) : null, target.data);
        this.health.drawn(picture, done, target, linear);
      });
    };
  });
  protected readonly warning = computed(() =>
    this.masked() ? 'A mask is connected: the picture shows the step without it, changing every part of the image in full.' : undefined,
  );
}
