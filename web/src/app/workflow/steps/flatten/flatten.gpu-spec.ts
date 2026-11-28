// The Flatten large scales kernel on the GPU (flatten-gpu.ts) against the same drawing on the CPU
// (shared/src/tool/flatten.ts), on the whole image and on a part of it zoomed in on.
import { FLATTEN } from '@fasterism/shared/tool/custom';
import type { FlattenDrawing } from '@fasterism/shared/tool/flatten';
import { gpuDevice } from '../sketch/gpu';
import { kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, testImage } from '../sketch/gpu-testing';
import { liveStageOf } from '../sketch/stages';

const WIDTH = 1201;
const HEIGHT = 803;
const IMAGE = picture(WIDTH, HEIGHT, testImage(WIDTH, HEIGHT, [0.15, 0.1, 0.2]));
const GREY = picture(WIDTH, HEIGHT, [testImage(WIDTH, HEIGHT, [0.12])[0] ?? new Float32Array(WIDTH * HEIGHT)]);

const drawingOf = (
  image: typeof IMAGE,
  params: Record<string, unknown>,
  at?: { left: number; top: number; step: number },
): FlattenDrawing => liveStageOf(FLATTEN.id)?.request(params, image.statistics, image.values, [], at).params as FlattenDrawing;

describe('Flatten large scales on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('flatten') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  for (const [name, image, params] of [
    ['a colour image, at the defaults', IMAGE, { share: 0.3, sigma: 128 }],
    ['a colour image, a narrow blur and much of it', IMAGE, { share: 0.8, sigma: 20 }],
    ['a grey image', GREY, { share: 0.5, sigma: 64 }],
  ] as const) {
    it(`gives the CPU's picture: ${name}`, async () => {
      const found = await compare({ kernel: 'flatten', params: drawingOf(image, params), images: [image] });
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
    });
  }

  it("gives the CPU's picture of a part zoomed in on, placed in the whole image", async () => {
    // (every third pixel of a part from 300, 200: the whole image's blocks read there)
    const part = picture(
      200,
      150,
      IMAGE.values.channels.map((channel) =>
        Float32Array.from({ length: 200 * 150 }, (_, i) => channel[(200 + 3 * Math.floor(i / 200)) * WIDTH + 300 + 3 * (i % 200)] ?? 0),
      ),
    );
    const params = drawingOf(IMAGE, { share: 0.6, sigma: 96 }, { left: 300, top: 200, step: 3 });
    const found = await compare({ kernel: 'flatten', params, images: [part] });
    expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.5);
  });
});
