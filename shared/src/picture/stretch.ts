// The arithmetic that turns the real values of an image (./values.ts) into something to look at: the midtones
// transfer function, a stretch made of it, the automatic screen stretch worked out from the median and the
// MAD, and the pixels of a canvas from the values.
//
// A sketch of a step whose input is linear works on the values and applies the screen stretch last, which is
// what Siril's display does with its own auto stretch (the image stays linear; only what is shown is stretched):
//
//   const values = ...;                          // PictureValues of the image arriving (decodeValues)
//   const statistics = ...;                      // its PictureStatistics
//   const after = values.channels.map((channel) => channel.map((v) => whatTheStepDoes(v)));
//   toRgba(after, statistics.stretch, target.data);     // target: an ImageData of values.width × values.height
//
// With `statistics.stretch` what is drawn of the untouched values is the engine's own picture of the image (to
// the rounding of a JPEG), so the sketch and the picture on the step before can be told apart only by what the
// step does. A step that leaves the image linear but moves its levels (a background that is taken away) may
// rather show its result under a screen stretch worked out anew from it:
//   toRgba(after, autoStretch(after.map(statisticsOf)), target.data)
//
// The worker (server/worker/pictures.py: auto_stretch, apply_stretch, which its `preview` operation uses) has
// the same formulas on its side, and they must stay the same: shared/test/stretch.test.ts holds the numbers
// they are to give.
import type { ChannelStatistics, PictureValues, Stretch } from "./values.ts";

/** What scales a MAD to the standard deviation of normally distributed values. */
const MAD_TO_SIGMA = 1.4826;

/**
 * The automatic screen stretch as it is usually made, and as the engine's pictures are made with it: the shadows
 * clipped 2.8 standard deviations under the median, the median brought to a quarter.
 */
export const SCREEN_STRETCH = { shadowsClip: -2.8, targetBackground: 0.25 } as const;

/** The stretch that changes nothing. */
export const NO_STRETCH: Stretch = { c0: 0, m: 0.5, c1: 1 };

/**
 * The midtones transfer function: the curve through (0,0), (m, 0.5) and (1,1) that every histogram stretch is
 * made of. `m` is the midtones balance, in (0,1): 0.5 changes nothing, less brightens. `x` outside [0,1] is
 * clipped. (What Siril's `mtf` command puts an image through, between its low and high points.)
 */
export function mtf(m: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return ((m - 1) * x) / ((2 * m - 1) * x - m);
}

/** What a stretch makes of one value: clipped at `c0` and `c1`, and what is between through the midtones transfer function. */
export function stretched(stretch: Stretch, x: number): number {
  const { c0, m, c1 } = stretch;
  if (x <= c0) return 0;
  if (x >= c1) return 1;
  return mtf(m, (x - c0) / (c1 - c0));
}

/**
 * Where the automatic screen stretch puts black for an image whose channels have these medians and MADs, the
 * channels linked: `shadowsClip` (below 0) standard deviations from the median, the MAD × 1.4826 estimating
 * one, averaged over the channels and kept within [0, 1]. The black point of `autoStretch`, and what the
 * automatic black point of a Generalised hyperbolic stretch step of the Linear type is (tool/ghs.ts). 0 for no
 * channels.
 */
export function autoShadows(
  channels: readonly Pick<ChannelStatistics, "median" | "mad">[],
  shadowsClip: number = SCREEN_STRETCH.shadowsClip,
): number {
  if (channels.length === 0) return 0;
  let c0 = 0;
  for (const channel of channels) {
    const deviation = channel.mad * MAD_TO_SIGMA;
    // (a channel with no spread at all is clipped nowhere near its only value)
    c0 += 1 + deviation !== 1 ? channel.median + shadowsClip * deviation : channel.median;
  }
  return Math.min(1, Math.max(0, c0 / channels.length));
}

/**
 * The automatic screen stretch of an image whose channels have these medians and MADs, as it is made for a
 * linear image, the channels linked (one stretch for all, from their averages): the shadows are clipped
 * `shadowsClip` standard deviations from the median (the MAD × 1.4826 estimates one), and the midtones balance
 * brings the median to `targetBackground`. For a stretch of each channel on its own, give one channel at a
 * time.
 *
 * Null if there is nothing to stretch (a blank image, or one whose median is already beyond the target's
 * reach): the engine then shows the image as it is.
 */
export function autoStretch(
  channels: readonly Pick<ChannelStatistics, "median" | "mad">[],
  { shadowsClip, targetBackground }: { readonly shadowsClip: number; readonly targetBackground: number } = SCREEN_STRETCH,
): Stretch | null {
  if (channels.length === 0) return null;
  const c0 = autoShadows(channels, shadowsClip);
  const median = channels.reduce((sum, channel) => sum + channel.median, 0);
  const m = mtf(targetBackground, median / channels.length - c0);
  return m > 0 && m < 1 ? { c0, m, c1: 1 } : null;
}

/**
 * The pixels of a canvas from the values of an image: `channels` are 1 (grey) or 3 (red, green, blue) of the
 * same length, `target` the `data` of an ImageData with as many pixels (4 bytes each, opaque). With a stretch
 * every channel goes through it first (the screen stretch, last, as a display does it); with null the values
 * are shown as they are. Values outside [0,1] are clipped.
 */
export function toRgba(channels: readonly Float32Array[], stretch: Stretch | null, target: Uint8ClampedArray): void {
  const [red, green = red, blue = red] = channels;
  if (!red || !green || !blue) throw new Error("no channel to draw");
  const pixels = red.length;
  if (green.length !== pixels || blue.length !== pixels || target.length !== pixels * 4)
    throw new Error("the channels and the canvas are not of the same size");
  const grey = green === red && blue === red;
  if (stretch === null) {
    // (a Uint8ClampedArray rounds and clips what it is given)
    for (let i = 0, o = 0; i < pixels; i++, o += 4) {
      target[o] = (red[i] ?? 0) * 255;
      target[o + 1] = (green[i] ?? 0) * 255;
      target[o + 2] = (blue[i] ?? 0) * 255;
      target[o + 3] = 255;
    }
    return;
  }
  // the stretch written out: this is the inner loop of every sketch, run for every frame of a drag
  const { c0, m } = stretch;
  const scale = 1 / (stretch.c1 - c0);
  const a = (m - 1) * 255;
  const b = 2 * m - 1;
  const level = (value: number): number => {
    const x = (value - c0) * scale;
    return x <= 0 ? 0 : x >= 1 ? 255 : (a * x) / (b * x - m);
  };
  for (let i = 0, o = 0; i < pixels; i++, o += 4) {
    const r = level(red[i] ?? 0);
    target[o] = r;
    target[o + 1] = grey ? r : level(green[i] ?? 0);
    target[o + 2] = grey ? r : level(blue[i] ?? 0);
    target[o + 3] = 255;
  }
}

/** The median of sorted samples: the middle one, or the mean of the two in the middle. */
function middle(sorted: Float32Array): number {
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[half] ?? 0) : ((sorted[half - 1] ?? 0) + (sorted[half] ?? 0)) / 2;
}

/**
 * The statistics of some samples (a channel of the values, or a part of one): the median, the MAD about it
 * (not scaled), the least, the greatest and the mean, of all of them. What a sketch needs to set the screen
 * stretch anew for what it has made of an image, and what is said of a region. (The worker's statistics of a
 * whole image leave the samples at exactly 0 and at 1 or above out of the median, the MAD and the mean:
 * server/worker/pictures.py.) It sorts a copy, so it is for when something changes, not for every frame. All
 * zero for no samples.
 */
export function statisticsOf(samples: Float32Array): ChannelStatistics {
  if (samples.length === 0) return { median: 0, mad: 0, minimum: 0, maximum: 0, mean: 0 };
  const sorted = Float32Array.from(samples).sort();
  const median = middle(sorted);
  let sum = 0;
  for (let i = 0; i < sorted.length; i++) {
    sum += sorted[i] ?? 0;
    sorted[i] = Math.abs((sorted[i] ?? 0) - median);
  }
  const minimum = samples.reduce((least, sample) => Math.min(least, sample), Infinity);
  const maximum = samples.reduce((most, sample) => Math.max(most, sample), -Infinity);
  return { median, mad: middle(sorted.sort()), minimum, maximum, mean: sum / samples.length };
}

/**
 * The values brought to another size, each pixel taking the nearest one of the original: for a sketch that
 * works on several images at once, which have to be of one size (the pictures of two images of the same size
 * are; those of a luminance and a colour image binned differently are not).
 */
export function resized(values: PictureValues, width: number, height: number): PictureValues {
  if (values.width === width && values.height === height) return values;
  const channels = values.channels.map((channel) => {
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      const row = Math.min(values.height - 1, Math.floor(((y + 0.5) * values.height) / height)) * values.width;
      for (let x = 0; x < width; x++)
        out[y * width + x] = channel[row + Math.min(values.width - 1, Math.floor(((x + 0.5) * values.width) / width))] ?? 0;
    }
    return out;
  });
  return { width, height, channels };
}
