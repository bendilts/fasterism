import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { Linearity } from '@fasterism/shared/execution/linearity';
import { autoStretch, toRgba } from '@fasterism/shared/picture/stretch';
import { pmError, statisticKey, statisticsUsed, type PmDrawing, type PmImageInfo } from '@fasterism/shared/tool/sirilpm-evaluate';
import { namedImages, resultChannels } from '@fasterism/shared/tool/sirilpm-evaluate';
import type { PmSettings } from '@fasterism/shared/tool/sirilpm';
import { sirilStatistic } from '@fasterism/shared/tool/sirilpm-statistics';
import { LiveHealth } from '../live-health';
import { LiveValuesPicture, type ValuedPicture } from '../live-values-picture';
import { PictureData } from '../picture-values';
import { after, Sketcher, type Maybe } from '../sketch/sketcher';
import { displayStretch } from './render';

/** An image of the step, I1 … I10, that has a line to it: its picture once there is one, and its channels and size once known. */
export interface PmImage {
  readonly name: string;
  readonly url: string | undefined;
  readonly channels?: number;
  readonly width?: number;
  readonly height?: number;
}

/** The images the picture is drawn from, as loaded: I1 first, then the others the expressions name, and the mask. */
interface Source {
  readonly images: readonly ValuedPicture[];
  readonly mask: readonly Float32Array[] | undefined;
}

/** What the last drawing found. */
interface Outcome {
  readonly samples: number;
  readonly notFinite: number;
  readonly below: number;
  readonly above: number;
  /** The greatest finite sample of the raw result: above 2, the app divides the result by 65535. */
  readonly largest: number;
}

/** The statistics the expressions put in, as they are being worked out from the whole images. */
type Statistics = { readonly state: 'pending' } | { readonly state: 'done'; readonly values: Readonly<Record<string, number>> };

const share = (count: number, of: number): string => {
  const percent = (count / Math.max(1, of)) * 100;
  return percent < 0.1 ? 'under 0.1%' : `${percent.toFixed(1)}%`;
};

/**
 * The images arriving at a Pixel math step with its expressions worked out as Siril works them out, from the real
 * values of their pictures at full size (shared/src/tool/sirilpm-evaluate.ts), redrawn as the expressions are
 * typed: what the step shows beside itself while it is being worked on. The statistics an expression puts in
 * (med(I1) and the like) are worked out from every pixel of the images, as Siril works them out
 * (sirilpm-statistics.ts), once for each image. The result is what the app will read of the file Siril writes:
 * rescaled where the step says so, what is no number as 0, and divided by 65535 where it goes above 2, which
 * the picture says in words, with how much of it falls below 0 or above 1.
 *
 * It is shown as the engine will show its picture: through a screen stretch if it is still linear (render.ts).
 * Pressing on the picture shows the image on I1 as it arrives. A blend's picture (`clip`) is the same sketch of
 * the blend's expression, cut off at black and white as the blend is.
 */
@Component({
  selector: 'app-pixelmath-preview',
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
    @let why = reason();
    @if (why === undefined) {
      <app-live-values-picture
        [urls]="urls()"
        [read]="read()"
        [draw]="draw()"
        [health]="health"
        [warning]="warning()"
        hint="Hold to see the image on I1 as it arrives"
        held="I1 as it arrives, with its screen stretch."
      />
      @if (mask() !== undefined) {
        <p>With the mask that arrives applied{{ inverted() ? ', inverted' : '' }}.</p>
      }
    } @else {
      <p class="no-sketch" role="status">{{ why }}</p>
    }
  `,
})
export class PixelMathPreview {
  private readonly data = inject(PictureData);

  /** The images connected to the step, I1 first. */
  readonly images = input.required<readonly PmImage[]>();
  /** Where the picture of the mask is, if one arrives. */
  readonly mask = input<string>();
  /** A mask is connected, whether or not there is a picture of it. */
  readonly masked = input(false);
  /** The step's "Invert mask" (shared/src/tool/mask.ts): the mask is applied the other way round. */
  readonly inverted = input(false);
  readonly settings = input.required<PmSettings>();
  /** Cut the result off at black and white, and nothing else (the picture of a blend). */
  readonly clip = input(false);
  /**
   * What the result is, where the workflow says (a blend of linear images is linear): it is then shown with a
   * screen stretch or without one by that, as the engine's picture of it will be. Unknown, as a Pixel math
   * step's result is, it goes by how the result looks (render.ts).
   */
  readonly kind = input<Linearity>('unknown');

  /** The image the picture is of (I1), and the others the expressions name, in the order the drawing is given them. */
  private readonly drawn = computed(() => {
    const images = this.images();
    const named = namedImages(this.settings());
    const [first] = images;
    return first ? [first, ...images.filter((image) => image !== first && named.includes(image.name))] : [];
  });

  /** What is known of the images, by name: their channels and sizes. */
  private readonly infos = computed((): Record<string, PmImageInfo> => {
    const out: Record<string, PmImageInfo> = {};
    for (const image of this.images())
      out[image.name] = {
        channels: image.channels ?? 1,
        ...(image.width === undefined ? {} : { width: image.width }),
        ...(image.height === undefined ? {} : { height: image.height }),
      };
    return out;
  });

  /** The statistics the expressions put in, from the whole images (each worked out once, and kept with its image). */
  private readonly statistics = signal<Statistics>({ state: 'done', values: {} });
  private asked = 0;

  /** The statistics wanted, and of which pictures: worked out again only when these change, not with every key typed. */
  private readonly wanted = computed(
    () => {
      const uses = statisticsUsed(this.settings());
      const images = this.images();
      return uses.map((use) => ({ ...use, url: images.find((image) => image.name === use.image)?.url }));
    },
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  constructor() {
    effect(() => {
      const uses = this.wanted();
      const ask = ++this.asked;
      untracked(() => {
        if (uses.length === 0) {
          this.statistics.set({ state: 'done', values: {} });
          return;
        }
        this.statistics.set({ state: 'pending' });
        void (async () => {
          const values: Record<string, number> = {};
          for (const { url, ...use } of uses) {
            if (url === undefined) continue;
            const whole = await this.data.whole(url);
            whole.channels.forEach((channel, index) => {
              const value = sirilStatistic({ values: channel, width: whole.width, height: whole.height }, use.statistic);
              if (value !== undefined) values[statisticKey(use.image, index, use.statistic)] = value;
            });
          }
          if (ask === this.asked) this.statistics.set({ state: 'done', values });
        })().catch(() => {
          if (ask === this.asked) this.statistics.set({ state: 'done', values: {} });
        });
      });
    });
  }

  /** Why there is no picture, if there is none. */
  protected readonly reason = computed((): string | undefined => {
    const settings = this.settings();
    const images = this.images();
    const error = pmError(settings, { connected: new Set(images.map((image) => image.name)), images: this.infos() });
    if (error !== undefined) return `${error}.`;
    const waiting = this.drawn().filter((image) => image.url === undefined);
    if (waiting.length > 0)
      return `There is no picture yet of the image on ${waiting.map((image) => image.name).join(' or ')}: generate the step before it to see the expressions worked out.`;
    if (this.statistics().state === 'pending') return 'Working out the statistics of the images…';
    return undefined;
  });

  protected readonly urls = computed(() => {
    const mask = this.mask();
    return [...this.drawn().flatMap((image) => (image.url === undefined ? [] : [image.url])), ...(mask === undefined ? [] : [mask])];
  });
  protected readonly read = computed(() => {
    const count = this.drawn().length;
    const masked = this.mask() !== undefined;
    return (pictures: readonly ValuedPicture[]): Source => ({
      images: pictures.slice(0, count),
      mask: masked ? pictures[count]?.values.channels : undefined,
    });
  });

  private readonly outcome = signal<Outcome | undefined>(undefined);
  private readonly sketcher = new Sketcher();
  /** What is said of the health of the result under the picture (live-health.ts). */
  protected readonly health = new LiveHealth(this.sketcher);
  protected readonly draw = computed(() => {
    const settings = this.settings();
    const inverted = this.inverted();
    const kind = this.kind();
    const clip = this.clip();
    const names = this.drawn().map((image) => image.name);
    const statistics = this.statistics();
    const values = statistics.state === 'done' ? statistics.values : {};
    return ({ images, mask }: Source, target: ImageData, comparing: boolean): Maybe<void> => {
      const [image] = images;
      if (!image) throw new Error('no picture');
      const { stretch } = image.statistics;
      const arriving = (): Maybe<void> => after(this.sketcher.arriving(image, target), (shown) => toRgba(shown, stretch, target.data));
      if (comparing) return arriving();
      // (the images' own channels, as they are loaded: what the drawing reads)
      const counts = Object.fromEntries(names.map((name, index) => [name, images[index]?.values.channels.length ?? 1]));
      const drawing: PmDrawing = { settings, names, counts, statistics: values, ...(clip ? { clip } : {}) };
      const channels = resultChannels(
        settings,
        Object.fromEntries(names.map((name) => [name, { channels: counts[name] ?? 1 }])),
        namedImages(settings),
      );
      const sketched = this.sketcher.draw(
        { kernel: 'pixelMath', params: drawing, images, channels, mask, inverted, statistics: true },
        target,
      );
      return after(sketched, (done) => {
        const { shown, report, statistics: measured } = done;
        if ((report['failed'] ?? 0) > 0) {
          this.outcome.set(undefined);
          return;
        }
        const linear = kind === 'unknown' ? displayStretch(measured ?? []) : kind === 'linear' ? autoStretch(measured ?? []) : null;
        toRgba(shown, linear, target.data);
        this.health.drawn(image, done, target, linear !== null);
        this.outcome.set({
          samples: channels * image.values.width * image.values.height,
          notFinite: report['notFinite'] ?? 0,
          below: report['below'] ?? 0,
          above: report['above'] ?? 0,
          largest: report['largest'] ?? 0,
        });
      });
    };
  });

  protected readonly warning = computed(() => {
    const said: string[] = [];
    const outcome = this.outcome();
    if (outcome && !this.clip()) {
      const { samples, notFinite, below, above, largest } = outcome;
      if (notFinite > 0)
        said.push(
          `Some samples (${share(notFinite, samples)}) are no number or infinite, such as the square root of something below 0: Siril keeps them in its file, and the app reads them as 0.${
            this.settings().rescale
              ? ' With them, Siril takes the darkest and brightest samples for Rescale from only part of the image (which part depends on how many threads it runs), so the result is not what is shown: keep them out with iif() or max().'
              : ''
          }`,
        );
      if (!this.settings().rescale && largest > 2)
        said.push(
          `The result goes up to ${largest.toPrecision(4)}: the app takes a file whose samples go above 2 to be in camera units, and divides all of it by 65535 (a Siril step after this one reads it undivided). Keep it within 2, or use Rescale.`,
        );
      else {
        if (below > 0) said.push(`${share(below, samples)} of the samples are below 0, and are kept so.`);
        if (above > 0) said.push(`${share(above, samples)} of the samples are above 1, and are kept so.`);
      }
    }
    if (this.masked() && this.mask() === undefined)
      said.push(
        'A mask is connected, but there is no picture of it yet: the picture shows the step without it. Generate the step that makes the mask.',
      );
    return said.length > 0 ? said.join(' ') : undefined;
  });
}
