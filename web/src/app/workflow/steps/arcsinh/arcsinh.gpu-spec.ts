// The arcsinh stretch kernel on the GPU (arcsinh-gpu.ts) against the same drawing on the CPU (arcsinh.ts).
import type { ValuedPicture } from '../live-values-picture';
import { gpuDevice } from '../sketch/gpu';
import { kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, randoms, testImage } from '../sketch/gpu-testing';
import type { ArcsinhSettings } from './arcsinh';

const WIDTH = 601;
const HEIGHT = 403;
const COLOUR = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.9, 1, 1.1]));
const random = randoms(11);
const GREY = picture(WIDTH, HEIGHT, [Float32Array.from({ length: WIDTH * HEIGHT }, () => 0.8 * random())]);
/** A mask dark at the top and white at the bottom. */
const MASK = [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => Math.floor(i / WIDTH) / HEIGHT)];

const SETTINGS: ArcsinhSettings = { stretch: 50, blackPoint: 0.002, human: false };

describe('the arcsinh stretch on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('arcsinh') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  const cases: readonly [string, Partial<ArcsinhSettings>, ValuedPicture, Float32Array[] | undefined, boolean][] = [
    ['a stretch', {}, COLOUR, undefined, false],
    ['the channels weighed as the eye does', { human: true, stretch: 400 }, COLOUR, undefined, false],
    ['a black point and a gentle stretch', { blackPoint: 0.15, stretch: 3 }, COLOUR, undefined, false],
    ['a stretch of 1', { stretch: 1 }, COLOUR, undefined, false],
    ['the hardest stretch', { stretch: 1000, blackPoint: 0 }, COLOUR, undefined, false],
    ['through a mask', {}, COLOUR, MASK, false],
    ['through an inverted mask', {}, COLOUR, MASK, true],
    ['on a greyscale image', { stretch: 200 }, GREY, undefined, false],
    ['on a greyscale image, with a black point', { stretch: 20, blackPoint: 0.2 }, GREY, undefined, false],
  ];
  for (const [name, own, image, mask, inverted] of cases) {
    it(`gives the CPU's picture and report: ${name}`, async () => {
      const settings = { ...SETTINGS, ...own };
      const found = await compare({ kernel: 'arcsinh', params: settings, images: [image], mask, inverted });
      expect(found.channels[1]).toBe(found.channels[0]);
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
      expect(found.mean, `mean ${found.mean} levels`).toBeLessThan(0.05);
      // a pixel whose brightest channel is within rounding of the level that counts as cut off may be counted on
      // one side and not the other
      const pixels = image.values.width * image.values.height;
      const cpu = found.cpu.report['clippedWhite'] ?? 0;
      const gpu = found.gpu.report['clippedWhite'] ?? 0;
      expect(Math.abs(gpu - cpu), JSON.stringify([found.cpu.report, found.gpu.report])).toBeLessThanOrEqual(2 + 2e-5 * pixels);
    });
  }
});
