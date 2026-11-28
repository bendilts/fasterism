// One band of rows of one pass of a sketch (plan.ts), as a worker does it (sketch.worker.ts), or the page's
// own thread over the whole image where there are no workers. What a pass is:
//
//   run        the kernel works out the band of the result; the mask is applied to it; it is averaged down
//              into the picture (or, `measuring`, only the kernel's `largest` is found).
//   reduce     the band of the image the step is applied to averaged down into the picture: what is shown
//              while the picture is held to compare.
//
// Both also count, in every channel of what they made a picture of, the samples at 0 and those blown (`tallied`):
// the health of the result and of the image arriving, said under the picture (../live-health.ts), is counted at
// full size, where a pixel crushed to black among its neighbours has not been averaged away. The run pass also
// says where they are (`markInto`): for each pixel of the picture, the share of the image's pixels it stands
// for that are at 0 in a channel, and the share that are blown in one, which the picture shows when asked.
//
//   extent     the least and greatest sample of some channels (of the result, or how far its samples are
//              from a median), and their sum: where a search for a median begins, and the mean.
//   histogram  how many samples of a channel are below a range, and in each of `bins` equal parts of it.
//   collect    the samples within a range, few enough to sort: where a search for a median ends.
import { AT_ZERO, BLOWN } from '@fasterism/shared/picture/health';
import type { ChannelStatistics } from '@fasterism/shared/picture/values';
import { throughMaskInPlace } from '../masked';
import { combined, settingsKey, type Kernel, type KernelContext, type Report } from './kernel';
import { KERNELS, type KernelName } from './kernels';
import { reduceInto, reducedSize } from './reduce';

/** A channel searched by an extent, a histogram or a collect pass: of the result, or of its distance from `centre`. */
export interface Target {
  /** Which channel of the result. */
  readonly channel: number;
  /** Measured as the distance of every sample from this (a MAD's), or as the samples themselves. */
  readonly centre: number | undefined;
  /** The range a histogram divides or a collect keeps: from `lo` to `hi`, both included. */
  readonly lo: number;
  readonly hi: number;
}

export type Pass =
  | { readonly kind: 'run'; readonly measuring: boolean; readonly measured: number | undefined; readonly least?: number | undefined }
  | { readonly kind: 'reduce' }
  | { readonly kind: 'extent' | 'histogram' | 'collect'; readonly targets: readonly Target[] };

/** One pass of a sketch over the whole image: what every band of it is told. */
export interface SketchJob {
  readonly kernel: KernelName;
  readonly params: unknown;
  /** Which images these are, for what a kernel keeps of them between drawings (KernelContext.kept). */
  readonly source: number;
  readonly images: readonly (readonly Float32Array[])[];
  readonly statistics: readonly (readonly ChannelStatistics[])[];
  readonly mask: readonly Float32Array[] | undefined;
  readonly inverted: boolean;
  /** The result at the image's full size, and averaged down by `factor` (the result itself where that is 1). */
  readonly result: readonly Float32Array[];
  readonly shown: readonly Float32Array[];
  /**
   * Where the result is at 0 and where it is blown, at the size of the picture (`markInto`): two planes the run
   * pass fills. Absent: not wanted (a step of a chain before its last, the image as it arrives).
   */
  readonly marks?: readonly Float32Array[];
  readonly width: number;
  readonly height: number;
  readonly factor: number;
  readonly pass: Pass;
}

/** How many equal parts a histogram pass divides its range into. */
export const BINS = 4096;

/** What a band of a pass found. */
export interface BandDone {
  readonly report: Report;
  /** For an extent pass: the least and greatest of each target, and how many samples it has (no NaN): [least, greatest, count]. */
  readonly extents?: readonly (readonly [number, number, number])[];
  /** For an extent pass: of each target, the sum of its samples (no NaN). */
  readonly sums?: readonly number[];
  /** For a histogram pass: of each target, the samples below its range, then the count in each part. */
  readonly counts?: readonly Uint32Array[];
  /** For a collect pass: of each target, its samples within the range. */
  readonly values?: readonly Float64Array[];
}

/** What is kept between drawings where the band is worked out (a worker, or the page). */
export class BandMemory {
  private readonly preparedKept = new Map<string, unknown>();
  private readonly keptKept = new Map<string, unknown>();

  context(job: SketchJob, top: number, measuring: boolean, measured: number | undefined, least?: number): KernelContext {
    const settings = settingsKey(job.kernel, job.params);
    const band = `${job.kernel}:${job.source}:${top}:${job.height}`;
    return {
      measuring,
      measured,
      least,
      prepared: <T>(make: () => T): T => this.remember(this.preparedKept, settings, make, 8),
      kept: <T>(name: string, make: () => T): T => this.remember(this.keptKept, `${band}:${name}`, make, 32),
    };
  }

  private remember<T>(kept: Map<string, unknown>, key: string, make: () => T, most: number): T {
    if (kept.has(key)) {
      const found = kept.get(key);
      kept.delete(key);
      kept.set(key, found);
      // (what is kept under a key is what `make` made for it: of the type it is asked for again)
      return found as T;
    }
    const made = make();
    kept.set(key, made);
    for (const oldest of kept.keys()) {
      if (kept.size <= most) break;
      kept.delete(oldest);
    }
    return made;
  }
}

/** The names a report counts channel `c`'s samples at 0 and its blown ones by. */
export const tallyNames = (c: number): { readonly zero: string; readonly blown: string } => ({ zero: `zero${c}`, blown: `blown${c}` });

/** How many samples of each of these channels are at 0 (below AT_ZERO) and how many blown (BLOWN or above), as a report. */
export function tallied(channels: readonly Float32Array[]): Report {
  const report: Record<string, number> = {};
  channels.forEach((channel, c) => {
    let zero = 0;
    let blown = 0;
    for (let i = 0; i < channel.length; i++) {
      const sample = channel[i] ?? 0;
      if (sample < AT_ZERO) zero++;
      else if (sample >= BLOWN) blown++;
    }
    const names = tallyNames(c);
    report[names.zero] = zero;
    report[names.blown] = blown;
  });
  return report;
}

/**
 * Where these channels (of `width` × `height` pixels) are at 0 and where blown, for a picture of them averaged
 * down by `factor`: into `into[0]`, for each pixel of the picture, the share of the pixels it stands for that
 * are at 0 (below AT_ZERO) in any channel, and into `into[1]` the share that are blown (BLOWN or above) in any.
 */
export function markInto(
  channels: readonly Float32Array[],
  width: number,
  height: number,
  factor: number,
  into: readonly Float32Array[],
): void {
  const { width: w, height: h } = reducedSize(width, height, factor);
  const [zero, blown] = into;
  if (!zero || !blown) return;
  const zeros = new Uint32Array(w);
  const blowns = new Uint32Array(w);
  for (let by = 0; by < h; by++) {
    zeros.fill(0);
    blowns.fill(0);
    const top = by * factor;
    const bottom = Math.min(height, top + factor);
    for (let y = top; y < bottom; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let atZero = false;
        let isBlown = false;
        for (const channel of channels) {
          const sample = channel[row + x] ?? 0;
          if (sample < AT_ZERO) atZero = true;
          else if (sample >= BLOWN) isBlown = true;
        }
        if (!atZero && !isBlown) continue;
        const bx = (x / factor) | 0;
        if (atZero) zeros[bx] = (zeros[bx] ?? 0) + 1;
        if (isBlown) blowns[bx] = (blowns[bx] ?? 0) + 1;
      }
    }
    const rows = bottom - top;
    for (let bx = 0; bx < w; bx++) {
      const pixels = rows * (Math.min(width, (bx + 1) * factor) - bx * factor);
      zero[by * w + bx] = (zeros[bx] ?? 0) / pixels;
      blown[by * w + bx] = (blowns[bx] ?? 0) / pixels;
    }
  }
}

/** The rows `top` to `bottom` of each channel. */
const rowsOf = (channels: readonly Float32Array[], width: number, top: number, bottom: number): Float32Array[] =>
  channels.map((channel) => channel.subarray(top * width, bottom * width));

/** Works out the rows `top` to `bottom` (multiples of the job's factor, but for the image's last row) of a pass. */
export function workBand(job: SketchJob, top: number, bottom: number, memory: BandMemory): BandDone {
  const { width, height, factor, pass } = job;
  const rows = (channels: readonly Float32Array[]): Float32Array[] => rowsOf(channels, width, top, bottom);
  const reduce = (channels: readonly Float32Array[]): void => {
    if (factor === 1) return;
    const w = reducedSize(width, height, factor).width;
    const from = (top / factor) * w;
    const to = Math.ceil(bottom / factor) * w;
    reduceInto(
      channels,
      width,
      bottom - top,
      factor,
      job.shown.map((channel) => channel.subarray(from, to)),
    );
  };
  const image = rows(job.images[0] ?? []);

  if (pass.kind === 'reduce') {
    reduce(image);
    return { report: tallied(image) };
  }
  if (pass.kind === 'run') {
    // (every kernel kernels.ts names takes the params it was registered with: the sketcher sends them so)
    const own = KERNELS[job.kernel] as Kernel<unknown>;
    const band = { images: job.images.map(rows), statistics: job.statistics, width, rows: bottom - top, top, height };
    const out = rows(job.result);
    const report = own.run(job.params, band, out, memory.context(job, top, pass.measuring, pass.measured, pass.least));
    if (pass.measuring) return { report };
    if (job.mask) throughMaskInPlace(image, out, rows(job.mask), job.inverted);
    reduce(out);
    if (job.marks) {
      const w = reducedSize(width, height, factor).width;
      const from = (top / factor) * w;
      const to = Math.ceil(bottom / factor) * w;
      markInto(
        out,
        width,
        bottom - top,
        factor,
        job.marks.map((plane) => plane.subarray(from, to)),
      );
    }
    return { report: { ...report, ...tallied(out) } };
  }

  const samplesOf = (target: Target): Float32Array => rows(job.result)[target.channel] ?? new Float32Array(0);
  const measure = (target: Target, each: (value: number) => void): void => {
    const samples = samplesOf(target);
    const { centre } = target;
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i] ?? 0;
      if (Number.isNaN(sample)) continue;
      each(centre === undefined ? sample : Math.abs(sample - centre));
    }
  };
  if (pass.kind === 'extent') {
    const sums: number[] = [];
    const extents = pass.targets.map((target): readonly [number, number, number] => {
      let least = Infinity;
      let greatest = -Infinity;
      let count = 0;
      let sum = 0;
      measure(target, (value) => {
        if (value < least) least = value;
        if (value > greatest) greatest = value;
        sum += value;
        count++;
      });
      sums.push(sum);
      return [least, greatest, count];
    });
    return { report: {}, extents, sums };
  }
  if (pass.kind === 'histogram') {
    const counts = pass.targets.map((target) => {
      const out = new Uint32Array(BINS + 1);
      const { lo, hi } = target;
      const scale = hi > lo ? BINS / (hi - lo) : 0;
      measure(target, (value) => {
        if (value < lo) out[0] = (out[0] ?? 0) + 1;
        else if (value <= hi) {
          const bin = 1 + Math.min(BINS - 1, Math.floor((value - lo) * scale));
          out[bin] = (out[bin] ?? 0) + 1;
        }
      });
      return out;
    });
    return { report: {}, counts };
  }
  const values = pass.targets.map((target) => {
    const kept: number[] = [];
    measure(target, (value) => {
      if (value >= target.lo && value <= target.hi) kept.push(value);
    });
    return Float64Array.from(kept);
  });
  return { report: {}, values };
}

/** The reports of the bands of a pass as one. */
export function reportOf(done: readonly BandDone[]): Report {
  return done.reduce<Report>((report, band) => combined(report, band.report), {});
}
