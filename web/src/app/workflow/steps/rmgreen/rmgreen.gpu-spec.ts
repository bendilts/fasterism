// The Remove green noise kernel on the GPU (rmgreen-gpu.ts) against the same drawing on the CPU (rmgreen.ts).
import { gpuDevice } from '../sketch/gpu';
import { kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, randoms, testImage } from '../sketch/gpu-testing';
import { PROTECTION_TYPES, type RemoveGreenSettings } from './rmgreen';

const WIDTH = 601;
const HEIGHT = 403;
const COLOUR = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.9, 1.2, 0.8]));
const random = randoms(11);
const GREY = picture(WIDTH, HEIGHT, [Float32Array.from({ length: WIDTH * HEIGHT }, () => random())]);
/** A mask dark at the top and white at the bottom. */
const MASK = [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => Math.floor(i / WIDTH) / HEIGHT)];

const SETTINGS: RemoveGreenSettings = { type: 'averageNeutral', amount: 0.7, preserveLightness: true };

describe('Remove green noise on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('rmgreen') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  const cases: [string, RemoveGreenSettings, typeof COLOUR, Float32Array[] | undefined, boolean][] = [
    ...PROTECTION_TYPES.flatMap((type): [string, RemoveGreenSettings, typeof COLOUR, undefined, false][] => [
      [`${type}, the lightness kept`, { ...SETTINGS, type }, COLOUR, undefined, false],
      [`${type}, the lightness not kept`, { ...SETTINGS, type, preserveLightness: false }, COLOUR, undefined, false],
    ]),
    ...PROTECTION_TYPES.map((type): [string, RemoveGreenSettings, typeof COLOUR, undefined, false] => [
      `${type}, removed in full`,
      { ...SETTINGS, type, amount: 1 },
      COLOUR,
      undefined,
      false,
    ]),
    ['no amount at all', { ...SETTINGS, amount: 0 }, COLOUR, undefined, false],
    ['a neutral type at part of its amount', { ...SETTINGS, type: 'maximumNeutral', amount: 0.3 }, COLOUR, undefined, false],
    ['a mask type with no amount', { ...SETTINGS, type: 'additiveMask', amount: 0 }, COLOUR, undefined, false],
    ['a neutral type at part of its amount, through an inverted mask', { ...SETTINGS, amount: 0.4 }, COLOUR, MASK, true],
    ['through a mask', SETTINGS, COLOUR, MASK, false],
    ['through an inverted mask', SETTINGS, COLOUR, MASK, true],
    ['on a greyscale image', SETTINGS, GREY, undefined, false],
  ];
  for (const [name, settings, image, mask, inverted] of cases) {
    it(`gives the CPU's picture: ${name}`, async () => {
      const found = await compare({ kernel: 'rmgreen', params: settings, images: [image], mask, inverted });
      expect(found.channels[1]).toBe(found.channels[0]);
      // 32-bit floats against 64-bit
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
      expect(found.mean, `mean ${found.mean} levels`).toBeLessThan(0.05);
      expect(found.gpu.report).toEqual(found.cpu.report);
    });
  }
});
