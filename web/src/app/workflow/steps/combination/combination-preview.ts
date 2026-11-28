import { Component, computed, input, signal } from '@angular/core';
import { keepsLinear } from '@fasterism/shared/execution/linearity';
import { autoStretch, toRgba } from '@fasterism/shared/picture/stretch';
import { LRGB, RGBCOMP } from '@fasterism/shared/tool/siril';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import type { CombinationKey } from '../sketch/kernels';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';
import type { Combination } from './render';

export interface CombinationSources {
  readonly rgb?: string;
  readonly r?: string;
  readonly g?: string;
  readonly b?: string;
  readonly l?: string;
}

const UNWEIGHTED = { r: 1, g: 1, b: 1, l: 1 } as const;
const KEYS = ['rgb', 'r', 'g', 'b', 'l'] as const satisfies readonly CombinationKey[];
/** What the port of each image is called. */
const NAMES: Readonly<Record<CombinationKey, string>> = { rgb: 'Colour image', r: 'R', g: 'G', b: 'B', l: 'L' };

/**
 * The images arriving at a combination step put together as its settings say, redrawn whenever they change:
 * what the step shows beside itself while it is being worked on, as CurvesPreview does for curves. It is worked
 * out from the real values of every pixel of the images (`sources`, each brought to the size of the first: the
 * colour image, or R) by the sketch engine (../sketch/sketcher.ts, with render.ts), so the balance between
 * linear channels is the combination's own. A channel combination passes on what arrives: a combination of
 * linear images is linear, and has a screen stretch of its own, as the engine's picture of it will; an LRGB
 * combination gives a stretched image, shown as it is. Pressing on the picture shows it with every weight at 1
 * for as long as it is held.
 *
 * Siril takes an image of one channel for each of R, G, B and L: where a colour image arrives on one of them,
 * the picture is of its first channel, and says that the step itself would fail.
 */
@Component({
  selector: 'app-combination-preview',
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
      [warning]="warning()"
      hint="Hold to see the combination with every weight at 1"
      held="With every weight at 1."
      (loaded)="loaded.set($event)"
    />
  `,
})
export class CombinationPreview {
  readonly sources = input.required<CombinationSources>();
  readonly combination = input.required<Combination>();
  /** A luminance image is put on the colour: the step is an LRGB combination. */
  readonly luminance = input(false);

  /** The images as they were loaded, in the order of `keys`. */
  protected readonly loaded = signal<readonly ValuedPicture[]>([]);

  private readonly keys = computed(() => KEYS.filter((key) => this.sources()[key] !== undefined));
  protected readonly urls = computed(() => this.keys().map((key) => this.sources()[key] ?? ''));
  protected readonly read = (pictures: readonly ValuedPicture[]): readonly ValuedPicture[] => pictures;
  private readonly sketcher = new Sketcher();
  protected readonly draw = computed(() => {
    const combination = this.combination();
    const keys = this.keys();
    const linear = keepsLinear(this.luminance() ? LRGB.id : RGBCOMP.id, {});
    return (images: readonly ValuedPicture[], target: ImageData, comparing: boolean): Maybe<void> => {
      const params = { keys, combination: comparing ? { ...combination, weights: UNWEIGHTED } : combination };
      const arrivedLinear = images.some((image) => image.statistics.stretch !== null);
      const sketched = this.sketcher.draw(
        { kernel: 'combination', params, images, channels: 3, statistics: linear && arrivedLinear },
        target,
      );
      return after(sketched, ({ shown, statistics }) => toRgba(shown, statistics ? autoStretch(statistics) : null, target.data));
    };
  });

  /** What the picture does not show and the user should know: an image of the wrong kind on a port. */
  protected readonly warning = computed(() => {
    const loaded = this.loaded();
    const keys = this.keys();
    const colour = keys.flatMap((key, index) => (key !== 'rgb' && (loaded[index]?.values.channels.length ?? 1) > 1 ? [NAMES[key]] : []));
    if (colour.length === 0) return undefined;
    return `The image on ${colour.join(' and ')} is in colour: Siril takes an image of one channel there, and the step would fail. The picture shows its first channel.`;
  });
}
