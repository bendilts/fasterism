import { statisticsOf } from '@fasterism/shared/picture/stretch';
import type { ChannelStatistics } from '@fasterism/shared/picture/values';
import { curvesSettingsOf } from '@fasterism/shared/tool/curves';
import { DEFAULT_GHS } from '@fasterism/shared/tool/ghs';
import { DEFAULT_MTF } from '@fasterism/shared/tool/mtf';
import { pmSettingsOf } from '@fasterism/shared/tool/sirilpm';
import { arcsinhSettingsOf } from '../arcsinh/arcsinh';
import { removeGreenSettingsOf } from '../rmgreen/rmgreen';
import { BandMemory, workBand, type BandDone, type Pass, type SketchJob } from './band';
import type { Kernel } from './kernel';
import { KERNELS, type KernelName } from './kernels';
import { driveHere, medianAndMad, ranked, sketchPlan, type Plan } from './plan';
import { bandsOf } from './pool';
import { reducedSize } from './reduce';

/** Noise-like samples from 0 to 1, the same every time. */
function noise(length: number, seed: number): Float32Array {
  let state = seed;
  return Float32Array.from({ length }, () => ((state = (state * 16807) % 2147483647) / 2147483647) ** 2);
}

/** A pass as the workers do it: split into `count` bands, each worked out by itself. */
function inBands(job: Omit<SketchJob, 'pass'>, count: number, whole: boolean): (pass: Pass) => readonly BandDone[] {
  const memory = new BandMemory();
  return (pass) => {
    const bands =
      whole && pass.kind === 'run'
        ? [[0, job.height] as const]
        : bandsOf(job.height, pass.kind === 'run' || pass.kind === 'reduce' ? job.factor : 1, count);
    return bands.map(([top, bottom]) => workBand({ ...job, pass }, top, bottom, memory));
  };
}

describe('the sketch engine', () => {
  it('splits the rows into bands of whole blocks of the factor', () => {
    expect(bandsOf(17, 3, 4)).toEqual([
      [0, 6],
      [6, 12],
      [12, 17],
    ]);
    expect(bandsOf(10, 1, 4)).toEqual([
      [0, 3],
      [3, 6],
      [6, 9],
      [9, 10],
    ]);
    expect(bandsOf(5, 2, 16)).toEqual([
      [0, 2],
      [2, 4],
      [4, 5],
    ]);
  });

  describe('finds the median and MAD of the result as statisticsOf does, without sorting it', () => {
    const WIDTH = 40;
    const cases: Record<string, Float32Array> = {
      'a few noisy samples': noise(WIDTH * 7, 3),
      'an odd count': noise(WIDTH * 7 - 1, 5).subarray(0, 39 * 7),
      'many, beyond what is collected and sorted at once': noise(WIDTH * 2000, 11),
      'most of them clipped to the same black': Float32Array.from(noise(WIDTH * 2000, 13), (value, i) => (i % 5 === 0 ? value : 0)),
      'a linear sky: all of them near black': Float32Array.from(noise(WIDTH * 2000, 17), (value) => 0.001 + value * 0.0005),
    };
    for (const [name, samples] of Object.entries(cases)) {
      it(name, () => {
        const width = samples.length % WIDTH === 0 ? WIDTH : 39;
        const height = samples.length / width;
        const job: Omit<SketchJob, 'pass'> = {
          kernel: 'histogram',
          params: DEFAULT_MTF,
          source: 1,
          images: [[samples]],
          statistics: [[]],
          mask: undefined,
          inverted: false,
          result: [samples],
          shown: [samples],
          width,
          height,
          factor: 1,
        };
        const [found] = driveHere(medianAndMad(1), inBands(job, 4, false));
        const exact = statisticsOf(samples);
        expect(found?.median).toBeCloseTo(exact.median, 7);
        expect(found?.mad).toBeCloseTo(exact.mad, 7);
      });
    }

    it('leaves out samples that are no number, as the engine does', () => {
      const samples = Float32Array.from(noise(400, 7), (value, i) => (i % 3 === 0 ? NaN : value));
      const job: Omit<SketchJob, 'pass'> = {
        kernel: 'histogram',
        params: DEFAULT_MTF,
        source: 1,
        images: [[samples]],
        statistics: [[]],
        mask: undefined,
        inverted: false,
        result: [samples],
        shown: [samples],
        width: 20,
        height: 20,
        factor: 1,
      };
      const [found] = driveHere(medianAndMad(1), inBands(job, 3, false));
      const exact = statisticsOf(samples.filter((value) => !Number.isNaN(value)));
      expect(found?.median).toBeCloseTo(exact.median, 7);
      expect(found?.mad).toBeCloseTo(exact.mad, 7);
    });

    it('picks the sample of a rank out of those collected as sorting them would', () => {
      const cases: Record<string, Float64Array> = {
        noise: Float64Array.from(noise(5001, 19)),
        'mostly the same value': Float64Array.from(noise(5000, 23), (value, i) => (i % 7 === 0 ? value : 0.25)),
        'already in order': Float64Array.from({ length: 1000 }, (_, i) => i),
        'in the opposite order': Float64Array.from({ length: 1000 }, (_, i) => -i),
        one: Float64Array.of(3),
      };
      for (const [name, values] of Object.entries(cases)) {
        const inOrder = values.slice().sort();
        for (const rank of new Set([0, 1, Math.floor(values.length / 2) - 1, Math.floor(values.length / 2), values.length - 1])) {
          if (rank < 0 || rank >= values.length) continue;
          expect(ranked(values.slice(), rank), `${name}, rank ${rank}`).toBe(inOrder[rank]);
        }
        // one after another of the same samples, rearranged by the one before: the two in the middle of an even count
        const shared = values.slice();
        expect(ranked(shared, 0), name).toBe(inOrder[0]);
        expect(ranked(shared, values.length - 1), name).toBe(inOrder[values.length - 1]);
      }
      expect(ranked(Float64Array.of(1, 2), 2)).toBeUndefined();
      expect(ranked(Float64Array.of(1, 2), -1)).toBeUndefined();
      expect(ranked(new Float64Array(0), 0)).toBeUndefined();
    });
  });

  describe('gives in bands what one band of the whole image gives, for every kernel', () => {
    const WIDTH = 23;
    const HEIGHT = 17;
    const PIXELS = WIDTH * HEIGHT;
    const colour = (seed: number): Float32Array[] => [0, 1, 2].map((c) => noise(PIXELS, seed + c));
    const statisticsOfImage = (channels: readonly Float32Array[]): ChannelStatistics[] => channels.map(statisticsOf);
    const mask = [Float32Array.from({ length: PIXELS }, (_, i) => (i % 5) / 4)];

    const cases: { name: string; kernel: KernelName; params: unknown; images: Float32Array[][]; masked: boolean; channels: number }[] = [
      {
        name: 'GHS',
        kernel: 'ghs',
        params: { ...DEFAULT_GHS, strength: 3, symmetryPoint: 0.2 },
        images: [colour(1)],
        masked: true,
        channels: 3,
      },
      {
        name: 'GHS, Colour mode rescaled globally (a first pass)',
        kernel: 'ghs',
        params: { ...DEFAULT_GHS, strength: 5, symmetryPoint: 0.05, colourModel: 'even', clipMode: 'globalrescale' },
        images: [colour(4)],
        masked: false,
        channels: 3,
      },
      {
        name: 'Arcsinh stretch',
        kernel: 'arcsinh',
        params: { ...arcsinhSettingsOf({}), stretch: 30, blackPoint: 0.01 },
        images: [colour(7)],
        masked: true,
        channels: 3,
      },
      {
        name: 'Histogram transformation',
        kernel: 'histogram',
        params: { ...DEFAULT_MTF, mid: 0.2 },
        images: [colour(10)],
        masked: false,
        channels: 3,
      },
      {
        name: 'Remove green',
        kernel: 'rmgreen',
        params: removeGreenSettingsOf({ preserveLightness: true }),
        images: [colour(13)],
        masked: true,
        channels: 3,
      },
      {
        name: 'Pixel math',
        kernel: 'pixelMath',
        params: {
          settings: pmSettingsOf({ expression: 'I1 * 0.5 + I2 * 0.5' }),
          names: ['I1', 'I2'],
          counts: { I1: 3, I2: 1 },
          statistics: {},
        },
        images: [colour(16), [noise(PIXELS, 19)]],
        masked: false,
        channels: 3,
      },
      {
        name: 'Curves',
        kernel: 'curves',
        params: curvesSettingsOf({
          points: [
            { x: 0, y: 0 },
            { x: 0.3, y: 0.5 },
            { x: 1, y: 1 },
          ],
        }),
        images: [colour(28)],
        masked: true,
        channels: 3,
      },
      {
        name: 'Curves of straight lines, on red and blue',
        kernel: 'curves',
        params: curvesSettingsOf({
          points: [
            { x: 0.05, y: 0.1 },
            { x: 0.4, y: 0.5 },
            { x: 0.9, y: 0.95 },
          ],
          interpolation: 'linear',
          green: false,
        }),
        images: [colour(31)],
        masked: false,
        channels: 3,
      },
      {
        name: 'Saturation',
        kernel: 'saturation',
        params: { amount: 0.8, threshold: 0.2, range: 2 },
        images: [colour(40)],
        masked: true,
        channels: 3,
      },
      {
        name: 'LRGB combination',
        kernel: 'combination',
        params: { keys: ['rgb', 'l'], combination: { weights: { r: 1, g: 0.8, b: 1.2, l: 0.9 } } },
        images: [colour(34), [noise(PIXELS, 37)]],
        masked: false,
        channels: 3,
      },
    ];

    for (const { name, kernel, params, images, masked, channels } of cases) {
      for (const factor of [1, 3]) {
        it(`${name}, averaged down by ${factor}`, () => {
          const own = KERNELS[kernel] as Kernel<unknown>;
          const run = (count: number): { readonly result: Float32Array[]; readonly shown: Float32Array[]; readonly report: unknown } => {
            const result = Array.from({ length: channels }, () => new Float32Array(PIXELS));
            const { width, height } = reducedSize(WIDTH, HEIGHT, factor);
            const shown = factor === 1 ? result : Array.from({ length: channels }, () => new Float32Array(width * height));
            const job: Omit<SketchJob, 'pass'> = {
              kernel,
              params,
              source: count,
              images,
              statistics: images.map(statisticsOfImage),
              mask: masked ? mask : undefined,
              inverted: false,
              result,
              shown,
              width: WIDTH,
              height: HEIGHT,
              factor,
            };
            const plan: Plan<unknown> = sketchPlan(own, params, channels, true);
            return { result, shown, report: driveHere(plan, inBands(job, count, own.whole === true)) };
          };
          const once = run(1);
          const banded = run(4);
          expect(banded.report).toEqual(once.report);
          banded.result.forEach((channel, c) => expect([...channel]).toEqual([...(once.result[c] ?? [])]));
          banded.shown.forEach((channel, c) => expect([...channel]).toEqual([...(once.shown[c] ?? [])]));
        });
      }
    }
  });
});
