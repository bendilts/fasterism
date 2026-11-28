// The Saturation kernel on the GPU (satu-gpu.ts) against the same drawing on the CPU (satu.ts).
import { gpuDevice } from '../sketch/gpu';
import { kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, randoms, testImage } from '../sketch/gpu-testing';
import { HUE_RANGES, type SaturationDrawing } from './satu';

const WIDTH = 601;
const HEIGHT = 403;
const COLOUR = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.9, 1.2, 0.8]));
const random = randoms(11);
const GREY = picture(WIDTH, HEIGHT, [Float32Array.from({ length: WIDTH * HEIGHT }, () => random())]);
/** A mask dark at the top and white at the bottom. */
const MASK = [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => Math.floor(i / WIDTH) / HEIGHT)];

const DRAWING: SaturationDrawing = { amount: 0.6, threshold: 0.3, range: 6 };

describe('Saturation on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('saturation') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  const cases: [string, SaturationDrawing, typeof COLOUR, Float32Array[] | undefined, boolean][] = [
    ...HUE_RANGES.map((range, index): [string, SaturationDrawing, typeof COLOUR, undefined, false] => [
      `the hues ${range.value}`,
      { ...DRAWING, range: index },
      COLOUR,
      undefined,
      false,
    ]),
    ['every pixel', { ...DRAWING, threshold: 0 }, COLOUR, undefined, false],
    ['colour taken away', { ...DRAWING, amount: -0.7 }, COLOUR, undefined, false],
    ['to grey', { ...DRAWING, amount: -1 }, COLOUR, undefined, false],
    ['far more', { ...DRAWING, amount: 4 }, COLOUR, undefined, false],
    ['through a mask', DRAWING, COLOUR, MASK, false],
    ['through an inverted mask', DRAWING, COLOUR, MASK, true],
    ['on a greyscale image', DRAWING, GREY, undefined, false],
  ];
  for (const [name, drawing, image, mask, inverted] of cases) {
    it(`gives the CPU's picture: ${name}`, async () => {
      const found = await compare({ kernel: 'saturation', params: drawing, images: [image], mask, inverted });
      expect(found.channels[1]).toBe(found.channels[0]);
      // 32-bit floats on both, but a GPU's own rounding
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
      expect(found.mean, `mean ${found.mean} levels`).toBeLessThan(0.05);
      expect(found.gpu.report).toEqual(found.cpu.report);
    });
  }
});
