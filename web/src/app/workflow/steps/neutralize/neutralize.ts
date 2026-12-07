// What a Background neutralization step does to an image (the app's own: the worker's `neutralize`,
// server/worker/ops_linearfit.py), on its real values: the arithmetic of the step's live picture, held to what
// the worker gave for the same pixels (neutralize-runs.ts, neutralize.spec.ts), to the last bit.
//
// The background of each channel is the median of the pixels of a region (the whole image where the width or the
// height is 0) that are above `low` and below `high`, both compared as 32-bit floats as numpy compares a float32
// image with a number; the median is numpy's: the middle sample, or of an even count the two middle ones added
// and halved in 32-bit floats. Each pixel is then v − its channel's background + the least of the three, in
// double precision, cut off at black and white and stored as a 32-bit float.
//
// The backgrounds are of the whole image arriving, at its full size, so the drawing is made from them
// (`neutralDrawing`, on the page) and the kernel only subtracts. The region's samples are sorted once for an
// image and a region (`sortedRegion`: a radix sort of their bits), so that the limits can be dragged with the
// median found by two binary searches.
//
// After another step in one drawing (a chain: ../composite-picture.ts) the image arriving is never had whole on
// the page: it is the step before's result, where that was worked out. The backgrounds are then found there: a
// drawing of the background's pixels alone (`neutralSample`, the `neutralSample` kernel: every other pixel is no
// number, which no statistic counts), whose medians are the backgrounds (`neutralFrom`).
import type { ChannelStatistics, PictureValues } from '@fasterism/shared/picture/values';
import type { Placement } from '@fasterism/shared/tool/flatten';

const f = Math.fround;

export interface NeutralizeSettings {
  readonly left: number;
  readonly top: number;
  /** 0, or a height of 0: the whole image. */
  readonly width: number;
  readonly height: number;
  /** The background is the pixels above `low` and below `high`. */
  readonly low: number;
  readonly high: number;
}

/** What the kernel is given: the background of each channel and the least of them. */
export interface NeutralizeDrawing {
  readonly levels: readonly number[];
  readonly least: number;
}

/**
 * What the kernel that leaves the background's pixels alone is given: the region in the whole image (`right` and
 * `bottom` are the first column and row past it), the limits as 32-bit floats, and where the pixels drawn are in
 * the whole image.
 */
export interface NeutralSample {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly low: number;
  readonly high: number;
  readonly place: Placement;
}

/** The drawing of the background's pixels for these settings, of an image whose pixels drawn are at `place` in it. */
export function neutralSample(settings: NeutralizeSettings, place: Placement): NeutralSample {
  const whole = (value: number): number => Math.trunc(Math.max(0, value));
  const [left, top, across, down] = [whole(settings.left), whole(settings.top), whole(settings.width), whole(settings.height)];
  const all = across === 0 || down === 0;
  return {
    left: all ? 0 : left,
    top: all ? 0 : top,
    right: all ? Infinity : left + across,
    bottom: all ? Infinity : top + down,
    low: f(settings.low),
    high: f(settings.high),
    place,
  };
}

/** A band of the image with the background's pixels as they are and no number (NaN) for every other: rows `top` up to `top + rows` into `out`. */
export function sampleBand(
  channels: readonly Float32Array[],
  width: number,
  top: number,
  rows: number,
  sample: NeutralSample,
  out: readonly Float32Array[],
): void {
  const { place } = sample;
  out.forEach((into, c) => {
    const from = channels[c] ?? channels[0];
    if (!from) return;
    for (let r = 0; r < rows; r++) {
      const y = place.top + (top + r) * place.step;
      const inRows = y >= sample.top && y < sample.bottom;
      for (let x = 0; x < width; x++) {
        const at = r * width + x;
        const px = place.left + x * place.step;
        const v = from[at] ?? 0;
        into[at] = inRows && px >= sample.left && px < sample.right && v > sample.low && v < sample.high ? v : NaN;
      }
    }
  });
}

/**
 * The drawing from the statistics of the background's pixels (of a `neutralSample` drawing's result): the median
 * of each channel is its background. A channel with no pixel there has no sample at all (the greatest is then
 * given as 0, and every sample is above `low`, which is 0 or more).
 */
export function neutralFrom(statistics: readonly ChannelStatistics[], settings: NeutralizeSettings): NeutralizeDrawing {
  if (statistics.length !== 3) throw new Error('Background neutralization takes a colour image: a grey one has no colour to neutralize');
  const levels = statistics.map((channel, c) => {
    if (!(channel.maximum > 0))
      throw new Error(
        `no pixel of the region is between ${String(settings.low)} and ${String(settings.high)} in channel ${c + 1} of what is shown: widen the limits, or zoom out to the region`,
      );
    return channel.median;
  });
  return { levels, least: Math.min(...levels) };
}

/** A setting as the worker's `setting` reads it: a finite number, or the default. */
const number = (value: unknown, otherwise: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : otherwise);

/** The settings from a step's `params`: what is missing or of another kind is the tool's default. */
export function neutralizeSettingsOf(params: Readonly<Record<string, unknown>>): NeutralizeSettings {
  return {
    left: number(params['left'], 0),
    top: number(params['top'], 0),
    width: number(params['width'], 0),
    height: number(params['height'], 0),
    low: number(params['low'], 0),
    high: number(params['high'], 0.1),
  };
}

/** The rectangle the settings name in an image of this size, as the worker's `region_of` has it; throws as it does. */
export function regionOf(
  settings: NeutralizeSettings,
  width: number,
  height: number,
): { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number } {
  const whole = (value: number): number => Math.trunc(Math.max(0, value));
  const [left, top, across, down] = [whole(settings.left), whole(settings.top), whole(settings.width), whole(settings.height)];
  if (across === 0 || down === 0) return { top: 0, bottom: height, left: 0, right: width };
  if (left >= width || top >= height)
    throw new Error(`the region starts at ${left}, ${top}, outside the image of ${width} × ${height} pixels`);
  return { top, bottom: Math.min(height, top + down), left, right: Math.min(width, left + across) };
}

/** A float's bits as an unsigned integer that sorts as the float does. */
function sortable(bits: number): number {
  return (bits & 0x80000000) !== 0 ? ~bits >>> 0 : (bits | 0x80000000) >>> 0;
}
function unsortable(key: number): number {
  return (key & 0x80000000) !== 0 ? (key & 0x7fffffff) >>> 0 : ~key >>> 0;
}

/** The samples of a channel in a rectangle, NaN left out, in order (a radix sort of their bits, 16 at a time). */
export function sortedSamples(
  channel: Float32Array,
  width: number,
  box: { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number },
): Float32Array {
  const floats = new Float32Array((box.bottom - box.top) * (box.right - box.left));
  let count = 0;
  for (let y = box.top; y < box.bottom; y++)
    for (let x = box.left, at = y * width + box.left; x < box.right; x++, at++) {
      const v = channel[at] ?? 0;
      if (!Number.isNaN(v)) floats[count++] = v;
    }
  const keys = new Uint32Array(floats.buffer, 0, count);
  for (let i = 0; i < count; i++) keys[i] = sortable(keys[i] ?? 0);
  const other = new Uint32Array(count);
  const counts = new Uint32Array(65536);
  let from = keys;
  let into = other;
  for (const shift of [0, 16]) {
    counts.fill(0);
    for (let i = 0; i < count; i++) {
      const digit = ((from[i] ?? 0) >>> shift) & 0xffff;
      counts[digit] = (counts[digit] ?? 0) + 1;
    }
    let sum = 0;
    for (let d = 0; d < 65536; d++) {
      const n = counts[d] ?? 0;
      counts[d] = sum;
      sum += n;
    }
    for (let i = 0; i < count; i++) {
      const key = from[i] ?? 0;
      const digit = (key >>> shift) & 0xffff;
      const place = counts[digit] ?? 0;
      into[place] = key;
      counts[digit] = place + 1;
    }
    [from, into] = [into, from];
  }
  // (two passes: the sorted keys are back in `keys`)
  for (let i = 0; i < count; i++) keys[i] = unsortable(keys[i] ?? 0);
  return floats.subarray(0, count);
}

/** The first place in `sorted` whose sample is not below `value` (`strictly`: is above it). */
function firstFrom(sorted: Float32Array, value: number, strictly: boolean): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const v = sorted[middle] ?? 0;
    if (strictly ? v <= value : v < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** numpy's median of the samples of `sorted` above `low` and below `high` (both as 32-bit floats); undefined where there are none. */
export function medianBetween(sorted: Float32Array, low: number, high: number): number | undefined {
  const from = firstFrom(sorted, f(low), true);
  const to = firstFrom(sorted, f(high), false);
  const count = to - from;
  if (count <= 0) return undefined;
  const half = from + (count >> 1);
  // (an even count: the two middle samples added and halved, as numpy's mean of two float32 does)
  return count % 2 === 1 ? (sorted[half] ?? 0) : f(f((sorted[half - 1] ?? 0) + (sorted[half] ?? 0)) / 2);
}

/** The region sorted, of each channel: kept for the last image and region asked for (an image is large). */
let kept: { readonly of: readonly Float32Array[]; readonly key: string; readonly sorted: readonly Float32Array[] } | undefined;

/** The samples of each channel of the region, sorted: worked out once for an image and a region. */
export function sortedRegion(image: PictureValues, settings: NeutralizeSettings): readonly Float32Array[] {
  const box = regionOf(settings, image.width, image.height);
  const key = JSON.stringify(box);
  if (kept && kept.key === key && kept.of.length === image.channels.length && kept.of.every((channel, c) => channel === image.channels[c]))
    return kept.sorted;
  const sorted = image.channels.map((channel) => sortedSamples(channel, image.width, box));
  kept = { of: image.channels, key, sorted };
  return sorted;
}

/** The drawing for these settings on an image at its full size: the backgrounds the worker would find. Throws what the worker would. */
export function neutralDrawing(image: PictureValues, settings: NeutralizeSettings): NeutralizeDrawing {
  if (image.channels.length !== 3)
    throw new Error('Background neutralization takes a colour image: a grey one has no colour to neutralize');
  const levels = sortedRegion(image, settings).map((sorted, c) => {
    const level = medianBetween(sorted, settings.low, settings.high);
    if (level === undefined)
      throw new Error(
        `no pixel of the region is between ${String(settings.low)} and ${String(settings.high)} in channel ${c + 1}: widen the limits`,
      );
    return level;
  });
  return { levels, least: Math.min(...levels) };
}

/** The step applied to the channels of a colour image, into `out`; an image that is not in colour is copied as it is. */
export function renderNeutralize(channels: readonly Float32Array[], drawing: NeutralizeDrawing, out: readonly Float32Array[]): void {
  out.forEach((into, c) => {
    const from = channels[c] ?? channels[0];
    const level = drawing.levels[c];
    if (!from) return;
    if (channels.length !== 3 || level === undefined) {
      into.set(from);
      return;
    }
    const { least } = drawing;
    for (let i = 0; i < into.length; i++) into[i] = Math.min(1, Math.max(0, (from[i] ?? 0) - level + least));
  });
}
