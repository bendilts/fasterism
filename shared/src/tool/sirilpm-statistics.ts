// The statistics of an image that Siril's PixelMath puts into an expression (`med(I1)`, `noise(I2)`: sirilpm.ts),
// worked out as Siril 1.4.4 works them out for a channel of an image of 32-bit floats (its statistics() with
// STATS_MAIN), so that the live picture of a Pixel math step puts in the numbers Siril will:
//
//   min, max   the least and greatest sample, 0 included, NaN left out.
//   mean, sdev the mean and the standard deviation of the samples that are not 0 (and not NaN), the deviation
//              that of the whole population (√(Σx²/n − mean²)), summed in double precision (cfitsio's own).
//   median     of those samples, not exactly but as RawTherapee's percentile search that Siril uses finds it: a
//              histogram of min(65536, n) bins between the least and the greatest, and the median interpolated
//              in the bin where half the samples are reached, in 32-bit floats (findMinMaxPercentile).
//   mad        the same median of |x − median|, the median taken as a 32-bit float.
//   adev       the mean of |x − median| (GSL's absdev_m), in double precision.
//   bwmv       the biweight midvariance from that median and MAD (9 MADs), summed in double precision of
//              terms worked out in 32-bit floats; Siril keeps its root and squares it again.
//   noise      cfitsio's estimate from the first differences of each row: in a row, the samples that are not 0
//              (or NaN) in turn, the differences of neighbours (in 32-bit floats), their standard deviation with
//              the differences of exactly 0 left out, clipped at 5 σ three times; the median of the rows', × 1/√2.
//   width, height of the image.
//
// An image with no sample but 0 has none of these, not even its size: Siril then stops putting statistics
// into the expression, and the expression fails (sirilpm.ts, `withStatistics`).
//
// Where Siril's build fuses a multiplication into an addition (the interpolation of the median, 1 − 5y² of the
// biweight), so is it here. What is not exactly Siril's: sums in another order (Siril works on several threads,
// and on the rows bottom up), which changes the last bits of a double. Put into an expression with six significant digits, these come out
// the same but for a value that happens to fall on the edge of its sixth digit.
import type { PmStatistic } from "./sirilpm.ts";

const f = Math.fround;

/** A channel of an image, at its full size, row 0 first. */
export interface StatisticsChannel {
  readonly values: Float32Array;
  readonly width: number;
  readonly height: number;
}

/** The samples that are neither 0 nor NaN, in order. */
function nonNull(values: Float32Array): Float32Array {
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    if (v !== 0 && !Number.isNaN(v)) count++;
  }
  if (count === values.length) return values;
  const out = new Float32Array(count);
  let at = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    if (v !== 0 && !Number.isNaN(v)) out[at++] = v;
  }
  return out;
}

/** cfitsio's mean and population standard deviation of the samples that are not 0 or NaN (FnMeanSigma). */
function meanSigma(
  values: ArrayLike<number>,
  length = values.length,
): { readonly count: number; readonly mean: number; readonly sigma: number } {
  let count = 0;
  let sum = 0;
  let sum2 = 0;
  for (let i = 0; i < length; i++) {
    const v = values[i] ?? 0;
    if (v !== 0 && !Number.isNaN(v)) {
      count++;
      sum += v;
      sum2 += v * v;
    }
  }
  if (count > 1) {
    const mean = sum / count;
    return { count, mean, sigma: Math.sqrt(sum2 / count - mean * mean) };
  }
  return { count, mean: count === 1 ? sum : 0, sigma: 0 };
}

/**
 * The median as RawTherapee's findMinMaxPercentile finds it (Siril's histogram_median_float): a histogram of
 * min(65536, n) bins, and the median interpolated within the bin half the samples are reached in, in floats.
 */
export function histogramMedian(values: Float32Array): number {
  const size = values.length;
  if (size === 0) return 0;
  let minVal = values[0] ?? 0;
  let maxVal = minVal;
  for (let i = 1; i < size; i++) {
    const v = values[i] ?? 0;
    // (std::min and std::max: a NaN never replaces what was found)
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  if (Math.abs(f(maxVal - minVal)) === 0) return minVal;
  const histoSize = Math.min(65536, size);
  const scale = f(f(histoSize - 1) / f(maxVal - minVal));
  const histo = new Uint32Array(histoSize);
  for (let i = 0; i < size; i++) {
    // (a cast to uint16_t: truncated, and taken modulo 65536)
    const bin = Math.trunc(f(scale * f((values[i] ?? 0) - minVal))) & 0xffff;
    if (bin < histoSize) histo[bin] = (histo[bin] ?? 0) + 1;
  }
  let k = 0;
  let count = 0;
  const thresh = f(0.5 * size);
  while (f(count) < thresh && k < histoSize) count += histo[k++] ?? 0;
  let out: number;
  if (k > 0) {
    const before = count - (histo[k - 1] ?? 0);
    const c0 = f(f(count) - thresh);
    const c1 = f(thresh - f(before));
    // (Siril's build fuses the first product into the sum: one rounding of c1·k + (c0·(k − 1)))
    out = f(f(c1 * f(k) + f(c0 * f(k - 1))) / f(c0 + c1));
  } else out = 0;
  out = f(out / scale);
  out = f(out + minVal);
  return Math.min(Math.max(out, minVal), maxVal);
}

/** The biweight midvariance of the samples about `median`, with `mad` (Siril's siril_stats_float_bwmv). */
function biweightMidvariance(values: Float32Array, mad: number, median: number): number {
  if (!(mad > 0)) return 0;
  const factor = f(1 / f(9 * mad));
  let up = 0;
  let down = 0;
  for (let i = 0; i < values.length; i++) {
    const deviation = f((values[i] ?? 0) - median);
    const y = f(deviation * factor);
    const y2 = Math.abs(y) < 1 ? f(y * y) : 1;
    const one = f(1 - y2);
    const square = f(one * one);
    const term = f(deviation * square);
    up += f(term * term);
    // (1 − 5y² fused into one rounding, as Siril's build has it)
    down += f(one * f(1 - 5 * y2));
  }
  return down !== 0 ? values.length * (up / (down * down)) : 0;
}

const SIGMA_CLIP = 5;
const CLIPPINGS = 3;

/** cfitsio's first-order estimate of the background noise (FnNoise1), as Siril has it. */
function noiseOf(channel: StatisticsChannel): number {
  const { values, width, height } = channel;
  if (width < 3) return 0;
  const rows: number[] = [];
  const differences = new Float32Array(width);
  for (let row = 0; row < height; row++) {
    const at = row * width;
    let i = 0;
    const valid = (index: number): boolean => {
      const v = values[at + index] ?? 0;
      return v !== 0 && !Number.isNaN(v);
    };
    while (i < width && !valid(i)) i++;
    if (i === width) continue;
    let previous = values[at + i] ?? 0;
    let count = 0;
    for (i++; i < width; i++) {
      while (i < width && !valid(i)) i++;
      if (i === width) break;
      const v = values[at + i] ?? 0;
      differences[count++] = f(previous - v);
      previous = v;
    }
    if (count < 2) continue;
    let { mean, sigma } = meanSigma(differences, count);
    if (sigma > 0) {
      for (let pass = 0; pass < CLIPPINGS; pass++) {
        const centre = f(mean);
        let kept = 0;
        for (let j = 0; j < count; j++) {
          const d = differences[j] ?? 0;
          if (Math.abs(f(d - centre)) < SIGMA_CLIP * sigma) differences[kept++] = d;
        }
        if (kept === count) break;
        count = kept;
        ({ mean, sigma } = meanSigma(differences, count));
      }
    }
    rows.push(sigma);
  }
  if (rows.length === 0) return 0;
  rows.sort((a, b) => a - b);
  const middle = rows.length === 1 ? (rows[0] ?? 0) : ((rows[(rows.length - 1) >> 1] ?? 0) + (rows[rows.length >> 1] ?? 0)) / 2;
  return 0.70710678 * middle;
}

/** The statistics of one channel, each worked out the first time it is asked for. */
export class ChannelStatisticsOf {
  private nonNullValues: Float32Array | undefined;
  private readonly kept = new Map<PmStatistic | "count", number>();
  private readonly channel: StatisticsChannel;

  constructor(channel: StatisticsChannel) {
    this.channel = channel;
  }

  private samples(): Float32Array {
    return (this.nonNullValues ??= nonNull(this.channel.values));
  }

  private once(name: PmStatistic | "count", make: () => number): number {
    let found = this.kept.get(name);
    if (found === undefined) this.kept.set(name, (found = make()));
    return found;
  }

  /** How many samples are neither 0 nor NaN: with none, Siril has no statistic of the channel but its size. */
  count(): number {
    return this.once("count", () => this.samples().length);
  }

  /** The statistic as Siril puts it into an expression (before it is written with six digits); undefined where Siril has none. */
  value(statistic: PmStatistic): number | undefined {
    // (Siril has no statistics at all of a channel with no sample but 0, not even its size)
    if (this.count() === 0) return undefined;
    if (statistic === "width") return this.channel.width;
    if (statistic === "height") return this.channel.height;
    switch (statistic) {
      case "min":
      case "max":
        return this.once(statistic, () => {
          const { values } = this.channel;
          let least = Number.NaN;
          let most = Number.NaN;
          for (let i = 0; i < values.length; i++) {
            const v = values[i] ?? 0;
            if (Number.isNaN(v)) continue;
            if (!(v >= least)) least = v;
            if (!(v <= most)) most = v;
          }
          return statistic === "min" ? least : most;
        });
      case "mean":
        return this.once("mean", () => meanSigma(this.channel.values).mean);
      case "sdev":
        return this.once("sdev", () => meanSigma(this.channel.values).sigma);
      case "median":
        return this.once("median", () => histogramMedian(this.samples()));
      case "mad":
        return this.once("mad", () => {
          const samples = this.samples();
          const median = f(this.value("median") ?? 0);
          const deviations = new Float32Array(samples.length);
          for (let i = 0; i < samples.length; i++) deviations[i] = Math.abs(f((samples[i] ?? 0) - median));
          return histogramMedian(deviations);
        });
      case "adev":
        return this.once("adev", () => {
          const samples = this.samples();
          const median = this.value("median") ?? 0;
          let sum = 0;
          for (let i = 0; i < samples.length; i++) sum += Math.abs((samples[i] ?? 0) - median);
          return sum / samples.length;
        });
      case "bwmv":
        return this.once("bwmv", () => {
          const root = Math.sqrt(biweightMidvariance(this.samples(), f(this.value("mad") ?? 0), f(this.value("median") ?? 0)));
          return root * root;
        });
      case "noise":
        return this.once("noise", () => noiseOf(this.channel));
    }
  }
}

/** The statistics of every channel of an image, worked out as they are asked for (and kept for the same channels). */
const known = new WeakMap<Float32Array, ChannelStatisticsOf>();

/** The statistic of a channel of an image at its full size, as Siril has it; undefined where it has none. */
export function sirilStatistic(channel: StatisticsChannel, statistic: PmStatistic): number | undefined {
  let found = known.get(channel.values);
  if (!found) known.set(channel.values, (found = new ChannelStatisticsOf(channel)));
  return found.value(statistic);
}
