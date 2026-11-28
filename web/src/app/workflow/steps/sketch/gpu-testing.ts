// What the GPU specs (*.gpu-spec.ts, run in a real Chrome by `npm run test:gpu`) compare a kernel's GPU version
// with: the same drawing worked out by the CPU's kernel (kernels.ts) on this thread.
import type { ChannelStatistics } from '@fasterism/shared/picture/values';
import type { ValuedPicture } from '../live-values-picture';
import { tallyNames } from './band';
import { GpuSketcher } from './gpu-sketcher';
import type { Report } from './kernel';
import type { KernelName } from './kernels';
import type { Planned } from './plan';
import { reducedSize, reductionFactor } from './reduce';
import { Sketcher, type SketchRequest } from './sketcher';

/** The same numbers every run. */
export function randoms(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
}

/** The statistics of a channel as the engine gives them (the median and MAD by sorting: test images are small). */
function statisticsOf(channel: Float32Array): ChannelStatistics {
  const sorted = Float64Array.from(channel).sort();
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const deviations = Float64Array.from(sorted, (v) => Math.abs(v - median)).sort();
  let sum = 0;
  for (const v of sorted) sum += v;
  return {
    median,
    mad: deviations[Math.floor(deviations.length / 2)] ?? 0,
    minimum: sorted[0] ?? 0,
    maximum: sorted[sorted.length - 1] ?? 0,
    mean: sum / sorted.length,
  };
}

/** An image as a live picture has it, its statistics worked out (by sorting: `measured: false` for a large one, which gets rough ones). */
export function picture(width: number, height: number, channels: readonly Float32Array[], measured = true): ValuedPicture {
  const rough: ChannelStatistics = { median: 0.25, mad: 0.1, minimum: 0, maximum: 1, mean: 0.3 };
  return {
    values: { width, height, channels },
    statistics: { channels: channels.map((channel) => (measured ? statisticsOf(channel) : rough)), stretch: null },
  };
}

/** A test image: a gradient across, noise, values a little over white; `scale` for each channel. */
export function testImage(width: number, height: number, scales: readonly number[], seed = 7): Float32Array[] {
  const random = randoms(seed);
  return scales.map((k) =>
    Float32Array.from({ length: width * height }, (_, i) => Math.min(1.05, k * ((i % width) / width) * 0.6 + 0.3 * random())),
  );
}

export interface Compared {
  /** The largest and the mean difference between the two pictures, in levels of 8 bits. */
  readonly worst: number;
  readonly mean: number;
  readonly cpu: Planned;
  readonly gpu: Planned;
  readonly channels: readonly [number, number];
}

/**
 * A drawing's report without what the engine itself counts of the result (band.ts `tallied`: the samples of each
 * channel at 0 and blown), and those counts by themselves. The kernel's own counts are the same on the GPU and
 * the CPU; of the engine's, a sample that 32-bit arithmetic puts just on the other side of a level than 64-bit
 * does is counted on the other side.
 */
function withoutTallies(report: Report, channels: number): { readonly own: Report; readonly tallies: number[] } {
  const names = Array.from({ length: channels }, (_, c) => tallyNames(c)).flatMap(({ zero, blown }) => [zero, blown]);
  return {
    own: Object.fromEntries(Object.entries(report).filter(([name]) => !names.includes(name))),
    tallies: names.map((name) => report[name] ?? Number.NaN),
  };
}

/**
 * One drawing on the CPU and on the GPU, into a picture of the size the app makes for these images. The reports
 * given back are the kernels' own; what the engine counts of the result (its samples at 0 and blown) is held
 * to the CPU's here, for every drawing compared: within a ten-thousandth of the image's pixels, and two.
 */
export async function compare<K extends KernelName>(request: SketchRequest<K>): Promise<Compared> {
  const [first] = request.images;
  if (!first) throw new Error('a sketch needs an image');
  const { width, height } = first.values;
  const size = reducedSize(width, height, reductionFactor(width, height));
  const target = new ImageData(size.width, size.height);
  const cpu = await new Sketcher({ gpu: false }).draw(request, target);
  const gpu = await new GpuSketcher().draw(request, target);
  let worst = 0;
  let sum = 0;
  let count = 0;
  cpu.shown.forEach((plane, c) =>
    plane.forEach((value, i) => {
      const d = Math.abs(value - (gpu.shown[c]?.[i] ?? Number.NaN)) * 255;
      worst = Math.max(worst, Number.isNaN(d) ? (Number.isNaN(value) ? 0 : Infinity) : d);
      if (!Number.isNaN(d)) sum += d;
      count++;
    }),
  );
  // where the result is at 0 and blown (band.ts `markInto`): the same places, but for a sample on the edge of a level
  const cpuMarks = cpu.marks ?? [];
  if (cpuMarks.length !== 2 || gpu.marks.length !== 2) throw new Error('a drawing gave no marks of where its result is at 0 and blown');
  cpuMarks.forEach((plane, m) => {
    let off = 0;
    plane.forEach((share, i) => {
      if (Math.abs(share - (gpu.marks[m]?.[i] ?? Number.NaN)) > 1e-6) off++;
    });
    // (samples within the CPU's table's 1e-5 of a level fall on either side of it: in the counts, below, those of
    // the two sides cancel, and here they do not, so twice as many are let pass)
    if (off > 2 + (width * height) / 5000)
      throw new Error(`the GPU's marks differ from the CPU's at ${off} pixels of the picture (plane ${m})`);
  });
  const counted = { cpu: withoutTallies(cpu.report, cpu.shown.length), gpu: withoutTallies(gpu.report, gpu.shown.length) };
  const allowed = 2 + (width * height) / 10000;
  counted.cpu.tallies.forEach((tally, index) => {
    const other = counted.gpu.tallies[index] ?? Number.NaN;
    if (!(Math.abs(tally - other) <= allowed))
      throw new Error(`the GPU counted ${other} samples at 0 or blown where the CPU counted ${tally} (tally ${index})`);
  });
  return {
    worst,
    mean: sum / count,
    cpu: { report: counted.cpu.own, statistics: cpu.statistics },
    gpu: { report: counted.gpu.own, statistics: gpu.statistics },
    channels: [cpu.shown.length, gpu.shown.length],
  };
}

/** Each median and MAD of `a` within `tolerance` of `b`'s (or both undefined). */
export function statisticsClose(a: Planned['statistics'], b: Planned['statistics'], tolerance: number): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.length === b.length &&
    a.every((one, index) => {
      const other = b[index];
      return other !== undefined && Math.abs(one.median - other.median) <= tolerance && Math.abs(one.mad - other.mad) <= tolerance;
    })
  );
}
