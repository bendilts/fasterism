// The drawing of a histogram, as arithmetic: which part of the axis is seen (the zoom, without which nothing
// can be told apart at the dark end of a linear image), what the columns of the drawing hold, and the outline
// drawn from them. The histogram itself comes as its running sums (`cumulative` of
// shared/src/tool/histogramtransformation.ts): the pixels in any stretch of the axis are then one subtraction,
// however many levels it takes in, so a drawing costs as many steps as it has columns.

/** The part of the axis that is seen: both ends are values, from 0 to 1. */
export interface View {
  readonly from: number;
  readonly to: number;
}

/** The whole axis. */
export const WHOLE: View = { from: 0, to: 1 };

/** A level as it is said: as many decimals as a linear image needs. */
export const levelSaid = (value: number): string => String(Number(value.toFixed(value !== 0 && Math.abs(value) < 0.01 ? 6 : 4)));

/**
 * What is seen of the result's axis while this is seen of the arriving one: the levels seen and what the curve
 * makes of them, in one stretch of the axis. So the result's histogram is enlarged with the arriving one (the
 * hump of a linear image, enlarged, is shown where the stretch puts it, as large), and a channel the curve is
 * not applied to, which stays where it is, is in sight beside those it moves. The whole axis while the whole of
 * the arriving one is seen, or where the curve says nothing of it.
 */
export function resultView(view: View, transfer: (value: number) => number): View {
  if (view.from <= 0 && view.to >= 1) return WHOLE;
  const [low, high] = [transfer(view.from), transfer(view.to)];
  if (!Number.isFinite(low) || !Number.isFinite(high)) return WHOLE;
  const from = Math.max(0, Math.min(view.from, low, high));
  const to = Math.min(1, Math.max(view.to, low, high));
  return to > from ? { from, to } : WHOLE;
}

/** How far the axis can be enlarged: sixteen of 65536 levels are then seen. */
export const MAX_ZOOM = 4096;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** How much a view enlarges the axis. */
export function zoomOf(view: View): number {
  return Math.round(1 / (view.to - view.from));
}

/** Where a value is across a view: 0 at its left edge, 1 at its right, beyond them if it is out of sight. */
export function place(view: View, value: number): number {
  return (value - view.from) / (view.to - view.from);
}

/** The value at a place across a view. */
export function valueAt(view: View, across: number): number {
  return view.from + across * (view.to - view.from);
}

/** A view of this width starting at `from`, moved back into the axis if it reaches out of it. */
function within(from: number, width: number): View {
  const start = clamp(from, 0, 1 - width);
  return { from: start, to: start + width };
}

/** The view enlarged (`factor` above 1) or reduced, the value `about` staying where it is across it. */
export function zoomedAbout(view: View, factor: number, about: number): View {
  const zoom = clamp(zoomOf(view) * factor, 1, MAX_ZOOM);
  const width = 1 / zoom;
  return within(about - place(view, about) * width, width);
}

/** The view moved along the axis by a part of its own width. */
export function panned(view: View, by: number): View {
  const width = view.to - view.from;
  return within(view.from + by * width, width);
}

/** The view, moved just as far as it takes for a value to be in sight. */
export function including(view: View, value: number): View {
  const width = view.to - view.from;
  if (value < view.from) return within(value, width);
  if (value > view.to) return within(value - width, width);
  return view;
}

/**
 * How many pixels are below a value, of a histogram given as its running sums. A level's pixels are taken to
 * be spread evenly over the stretch of the axis that is rounded to it (half a level to either side).
 */
export function pixelsBelow(sums: Float64Array, value: number): number {
  const levels = sums.length - 1;
  if (levels < 2) return 0;
  const at = clamp(value * (levels - 1) + 0.5, 0, levels);
  const level = Math.min(levels - 1, Math.floor(at));
  const below = sums[level] ?? 0;
  return below + (at - level) * ((sums[level + 1] ?? below) - below);
}

/** The pixels in each of `count` columns of equal width across a view. */
export function columns(sums: Float64Array, view: View, count: number): Float64Array {
  const out = new Float64Array(count);
  let before = pixelsBelow(sums, view.from);
  for (let column = 0; column < count; column++) {
    const upTo = pixelsBelow(sums, valueAt(view, (column + 1) / count));
    out[column] = upTo - before;
    before = upTo;
  }
  return out;
}

/**
 * The running sums of a histogram without its first and its last level: what the height of a drawing is
 * measured by. Those two levels hold whatever was clipped, which may be most of an image, and a drawing scaled
 * to them shows nothing of the rest.
 */
export function withoutEnds(sums: Float64Array): Float64Array {
  const levels = sums.length - 1;
  if (levels < 3) return sums;
  const first = sums[1] ?? 0;
  const out = new Float64Array(sums.length);
  for (let level = 1; level < levels; level++) out[level] = (sums[level] ?? 0) - first;
  out[levels] = out[levels - 1] ?? 0;
  return out;
}

/** The tallest of some columns; 0 if they are all empty. */
export function tallest(all: readonly Float64Array[]): number {
  let most = 0;
  for (const one of all) for (const height of one) if (height > most) most = height;
  return most;
}

/** How high a column of `pixels` stands, from 0 to 1, where the tallest that fits has `peak`: in proportion, or by logarithm (which shows the few beside the many). */
export function height(pixels: number, peak: number, logarithmic: boolean): number {
  if (peak <= 0 || pixels <= 0) return 0;
  return Math.min(1, logarithmic ? Math.log1p(pixels) / Math.log1p(peak) : pixels / peak);
}

const number = (value: number): string => String(Number(value.toFixed(2)));

/**
 * The outline of a histogram as the `d` of an SVG path, in a box 100 wide and 100 high with y downwards: a
 * step for every column, closed along the lower edge. A column taller than `peak` is cut off at the top.
 */
export function outline(heights: Float64Array, peak: number, logarithmic: boolean): string {
  const parts = ['M0,100'];
  const count = heights.length;
  for (let column = 0; column < count; column++) {
    parts.push(`V${number(100 - 100 * height(heights[column] ?? 0, peak, logarithmic))}H${number(((column + 1) * 100) / count)}`);
  }
  parts.push('V100Z');
  return parts.join('');
}

/** A function of the axis as the `points` of an SVG polyline over a view, in the same box: f = 0 at the lower edge, 1 at the upper. */
export function curve(f: (x: number) => number, view: View, samples: number): string {
  const parts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const across = i / samples;
    parts.push(`${number(across * 100)},${number(100 - 100 * clamp(f(valueAt(view, across)), 0, 1))}`);
  }
  return parts.join(' ');
}

/** The level below or at which `share` of the pixels of a histogram are, as a value from 0 to 1; 0 for an empty histogram. */
export function valueOfShare(sums: Float64Array, share: number): number {
  const levels = sums.length - 1;
  const total = sums[levels] ?? 0;
  if (levels < 2 || total <= 0) return 0;
  const wanted = share * total;
  let low = 0;
  let high = levels - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sums[middle + 1] ?? 0) >= wanted) high = middle;
    else low = middle + 1;
  }
  return low / (levels - 1);
}

/**
 * The view of the dark end that shows an image: from 0, at the greatest zoom (a power of two) that still has
 * `share` of the pixels of every one of these histograms in its first half. For a linear image that is the
 * zoom in which its one narrow peak, and the room to both sides of it, can be seen, whatever its few stars
 * reach; for a stretched one it is the whole axis.
 */
export function darkEnd(all: readonly Float64Array[], share = 0.95): View {
  const most = Math.max(0, ...all.map((sums) => valueOfShare(sums, share)));
  if (most <= 0) return WHOLE;
  let zoom = 1;
  while (zoom * 2 <= MAX_ZOOM && 1 / (zoom * 2) >= most * 2) zoom *= 2;
  return { from: 0, to: 1 / zoom };
}

/** A count of pixels as it is said: "12,345". */
export function counted(pixels: number): string {
  return Math.round(pixels).toLocaleString('en-US');
}

/** A part of a whole as a percentage with three digits that count: "0.0123 %", and "0 %" only for none at all. */
export function percentage(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return '0 %';
  const percent = (part / whole) * 100;
  if (percent < 0.0001) return 'under 0.0001 %';
  return `${Number(percent.toPrecision(3))} %`;
}
