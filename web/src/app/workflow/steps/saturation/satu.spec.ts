import { greenStatistics, HUE_RANGES, renderSaturation, saturationDrawing, saturationSettingsOf } from './satu';
import { image, PIXELS, RUNS, SAMPLES, SIZE } from './satu.siril';

/** The image of the runs, through the step with these settings. */
function rendered(settings: (typeof RUNS)[number]['settings']): { readonly before: Float32Array[]; readonly after: Float32Array[] } {
  const before = image();
  const green = greenStatistics({ values: before[1] ?? new Float32Array(0), width: SIZE, height: SIZE });
  const after = before.map((channel) => new Float32Array(channel.length));
  renderSaturation(before, saturationDrawing(settings, green), after);
  return { before, after };
}

const at = (channels: readonly Float32Array[], index: number): number[] => channels.map((channel) => channel[index] ?? Number.NaN);

describe('renderSaturation', () => {
  for (const run of RUNS) {
    it(`gives what Siril gave: ${run.command}`, () => {
      const { before, after } = rendered(run.settings);
      let worst = 0;
      const check = (index: number, pixel: readonly number[]): void =>
        pixel.forEach((value, c) => (worst = Math.max(worst, Math.abs((at(after, index)[c] ?? Number.NaN) - value))));
      run.pixels.forEach((pixel, i) => check(i, pixel));
      run.samples.forEach((pixel, i) => check(SAMPLES[i] ?? 0, pixel));
      // (Siril's HSL in 32-bit floats: a step or two of a float near 1, where it rounds otherwise)
      expect(worst).toBeLessThan(2.5e-7);
      // the pixels the threshold leaves alone are those Siril left alone
      let changed = 0;
      for (let i = 0; i < SIZE * SIZE; i++)
        if (at(after, i).some((value, c) => Math.abs(value - (at(before, i)[c] ?? 0)) > 1e-6)) changed++;
      expect(Math.abs(changed - run.changed)).toBeLessThanOrEqual(run.changed / 200);
    });
  }

  it('has Siril’s seven hue ranges, all last, and reads what a step holds', () => {
    expect(HUE_RANGES.map((range) => range.value).indexOf('all')).toBe(6);
    expect(saturationSettingsOf({})).toEqual({ amount: 0.25, backgroundFactor: 1, hueRange: 'all' });
    expect(saturationSettingsOf({ amount: -0.5, backgroundFactor: 0, hueRange: 'cyan' })).toEqual({
      amount: -0.5,
      backgroundFactor: 0,
      hueRange: 'cyan',
    });
  });

  it('leaves a pixel no brighter than the threshold exactly as it was', () => {
    const pixels = [Float32Array.of(0.2, 0.9), Float32Array.of(0.1, 0.5), Float32Array.of(0.1, 0.2)];
    const out = pixels.map(() => new Float32Array(2));
    renderSaturation(pixels, { amount: 1, threshold: 0.5, range: 6 }, out);
    expect(at(out, 0)).toEqual(at(pixels, 0));
    expect(at(out, 1)).not.toEqual(at(pixels, 1));
  });

  it('copies an image that is not in colour', () => {
    const grey = [Float32Array.from([0.1, 0.5, 0.9])];
    const out = [new Float32Array(3)];
    renderSaturation(grey, { amount: 1, threshold: 0, range: 6 }, out);
    expect([...(out[0] ?? [])]).toEqual([...(grey[0] ?? [])]);
    expect(PIXELS.length).toBeGreaterThan(20);
  });
});
