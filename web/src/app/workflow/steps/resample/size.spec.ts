import { RESAMPLE } from '@fasterism/shared/tool/siril';
import { sirilScript } from '@fasterism/shared/tool/sirilscript';
import { decidingSetting, resampledSize } from './size';

const ODD = { width: 1001, height: 667 };
const TALL = { width: 333, height: 1000 };
const SMALL = { width: 7, height: 5 };

const byFactor = (factor: number) => ({ mode: 'RelativeDimensions', xSize: factor });
const toWidth = (pixels: number) => ({ mode: 'AbsolutePixels', absoluteMode: 'ForceWidth', xSize: pixels });
const toHeight = (pixels: number) => ({ mode: 'AbsolutePixels', absoluteMode: 'ForceHeight', ySize: pixels });
const toLongest = (pixels: number) => ({ mode: 'AbsolutePixels', absoluteMode: 'ForceLongestSide', xSize: pixels });

/** What Siril 1.4.4 said it resampled to ("Resampling to 500 x 333 pixels"), for the command each of these settings makes. */
const SIRIL: readonly (readonly [Readonly<Record<string, unknown>>, { width: number; height: number }, string, number, number])[] = [
  [byFactor(0.5), ODD, 'resample 0.5', 501, 334],
  [byFactor(0.333), ODD, 'resample 0.333', 333, 222],
  [byFactor(0.25), ODD, 'resample 0.25', 250, 167],
  [byFactor(1.5), ODD, 'resample 1.5', 1502, 1001],
  [byFactor(2.5), ODD, 'resample 2.5', 2503, 1668],
  [byFactor(5), ODD, 'resample 5', 5005, 3335],
  [toWidth(500), ODD, 'resample -width=500', 500, 333],
  [toWidth(100), ODD, 'resample -width=100', 100, 67],
  [toWidth(10), ODD, 'resample -width=10', 10, 7],
  [toHeight(333), ODD, 'resample -height=333', 500, 333],
  [toHeight(100), ODD, 'resample -height=100', 150, 100],
  [toHeight(11), ODD, 'resample -height=11', 17, 11],
  [toLongest(700), ODD, 'resample -maxdim=700', 700, 466],
  [toLongest(64), ODD, 'resample -maxdim=64', 64, 43],
  [toLongest(6000), ODD, 'resample -maxdim=6000', 6000, 3998],
  [toWidth(500), TALL, 'resample -width=500', 500, 1502],
  [toHeight(250), TALL, 'resample -height=250', 83, 250],
  [toLongest(700), TALL, 'resample -maxdim=700', 233, 700],
  [toLongest(64), TALL, 'resample -maxdim=64', 21, 64],
  [toLongest(4000), TALL, 'resample -maxdim=4000', 1332, 4000],
  [toWidth(333), SMALL, 'resample -width=333', 333, 238],
  [toHeight(333), SMALL, 'resample -height=333', 466, 333],
  [toLongest(64), SMALL, 'resample -maxdim=64', 64, 46],
  [toLongest(6000), SMALL, 'resample -maxdim=6000', 6000, 4286],
];

describe('the size a Resample step gives', () => {
  it('is the size Siril resampled to, for the command the settings make', () => {
    for (const [params, size, command, width, height] of SIRIL) {
      const script = sirilScript(
        RESAMPLE,
        { ...params, interpolation: 'area' },
        { connected: new Set(['in_image']), image: { ...size, channels: 1 } },
      );
      expect(script.lines).toEqual([`${command} -interp=area`]);
      expect(resampledSize(params, size), command).toEqual({ size: { width, height } });
    }
  });

  it('is the size of the image for a factor of 1, which the step runs nothing for', () => {
    expect(resampledSize({}, ODD)).toEqual({ size: ODD });
    expect(resampledSize(byFactor(1), SMALL)).toEqual({ size: SMALL });
  });

  it('is, for a factor Siril does not take, the size of the width the step asks for in its place', () => {
    for (const [factor, width, height] of [
      [0.1, 100, 67],
      [0.2, 200, 133],
      [8, 8008, 5336],
    ] as const) {
      const script = sirilScript(
        RESAMPLE,
        { ...byFactor(factor), interpolation: 'area' },
        { connected: new Set(['in_image']), image: { ...ODD, channels: 1 } },
      );
      expect(script.lines).toEqual([`resample -width=${width} -interp=area`]);
      expect(resampledSize(byFactor(factor), ODD)).toEqual({ size: { width, height } });
    }
  });

  it('says what the step refuses, as the step does: a size of a single digit', () => {
    for (const params of [toWidth(9), toHeight(5), toLongest(3), byFactor(0.001)]) {
      expect(resampledSize(params, ODD)).toEqual({ refused: 'Siril resamples to 10 pixels or more' });
      expect(() => sirilScript(RESAMPLE, params, { connected: new Set(['in_image']), image: { ...ODD, channels: 1 } })).toThrow(
        /Siril resamples to 10 pixels or more/,
      );
    }
  });

  it('is decided by the height where that is what is given, and by the first size otherwise', () => {
    expect(decidingSetting(toHeight(100))).toBe('ySize');
    expect(decidingSetting(toWidth(100))).toBe('xSize');
    expect(decidingSetting(toLongest(100))).toBe('xSize');
    expect(decidingSetting({ ...toHeight(100), mode: 'RelativeDimensions' })).toBe('xSize');
  });
});
