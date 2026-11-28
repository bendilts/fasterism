// The histogram transformation, as this app understands it: what the one setting of the Histogram
// transformation step (siril.ts, Siril's `mtf`) holds, what the transformation does to a pixel, and the
// arithmetic its control needs (the histogram of the result, the pixels a clipping point clips, the changes the
// three markers make). Nothing here runs anything; it exists so that the editor can draw the histograms and
// show the stretch as the step will make it. The app's own Stretch step is the same transformation with one
// row (the RGB/K one) and no range expansion, so it uses all of this too.
//
// The step keeps everything in one table, `H`, of five rows, each `{ c0, m, c1, r0, r1 }`:
//
//   rows     red, green, blue, RGB/K, alpha, in this order. To a colour image the red, green and blue rows
//            are applied to their channels first and the RGB/K row then to all three alike; to a greyscale
//            image the RGB/K row alone (the three colour rows do nothing). The alpha row is there for the
//            shape of the table: the images of a workflow have no alpha channel, and the step passes it over.
//   c0, c1   the shadows and the highlights clipping point, in [0,1]: what is at or below c0 becomes 0, what is
//            at or above c1 becomes 1, and what is between is spread over [0,1]. Given the wrong way round
//            they are taken the right way round. Where they are equal the arithmetic here gives every pixel
//            the value c0; the step refuses such a row (sirilscript.ts), which would leave nothing of the image.
//   m        the midtones balance, in [0,1]: what is left after clipping goes through the midtones transfer
//            function (../picture/stretch.ts), so m is the level *within the clipped range* that becomes 0.5.
//   r0, r1   an expansion of the output range, last: the result v becomes (v − r0) / (r1 − r0), r0 from −10 to
//            0 and r1 from 1 to 11, which squeezes the image into a part of the range and never clips. The
//            step does not offer it any more: Siril's `mtf` has nothing of the kind, a row that holds one is
//            refused when the step's commands are made (sirilscript.ts), and the editor shows the two numbers
//            only for such a row, so that it can be put back to 0 and 1. The arithmetic of it is kept here
//            for drawing a row that still holds one.
//
// The row 0, 0.5, 1, 0, 1 changes nothing. The arithmetic is the histogram transformation as it is published
// and generally implemented: a linear clip to [c0, c1], then the midtones transfer function
// MTF(m, x) = (m − 1)x / ((2m − 1)x − m), which is what Siril's `mtf low mid high` does to a channel, then the
// linear expansion above. shared/test/histogram.test.ts holds numbers for it on known pixels.
import { mtf } from "../picture/stretch.ts";
import type { ChannelStatistics, Stretch } from "../picture/values.ts";
import { isNumber, isObject, type ValidatedType } from "../validator.ts";

/** One row of the table: the transformation of one channel. */
export const isHistogramRow = isObject({ c0: isNumber, m: isNumber, c1: isNumber, r0: isNumber, r1: isNumber });
export type HistogramRow = ValidatedType<typeof isHistogramRow>;

/** The row that changes nothing. */
export const IDENTITY_ROW: HistogramRow = { c0: 0, m: 0.5, c1: 1, r0: 0, r1: 1 };

/** Where each channel's row is in the table. */
export const RED_ROW = 0;
export const GREEN_ROW = 1;
export const BLUE_ROW = 2;
export const RGBK_ROW = 3;
export const ALPHA_ROW = 4;

/** The rows of the table, in its order, as the control names them. */
export const HISTOGRAM_CHANNELS = [
  { row: RED_ROW, label: "R", name: "Red" },
  { row: GREEN_ROW, label: "G", name: "Green" },
  { row: BLUE_ROW, label: "B", name: "Blue" },
  { row: RGBK_ROW, label: "RGB/K", name: "RGB/K (all channels alike)" },
  { row: ALPHA_ROW, label: "A", name: "Alpha" },
] as const;

/** How far the range expansion may go. */
export const EXPANSION_LOW = { min: -10, max: 0 } as const;
export const EXPANSION_HIGH = { min: 1, max: 11 } as const;

/** How many decimals are kept of each number of the table (the step's table shows as many: siril.ts). */
const DECIMALS = 8;
const rounded = (value: number): number => Number(value.toFixed(DECIMALS));
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** The five rows a Histogram transformation step holds. A row that is not there, or not what it should be, counts as untouched. */
export function rowsOf(params: Readonly<Record<string, unknown>>): HistogramRow[] {
  const table: unknown = params["H"];
  const rows: readonly unknown[] = Array.isArray(table) ? table : [];
  return HISTOGRAM_CHANNELS.map(({ row }) => {
    const found = rows[row];
    return isHistogramRow(found) ? found : IDENTITY_ROW;
  });
}

/** The rows with one of them replaced: what is written back as `H`. */
export function withRow(rows: readonly HistogramRow[], index: number, row: HistogramRow): HistogramRow[] {
  return HISTOGRAM_CHANNELS.map((channel) => (channel.row === index ? row : (rows[channel.row] ?? IDENTITY_ROW)));
}

/** The row a stretch of the app's Stretch step is: its three numbers, and no range expansion. */
export function rowOfStretch(stretch: Stretch): HistogramRow {
  return { c0: stretch.c0, m: stretch.m, c1: stretch.c1, r0: 0, r1: 1 };
}

/** Whether a row changes nothing: every number of it exactly at its default. */
export function isIdentityRow(row: HistogramRow): boolean {
  return row.c0 === 0 && row.c1 === 1 && row.m === 0.5 && row.r0 === 0 && row.r1 === 1;
}

/** Whether two rows are the same transformation. */
export function sameRow(a: HistogramRow, b: HistogramRow): boolean {
  return a.c0 === b.c0 && a.m === b.m && a.c1 === b.c1 && a.r0 === b.r0 && a.r1 === b.r1;
}

/** The clipping points the right way round, as the step takes them. */
function clipping(row: HistogramRow): { readonly low: number; readonly high: number } {
  return { low: Math.min(row.c0, row.c1), high: Math.max(row.c0, row.c1) };
}

/** What a row makes of a value: the three parts of the transformation, in order (clip, bend, expand), each only if the row has it. */
export function transfer(row: HistogramRow): (x: number) => number {
  const { low, high } = clipping(row);
  const { m, r0, r1 } = row;
  const clips = low !== 0 || high !== 1;
  const span = high - low;
  const spread = 1 + span !== 1;
  const bends = m !== 0.5;
  const expands = r0 !== 0 || r1 !== 1;
  const range = r1 - r0;
  return (x) => {
    let value = x;
    if (clips) value = spread ? (value <= low ? 0 : value >= high ? 1 : (value - low) / span) : low;
    if (bends) value = mtf(m, value);
    if (expands) value = (value - r0) / range;
    return value;
  };
}

/**
 * What the whole table makes of a value of one channel of an image: `channel` is 0, 1 or 2 (red, green and
 * blue of a colour image; of a greyscale image there is only 0). The channel's own row first, then RGB/K; of a
 * greyscale image RGB/K alone.
 */
export function channelTransfer(rows: readonly HistogramRow[], channel: number, colour: boolean): (x: number) => number {
  const combined = rows[RGBK_ROW] ?? IDENTITY_ROW;
  const own = colour ? (rows[channel] ?? IDENTITY_ROW) : IDENTITY_ROW;
  if (isIdentityRow(own)) return transfer(combined);
  const first = transfer(own);
  if (isIdentityRow(combined)) return first;
  const second = transfer(combined);
  return (x) => second(first(x));
}

/** Whether red, green and blue are given transformations of their own that are not all the same: the colour balance changes. */
export function channelsApart(rows: readonly HistogramRow[]): boolean {
  const [red = IDENTITY_ROW, green = IDENTITY_ROW, blue = IDENTITY_ROW] = rows;
  return !sameRow(red, green) || !sameRow(green, blue);
}

// ---- The three markers of the control ----
// The shadows and the highlights marker stand at c0 and c1. The midtones marker stands where the level that
// becomes 0.5 is: m of the way from c0 to c1. So moving a clipping point takes the midtones marker along (m
// stays what it is).

/** Where on the axis of the input the midtones marker stands. */
export function midtonesPosition(row: HistogramRow): number {
  const { low, high } = clipping(row);
  return low + row.m * (high - low);
}

/** The row with the shadows clipping point moved to `x`: never past the highlights. */
export function withShadows(row: HistogramRow, x: number): HistogramRow {
  const { high } = clipping(row);
  return { ...row, c0: rounded(clamp(x, 0, high)), c1: high };
}

/** The row with the highlights clipping point moved to `x`: never past the shadows. */
export function withHighlights(row: HistogramRow, x: number): HistogramRow {
  const { low } = clipping(row);
  return { ...row, c0: low, c1: rounded(clamp(x, low, 1)) };
}

/** The row with the midtones balance set. */
export function withMidtones(row: HistogramRow, m: number): HistogramRow {
  return { ...row, m: rounded(clamp(m, 0, 1)) };
}

/** The row with the midtones marker moved to `x` on the axis of the input: between the clipping points. */
export function withMidtonesAt(row: HistogramRow, x: number): HistogramRow {
  const { low, high } = clipping(row);
  return high > low ? withMidtones(row, (x - low) / (high - low)) : row;
}

/** The row with its range expansion set: each bound kept within EXPANSION_LOW and EXPANSION_HIGH. */
export function withExpansion(row: HistogramRow, r0: number, r1: number): HistogramRow {
  return {
    ...row,
    r0: rounded(clamp(r0, EXPANSION_LOW.min, EXPANSION_LOW.max)),
    r1: rounded(clamp(r1, EXPANSION_HIGH.min, EXPANSION_HIGH.max)),
  };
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

/** How many pixels a row's clipping points clip, of how many. */
export interface Clipped {
  /** Pixels below the shadows clipping point: they all become black, whatever they were. */
  readonly shadows: number;
  /** Pixels above the highlights clipping point: they all become white. */
  readonly highlights: number;
  readonly total: number;
}

/**
 * The pixels a row clips of an image with this histogram (`sums` is its `cumulative`): those at a level below
 * the one of the shadows clipping point, and those at a level above the one of the highlights clipping point.
 * A pixel exactly at a clipping point becomes 0 or 1 too, but loses nothing by it.
 */
export function clippedBy(sums: Float64Array, row: HistogramRow): Clipped {
  const levels = sums.length - 1;
  const total = sums[levels] ?? 0;
  if (levels < 2) return { shadows: 0, highlights: 0, total };
  const { low, high } = clipping(row);
  const first = Math.round(clamp(low, 0, 1) * (levels - 1));
  const last = Math.round(clamp(high, 0, 1) * (levels - 1));
  return { shadows: sums[first] ?? 0, highlights: total - (sums[last + 1] ?? total), total };
}

/** Several counts of clipped pixels as one: the channels of a colour image under the RGB/K row. */
export function clippedTogether(parts: readonly Clipped[]): Clipped {
  return parts.reduce(
    (sum, part) => ({ shadows: sum.shadows + part.shadows, highlights: sum.highlights + part.highlights, total: sum.total + part.total }),
    { shadows: 0, highlights: 0, total: 0 },
  );
}

/**
 * The median and the MAD of an image, as near as its histogram says them (to one level, 1/65535): for what no
 * statistics were kept of, which is the image as a row of its own has left a channel before RGB/K is applied.
 * Zero for an empty histogram.
 */
export function histogramStatistics(sums: Float64Array): Pick<ChannelStatistics, "median" | "mad"> {
  const levels = sums.length - 1;
  const total = sums[levels] ?? 0;
  if (levels < 2 || total <= 0) return { median: 0, mad: 0 };
  const half = total / 2;
  // the level the middle pixel is at: the first that has more than half of the pixels at or below it
  let low = 0;
  let high = levels - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sums[middle + 1] ?? 0) > half) high = middle;
    else low = middle + 1;
  }
  const median = low;
  // the smallest distance from it that takes in more than half of the pixels
  const within = (distance: number): number =>
    (sums[Math.min(levels, median + distance + 1)] ?? 0) - (sums[Math.max(0, median - distance)] ?? 0);
  let near = 0;
  let far = levels - 1;
  while (near < far) {
    const middle = (near + far) >> 1;
    if (within(middle) > half) far = middle;
    else near = middle + 1;
  }
  return { median: median / (levels - 1), mad: near / (levels - 1) };
}
