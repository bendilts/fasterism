// Siril's `mtf low mid high [channels]`, as the Histogram transformation step (siril.ts) holds it: its settings
// as this app reads them, what the command does to a value, and the arithmetic the step's control needs (the
// histogram of the result, the pixels the two clipping points clip, the changes its three markers make).
// Nothing here runs anything; it exists so that the editor can draw the histograms and show the stretch as the
// step will make it.
//
// What Siril 1.4.4 does to a sample x of a channel it is given (held to its output: shared/test/mtf.test.ts):
//
//   x ≤ low  → 0;  x ≥ high → 1;  otherwise, with y = (x − low) / (high − low),
//   (mid − 1)·y / ((2·mid − 1)·y − mid)
//
// so `mid` is the level within [low, high] that becomes 0.5 (0.5 bends nothing). Siril refuses a `mid` of 0 or
// 1 and a `low` or `high` outside [0, 1]; with `low` above `high` it gives 0 to everything up to `low`, which
// leaves little of an image, and the step refuses it (sirilscript.ts). `[channels]` names the channels it
// stretches (R, G, B, RG, RB, GB; all without it); of a greyscale image, its one channel is the first, R: it is
// stretched only where R is among them.
import { mtf } from "../picture/stretch.ts";
import { CHANNEL_CHOICES, type ChannelChoice } from "./ghs.ts";

/** The three numbers of the command. */
export interface MtfLevels {
  /** The shadows clipping point: what is at or below it becomes 0. */
  readonly low: number;
  /** The midtones balance, above 0 and below 1. */
  readonly mid: number;
  /** The highlights clipping point: what is at or above it becomes 1. */
  readonly high: number;
}

/** The settings of a Histogram transformation step. */
export interface MtfSettings extends MtfLevels {
  readonly channels: ChannelChoice;
}

/** The levels that change nothing. */
export const NO_LEVELS: MtfLevels = { low: 0, mid: 0.5, high: 1 };
export const DEFAULT_MTF: MtfSettings = { ...NO_LEVELS, channels: "all" };

/** How many decimals are kept of each number (the step's settings show as many: siril.ts). */
const DECIMALS = 8;
/** The midtones balance a marker can be moved to: Siril takes neither 0 nor 1. */
const MID_RANGE = { min: 0.00001, max: 0.99999 } as const;

const rounded = (value: number): number => Number(value.toFixed(DECIMALS));
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const numberOr = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/** The settings from a step's `params`: what is missing or of another kind is the default. */
export function mtfSettingsOf(params: Readonly<Record<string, unknown>>): MtfSettings {
  const held = params["channels"];
  return {
    low: numberOr(params["low"], NO_LEVELS.low),
    mid: numberOr(params["mid"], NO_LEVELS.mid),
    high: numberOr(params["high"], NO_LEVELS.high),
    channels: CHANNEL_CHOICES.find((choice) => choice === held) ?? DEFAULT_MTF.channels,
  };
}

/** The three numbers alone. */
export const levelsOf = ({ low, mid, high }: MtfLevels): MtfLevels => ({ low, mid, high });

const CHANNEL_INDEXES: Readonly<Record<ChannelChoice, readonly number[]>> = {
  all: [0, 1, 2],
  R: [0],
  G: [1],
  B: [2],
  RG: [0, 1],
  RB: [0, 2],
  GB: [1, 2],
};

/** The indexes of the channels Siril stretches, of an image of so many channels: of a greyscale one, its channel where R is chosen. */
export function stretchedChannels(choice: ChannelChoice, channels: number): readonly number[] {
  const picked = CHANNEL_INDEXES[choice];
  return channels >= 3 ? picked : picked.filter((index) => index === 0);
}

/** The levels change nothing. */
export function isIdentityLevels(levels: MtfLevels): boolean {
  return levels.low === 0 && levels.mid === 0.5 && levels.high === 1;
}

/** The step changes nothing at all. */
export function mtfIsIdentity(settings: MtfSettings): boolean {
  return isIdentityLevels(settings);
}

export function sameLevels(a: MtfLevels, b: MtfLevels): boolean {
  return a.low === b.low && a.mid === b.mid && a.high === b.high;
}

/**
 * Why Siril would refuse the levels, in words, if it would: what the step's commands throw (sirilscript.ts)
 * and the editor says.
 */
export function levelsProblem(levels: MtfLevels): string | undefined {
  if (!(levels.mid > 0 && levels.mid < 1)) return "Siril's midtones balance is above 0 and below 1";
  if (levels.low < 0 || levels.high > 1) return "Siril takes the shadows and the highlights from 0 to 1";
  if (levels.low > levels.high) return "the shadows are above the highlights, which leaves nothing of the image";
  return undefined;
}

/** What the command makes of a value of a channel it stretches. */
export function mtfTransfer(levels: MtfLevels): (x: number) => number {
  const { low, mid, high } = levels;
  if (isIdentityLevels(levels)) return (x) => x;
  const span = high - low;
  return (x) => (x <= low ? 0 : x >= high ? 1 : mtf(mid, (x - low) / span));
}

/** What the step makes of a value of channel `index` of an image of so many channels: unchanged where it is not stretched. */
export function channelTransfer(settings: MtfSettings, index: number, channels: number): (x: number) => number {
  return stretchedChannels(settings.channels, channels).includes(index) ? mtfTransfer(settings) : (x) => x;
}

// ---- The three markers of the control ----
// The shadows and the highlights markers stand at low and high. The midtones marker stands where the level that
// becomes 0.5 is: mid of the way from low to high. So moving a clipping point takes the midtones marker along.

/** Where on the axis of the input the midtones marker stands. */
export function midtonesPosition(levels: MtfLevels): number {
  return levels.low + levels.mid * (levels.high - levels.low);
}

/** The levels with the shadows clipping point moved to `x`: never past the highlights. */
export function withLow(levels: MtfLevels, x: number): MtfLevels {
  return { ...levels, low: rounded(clamp(x, 0, levels.high)) };
}

/** The levels with the highlights clipping point moved to `x`: never past the shadows. */
export function withHigh(levels: MtfLevels, x: number): MtfLevels {
  return { ...levels, high: rounded(clamp(x, levels.low, 1)) };
}

/** The levels with the midtones balance set, kept above 0 and below 1. */
export function withMid(levels: MtfLevels, mid: number): MtfLevels {
  return { ...levels, mid: rounded(clamp(mid, MID_RANGE.min, MID_RANGE.max)) };
}

/** The levels with the midtones marker moved to `x` on the axis of the input: between the clipping points. */
export function withMidAt(levels: MtfLevels, x: number): MtfLevels {
  const { low, high } = levels;
  return high > low ? withMid(levels, (x - low) / (high - low)) : levels;
}

// ---- Histograms ----
// A histogram here is counts of pixels by level, a value v counted at the level round(v × (levels − 1)), as
// ../picture/values.ts gives the one of an image (65536 levels).

/**
 * The histogram of what a transformation makes of an image, from the histogram of the image: every level's
 * pixels go to the level its value is sent to. Exact but for the rounding to a level, and no pixel is looked at.
 */
export function transformedHistogram(bins: ArrayLike<number>, f: (x: number) => number): Float64Array {
  return transformedHistograms([bins], f)[0] ?? new Float64Array(0);
}

/**
 * `transformedHistogram` of several histograms of as many levels (the channels of an image) through the same
 * transformation: where a level is sent is worked out once for all of them, and only for a level that has
 * pixels in one of them. That is most of the work (it is done again for every movement of a slider), so three
 * channels cost little more than one.
 */
export function transformedHistograms(all: readonly ArrayLike<number>[], f: (x: number) => number): Float64Array[] {
  const levels = all[0]?.length ?? 0;
  // (histograms of other numbers of levels: each on its own)
  if (all.some((bins) => bins.length !== levels)) return all.map((bins) => transformedHistogram(bins, f));
  const out = all.map(() => new Float64Array(levels));
  const top = levels - 1;
  if (top < 1) return out;
  const [first, second, third] = all;
  const [intoFirst, intoSecond, intoThird] = out;
  if (all.length === 3 && first && second && third && intoFirst && intoSecond && intoThird) {
    // (the three channels of a colour image, without a loop over them for each level)
    for (let level = 0; level < levels; level++) {
      const a = first[level] ?? 0;
      const b = second[level] ?? 0;
      const c = third[level] ?? 0;
      if (a === 0 && b === 0 && c === 0) continue;
      const to = Math.round(clamp(f(level / top), 0, 1) * top);
      intoFirst[to] = (intoFirst[to] ?? 0) + a;
      intoSecond[to] = (intoSecond[to] ?? 0) + b;
      intoThird[to] = (intoThird[to] ?? 0) + c;
    }
    return out;
  }
  for (let level = 0; level < levels; level++) {
    let to = -1;
    for (let index = 0; index < all.length; index++) {
      const count = all[index]?.[level] ?? 0;
      if (count === 0) continue;
      if (to < 0) to = Math.round(clamp(f(level / top), 0, 1) * top);
      const into = out[index];
      if (into) into[to] = (into[to] ?? 0) + count;
    }
  }
  return out;
}

/**
 * How many pixels are below each level: one entry more than there are levels, the first 0 and the last the
 * number of pixels. What every count over a range of levels is read from (the pixels clipped, the columns of a
 * drawing), without going through the levels again.
 */
export function cumulative(bins: ArrayLike<number>): Float64Array {
  const sums = new Float64Array(bins.length + 1);
  for (let level = 0; level < bins.length; level++) sums[level + 1] = (sums[level] ?? 0) + (bins[level] ?? 0);
  return sums;
}

/** How many pixels the two clipping points clip, of how many. */
export interface Clipped {
  /** Pixels below the shadows clipping point: they all become black, whatever they were. */
  readonly shadows: number;
  /** Pixels above the highlights clipping point: they all become white. */
  readonly highlights: number;
  readonly total: number;
}

/**
 * The pixels the levels clip of an image with this histogram (`sums` is its `cumulative`): those at a level
 * below the one of the shadows clipping point, and those at a level above the one of the highlights clipping
 * point. A pixel exactly at a clipping point becomes 0 or 1 too, but loses nothing by it.
 */
export function clippedBy(sums: Float64Array, levels: MtfLevels): Clipped {
  const count = sums.length - 1;
  const total = sums[count] ?? 0;
  if (count < 2) return { shadows: 0, highlights: 0, total };
  const first = Math.round(clamp(Math.min(levels.low, levels.high), 0, 1) * (count - 1));
  const last = Math.round(clamp(Math.max(levels.low, levels.high), 0, 1) * (count - 1));
  return { shadows: sums[first] ?? 0, highlights: total - (sums[last + 1] ?? total), total };
}

/** Several counts of clipped pixels as one: the channels stretched together. */
export function clippedTogether(parts: readonly Clipped[]): Clipped {
  return parts.reduce(
    (sum, part) => ({ shadows: sum.shadows + part.shadows, highlights: sum.highlights + part.highlights, total: sum.total + part.total }),
    { shadows: 0, highlights: 0, total: 0 },
  );
}
