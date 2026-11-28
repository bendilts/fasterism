// The Background neutralization kernel on the GPU (neutralize-gpu.ts) against the worker's result
// (neutralize-runs.ts) at full size, and against the same drawing on the CPU (neutralize.ts), alone and in a chain
// before Remove green noise.
import { gpuDevice } from '../sketch/gpu';
import { GpuSketcher, kernelShader } from '../sketch/gpu-sketcher';
import { compare, picture, testImage as gradient } from '../sketch/gpu-testing';
import { reducedSize, reductionFactor } from '../sketch/reduce';
import { Sketcher } from '../sketch/sketcher';
import { neutralDrawing } from './neutralize';
import { HEIGHT, PICKED, RUNS, testImage, WIDTH } from './neutralize-runs';

const IMAGE = picture(WIDTH, HEIGHT, testImage());
const LARGE_WIDTH = 1201;
const LARGE_HEIGHT = 803;
const LARGE = picture(LARGE_WIDTH, LARGE_HEIGHT, gradient(LARGE_WIDTH, LARGE_HEIGHT, [0.15, 0.1, 0.2]));

describe('Background neutralization on the GPU', () => {
  it('compiles without a message', async () => {
    const gpu = await gpuDevice();
    expect(gpu, 'WebGPU gave no device').toBeDefined();
    if (!gpu) return;
    const info = await gpu.createShaderModule({ code: kernelShader('neutralize') }).getCompilationInfo();
    expect(info.messages.map((m) => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`)).toEqual([]);
  });

  for (const run of RUNS) {
    it(`gives the worker's result within a step of a 32-bit float: ${JSON.stringify(run.settings)}`, async () => {
      const params = neutralDrawing(IMAGE.values, run.settings);
      const drawn = await new GpuSketcher().draw({ kernel: 'neutralize', params, images: [IMAGE] }, { width: WIDTH, height: HEIGHT });
      // (in steps of a 32-bit float at the worker's value: the GPU rounds v + (least − level) once, in 32 bits)
      let worst = 0;
      PICKED.forEach((at, index) =>
        drawn.shown.forEach((channel, c) => {
          const worker = run.pixels[index]?.[c] ?? Number.NaN;
          const step = worker === 0 ? 2 ** -149 : 2 ** (Math.floor(Math.log2(Math.abs(worker))) - 23);
          worst = Math.max(worst, Math.abs((channel[at] ?? Number.NaN) - worker) / step);
        }),
      );
      expect(worst, `worst ${worst} steps`).toBeLessThanOrEqual(1);
    });
  }

  it("gives the CPU's picture on a larger image, the whole of it measured and a region", async () => {
    for (const settings of [
      { left: 0, top: 0, width: 0, height: 0, low: 0, high: 0.1 },
      { left: 100, top: 600, width: 300, height: 150, low: 0.01, high: 0.2 },
    ]) {
      const found = await compare({ kernel: 'neutralize', params: neutralDrawing(LARGE.values, settings), images: [LARGE] });
      expect(found.worst, `worst ${found.worst} levels`).toBeLessThan(0.01);
    }
  });

  it("before Remove green noise in one drawing, gives the CPU's chain", async () => {
    const params = neutralDrawing(LARGE.values, { left: 0, top: 0, width: 0, height: 0, low: 0, high: 0.1 });
    const links = [
      { kernel: 'neutralize' as const, params },
      { kernel: 'rmgreen' as const, params: { type: 'averageNeutral' as const, amount: 0.8, preserveLightness: true } },
    ];
    const size = reducedSize(LARGE_WIDTH, LARGE_HEIGHT, reductionFactor(LARGE_WIDTH, LARGE_HEIGHT));
    const target = new ImageData(size.width, size.height);
    const cpu = await new Sketcher({ gpu: false }).drawChain(LARGE, links, target);
    const gpu = await new Sketcher().drawChain(LARGE, links, target);
    let worst = 0;
    cpu.shown.forEach((plane, c) => plane.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - (gpu.shown[c]?.[i] ?? Number.NaN))))));
    expect(worst * 255, `worst ${worst * 255} levels`).toBeLessThan(0.05);
  });
});
