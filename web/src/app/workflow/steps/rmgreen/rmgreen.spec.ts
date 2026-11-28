import { isNeutral, PROTECTION_TYPES, reduced, renderRemoveGreen, removeGreenSettingsOf, type RemoveGreenSettings } from './rmgreen';
import { throughMask } from '../masked';
import { BLENDED_RUNS, MASK_LEVELS, PIXELS, RUNS, type Pixel } from './rmgreen.siril';

/** Pixels (one row each) as the channels of an image. */
const planes = (pixels: readonly (readonly number[])[]): Float32Array[] =>
  [0, 1, 2].map((channel) => Float32Array.from(pixels.map((pixel) => pixel[channel] ?? 0)));

const render = (pixels: readonly Pixel[], settings: RemoveGreenSettings): number[][] => {
  const image = planes(pixels);
  const out = image.map((channel) => new Float32Array(channel.length));
  renderRemoveGreen(image, settings, out);
  return pixels.map((_, index) => out.map((channel) => channel[index] ?? Number.NaN));
};

describe('renderRemoveGreen', () => {
  for (const run of RUNS) {
    it(`gives what Siril gave: ${run.command}`, () => {
      const made = render(PIXELS, run.settings);
      let worst = 0;
      run.siril.forEach((pixel, i) =>
        pixel.forEach((value, channel) => {
          worst = Math.max(worst, Math.abs((made[i]?.[channel] ?? Number.NaN) - value));
        }),
      );
      // (a step of a 32-bit float just below 1 is 6e-8, and Siril takes every pixel to L*a*b* and back in those, where
      // a pixel that is not changed is left exactly as it was here)
      expect(worst).toBeLessThan(2.5e-7);
    });
  }

  for (const run of BLENDED_RUNS) {
    it(`gives what the step gave: ${run.command}`, () => {
      // (the mask as the sketch engine applies it, after the step's own arithmetic: ../masked.ts)
      const image = planes(PIXELS);
      const out = image.map((channel) => new Float32Array(channel.length));
      renderRemoveGreen(image, run.settings, out);
      const masked = run.mask ? throughMask(image, out, [Float32Array.from(MASK_LEVELS)], run.mask.inverted) : out;
      let worst = 0;
      run.siril.forEach((pixel, i) =>
        pixel.forEach((value, channel) => {
          worst = Math.max(worst, Math.abs((masked[channel]?.[i] ?? Number.NaN) - value));
        }),
      );
      expect(worst).toBeLessThan(2.5e-7);
    });
  }

  it('leaves alone, exactly, what has no more green than neutral, and everything any type with no amount is given', () => {
    const pixels: Pixel[] = [
      [0.5, 0.25, 0.5],
      [0.9, 0.1, 0.3],
      [0.2, 0.2, 0.2],
    ];
    for (const type of ['averageNeutral', 'maximumNeutral'] as const)
      for (const preserveLightness of [true, false])
        expect(render(pixels, { type, amount: 1, preserveLightness })).toEqual(planesAsPixels(pixels));
    const green: Pixel[] = [
      [0.2, 0.9, 0.3],
      [0, 1, 0],
    ];
    for (const type of PROTECTION_TYPES) expect(render(green, { type, amount: 0, preserveLightness: true })).toEqual(planesAsPixels(green));
    expect(PROTECTION_TYPES).toHaveLength(4);
  });

  it('changes only the green unless the lightness is kept, and then keeps it', () => {
    const [before] = planesAsPixels([[0.2, 0.9, 0.3]]);
    const [plain] = render([[0.2, 0.9, 0.3]], { type: 'averageNeutral', amount: 1, preserveLightness: false });
    expect(plain).toEqual([before?.[0], 0.25, before?.[2]]);
    const [kept] = render([[0.2, 0.9, 0.3]], { type: 'averageNeutral', amount: 1, preserveLightness: true });
    // the luminance the pixel had, with red and blue raised to make up for the green that went
    const luminance = (pixel: readonly (number | undefined)[]): number =>
      0.2126729 * (pixel[0] ?? 0) + 0.7151522 * (pixel[1] ?? 0) + 0.072175 * (pixel[2] ?? 0);
    expect(kept?.[0]).toBeGreaterThan(0.2);
    expect(kept?.[2]).toBeGreaterThan(0.3);
    expect(luminance(kept ?? [])).toBeCloseTo(luminance(before ?? []), 5);
  });

  it('blends a neutral type, which Siril applies in full, with the pixel as it arrived by the amount, as the worker does', () => {
    const pixel: Pixel = [0.2, 0.9, 0.3];
    const [before] = planesAsPixels([pixel]);
    for (const preserveLightness of [true, false]) {
      const [full] = render([pixel], { type: 'maximumNeutral', amount: 1, preserveLightness });
      const [part] = render([pixel], { type: 'maximumNeutral', amount: 0.25, preserveLightness });
      [0, 1, 2].forEach((c) => expect(part?.[c]).toBeCloseTo(0.25 * (full?.[c] ?? 0) + 0.75 * (before?.[c] ?? 0), 6));
    }
  });

  it('copies an image that is not in colour', () => {
    const grey = [Float32Array.from([0.1, 0.5, 0.9])];
    const out = [new Float32Array(3)];
    renderRemoveGreen(grey, { type: 'averageNeutral', amount: 1, preserveLightness: true }, out);
    expect([...(out[0] ?? [])]).toEqual([...(grey[0] ?? [])]);
  });
});

/** The pixels as 32-bit floats hold them: what a result that leaves them alone has. */
function planesAsPixels(pixels: readonly Pixel[]): number[][] {
  return pixels.map((pixel) => pixel.map((value) => Math.fround(value)));
}

describe('the reduction of the green', () => {
  it('cuts down to neutral with the neutral types, whatever the amount', () => {
    expect(reduced('averageNeutral', 1, 0.9, 0.2, 0.4)).toBeCloseTo(0.3);
    expect(reduced('averageNeutral', 0.1, 0.9, 0.2, 0.4)).toBeCloseTo(0.3);
    expect(reduced('maximumNeutral', 1, 0.9, 0.2, 0.4)).toBe(0.4);
    expect(reduced('maximumNeutral', 1, 0.3, 0.2, 0.4)).toBe(0.3);
    expect(isNeutral('averageNeutral') && isNeutral('maximumNeutral')).toBe(true);
  });

  it('scales down everywhere with the mask types, less where red and blue are bright', () => {
    expect(reduced('maximumMask', 1, 0.5, 0.5, 0.2)).toBeCloseTo(0.25);
    expect(reduced('maximumMask', 1, 0.5, 1, 0)).toBe(0.5);
    expect(reduced('additiveMask', 1, 0.5, 0.5, 0.2)).toBeCloseTo(0.35);
    expect(reduced('additiveMask', 1, 0.5, 0.7, 0.6)).toBe(0.5);
    expect(reduced('maximumMask', 0, 0.5, 0.5, 0.2)).toBeCloseTo(0.5);
    expect(isNeutral('maximumMask') || isNeutral('additiveMask')).toBe(false);
  });
});

describe('the settings of a Remove green noise step', () => {
  it('are read from its params, with the defaults of the tool for what is not there or not taken', () => {
    expect(removeGreenSettingsOf({})).toEqual({ type: 'averageNeutral', amount: 1, preserveLightness: true });
    expect(removeGreenSettingsOf({ amount: 0.4, type: 'additiveMask', preserveLightness: false })).toEqual({
      type: 'additiveMask',
      amount: 0.4,
      preserveLightness: false,
    });
    expect(removeGreenSettingsOf({ amount: 3, type: 'MinimumNeutral', preserveLightness: 'yes' })).toEqual({
      type: 'averageNeutral',
      amount: 1,
      preserveLightness: true,
    });
  });
});
