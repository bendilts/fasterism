// The histogram transformation kernel on the GPU (histogram-gpu.ts) against the same drawing on the CPU (render.ts).
import { DEFAULT_MTF, type MtfSettings } from '@fasterism/shared/tool/mtf';
import { gpuDevice } from '../sketch/gpu';
import { kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, randoms, statisticsClose, testImage } from '../sketch/gpu-testing';

const WIDTH = 601;
const HEIGHT = 403;
const COLOUR = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.9, 1, 1.1]));
const random = randoms(11);
const GREY = picture(WIDTH, HEIGHT, [Float32Array.from({ length: WIDTH * HEIGHT }, () => random())]);
/** A mask dark at the top and white at the bottom. */
const MASK = [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => Math.floor(i / WIDTH) / HEIGHT)];

const STRETCH: MtfSettings = { low: 0.02, mid: 0.08, high: 0.95, channels: 'all' };

describe('the histogram transformation on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('histogram') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  const cases: readonly [string, MtfSettings, typeof COLOUR, Float32Array[] | undefined, boolean][] = [
    ['all channels', STRETCH, COLOUR, undefined, false],
    ['green and blue', { ...STRETCH, channels: 'GB' }, COLOUR, undefined, false],
    ['red alone, midtones only', { ...DEFAULT_MTF, mid: 0.3, channels: 'R' }, COLOUR, undefined, false],
    ['both clipping points at one place', { ...DEFAULT_MTF, low: 0.4, high: 0.4 }, COLOUR, undefined, false],
    ['nothing to do', DEFAULT_MTF, COLOUR, undefined, false],
    ['through a mask', STRETCH, COLOUR, MASK, false],
    ['through an inverted mask', STRETCH, COLOUR, MASK, true],
    ['on a greyscale image', STRETCH, GREY, undefined, false],
    ['on a greyscale image, red not among the channels', { ...STRETCH, channels: 'GB' }, GREY, undefined, false],
  ];
  for (const [name, table, image, mask, inverted] of cases) {
    it(`gives the CPU's picture: ${name}`, async () => {
      const found = await compare({ kernel: 'histogram', params: table, images: [image], mask, inverted });
      expect(found.channels[1]).toBe(found.channels[0]);
      // 32-bit floats against 64-bit
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
      expect(found.mean, `mean ${found.mean} levels`).toBeLessThan(0.05);
      expect(found.gpu.report).toEqual(found.cpu.report);
    });
  }

  it("finds the CPU's median and MAD of the result", async () => {
    const found = await compare({ kernel: 'histogram', params: STRETCH, images: [COLOUR], statistics: true });
    expect(found.gpu.statistics, JSON.stringify(found)).toBeDefined();
    expect(
      statisticsClose(found.cpu.statistics, found.gpu.statistics, 1e-6),
      JSON.stringify([found.cpu.statistics, found.gpu.statistics]),
    ).toBe(true);
  });
});
