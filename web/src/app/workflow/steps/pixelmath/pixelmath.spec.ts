// The live picture of a Pixel math step worked out on the workers (the CPU kernel of ../sketch/kernels.ts, with
// shared/src/tool/sirilpm-evaluate.ts) against what Siril 1.4.4 made of the same pixels (pixelmath.siril.ts):
// every sample of every case, to the last bit of a 32-bit float, and the statistics Siril put in.
import { formatG, pmImage, pmSettingsOf } from '@fasterism/shared/tool/sirilpm';
import type { PmDrawing } from '@fasterism/shared/tool/sirilpm-evaluate';
import { sirilStatistic } from '@fasterism/shared/tool/sirilpm-statistics';
import { picture } from '../sketch/gpu-testing';
import { Sketcher } from '../sketch/sketcher';
import { drawingOf } from './pixelmath-testing';
import { CROP, CROP_STATISTICS, HEIGHT, RUNS, WIDTH } from './pixelmath.siril';

describe('the Pixel math sketch against Siril', () => {
  for (const run of RUNS) {
    it(`gives what Siril gave: ${run.name} (${run.commands.join(' ; ')})`, async () => {
      const { images, drawing, channels } = drawingOf(run);
      const drawn = await new Sketcher({ gpu: false }).draw(
        { kernel: 'pixelMath', params: drawing, images, channels },
        { width: WIDTH, height: HEIGHT },
      );
      expect(drawn.report['failed']).toBeUndefined();
      expect(drawn.shown.length).toBe(run.siril.length);
      run.siril.forEach((channel, c) => expect([...(drawn.shown[c] ?? [])]).toEqual(channel.map((value) => Math.fround(value))));
    });
  }

  it('puts in the statistics Siril puts in, of a crop of a light frame', () => {
    const bytes = Uint8Array.from(atob(CROP.samples), (char) => char.charCodeAt(0));
    const samples = new Uint16Array(bytes.buffer);
    const values = Float32Array.from(samples, (sample) => sample / 65535);
    const said: Record<string, number> = {};
    for (const statistic of ['median', 'mean', 'sdev', 'min', 'max', 'mad', 'adev', 'bwmv', 'noise'] as const)
      said[statistic === 'median' ? 'med' : statistic] = Math.fround(
        Number(formatG(sirilStatistic({ values, width: CROP.width, height: CROP.height }, statistic) ?? NaN)),
      );
    expect(said).toEqual(Object.fromEntries(Object.entries(CROP_STATISTICS).map(([name, value]) => [name, Math.fround(value)])));
  });

  it('says what it found: samples that are no number, the greatest, and those below 0 and above 1', async () => {
    const run = (expression: string, samples: readonly number[]) => {
      const images = [picture(samples.length, 1, [Float32Array.from(samples)])];
      const drawing: PmDrawing = { settings: pmSettingsOf({ expression }), names: ['I1'], counts: { I1: 1 }, statistics: {} };
      return new Sketcher({ gpu: false }).draw({ kernel: 'pixelMath', params: drawing, images }, { width: samples.length, height: 1 });
    };
    const odd = await run('sqrt(I1) - 0.5', [-1, 0, 1, 0.25]);
    expect([...(odd.shown[0] ?? [])]).toEqual([0, -0.5, 0.5, 0]);
    expect([odd.report['notFinite'], odd.report['below'], odd.report['above']]).toEqual([1, 1, 0]);
    const big = await run('I1 * 3', [1, 0.5]);
    expect(big.report['largest']).toBe(3);
    expect([...(big.shown[0] ?? [])]).toEqual([Math.fround(3 / 65535), Math.fround(1.5 / 65535)]);
    expect(pmImage('I1')?.port).toBe('in_image');
  });
});
