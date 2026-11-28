import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toRgba } from '@fasterism/shared/picture/stretch';
import type { PictureValues } from '@fasterism/shared/picture/values';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { PictureData } from '../picture-values';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';
import { neutralDrawing, type NeutralizeDrawing, type NeutralizeSettings } from './neutralize';

/** The image the step is applied to, as loaded (the whole of it, or the part zoomed in on). */
interface Source {
  readonly image: ValuedPicture;
}

function read([image]: readonly ValuedPicture[]): Source {
  if (!image) throw new Error('no picture');
  return { image };
}

/** The backgrounds found, or why there are none. */
type Found = { readonly drawing: NeutralizeDrawing } | { readonly error: string } | undefined;

/**
 * The image arriving at a Background neutralization step with its sky made grey as the step's settings say,
 * redrawn whenever one of them changes: what the step shows beside itself while it is being worked on. The
 * backgrounds are found as the worker finds them, from every pixel of the region in the whole image at its full
 * size (fetched whole even while the picture is zoomed in: neutralize.ts), and said under the picture as the
 * step's status line will say them; the result is worked out from the real values of every pixel
 * (../sketch/sketcher.ts) and shown through the screen stretch of the image arriving, as a linear image is.
 * Pressing on the picture shows the image as it arrives.
 */
@Component({
  selector: 'app-neutralize-preview',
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
    />
    @if (said(); as line) {
      <p class="note" role="status">{{ line }}</p>
    }
  `,
})
export class NeutralizePreview {
  private readonly data = inject(PictureData);

  /** Where the picture of the image the step is applied to is. */
  readonly url = input.required<string>();
  readonly settings = input.required<NeutralizeSettings>();

  protected readonly urls = computed(() => [this.url()]);
  protected readonly read = read;

  /** The image arriving at its full size, once fetched: what the backgrounds are found in. */
  private readonly whole = signal<{ readonly url: string; readonly values: PictureValues } | undefined>(undefined);
  private readonly failed = signal<string | undefined>(undefined);

  constructor() {
    effect(() => {
      const url = this.url();
      if (untracked(this.whole)?.url === url) return;
      this.failed.set(undefined);
      this.data.whole(url).then(
        (values) => {
          if (this.url() === url) this.whole.set({ url, values });
        },
        (error: unknown) => this.failed.set(error instanceof Error ? error.message : String(error)),
      );
    });
  }

  /** The backgrounds of the image arriving, for the settings as they are. */
  private readonly found = computed((): Found => {
    const whole = this.whole();
    if (!whole || whole.url !== this.url()) return undefined;
    try {
      return { drawing: neutralDrawing(whole.values, this.settings()) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });

  /** What the step's status line will say of the backgrounds. */
  protected readonly said = computed(() => {
    const found = this.found();
    if (found === undefined) return this.failed() === undefined ? 'Measuring the background in the whole image…' : undefined;
    if ('error' in found) return undefined;
    const { levels, least } = found.drawing;
    return `Background ${levels.map((level) => level.toFixed(6)).join(', ')}, each brought to ${least.toFixed(6)}.`;
  });

  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);
  protected readonly draw = computed(() => {
    const found = this.found();
    return ({ image }: Source, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = image.statistics;
      if (comparing || !found || 'error' in found) {
        // (as it arrives, or no backgrounds to take off: there is no result to speak of)
        if (!comparing) this.health.cleared();
        return after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      }
      const sketched = this.sketcher.draw({ kernel: 'neutralize', params: found.drawing, images: [image] }, target);
      return after(sketched, (done) => {
        toRgba(done.shown, stretch, target.data);
        this.health.drawn(image, done, target, stretch !== null);
      });
    };
  });

  /** What the picture does not show and the user should know; undefined if there is nothing. */
  protected readonly warning = computed(() => {
    const found = this.found();
    if (found && 'error' in found) return `The step would fail: ${found.error}. The picture shows the image as it arrives.`;
    const failed = this.failed();
    return failed === undefined ? undefined : `The whole image could not be had (${failed}): the picture shows it as it arrives.`;
  });
}
