import { FAILED, HEIGHT, PICKED, RUNS, testImage, WIDTH } from './neutralize-runs';
import { medianBetween, neutralDrawing, renderNeutralize, sortedSamples } from './neutralize';

const IMAGE = { width: WIDTH, height: HEIGHT, channels: testImage() };

describe('Background neutralization as the worker does it', () => {
  for (const run of RUNS) {
    it(`gives the worker's result to the last bit: ${JSON.stringify(run.settings)}`, () => {
      const drawing = neutralDrawing(IMAGE, run.settings);
      // what the worker said it found, to its six digits
      const said = `background ${drawing.levels.map((level) => level.toFixed(6)).join(', ')}, each brought to ${drawing.least.toFixed(6)}`;
      expect(said).toBe(run.message);
      const out = IMAGE.channels.map((channel) => new Float32Array(channel.length));
      renderNeutralize(IMAGE.channels, drawing, out);
      PICKED.forEach((at, index) => {
        const pixel = out.map((channel) => channel[at]);
        expect(pixel, `pixel ${at}`).toEqual([...(run.pixels[index] ?? [])].map(Math.fround));
      });
    });
  }

  for (const { settings, error } of FAILED)
    it(`fails where the worker does, with its words: ${error}`, () => {
      expect(() => neutralDrawing(IMAGE, settings)).toThrowError(error);
    });

  it('takes a colour image only', () => {
    const grey = { width: WIDTH, height: HEIGHT, channels: [testImage()[0] ?? new Float32Array(0)] };
    expect(() => neutralDrawing(grey, RUNS[0]?.settings ?? { left: 0, top: 0, width: 0, height: 0, low: 0, high: 0.1 })).toThrowError(
      /colour image/,
    );
  });

  it('sorts samples of any sign, NaN left out, and finds numpy’s median between the limits', () => {
    const values = Float32Array.of(0.5, -0.25, Number.NaN, 0, -0, 3, 1e-30, -1e30, 0.125, 0.5);
    const sorted = sortedSamples(values, values.length, { top: 0, bottom: 1, left: 0, right: values.length });
    expect([...sorted]).toEqual([...Float32Array.from([...values].filter((v) => !Number.isNaN(v))).sort()]);
    // above 0 and below 1: 1e-30, 0.125, 0.5, 0.5 → the two middle ones halved
    expect(medianBetween(sorted, 0, 1)).toBe(Math.fround(Math.fround(0.125 + 0.5) / 2));
    expect(medianBetween(sorted, 0, 0.5)).toBe(Math.fround(Math.fround(1e-30 + 0.125) / 2));
    expect(medianBetween(sorted, -1, 0.2)).toBe(0);
    expect(medianBetween(sorted, 4, 5)).toBeUndefined();
  });
});
