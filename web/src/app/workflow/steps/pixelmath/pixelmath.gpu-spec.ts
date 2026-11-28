// The Pixel math kernel on the GPU (pixelmath-gpu.ts) against what Siril 1.4.4 gave (pixelmath.siril.ts), and
// against the same drawing worked out by the CPU's kernel on larger images.
import { pmSettingsOf } from '@fasterism/shared/tool/sirilpm';
import type { PmDrawing } from '@fasterism/shared/tool/sirilpm-evaluate';
import { gpuDevice } from '../sketch/gpu';
import { GpuSketcher, kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, randoms, testImage } from '../sketch/gpu-testing';
import { pixelMathTranslation, PIXELMATH_KERNEL } from './pixelmath-gpu';
import { drawingOf } from './pixelmath-testing';
import { HEIGHT, RUNS, WIDTH } from './pixelmath.siril';

const W = 601;
const H = 403;
const COLOUR = picture(W, H, testImage(W, H, [0.9, 1.2, 0.8]));
const random = randoms(5);
const GREY = picture(W, H, [Float32Array.from({ length: W * H }, () => random() * 0.6)]);
const MASK = [Float32Array.from({ length: W * H }, (_, i) => Math.floor(i / W) / H)];

const drawing = (params: Record<string, unknown>, names: readonly string[], counts: Readonly<Record<string, number>>): PmDrawing => ({
  settings: pmSettingsOf(params),
  names,
  counts,
  statistics: {},
});

describe('Pixel math on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const formula = drawing({ expression: 'iif(I1 > 0.5, sqrt(I1), I1^2) + max(I1, 0.1) % 0.3' }, ['I1'], { I1: 3 });
    const code = kernelShader('pixelMath', pixelMathTranslation(formula, [COLOUR]).wgsl);
    const info = await gpu.createShaderModule({ code }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  for (const run of RUNS) {
    it(`gives what Siril gave, in 32-bit floats: ${run.name}`, async () => {
      const { images, drawing: own, channels } = drawingOf(run);
      if (!PIXELMATH_KERNEL.supports?.(own, images)) {
        // (what the GPU does not do, the workers do: fac, ncr and npr of the pixels)
        expect(run.params['expression']).toMatch(/fac|ncr|npr/);
        return;
      }
      const drawn = await new GpuSketcher().draw({ kernel: 'pixelMath', params: own, images, channels }, { width: WIDTH, height: HEIGHT });
      expect(drawn.shown.length).toBe(run.siril.length);
      run.siril.forEach((channel, c) =>
        channel.forEach((value, i) => {
          const got = drawn.shown[c]?.[i] ?? Number.NaN;
          expect(Math.abs(got - value), `${run.name}, channel ${c}, sample ${i}: ${got} for ${value}`).toBeLessThanOrEqual(
            1e-5 * Math.max(1, Math.abs(value)),
          );
        }),
      );
    });
  }

  const cases: [string, PmDrawing, readonly (typeof COLOUR)[], Float32Array[] | undefined][] = [
    [
      'an expression of one colour image',
      drawing({ expression: 'mtf(0.2, I1) * 0.8 + ~I1 * 0.1' }, ['I1'], { I1: 3 }),
      [COLOUR],
      undefined,
    ],
    [
      'a colour image and a grey one',
      drawing({ expression: 'max(I1, I2) - 0.5*I2' }, ['I1', 'I2'], { I1: 3, I2: 1 }),
      [COLOUR, GREY],
      undefined,
    ],
    [
      'an expression for each channel, with parameters',
      drawing(
        {
          singleExpression: false,
          expressionRed: 'k*I2',
          expressionGreen: '0.7*I1 + 0.3*I2',
          expressionBlue: 'iif(I1 > t, 1, I1)',
          parameters: 'k=0.9, t=0.4',
        },
        ['I1', 'I2'],
        { I1: 3, I2: 1 },
      ),
      [COLOUR, GREY],
      undefined,
    ],
    [
      'rescaled over all channels',
      drawing({ expression: 'I1*3 - 1', rescale: true, rescaleLow: 0.1, rescaleHigh: 0.9 }, ['I1'], { I1: 3 }),
      [COLOUR],
      undefined,
    ],
    ['above 2, so divided by 65535', drawing({ expression: 'I1*4' }, ['I1'], { I1: 1 }), [GREY], undefined],
    ['what is no number, as 0', drawing({ expression: 'sqrt(I1 - 0.3)' }, ['I1'], { I1: 1 }), [GREY], undefined],
    ['through a mask', drawing({ expression: '~I1' }, ['I1'], { I1: 3 }), [COLOUR], MASK],
    [
      'a blend, cut off',
      { ...drawing({ expression: '(2*I1 + 1*I2)/1.5' }, ['I1', 'I2'], { I1: 3, I2: 1 }), clip: true },
      [COLOUR, GREY],
      undefined,
    ],
  ];
  for (const [name, own, images, mask] of cases) {
    it(`gives the CPU's picture: ${name}`, async () => {
      const found = await compare({ kernel: 'pixelMath', params: own, images, mask, statistics: true });
      expect(found.channels[1]).toBe(found.channels[0]);
      // 32-bit floats against 64-bit
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
      expect(found.mean, `mean ${found.mean} levels`).toBeLessThan(0.05);
      expect(found.gpu.report['notFinite']).toBe(found.cpu.report['notFinite']);
      expect(Math.abs((found.gpu.report['largest'] ?? 0) - (found.cpu.report['largest'] ?? 0))).toBeLessThan(1e-5);
    });
  }
});
