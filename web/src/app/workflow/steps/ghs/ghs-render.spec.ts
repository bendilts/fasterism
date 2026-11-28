import { DEFAULT_GHS, ghsSettingsOf, ghsTransfer } from '@fasterism/shared/tool/ghs';
import {
  DARK_LEVEL_SLIDER,
  ghsPixels,
  histogramsCarry,
  INTENSITY_SLIDER,
  luminanceWeights,
  readout,
  resultHistograms,
  STRENGTH_SLIDER,
  stretchedValue,
  tabulated,
} from './ghs-render';
import { COLOUR_PIXELS, COLOUR_RUNS, GREY_PIXELS, GREY_RUNS, SUBSET_PIXELS, SUBSET_RUNS, type Pixels, type Run } from './ghs.siril';

const planes = (pixels: Pixels): Float32Array[] =>
  Array.from({ length: pixels[0]?.length ?? 0 }, (_, c) => Float32Array.from(pixels, (pixel) => pixel[c] ?? 0));

/** The largest difference between what the arithmetic here makes of the pixels and what Siril gave. */
function worstOf(pixels: Pixels, run: Run): number {
  const { channels } = ghsPixels(planes(pixels), ghsSettingsOf(run.params), run.largest === undefined ? {} : { largest: run.largest });
  let worst = 0;
  run.siril.forEach((pixel, i) =>
    pixel.forEach((value, c) => {
      worst = Math.max(worst, Math.abs((channels[c]?.[i] ?? Number.NaN) - value));
    }),
  );
  return worst;
}

describe('the arithmetic of the generalised hyperbolic stretch', () => {
  for (const run of COLOUR_RUNS) {
    it(`gives what Siril gave of a colour image: ${run.name}`, () => {
      // (Siril works in 32-bit floats; its RGB blend divides two small differences, which costs it a digit more)
      expect(worstOf(COLOUR_PIXELS, run)).toBeLessThan(2e-6);
    });
  }
  for (const run of SUBSET_RUNS) {
    it(`gives what Siril gave of some of the channels of a colour image: ${run.name}`, () => {
      expect(worstOf(SUBSET_PIXELS, run)).toBeLessThan(2e-6);
    });
  }
  for (const run of GREY_RUNS) {
    it(`gives what Siril gave of a greyscale image: ${run.name}`, () => {
      expect(worstOf(GREY_PIXELS, run)).toBeLessThan(5e-7);
    });
  }

  it('counts the pixels a luminance model takes above white', () => {
    const settings = ghsSettingsOf({ strength: 3, intensity: 2, symmetryPoint: 0.1, colourModel: 'even', clipMode: 'clip' });
    expect(ghsPixels(planes(COLOUR_PIXELS), settings).overWhite).toBeGreaterThan(0);
    expect(ghsPixels(planes(COLOUR_PIXELS), { ...settings, colourModel: 'independent' }).overWhite).toBe(0);
  });

  it('stretches a greyscale image whatever the colour model and the channels', () => {
    const settings = ghsSettingsOf({ strength: 3, symmetryPoint: 0.02, colourModel: 'even', channels: 'B' });
    const grey = Float32Array.from([0, 0.01, 0.1, 0.5]);
    const { channels } = ghsPixels([grey], settings);
    const { channels: rgb } = ghsPixels([grey], { ...settings, colourModel: 'independent', channels: 'all' });
    expect([...(channels[0] ?? [])]).toEqual([...(rgb[0] ?? [])]);
    expect(channels[0]?.[2]).toBeGreaterThan(0.1);
  });

  it('weighs the channels alike, or as the eye does, and only those chosen', () => {
    const settings = ghsSettingsOf({ colourModel: 'even' });
    expect(luminanceWeights(settings)).toEqual([1 / 3, 1 / 3, 1 / 3]);
    expect(luminanceWeights({ ...settings, colourModel: 'human' })).toEqual([0.2126, 0.7152, 0.0722]);
    expect(luminanceWeights({ ...settings, channels: 'RB' })).toEqual([0.5, 0, 0.5]);
    // (Siril weighs a luminance of some of the channels evenly, whatever is asked)
    expect(luminanceWeights({ ...settings, colourModel: 'human', channels: 'GB' })).toEqual([0, 0.5, 0.5]);
  });

  it('reads the value each mode stretches', () => {
    const settings = ghsSettingsOf({});
    expect(stretchedValue([0.3, 0.6, 0.9], settings)).toBeCloseTo(0.6);
    expect(stretchedValue([0.3, 0.6, 0.9], { ...settings, channels: 'B' })).toBe(0.9);
    expect(stretchedValue([0.3, 0.6, 0.9], { ...settings, channels: 'RG' })).toBeCloseTo(0.45);
    // the saturation of HSL: (max − min) / (2 − max − min) above a lightness of a half
    expect(stretchedValue([0.3, 0.6, 0.9], { ...settings, colourModel: 'sat' })).toBeCloseTo(0.6 / 0.8);
    expect(stretchedValue([0.1, 0.2, 0.3], { ...settings, colourModel: 'sat' })).toBeCloseTo(0.5);
    expect(stretchedValue([0.3, 0.6, 0.9], { ...settings, colourModel: 'human' })).toBeCloseTo(0.3 * 0.2126 + 0.6 * 0.7152 + 0.9 * 0.0722);
    expect(stretchedValue([0.25], settings)).toBe(0.25);
    // a 3 × 3 picture: the middle read alone, and the whole of it
    const picture = [Float32Array.from([0, 0, 0, 0, 0.9, 0, 0, 0, 0])];
    expect(readout(picture, 3, 3, 0.5, 0.5, settings, 0)).toBeCloseTo(0.9);
    expect(readout(picture, 3, 3, 0.5, 0.5, settings, 1)).toBeCloseTo(0.1);
  });

  it('carries the histograms through where each channel is stretched alone', () => {
    const settings = ghsSettingsOf({ strength: 2, symmetryPoint: 0.5 });
    expect(histogramsCarry(settings, true)).toBe(true);
    expect(histogramsCarry({ ...settings, colourModel: 'even' }, true)).toBe(false);
    expect(histogramsCarry({ ...settings, colourModel: 'even' }, false)).toBe(true);
    const bins = [10, 0, 0, 0, 5];
    const [red, green] = resultHistograms([bins, bins, bins], { ...settings, channels: 'R' }) ?? [];
    // (the channel left as it is has the histogram it arrived with, itself)
    expect(green).toBe(bins);
    expect(Array.from(red ?? []).reduce((a, b) => a + b, 0)).toBe(15);
    // every channel stretched: each as it would be alone, where the levels go worked out once for all of them
    const other = [0, 3, 0, 7, 1];
    const all = resultHistograms([bins, other, bins], settings) ?? [];
    expect(all.map((one) => Array.from(one))).toEqual([
      Array.from(red ?? []),
      Array.from(resultHistograms([other], settings)?.[0] ?? []),
      Array.from(red ?? []),
    ]);
    expect(resultHistograms([bins, bins, bins], { ...settings, colourModel: 'sat' })).toBeUndefined();
  });

  it('has sliders that are finer where the values are, over what Siril takes', () => {
    expect(STRENGTH_SLIDER.at(1)).toBe(10);
    expect(STRENGTH_SLIDER.at(0.5)).toBe(2.5);
    expect(STRENGTH_SLIDER.place(2.5)).toBeCloseTo(0.5);
    expect(DARK_LEVEL_SLIDER.at(0.5)).toBe(0.125);
    expect(DARK_LEVEL_SLIDER.place(0.001)).toBeCloseTo(0.1);
    expect(INTENSITY_SLIDER.at(1)).toBe(15);
  });
});

describe('tabulated', () => {
  // a gentle curve, a strong one about a symmetry point just above black (an initial stretch of linear data), and
  // one bent so sharply that a table cannot follow it near black
  const CURVES = {
    contrast: { ...DEFAULT_GHS, strength: 1.613, intensity: 2.44, symmetryPoint: 0.38689 },
    initial: { ...DEFAULT_GHS, strength: 6.447, intensity: 0.54, symmetryPoint: 0.00072 },
    extreme: { ...DEFAULT_GHS, strength: 10, intensity: 10, symmetryPoint: 0.0001 },
    inverse: { ...DEFAULT_GHS, strength: 4, intensity: 2, symmetryPoint: 0.2, inverse: true },
  };
  for (const [name, settings] of Object.entries(CURVES)) {
    it(`stays within 1e-5 of the exact curve: ${name}`, () => {
      const exact = ghsTransfer(settings);
      const table = tabulated(exact);
      let worst = 0;
      // (dense near black, where the curves bend most, and across the rest)
      for (let i = 0; i <= 20000; i++) {
        const x = i < 10000 ? (i / 10000) * 0.002 : (i - 10000) / 10000;
        worst = Math.max(worst, Math.abs(table(x) - exact(x)));
      }
      expect(worst).toBeLessThan(1e-5);
    });
  }

  it('gives the ends exactly', () => {
    const exact = ghsTransfer(CURVES.contrast);
    const table = tabulated(exact);
    expect(table(0)).toBeCloseTo(exact(0), 7);
    expect(table(1)).toBeCloseTo(exact(1), 7);
  });

  it('gives the same picture through ghsPixels as the exact curve, in every colour model', () => {
    const channels = planes(COLOUR_PIXELS);
    for (const more of [
      {},
      { channels: 'R' },
      { colourModel: 'sat' },
      { colourModel: 'even' },
      { colourModel: 'human', channels: 'GB' },
    ] as const) {
      const settings = { ...CURVES.initial, ...more };
      const exact = ghsPixels(channels, settings).channels;
      const fast = ghsPixels(channels, settings, { transfer: tabulated(ghsTransfer(settings)) }).channels;
      exact.forEach((channel, c) => channel.forEach((v, i) => expect(Math.abs((fast[c]?.[i] ?? 0) - v)).toBeLessThan(2e-5)));
    }
  });

  it('writes into the channels given', () => {
    const channels = planes(COLOUR_PIXELS);
    const into = channels.map((channel) => new Float32Array(channel.length));
    const result = ghsPixels(channels, { ...CURVES.contrast, colourModel: 'even' }, { into });
    result.channels.forEach((channel, c) => expect(channel).toBe(into[c]));
  });
});
