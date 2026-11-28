// The passes a drawing of a sketch makes over the image (band.ts), in order, each waiting for the one before:
// written once, as a generator that yields each pass and is given back what its bands found, and run either
// on the page's own thread (`driveHere`, at once) or by the workers (`driveThere`, a promise).
//
//   1. With a kernel that measures (Kernel.measures): a pass that finds the largest (and the least) of the whole image.
//   2. The kernel's own pass: the result, masked, and averaged down into its picture.
//   3. Where the picture of the result needs a screen stretch of its own: the median and the MAD of each of its
//      channels at full size (`medianAndMad`), as the engine works them out for its picture of the image.
//
// `channelStatistics` is all five statistics of the result (the least, greatest and mean sample besides): what a
// step drawn after this one in a chain (Sketcher.drawChain) is given of the image arriving at it, where what it
// does depends on them (an automatic stretch), as live-images.ts gives them for an image worked out whole.
//
// The median is found without sorting the image: a histogram of the channel in BINS parts says which part it
// is in, a histogram of that part which smaller part, and so on until so few samples are left that they are
// collected and the one of its rank picked out of them (or the part is narrower than a sample can tell apart). The
// MAD is the median of how far the samples are from the median, found the same way.
//
// This is on the page's own thread between the passes, for every drawing, so it is kept to a few arithmetic
// operations on each sample collected: the samples stay in typed arrays and are not sorted (`ranked`), and the two
// ranks in the middle of an even count, which are nearly always in the same part, share one pass over it
// (`partsOf`). Sorting them as an array of numbers took the page 50 ms a drawing, most of what a drawing on the
// GPU took.
import type { ChannelStatistics } from '@fasterism/shared/picture/values';
import { BINS, reportOf, type BandDone, type Pass, type Target } from './band';
import type { Kernel, Report } from './kernel';

/** The passes of a drawing: yields each, is given back what its bands found, and returns what it came to. */
export type Plan<R> = Generator<Pass, R, readonly BandDone[]>;

/** What a drawing of a sketch came to, besides its result. */
export interface Planned {
  readonly report: Report;
  /** The median and MAD of each channel of the result, where they were asked for. */
  readonly statistics: readonly Pick<ChannelStatistics, 'median' | 'mad'>[] | undefined;
}

/** The passes of a drawing (the header of this file). */
export function* sketchPlan(kernel: Kernel<unknown>, params: unknown, channels: number, statistics: boolean): Plan<Planned> {
  let measured: number | undefined;
  let least: number | undefined;
  if (kernel.measures?.(params)) {
    const found = reportOf(yield { kind: 'run', measuring: true, measured: undefined });
    measured = found['largest'];
    least = found['least'];
  }
  const report = reportOf(yield { kind: 'run', measuring: false, measured, least });
  return { report, statistics: statistics ? yield* medianAndMad(channels) : undefined };
}

/** The least, greatest and mean sample, the median and the MAD of each of `channels` channels of the result (no NaN counted). */
export function* channelStatistics(channels: number): Plan<ChannelStatistics[]> {
  const all = Array.from({ length: channels }, (_, channel) => channel);
  const done = yield { kind: 'extent', targets: all.map((channel) => ({ channel, centre: undefined, lo: 0, hi: 0 })) };
  const spread = yield* medianAndMad(channels);
  return all.map((channel): ChannelStatistics => {
    let minimum = Infinity;
    let maximum = -Infinity;
    let count = 0;
    let sum = 0;
    for (const band of done) {
      const [least, greatest, samples] = band.extents?.[channel] ?? [Infinity, -Infinity, 0];
      minimum = Math.min(minimum, least);
      maximum = Math.max(maximum, greatest);
      count += samples;
      sum += band.sums?.[channel] ?? 0;
    }
    const { median, mad } = spread[channel] ?? { median: 0, mad: 0 };
    return count === 0 ? { median, mad, minimum: 0, maximum: 0, mean: 0 } : { median, mad, minimum, maximum, mean: sum / count };
  });
}

/** So few samples left in a part are collected, and the one of the rank picked out. */
const COLLECT_AT_MOST = 1 << 16;
/** A search that has not ended after so many histograms takes the part it is in. */
const MOST_ROUNDS = 12;

/** The median and the MAD of each of `channels` channels of the result. */
export function* medianAndMad(channels: number): Plan<Pick<ChannelStatistics, 'median' | 'mad'>[]> {
  const all = Array.from({ length: channels }, (_, channel) => channel);
  const medians = yield* middles(all.map((channel) => ({ channel, centre: undefined })));
  const mads = yield* middles(all.map((channel) => ({ channel, centre: medians[channel] ?? 0 })));
  return all.map((channel) => ({ median: medians[channel] ?? 0, mad: mads[channel] ?? 0 }));
}

/** A search for the sample of one rank in one channel (or in its distances from a centre). */
interface Search {
  readonly channel: number;
  readonly centre: number | undefined;
  readonly rank: number;
  lo: number;
  hi: number;
  /** How many samples are below `lo`. */
  below: number;
  /** How many are from `lo` to `hi`. */
  within: number;
  found: number | undefined;
}

/** The part is narrower than two samples can differ by: every sample in it is the same. */
const narrow = (lo: number, hi: number): boolean => hi - lo <= Math.max(Math.abs(lo), Math.abs(hi)) * 1e-7 || !(hi > lo);

/**
 * The sample of this rank among `values` in their order (the first is of rank 0), found without sorting them:
 * they are rearranged, each side of the rank in no order. Undefined for a rank they do not have.
 */
export function ranked(values: Float64Array, rank: number): number | undefined {
  if (!(rank >= 0 && rank < values.length)) return undefined;
  let left = 0;
  let right = values.length - 1;
  while (left < right) {
    const pivot = values[(left + right) >>> 1] ?? 0;
    let i = left;
    let j = right;
    while (i <= j) {
      while ((values[i] ?? 0) < pivot) i++;
      while ((values[j] ?? 0) > pivot) j--;
      if (i <= j) {
        const swapped = values[i] ?? 0;
        values[i] = values[j] ?? 0;
        values[j] = swapped;
        i++;
        j--;
      }
    }
    // (what is left of j is no greater than the pivot, what is right of i no less, and between them is the pivot)
    if (rank <= j) right = j;
    else if (rank >= i) left = i;
    else break;
  }
  return values[rank];
}

/** The samples the bands of a collect pass kept, as one array of its own. */
function joined(parts: readonly Float64Array[]): Float64Array {
  const all = new Float64Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/**
 * The parts these searches are in, each once (`targets`), and which of them each search is in (`of`): searches
 * in the same part of the same channel (the two ranks in the middle of an even count) share its pass.
 */
function partsOf(searches: readonly Search[]): { readonly targets: Target[]; readonly of: number[] } {
  const targets: Target[] = [];
  const places = new Map<string, number>();
  const of = searches.map((search) => {
    const key = `${search.channel}:${search.centre}:${search.lo}:${search.hi}`;
    let place = places.get(key);
    if (place === undefined) {
      place = targets.length;
      places.set(key, place);
      targets.push({ channel: search.channel, centre: search.centre, lo: search.lo, hi: search.hi });
    }
    return place;
  });
  return { targets, of };
}

/** The median of each of these (a channel of the result, or its distances from a centre), as statisticsOf takes it. */
function* middles(of: readonly { readonly channel: number; readonly centre: number | undefined }[]): Plan<number[]> {
  const asTarget = (search: Pick<Search, 'channel' | 'centre' | 'lo' | 'hi'>): Target => ({
    channel: search.channel,
    centre: search.centre,
    lo: search.lo,
    hi: search.hi,
  });
  const extents = (yield { kind: 'extent', targets: of.map((one) => asTarget({ ...one, lo: 0, hi: 0 })) }).map(
    (band) => band.extents ?? [],
  );
  // each median is the sample of the middle rank, or the mean of the two in the middle
  const searches: Search[][] = of.map((one, index) => {
    let lo = Infinity;
    let hi = -Infinity;
    let count = 0;
    for (const band of extents) {
      const [least, greatest, samples] = band[index] ?? [Infinity, -Infinity, 0];
      lo = Math.min(lo, least);
      hi = Math.max(hi, greatest);
      count += samples;
    }
    const ranks = count === 0 ? [] : count % 2 === 1 ? [(count - 1) / 2] : [count / 2 - 1, count / 2];
    return ranks.map((rank) => ({ ...one, rank, lo, hi, below: 0, within: count, found: undefined }));
  });
  const open = (): Search[] => searches.flat().filter((search) => search.found === undefined);

  for (let round = 0; round < MOST_ROUNDS && open().length > 0; round++) {
    for (const search of open()) if (narrow(search.lo, search.hi)) search.found = search.lo;
    const collecting = open().filter((search) => search.within <= COLLECT_AT_MOST);
    if (collecting.length > 0) {
      const parts = partsOf(collecting);
      const done = yield { kind: 'collect', targets: parts.targets };
      const collected = parts.targets.map((_, part) => joined(done.map((band) => band.values?.[part] ?? new Float64Array(0))));
      collecting.forEach((search, index) => {
        const values = collected[parts.of[index] ?? 0] ?? new Float64Array(0);
        search.found = ranked(values, search.rank - search.below) ?? search.lo;
      });
    }
    const dividing = open();
    if (dividing.length === 0) break;
    const parts = partsOf(dividing);
    const done = yield { kind: 'histogram', targets: parts.targets };
    const counted = parts.targets.map((_, part) => {
      const counts = new Float64Array(BINS + 1);
      for (const band of done) {
        const own = band.counts?.[part];
        if (own) for (let i = 0; i <= BINS; i++) counts[i] = (counts[i] ?? 0) + (own[i] ?? 0);
      }
      return counts;
    });
    dividing.forEach((search, index) => {
      const counts = counted[parts.of[index] ?? 0] ?? new Float64Array(BINS + 1);
      const width = (search.hi - search.lo) / BINS;
      let running = counts[0] ?? 0;
      for (let bin = 1; bin <= BINS; bin++) {
        const inBin = counts[bin] ?? 0;
        if (running + inBin > search.rank) {
          const lo = search.lo + (bin - 1) * width;
          search.hi = bin === BINS ? search.hi : search.lo + bin * width;
          search.lo = lo;
          search.below = running;
          search.within = inBin;
          return;
        }
        running += inBin;
      }
      // (rounding put the rank past the last part: it is the greatest sample)
      search.found = search.hi;
    });
  }
  for (const search of open()) search.found = search.lo;
  return searches.map((ranks) => (ranks.length === 0 ? 0 : ranks.reduce((sum, search) => sum + (search.found ?? 0), 0) / ranks.length));
}

/** Runs the passes on this thread, each at once: `run` works out a pass over the whole image as one band. */
export function driveHere<R>(plan: Plan<R>, run: (pass: Pass) => readonly BandDone[]): R {
  let step = plan.next();
  while (!step.done) step = plan.next(run(step.value));
  return step.value;
}

/** Runs the passes by `run`, which hands each to the workers and answers when every band is done. */
export async function driveThere<R>(plan: Plan<R>, run: (pass: Pass) => Promise<readonly BandDone[]>): Promise<R> {
  let step = plan.next();
  while (!step.done) step = plan.next(await run(step.value));
  return step.value;
}
