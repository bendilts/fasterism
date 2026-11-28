// The Curves kernel on the GPU (curves-gpu.ts) against what Siril 1.4.4 gave (curves.siril.ts), in 32-bit
// floats, and against the same drawing worked out by the CPU's kernel on a larger image.
import { curvesSettingsOf } from '@fasterism/shared/tool/curves';
import { gpuDevice } from '../sketch/gpu';
import { GpuSketcher, kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, testImage } from '../sketch/gpu-testing';
import { RUNS } from './curves.siril';
import { COLOUR, GREY, settingsOf, sirilOf, WIDTH } from './curves-testing';

const W = 601;
const H = 403;
const LARGE = picture(W, H, testImage(W, H, [0.9, 1.2, 0.8]));
const MASK = [Float32Array.from({ length: W * H }, (_, i) => Math.floor(i / W) / H)];

describe('Curves on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('curves') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  for (const run of RUNS) {
    for (const image of ['grey', 'redBlue'] as const) {
      it(`gives what Siril gave, in 32-bit floats: ${run.name} (${run.interpolation}), ${image}`, async () => {
        const drawn = await new GpuSketcher().draw(
          { kernel: 'curves', params: settingsOf(run, image === 'redBlue'), images: [image === 'grey' ? GREY : COLOUR] },
          { width: WIDTH, height: 1 },
        );
        const siril = sirilOf(run, image);
        expect(drawn.shown.length).toBe(siril.length);
        siril.forEach((channel, c) =>
          channel.forEach((value, i) => {
            const got = drawn.shown[c]?.[i] ?? Number.NaN;
            const off = Math.abs(got - value);
            // (the polynomials in 32-bit floats, against Siril's 64-bit: 2.2e-6 at worst when measured)
            expect(off, `${run.name}, channel ${c}, sample ${i}: ${got} for ${value}`).toBeLessThanOrEqual(1e-5);
          }),
        );
      });
    }
  }

  const settings = curvesSettingsOf({
    points: [
      { x: 0, y: 0 },
      { x: 0.2, y: 0.45 },
      { x: 0.6, y: 0.8 },
      { x: 1, y: 1 },
    ],
  });
  const cases: [string, Parameters<typeof compare>[0]][] = [
    ['a spline on every channel', { kernel: 'curves', params: settings, images: [LARGE] }],
    [
      'straight lines on red and blue',
      { kernel: 'curves', params: { ...settings, interpolation: 'linear', green: false }, images: [LARGE] },
    ],
    ['through a mask', { kernel: 'curves', params: settings, images: [LARGE], mask: MASK }],
  ];
  for (const [name, request] of cases) {
    it(`gives the CPU's picture: ${name}`, async () => {
      const found = await compare(request);
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
      expect(found.mean, `mean ${found.mean} levels`).toBeLessThan(0.05);
    });
  }
});
