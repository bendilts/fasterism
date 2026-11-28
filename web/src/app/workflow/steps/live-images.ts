// The images worked out live in place of generating the steps that give them (live-arriving.ts says which, and
// names each by an address): here one is worked out. The step's kernel (sketch/stages.ts) is run by the sketch
// engine over every pixel of the image arriving at it, at its full size and not averaged down, and what is read
// back is kept as an image: its values, where the workers of the live pictures can read them, and what the
// engine keeps beside a picture it makes (shared/src/picture/values.ts), worked out the same way, namely the
// statistics of each channel, the histogram of 65536 levels, and the screen stretch if the image is still
// linear. So a step body is given the same for a live image as for a picture, and its graph, its automatic
// settings and its own live picture need not know which it is.
//
// The image arriving at the step may be a live image itself (the step before that): it is asked for by its
// address like any other, and worked out first. One image is worked out at a time.
import { autoStretch, resized } from '@fasterism/shared/picture/stretch';
import { regionStep, MOST_CROP_SAMPLES, type RegionRectangle } from '@fasterism/shared/picture/regionstatistics';
import {
  HISTOGRAM_BINS,
  type ChannelStatistics,
  type PictureHistogram,
  type PictureStatistics,
  type PictureValues,
} from '@fasterism/shared/picture/values';
import { maskInverted } from '@fasterism/shared/tool/mask';
import { screened, starsLuminanceOf, starsProblem, stretchedStarsPixel } from '@fasterism/shared/tool/stretchstars';
import { liveImageAt, type LiveImage } from './live-arriving';
import type { KernelName, KernelParams } from './sketch/kernels';
import { reduceInto, reducedSize, reductionFactor } from './sketch/reduce';
import { canShare, isShared, shareValues } from './sketch/shared-memory';
import { Sketcher } from './sketch/sketcher';
import { liveStageOf } from './sketch/stages';

/** An image worked out live, and what is kept beside it as beside a picture. */
export interface WorkedOut {
  /** The image at its full size. */
  readonly values: PictureValues;
  readonly statistics: PictureStatistics;
  readonly histogram: PictureHistogram;
  /** The image reduced as its picture would be (sketch/reduce.ts): worked out when first asked for. */
  reduced(): PictureValues;
}

/** Where the images a live image is worked out from are had: PictureData, for a picture's address or a live one. */
export interface Arrived {
  whole(address: string): Promise<PictureValues>;
  statistics(address: string): Promise<PictureStatistics>;
}

/** A median this low is taken to mean a linear image, where the workflow does not say (the worker's `preview`). */
const LINEAR_BELOW = 0.05;

/** The histogram of a channel as the engine counts it (a sample v at the level round(v × 65535)), and its least, greatest and mean sample. */
export function countedChannel(channel: Float32Array): {
  readonly bins: Uint32Array;
  readonly minimum: number;
  readonly maximum: number;
  readonly mean: number;
} {
  const bins = new Uint32Array(HISTOGRAM_BINS);
  const top = HISTOGRAM_BINS - 1;
  let minimum = Infinity;
  let maximum = -Infinity;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < channel.length; i++) {
    const value = channel[i] ?? 0;
    if (Number.isNaN(value)) continue;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
    sum += value;
    count++;
    const level = value <= 0 ? 0 : value >= 1 ? top : Math.floor(value * top + 0.5);
    bins[level] = (bins[level] ?? 0) + 1;
  }
  return count === 0 ? { bins, minimum: 0, maximum: 0, mean: 0 } : { bins, minimum, maximum, mean: sum / count };
}

/**
 * The screen stretch the engine would give the picture of an image with these statistics (previews.ts, the
 * worker's `preview`): none where the workflow says it is stretched or its median is not low; where the workflow
 * says nothing, none either unless the image it was made from was shown stretched.
 */
export function screenStretchOf(
  image: Pick<LiveImage, 'kind'>,
  channels: readonly ChannelStatistics[],
  arrivedLinear: boolean,
): PictureStatistics['stretch'] {
  if (image.kind === 'stretched' || channels.length === 0) return null;
  const level = channels.reduce((sum, channel) => sum + channel.median, 0) / channels.length;
  if (!(level < LINEAR_BELOW) || (image.kind === 'unknown' && !arrivedLinear)) return null;
  return autoStretch(channels);
}

/**
 * A rectangle of an image at its full size, as the server gives a part of the image a picture is of
 * (regionstatistics.ts, the worker's `regionsamples`): every pixel, or every n-th each way of a rectangle of more
 * than `most`.
 */
export function partOf(values: PictureValues, box: RegionRectangle, most: number = MOST_CROP_SAMPLES): PictureValues {
  const step = regionStep(box, most);
  const width = Math.ceil((box.right - box.left) / step);
  const height = Math.ceil((box.bottom - box.top) / step);
  const channels = values.channels.map((channel) => {
    const out = new Float32Array(width * height);
    let next = 0;
    for (let y = box.top; y < box.bottom; y += step) {
      const row = y * values.width;
      for (let x = box.left; x < box.right; x += step) out[next++] = channel[row + x] ?? 0;
    }
    return out;
  });
  return { width, height, channels };
}

/** An image and its statistics, as a drawing is given one. */
interface ValuedImage {
  readonly values: PictureValues;
  readonly statistics: PictureStatistics;
}

/** The image with the stars screened onto it (stretchstars.ts `screened`), the stars of a grey image given to each channel of a colour one. */
export function screenedImage(image: PictureValues, stars: PictureValues): PictureValues {
  const channels = image.channels.map((channel, c) => {
    const star = stars.channels[Math.min(c, stars.channels.length - 1)] ?? new Float32Array(channel.length);
    const out = new Float32Array(channel.length);
    for (let i = 0; i < channel.length; i++) out[i] = screened(channel[i] ?? 0, star[i] ?? 0);
    return out;
  });
  return { width: image.width, height: image.height, channels };
}

/** The stars stretched (stretchstars.ts `stretchedStarsPixel`), from the curve applied to the image with them and without them. */
export function starsOf(
  full: readonly Float32Array[],
  alone: readonly Float32Array[],
  stars: PictureValues,
  luminance: boolean,
): Float32Array[] {
  const count = full.length;
  const out = full.map((channel) => new Float32Array(channel.length));
  const f: number[] = new Array<number>(count).fill(0);
  const a: number[] = new Array<number>(count).fill(0);
  const t: number[] = new Array<number>(count).fill(0);
  const into: number[] = new Array<number>(count).fill(0);
  const pixels = full[0]?.length ?? 0;
  for (let i = 0; i < pixels; i++) {
    for (let c = 0; c < count; c++) {
      f[c] = full[c]?.[i] ?? 0;
      a[c] = alone[c]?.[i] ?? 0;
      t[c] = stars.channels[Math.min(c, stars.channels.length - 1)]?.[i] ?? 0;
    }
    stretchedStarsPixel(f, a, t, luminance, into);
    for (let c = 0; c < count; c++) (out[c] as Float32Array)[i] = into[c] ?? 0;
  }
  return out;
}

/** The median and MAD of a channel, by its histogram of 65536 levels (to a level): what a stars image's screen stretch needs. */
function spreadOf(channel: Float32Array): Pick<ChannelStatistics, 'median' | 'mad'> {
  const { bins } = countedChannel(channel);
  const top = HISTOGRAM_BINS - 1;
  const half = channel.length / 2;
  const levelAt = (counts: ArrayLike<number>): number => {
    let seen = 0;
    for (let level = 0; level < counts.length; level++) {
      seen += counts[level] ?? 0;
      if (seen >= half) return level;
    }
    return counts.length - 1;
  };
  const median = levelAt(bins);
  const deviations = new Uint32Array(HISTOGRAM_BINS);
  for (let level = 0; level < bins.length; level++) {
    const at = Math.abs(level - median);
    deviations[at] = (deviations[at] ?? 0) + (bins[level] ?? 0);
  }
  return { median: median / top, mad: levelAt(deviations) / top };
}

/** Lets the page do what is waiting (a frame, a pointer) before going on. */
const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

export class LiveImages {
  /** The work before the next: one image at a time (a sketcher makes one drawing at a time, and an image is large). */
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly arrived: Arrived) {}

  /** The image at a live address, worked out from what its address says. Rejects where it cannot be. */
  async workOut(address: string): Promise<WorkedOut> {
    const image = liveImageAt(address);
    const stage = image && liveStageOf(image.tool);
    if (!image || !stage) throw new Error(`${address} is not an image that is worked out live`);
    // (what it is worked out from first, which may be worked out live itself: not while this one has its turn)
    const [values, statistics, mask, stars] = await Promise.all([
      this.arrived.whole(image.image),
      this.arrived.statistics(image.image),
      image.mask === undefined ? undefined : this.arrived.whole(image.mask),
      image.stars === undefined ? undefined : this.arrived.whole(image.stars),
    ]);
    const turn = this.last.then(
      () => this.make(image, { values, statistics }, mask, stars),
      () => this.make(image, { values, statistics }, mask, stars),
    );
    this.last = turn.catch(() => undefined);
    return turn;
  }

  private async make(
    image: LiveImage,
    arriving: { readonly values: PictureValues; readonly statistics: PictureStatistics },
    mask: PictureValues | undefined,
    stars?: PictureValues,
  ): Promise<WorkedOut> {
    const stage = liveStageOf(image.tool);
    if (!stage) throw new Error(`a ${image.tool} step is not worked out live`);
    if (image.stars !== undefined) {
      if (!stars) throw new Error('the stars arriving at the step are not to be had');
      const problem = starsProblem(image.tool, image.params);
      if (problem !== undefined) throw new Error(problem);
    }
    const { width, height } = arriving.values;
    // (a mask of another size is brought to the image's, and put where the workers read the image)
    const sized = mask && resized(mask, width, height);
    const masking = sized && sized !== mask && canShare() ? shareValues(sized) : sized;
    // a sketcher of its own, given up afterwards: what it keeps for the next drawing is an image at full size
    const sketcher = new Sketcher();
    let channels: readonly Float32Array[];
    let spread: readonly Pick<ChannelStatistics, 'median' | 'mad'>[];
    try {
      // (the image arriving is had whole here: what a step finds of it, a statistic or a background, is found from it)
      const { kernel, params, channels: made } = stage.request(image.params, arriving.statistics, arriving.values);
      const drawOn = async (
        on: ValuedImage,
        statistics: boolean,
      ): Promise<{ shown: Float32Array[]; spread: readonly Pick<ChannelStatistics, 'median' | 'mad'>[] }> => {
        const sketched = await sketcher.draw<KernelName>(
          {
            kernel,
            // (a stage pairs a kernel with the params it was registered with: stages.ts `stage`)
            params: params as KernelParams<KernelName>,
            images: [on],
            mask: masking?.channels,
            inverted: maskInverted(image.params),
            ...(made === undefined ? {} : { channels: made }),
            statistics,
          },
          { width, height },
        );
        return { shown: [...sketched.shown], spread: sketched.statistics ?? [] };
      };
      if (stars !== undefined && image.stars !== undefined) {
        // the stars given the curve the image is given, with the numbers found from the image (stretchstars.ts)
        // (copied: what a drawing gives is the sketcher's own until its next drawing)
        const alone = (await drawOn(arriving, false)).shown.map((channel) => channel.slice());
        const full = screenedImage(arriving.values, resized(stars, width, height));
        const withStars = (await drawOn({ values: canShare() ? shareValues(full) : full, statistics: arriving.statistics }, false)).shown;
        channels = starsOf(withStars, alone, resized(stars, width, height), starsLuminanceOf(image.params));
        spread = channels.map(spreadOf);
      } else {
        const done = await drawOn(arriving, true);
        channels = done.shown;
        spread = done.spread;
      }
    } finally {
      sketcher.release();
    }
    // (kept where the workers can read it, as an image fetched whole is)
    const whole: PictureValues = { width, height, channels };
    const values = canShare() && !isShared(whole.channels) ? shareValues(whole) : whole;
    const bins: Uint32Array[] = [];
    const measured: ChannelStatistics[] = [];
    for (const [index, channel] of values.channels.entries()) {
      await breathe();
      const counted = countedChannel(channel);
      bins.push(counted.bins);
      measured.push({
        median: spread[index]?.median ?? 0,
        mad: spread[index]?.mad ?? 0,
        minimum: counted.minimum,
        maximum: counted.maximum,
        mean: counted.mean,
      });
    }
    let reduced: PictureValues | undefined;
    return {
      values,
      statistics: { channels: measured, stretch: screenStretchOf(image, measured, arriving.statistics.stretch !== null) },
      histogram: { bins: HISTOGRAM_BINS, channels: bins },
      reduced: () => {
        if (reduced) return reduced;
        const factor = reductionFactor(width, height);
        if (factor === 1) return (reduced = values);
        const size = reducedSize(width, height, factor);
        const into = values.channels.map(() => new Float32Array(size.width * size.height));
        reduceInto(values.channels, width, height, factor, into);
        return (reduced = { ...size, channels: into });
      },
    };
  }
}
