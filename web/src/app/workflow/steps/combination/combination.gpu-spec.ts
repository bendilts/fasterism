// The combination kernel on the GPU (combination-gpu.ts) against the same drawing on the CPU (render.ts, and the
// kernel of ../sketch/kernels.ts that says which image is which).
import type { ValuedPicture } from '../live-values-picture';
import { gpuDevice } from '../sketch/gpu';
import { kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, randoms, statisticsClose, testImage } from '../sketch/gpu-testing';
import type { CombinationKey } from '../sketch/kernels';
import type { Combination } from './render';

const WIDTH = 601;
const HEIGHT = 403;
const random = randoms(5);
const one = (scale: number): ValuedPicture =>
  picture(WIDTH, HEIGHT, [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => scale * ((i % WIDTH) / WIDTH) * 0.5 + 0.4 * random())]);
const R = one(0.8);
const G = one(1);
const B = one(1.3);
const L = one(1.1);
const COLOUR = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [1.1, 0.9, 0.7], 3));
/** A colour image connected where one channel is wanted: its first channel is read. */
const THREE = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.6, 1, 1.4], 9));

const WEIGHTS = { r: 1.1, g: 0.9, b: 1.2, l: 0.95 } as const;
const WEIGHTED: Combination = { weights: WEIGHTS };
const EVEN: Combination = { weights: { r: 1, g: 1, b: 1, l: 1 } };

describe('the combination on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('combination') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  const cases: readonly [string, readonly CombinationKey[], readonly ValuedPicture[], Combination][] = [
    ['a channel combination: R, G and B', ['r', 'g', 'b'], [R, G, B], EVEN],
    ['a channel combination: R, G and B, weighted', ['r', 'g', 'b'], [R, G, B], WEIGHTED],
    ['an LRGB combination: R, G and B with L', ['r', 'g', 'b', 'l'], [R, G, B, L], EVEN],
    ['an LRGB combination: R, G and B with L, weighted', ['r', 'g', 'b', 'l'], [R, G, B, L], WEIGHTED],
    ['an LRGB combination: a colour image with L', ['rgb', 'l'], [COLOUR, L], EVEN],
    ['an LRGB combination: a colour image with L, weighted (the colour image is not)', ['rgb', 'l'], [COLOUR, L], WEIGHTED],
    ['a colour image alone', ['rgb'], [COLOUR], WEIGHTED],
    ['a channel combination with no image for B: black', ['r', 'g'], [R, G], WEIGHTED],
    ['an LRGB combination with an image for G only', ['g', 'l'], [G, L], EVEN],
    ['a colour image where one channel is wanted, for G and for L', ['r', 'g', 'b', 'l'], [R, THREE, B, THREE], WEIGHTED],
  ];
  for (const [name, keys, images, combination] of cases) {
    it(`gives the CPU's picture: ${name}`, async () => {
      const found = await compare({ kernel: 'combination', params: { keys, combination }, images, channels: 3 });
      expect(found.channels).toEqual([3, 3]);
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
      expect(found.mean, `mean ${found.mean} levels`).toBeLessThan(0.05);
    });
  }

  it("finds the CPU's median and MAD of a channel combination's result", async () => {
    const found = await compare({
      kernel: 'combination',
      params: { keys: ['r', 'g', 'b'], combination: WEIGHTED },
      images: [R, G, B],
      channels: 3,
      statistics: true,
    });
    expect(found.gpu.statistics, JSON.stringify(found)).toBeDefined();
    expect(
      statisticsClose(found.cpu.statistics, found.gpu.statistics, 1e-6),
      JSON.stringify([found.cpu.statistics, found.gpu.statistics]),
    ).toBe(true);
  });
});
