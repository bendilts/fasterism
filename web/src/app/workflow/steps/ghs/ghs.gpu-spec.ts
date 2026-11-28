// The generalised hyperbolic stretch kernel on the GPU (ghs-gpu.ts) against the same drawing on the CPU
// (ghs-render.ts, its curve tabulated as the CPU's kernel has it).
import { DEFAULT_GHS, type GhsSettings } from '@fasterism/shared/tool/ghs';
import type { ValuedPicture } from '../live-values-picture';
import { gpuDevice } from '../sketch/gpu';
import { kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, randoms, statisticsClose, testImage } from '../sketch/gpu-testing';

const WIDTH = 601;
const HEIGHT = 403;
const CHANNELS = testImage(WIDTH, HEIGHT, [0.9, 1, 1.1]);
const COLOUR = picture(WIDTH, HEIGHT, CHANNELS);
/** The same, a hundredth as bright: linear data, its sky a few thousandths. */
const DARK = picture(
  WIDTH,
  HEIGHT,
  CHANNELS.map((channel) => channel.map((v) => v * 0.01)),
);
const random = randoms(11);
const GREY = picture(WIDTH, HEIGHT, [Float32Array.from({ length: WIDTH * HEIGHT }, () => random())]);
/** A mask dark at the top and white at the bottom. */
const MASK = [Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => Math.floor(i / WIDTH) / HEIGHT)];

const CURVE: GhsSettings = {
  ...DEFAULT_GHS,
  strength: 4,
  intensity: 2,
  symmetryPoint: 0.2,
  shadowsLinearTo: 0.05,
  highlightsLinearFrom: 0.8,
};
const LUMINANCE: GhsSettings = { ...CURVE, colourModel: 'even', symmetryPoint: 0.05, shadowsLinearTo: 0, strength: 3 };

describe('the generalised hyperbolic stretch on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('ghs') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  const cases: readonly [string, Partial<GhsSettings>, ValuedPicture, Float32Array[] | undefined, boolean][] = [
    ['ght, b > 1', { intensity: 6 }, COLOUR, undefined, false],
    ['ght, b = 1', { intensity: 1 }, COLOUR, undefined, false],
    ['ght, 0 < b < 1', { intensity: 0.4 }, COLOUR, undefined, false],
    ['ght, b = 0', { intensity: 0 }, COLOUR, undefined, false],
    ['modasinh', { stretch: 'modasinh' }, COLOUR, undefined, false],
    ['linstretch', { stretch: 'linstretch', blackPoint: 0.1 }, COLOUR, undefined, false],
    ['no stretch', { strength: 0 }, COLOUR, undefined, false],
    ['inverse, b > 1', { intensity: 6, inverse: true }, COLOUR, undefined, false],
    ['inverse, b = 1', { intensity: 1, inverse: true }, COLOUR, undefined, false],
    ['inverse, b = 0', { intensity: 0, inverse: true }, COLOUR, undefined, false],
    ['inverse modasinh', { stretch: 'modasinh', inverse: true }, COLOUR, undefined, false],
    // the curve the CPU's table falls back on the exact function for: a strong stretch about a symmetry point near black
    [
      'a steep curve about a symmetry point near black',
      { strength: 14, intensity: 8, symmetryPoint: 0.004, shadowsLinearTo: 0, highlightsLinearFrom: 1 },
      DARK,
      undefined,
      false,
    ],
    [
      'a steep curve, b = 0',
      { strength: 9, intensity: 0, symmetryPoint: 0.003, shadowsLinearTo: 0.001, highlightsLinearFrom: 0.5 },
      DARK,
      undefined,
      false,
    ],
    ['a slight stretch', { strength: 0.01, intensity: 0 }, COLOUR, undefined, false],
    ['red', { channels: 'R' }, COLOUR, undefined, false],
    ['green', { channels: 'G' }, COLOUR, undefined, false],
    ['red and blue', { channels: 'RB' }, COLOUR, undefined, false],
    ['saturation', { colourModel: 'sat', symmetryPoint: 0.1, shadowsLinearTo: 0 }, COLOUR, undefined, false],
    ['luminance, clip', { ...LUMINANCE, clipMode: 'clip' }, COLOUR, undefined, false],
    ['luminance, rescale', { ...LUMINANCE, clipMode: 'rescale' }, COLOUR, undefined, false],
    ['luminance, RGB blend', { ...LUMINANCE, clipMode: 'rgbblend' }, COLOUR, undefined, false],
    ['luminance, rescale globally', { ...LUMINANCE, clipMode: 'globalrescale' }, COLOUR, undefined, false],
    ['the eye’s luminance, rescale globally', { ...LUMINANCE, clipMode: 'globalrescale', colourModel: 'human' }, COLOUR, undefined, false],
    ['the eye’s luminance, RGB blend', { ...LUMINANCE, colourModel: 'human' }, COLOUR, undefined, false],
    ['the luminance of green and blue, RGB blend', { ...LUMINANCE, channels: 'GB' }, COLOUR, undefined, false],
    ['the luminance of red and blue, rescale', { ...LUMINANCE, channels: 'RB', clipMode: 'rescale' }, COLOUR, undefined, false],
    [
      'the luminance of red and green, rescale globally',
      { ...LUMINANCE, channels: 'RG', clipMode: 'globalrescale' },
      COLOUR,
      undefined,
      false,
    ],
    ['saturation, inverse', { colourModel: 'sat', symmetryPoint: 0.1, shadowsLinearTo: 0, inverse: true }, COLOUR, undefined, false],
    ['linstretch of the saturation', { stretch: 'linstretch', blackPoint: 0.1, colourModel: 'sat' }, COLOUR, undefined, false],
    ['through a mask', { ...LUMINANCE, clipMode: 'globalrescale' }, COLOUR, MASK, false],
    ['through an inverted mask', { colourModel: 'sat' }, COLOUR, MASK, true],
    ['on a greyscale image', {}, GREY, undefined, false],
    [
      'on a greyscale image, with a luminance of two channels',
      { ...LUMINANCE, clipMode: 'globalrescale', channels: 'RB' },
      GREY,
      undefined,
      false,
    ],
  ];
  for (const [name, own, image, mask, inverted] of cases) {
    it(`gives the CPU's picture and report: ${name}`, async () => {
      const found = await compare({ kernel: 'ghs', params: { ...CURVE, ...own }, images: [image], mask, inverted });
      expect(found.channels[1]).toBe(found.channels[0]);
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
      expect(found.mean, `mean ${found.mean} levels`).toBeLessThan(0.05);
      const cpu = found.cpu.report;
      const gpu = found.gpu.report;
      expect(gpu['overWhite'], JSON.stringify([cpu, gpu])).toBe(cpu['overWhite']);
      const largest = cpu['largest'] ?? 0;
      expect(Math.abs((gpu['largest'] ?? 0) - largest), JSON.stringify([cpu, gpu])).toBeLessThanOrEqual(1e-5 * largest);
    });
  }

  it("finds the CPU's median and MAD of the result of a linear stretch", async () => {
    const found = await compare({
      kernel: 'ghs',
      params: { ...CURVE, stretch: 'linstretch', blackPoint: 0.001 },
      images: [DARK],
      mask: MASK,
      statistics: true,
    });
    expect(found.gpu.statistics, JSON.stringify(found)).toBeDefined();
    expect(
      statisticsClose(found.cpu.statistics, found.gpu.statistics, 1e-6),
      JSON.stringify([found.cpu.statistics, found.gpu.statistics]),
    ).toBe(true);
  });
});
