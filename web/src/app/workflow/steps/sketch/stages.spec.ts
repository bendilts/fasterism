import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { BLEND, COLORIZE, CURVES, FLATTEN, NEUTRALIZE } from '@fasterism/shared/tool/custom';
import { largeScalesOf, WHOLE_IMAGE } from '@fasterism/shared/tool/flatten';
import { sirilStatistic } from '@fasterism/shared/tool/sirilpm-statistics';
import { HEIGHT, RUNS, testImage, WIDTH } from '../neutralize/neutralize-runs';
import { neutralDrawing } from '../neutralize/neutralize';
import { ASINH, CROP, GHT, MTF, PM, RGBCOMP, RMGREEN, SATU } from '@fasterism/shared/tool/siril';
import { liveStageOf } from './stages';

const channel = { median: 0.2, mad: 0.05, minimum: 0, maximum: 1, mean: 0.25 };
const COLOUR: PictureStatistics = { channels: [channel, channel, channel], stretch: null };
const GREY: PictureStatistics = { channels: [channel], stretch: null };
/** An image at its full size: what the first step drawn is given (`whole`). */
const WHOLE: PictureValues = { width: WIDTH, height: HEIGHT, channels: testImage() };

describe('the steps worked out live in place of generating them', () => {
  it('Remove green noise is one, on a colour image, through its mask', () => {
    const stage = liveStageOf(RMGREEN.id);
    expect(stage).toMatchObject({ input: 'in_image', output: 'out_image', mask: 'in_mask' });
    expect(stage?.request({ amount: 0.7, type: 'maximumMask' }, COLOUR)).toEqual({
      kernel: 'rmgreen',
      params: { type: 'maximumMask', amount: 0.7, preserveLightness: true },
    });
    // a neutral type's amount too: the kernel blends as the worker does
    expect(stage?.request({ amount: 0.45, type: 'averageNeutral' }, COLOUR)).toEqual({
      kernel: 'rmgreen',
      params: { type: 'averageNeutral', amount: 0.45, preserveLightness: true },
    });
    // (the step does not run on a greyscale image: neither does the stage)
    expect(() => stage?.request({ amount: 0.7 }, GREY)).toThrow(/colour image/);
  });

  it('Saturation is one, on a colour image, through its mask; with a background threshold only where it has the whole image', () => {
    const stage = liveStageOf(SATU.id);
    expect(stage).toMatchObject({ input: 'in_image', output: 'out_image', mask: 'in_mask' });
    expect(stage?.request({ amount: 0.5, backgroundFactor: 0, hueRange: 'cyan' }, COLOUR)).toEqual({
      kernel: 'saturation',
      params: { amount: 0.5, threshold: 0, range: 3 },
    });
    // (the threshold is of the green of the whole image arriving, which a step drawn after another does not have)
    expect(stage?.readsWhole?.({ amount: 0.5, backgroundFactor: 1 })).toBe(true);
    expect(stage?.readsWhole?.({ amount: 0.5, backgroundFactor: 0 })).toBe(false);
    expect(() => stage?.request({ amount: 0.5, backgroundFactor: 1 }, COLOUR)).toThrow(/background threshold/);
    // with it, the threshold is Siril's: the factor times the median and deviation of the green, as Siril has them
    const green = { values: WHOLE.channels[1] ?? new Float32Array(0), width: WIDTH, height: HEIGHT };
    const threshold = 1.5 * ((sirilStatistic(green, 'median') ?? 0) + (sirilStatistic(green, 'sdev') ?? 0));
    expect(stage?.request({ amount: 0.5, backgroundFactor: 1.5, hueRange: 'cyan' }, COLOUR, WHOLE)).toEqual({
      kernel: 'saturation',
      params: { amount: 0.5, threshold, range: 3 },
    });
    expect(() => stage?.request({ amount: 0.5, backgroundFactor: 0 }, GREY)).toThrow(/colour image/);
  });

  it('Pixel math is one of its image and of its other images as they are, and a statistic of the first only where it has the whole image', () => {
    const stage = liveStageOf(PM.id);
    expect(stage?.without).toBeUndefined();
    expect(stage?.others).toEqual(['in_i2', 'in_i3', 'in_i4', 'in_i5', 'in_i6', 'in_i7', 'in_i8', 'in_i9', 'in_i10']);
    const params = { expressionRed: 'k*I1', expressionGreen: 'I1', expressionBlue: 'I1', singleExpression: false, parameters: 'k = 0.5' };
    const request = stage?.request(params, COLOUR);
    expect(request?.kernel).toBe('pixelMath');
    expect(request?.params).toMatchObject({
      names: ['I1'],
      counts: { I1: 3 },
      statistics: {},
      settings: { parameters: 'k = 0.5', singleExpression: false },
    });
    // what Siril would refuse, a statistic of the whole image, a colour result of a grey image: the step is generated
    expect(() => stage?.request({ ...params, expressionRed: 'k*(' }, COLOUR)).toThrow();
    expect(() => stage?.request({ ...params, parameters: 'k=' + ',' }, COLOUR)).toThrow(/parameters/);
    expect(() => stage?.request({ ...params, expressionRed: 'I1 - med(I1)' }, COLOUR)).toThrow(/statistic/);
    expect(stage?.readsWhole?.({ ...params, expressionRed: 'I1 - med(I1)' })).toBe(true);
    expect(stage?.readsWhole?.(params)).toBe(false);
    // given the whole image, the statistics are Siril's, of every pixel of each channel
    const withStatistics = stage?.request({ ...params, expressionRed: 'I1 - med(I1) + 0*noise(I1)' }, COLOUR, WHOLE);
    const of = (c: number, statistic: 'median' | 'noise'): number | undefined =>
      sirilStatistic({ values: WHOLE.channels[c] ?? new Float32Array(0), width: WIDTH, height: HEIGHT }, statistic);
    expect(withStatistics?.params).toMatchObject({
      statistics: { 'I1:0:median': of(0, 'median'), 'I1:2:median': of(2, 'median'), 'I1:1:noise': of(1, 'noise') },
    });
    // three expressions on a grey image make a colour one
    expect(stage?.request(params, GREY).channels).toBe(3);
    expect(stage?.request(params, COLOUR).channels).toBeUndefined();
    // two grey images into a palette: the one arriving first among the drawing's images, wherever it arrives
    const palette = {
      singleExpression: false,
      expressionRed: 'max(I1, I2)',
      expressionGreen: 'k*I1',
      expressionBlue: 'k*I2',
      parameters: 'k = 0.5',
    };
    const onFirst = stage?.request(palette, GREY, undefined, [GREY]);
    expect(onFirst).toMatchObject({ kernel: 'pixelMath', channels: 3, params: { names: ['I1', 'I2'], counts: { I1: 1, I2: 1 } } });
    const onSecond = stage?.request(palette, GREY, undefined, [GREY], undefined, undefined, 1);
    expect(onSecond?.params).toMatchObject({ names: ['I2', 'I1'], counts: { I1: 1, I2: 1 } });
    // an image the formula names that is not connected: what Siril would refuse
    expect(() => stage?.request(palette, GREY)).toThrow();
    // a statistic of another image than the one arriving: only its picture is had, so the step is generated
    expect(() => stage?.request({ expression: 'I1 - med(I2)' }, GREY, WHOLE, [GREY])).toThrow(/another image/);
    expect(stage?.request({ expression: 'I1*2', rescale: true }, GREY).kernel).toBe('pixelMath');
  });

  it('the stretches are: the generalised hyperbolic one, the histogram ones, the arcsinh one and the curves', () => {
    expect(liveStageOf(GHT.id)?.request({ strength: 2, symmetryPoint: 0.1 }, COLOUR).kernel).toBe('ghs');
    expect(liveStageOf(MTF.id)?.request({}, COLOUR).kernel).toBe('histogram');
    expect(liveStageOf(MTF.id)?.request({ mid: 0.25, channels: 'RG' }, COLOUR).params).toEqual({
      low: 0,
      mid: 0.25,
      high: 1,
      channels: 'RG',
    });
    expect(liveStageOf(ASINH.id)?.request({ stretch: 50, blackPoint: 0.001 }, COLOUR)).toEqual({
      kernel: 'arcsinh',
      params: { stretch: 50, blackPoint: 0.001, human: false },
    });
    expect(liveStageOf(CURVES.id)?.request({}, COLOUR).kernel).toBe('curves');
  });

  it('a stretch whose settings are found from the image is worked out from its statistics', () => {
    const stage = liveStageOf(GHT.id);
    expect(stage?.readsStatistics?.({ strength: 2 })).toBe(false);
    expect(stage?.readsStatistics?.({ autoStretch: true })).toBe(true);
    expect(stage?.readsStatistics?.({ stretch: 'linstretch', autoBlackPoint: true })).toBe(true);
    const request = stage?.request(
      { autoStretch: true, targetBackground: 0.25 },
      { ...COLOUR, channels: [0, 1, 2].map(() => ({ ...channel, median: 0.01 })) },
    );
    expect(request?.params).toMatchObject({ symmetryPoint: 0.01, autoStretch: true });
  });

  it('a step Siril could not run with its settings is not worked out either: it says what the step would', () => {
    // a black point that leaves nothing, a midtones balance Siril refuses
    expect(() => liveStageOf(GHT.id)?.request({ stretch: 'linstretch', blackPoint: 1 }, COLOUR)).toThrow(/leaves nothing/);
    expect(() => liveStageOf(MTF.id)?.request({ mid: 1 }, COLOUR)).toThrow(/above 0 and below 1/);
  });

  it('Background neutralization is one, on a colour image, only where it has the whole image', () => {
    const stage = liveStageOf(NEUTRALIZE.id);
    expect(stage).toMatchObject({ input: 'in_image', output: 'out_image' });
    expect(stage?.mask).toBeUndefined();
    expect(stage?.readsWhole?.({})).toBe(true);
    const settings = RUNS[1]?.settings ?? { left: 0, top: 0, width: 0, height: 0, low: 0, high: 0.1 };
    const params: Readonly<Record<string, unknown>> = { ...settings };
    expect(stage?.request(params, COLOUR, WHOLE)).toEqual({ kernel: 'neutralize', params: neutralDrawing(WHOLE, settings) });
    // (drawn after another step, it has only the image's statistics; and the step does not run on a grey image)
    expect(() => stage?.request(params, COLOUR)).toThrow(/region of the whole image arriving/);
    expect(() => stage?.request(params, GREY, WHOLE)).toThrow(/colour image/);
    expect(() => stage?.request({ ...params, left: 500, width: 10 }, COLOUR, WHOLE)).toThrow(/outside the image/);
  });

  it('Colourize is one, of a grey image or a colour one, and makes three channels of it', () => {
    const stage = liveStageOf(COLORIZE.id);
    expect(stage).toMatchObject({ input: 'in_image', output: 'out_image' });
    const drawn = { kernel: 'colorize', params: { hue: 30, saturation: 0.25 }, channels: 3 };
    expect(stage?.request({ hue: 30, saturation: 0.25 }, GREY)).toEqual(drawn);
    expect(stage?.request({ hue: 390, saturation: 0.25 }, COLOUR)).toEqual(drawn);
    expect(() => stage?.request({}, { channels: [channel, channel], stretch: null })).toThrow(/two channels/);
  });

  it('Blend images is one, on A, with the images connected to its other inputs after it', () => {
    const stage = liveStageOf(BLEND.id);
    expect(stage).toMatchObject({ input: 'in_a', output: 'out_image' });
    expect(stage?.others).toEqual(['in_b', 'in_c', 'in_d', 'in_e', 'in_f', 'in_g', 'in_h']);
    // B and D connected: the expression names them by their slots, the drawing reads them in that order
    const drawn = stage?.request({ mode: 'sum', wa: 1, wb: 2, wd: 1, normalize: true }, COLOUR, undefined, [COLOUR, undefined, COLOUR]);
    expect(drawn?.kernel).toBe('pixelMath');
    expect(drawn?.params).toMatchObject({ names: ['I1', 'I2', 'I4'], counts: { I1: 3, I2: 3, I4: 3 }, clip: true });
    expect(drawn?.channels).toBeUndefined();
    // a grey image blended with colour stars is in colour
    expect(stage?.request({ mode: 'screen' }, GREY, undefined, [COLOUR])?.channels).toBe(3);
    expect(() => stage?.request({}, COLOUR, undefined, [])).toThrow(/image on B/);
  });

  it('Channel combination is one, on R, with G and B after it: each image times its weight, a channel with none black', () => {
    const stage = liveStageOf(RGBCOMP.id);
    expect(stage).toMatchObject({ input: 'in_r', output: 'out_image', others: ['in_g', 'in_b'] });
    const drawn = stage?.request({ kR: 1, kG: 0.9, kB: 1.1 }, GREY, undefined, [GREY, GREY]);
    expect(drawn?.kernel).toBe('pixelMath');
    expect(drawn?.channels).toBe(3);
    expect(drawn?.params).toMatchObject({
      names: ['I1', 'I2', 'I3'],
      counts: { I1: 1, I2: 1, I3: 1 },
      clip: true,
      settings: { singleExpression: false, expressionRed: 'I1*1', expressionGreen: 'I2*0.9', expressionBlue: 'I3*1.1' },
    });
    // reached on G (the image that changes), nothing on B: the drawing's first image is G's
    const onG = stage?.request({ kG: 2 }, GREY, undefined, [GREY, undefined], undefined, undefined, 1);
    expect(onG?.params).toMatchObject({
      names: ['I2', 'I1'],
      settings: { expressionRed: 'I1*1', expressionGreen: 'I2*2', expressionBlue: '0' },
    });
    expect(() => stage?.request({}, GREY, undefined, [COLOUR, GREY])).toThrow(/image on G is in colour/);
  });

  it('Flatten large scales is one, its large scales made of the whole image and kept, placed where a part is', () => {
    const stage = liveStageOf(FLATTEN.id);
    expect(stage).toMatchObject({ input: 'in_image', output: 'out_image' });
    expect(stage?.readsWhole?.({})).toBe(true);
    expect(() => stage?.request({}, COLOUR)).toThrow(/whole image arriving/);
    const drawn = stage?.request({ share: 0.4, sigma: 32 }, COLOUR, WHOLE);
    expect(drawn?.kernel).toBe('flatten');
    expect(drawn?.params).toMatchObject({ share: 0.4, place: WHOLE_IMAGE });
    const expected = WHOLE.channels.map((channel) => largeScalesOf(channel, WHOLE.width, WHOLE.height, 32));
    expect((drawn?.params as { scales: unknown }).scales).toEqual(expected);
    // another share: the same large scales, not made again; another blur: others, under another key
    const again = stage?.request({ share: 0.9, sigma: 32 }, COLOUR, WHOLE);
    expect((again?.params as { scales: readonly unknown[] }).scales[0]).toBe((drawn?.params as { scales: readonly unknown[] }).scales[0]);
    const other = stage?.request({ share: 0.4, sigma: 40 }, COLOUR, WHOLE);
    expect((other?.params as { key: string }).key).not.toBe((drawn?.params as { key: string }).key);
    // a part zoomed in on is placed in the whole image
    expect(stage?.request({}, COLOUR, WHOLE, [], { left: 5, top: 7, step: 2 })?.params).toMatchObject({
      place: { left: 5, top: 7, step: 2 },
    });
  });

  it('a step of any other tool is not', () => {
    expect(liveStageOf(CROP.id)).toBeUndefined();
  });
});
