import { Component, computed, input, signal } from '@angular/core';
import { toRgba } from '@fasterism/shared/picture/stretch';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';
import type { RemoveGreenSettings } from './rmgreen';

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

/**
 * The image arriving at a Remove green noise step with the green taken out as the step's settings say, redrawn
 * whenever one of them changes: what the step shows beside itself while it is being worked on. It is worked out
 * from the real values of every pixel of the image (rmgreen.ts has the formulas; ../sketch/sketcher.ts), through
 * the mask that arrives with it if there is one, and shown the way the picture of the image arriving is: through
 * the same screen stretch, last, if the image is linear.
 *
 * Before and after are flipped with the two buttons above the picture, which stay where they are put; pressing
 * on the picture shows it as it arrives for as long as it is held.
 */
@Component({
  selector: 'app-remove-green-preview',
  imports: [LiveValuesPicture],
  styles: `
    @use 'mixins' as *;

    :host {
      display: block;
    }
    .flip {
      @include row(0.3rem);
      margin-bottom: 0.4rem;
    }
    button {
      @include outline-button(0.1rem 0.5rem);

      &.on {
        border-color: var(--accent);
        background: translucent(var(--accent), 25%);
      }
    }
    p {
      margin: 0.4rem 0 0;
      opacity: 0.7;
    }
  `,
  template: `
    <div class="flip" role="group" aria-label="Show the image">
      <button
        type="button"
        class="after"
        [class.on]="!before()"
        [attr.aria-pressed]="!before()"
        title="After: the image with the green removed"
        (click)="before.set(false)"
      >
        After
      </button>
      <button
        type="button"
        class="before"
        [class.on]="before()"
        [attr.aria-pressed]="before()"
        title="Before: the image as it arrives"
        (click)="before.set(true)"
      >
        <span data-icon="compare" aria-hidden="true"></span> Before
      </button>
    </div>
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
    @if (before()) {
      <p class="note" role="status">Showing the image as it arrives. Choose After to see what the step does.</p>
    } @else if (mask() !== undefined) {
      <p class="note">With the mask that arrives applied{{ inverted() ? ', inverted' : '' }}.</p>
    }
  `,
})
export class RemoveGreenPreview {
  /** Where the picture of the image the step is applied to is. */
  readonly url = input.required<string>();
  /** Where the picture of the mask is, if one arrives. */
  readonly mask = input<string>();
  /** A mask is connected to the step, whether or not there is a picture of it. */
  readonly masked = input(false);
  /** The step's "Invert mask" (shared/src/tool/mask.ts): the mask is applied the other way round. */
  readonly inverted = input(false);
  readonly settings = input.required<RemoveGreenSettings>();

  /** The image is shown as it arrives, until After is chosen again. */
  protected readonly before = signal(false);
  /** The image that is shown has one channel. */
  protected readonly greyscale = signal(false);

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
    const before = this.before();
    const inverted = this.inverted();
    return ({ image, colour, mask }: Source, target: ImageData, comparing: boolean): Maybe<void> => {
      const { stretch } = image.statistics;
      if (comparing || before || !colour) {
        // (the step's own "before", or an image it does nothing to: there is no result to speak of)
        if (!comparing) this.health.cleared();
        return after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      }
      const sketched = this.sketcher.draw({ kernel: 'rmgreen', params: settings, images: [image], mask, inverted }, target);
      return after(sketched, (done) => {
        toRgba(done.shown, stretch, target.data);
        this.health.drawn(image, done, target, stretch !== null);
      });
    };
  });

  /** What the picture does not show and the user should know; undefined if there is nothing. */
  protected readonly warning = computed(() => {
    const said: string[] = [];
    if (this.greyscale()) {
      said.push('This image is greyscale (one channel): there is no green to remove from it, and the step fails.');
    }
    if (this.masked() && this.mask() === undefined) {
      said.push(
        'A mask is connected, but there is no picture of it yet: the picture shows the step without it. Generate the step that makes the mask.',
      );
    }
    return said.length > 0 ? said.join(' ') : undefined;
  });
}
