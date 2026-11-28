import { TestBed } from '@angular/core/testing';
import { autoStretch, statisticsOf, toRgba } from '@fasterism/shared/picture/stretch';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { curveOf, curvesSettingsOf } from '@fasterism/shared/tool/curves';
import { CombinationPreview } from '../combination/combination-preview';
import { renderCombination } from '../combination/render';
import { CurvesPreview } from '../curves/curves-preview';
import { renderCurves } from '../curves/curves-render';
import { PictureData } from '../picture-values';
import { fakeCanvas, fakePictureData, type FakeCanvas } from '../sketch-testing';

// The previews that were once drawn from the 8-bit pictures of the images and are now worked out by the sketch
// engine from their real values: what they put on the canvas is what their arithmetic makes of the values.

/** A stretched colour image of 2 by 2 pixels. */
const COLOUR: PictureValues = {
  width: 2,
  height: 2,
  channels: [Float32Array.from([0.8, 0.2, 0.5, 0.1]), Float32Array.from([0.4, 0.6, 0.5, 0.3]), Float32Array.from([0.2, 0.3, 0.5, 0.9])],
};
const STRETCHED: PictureStatistics = { channels: COLOUR.channels.map(statisticsOf), stretch: null };
/** The same image, linear: its own picture has a screen stretch. */
const LINEAR: PictureValues = { ...COLOUR, channels: COLOUR.channels.map((channel) => channel.map((value) => value / 100)) };
const LINEAR_STATISTICS: PictureStatistics = {
  channels: LINEAR.channels.map(statisticsOf),
  stretch: autoStretch(LINEAR.channels.map(statisticsOf)),
};
/** Three greyscale images, each a channel of COLOUR. */
const channel = (c: number): PictureValues => ({ width: 2, height: 2, channels: [COLOUR.channels[c] ?? new Float32Array(4)] });

describe('the previews worked out from real values', () => {
  let canvas: FakeCanvas;

  const drawn = async (fixture: { whenStable(): Promise<unknown>; detectChanges(): void }): Promise<number[] | undefined> => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    }
    canvas.frame();
    return canvas.put.at(-1)?.data;
  };
  const picture = (channels: readonly Float32Array[], stretch: PictureStatistics['stretch'] = null): number[] => {
    const target = new Uint8ClampedArray(16);
    toRgba(channels, stretch, target);
    return [...target];
  };
  const out = (count = 3): Float32Array[] => Array.from({ length: count }, () => new Float32Array(4));

  beforeEach(() => {
    canvas = fakeCanvas();
    const data = fakePictureData({
      '/api/pictures/colour': { values: COLOUR, statistics: STRETCHED },
      '/api/pictures/linear': { values: LINEAR, statistics: LINEAR_STATISTICS },
      '/api/pictures/r': { values: channel(0), statistics: STRETCHED },
      '/api/pictures/g': { values: channel(1), statistics: STRETCHED },
      '/api/pictures/b': { values: channel(2), statistics: STRETCHED },
    });
    TestBed.configureTestingModule({ providers: [{ provide: PictureData, useValue: data }] });
  });

  afterEach(() => canvas.restore());

  it('Curves: the curve applied to the values, shown as they are; a straight curve passes a linear image on with its screen stretch', async () => {
    const fixture = TestBed.createComponent(CurvesPreview);
    const settings = curvesSettingsOf({
      points: [
        { x: 0, y: 1 },
        { x: 1, y: 0 },
      ],
    });
    fixture.componentRef.setInput('url', '/api/pictures/colour');
    fixture.componentRef.setInput('settings', settings);
    const expected = out();
    renderCurves(COLOUR.channels, settings, curveOf(settings), expected);
    expect(await drawn(fixture)).toEqual(picture(expected));

    fixture.componentRef.setInput('url', '/api/pictures/linear');
    fixture.componentRef.setInput('settings', curvesSettingsOf({}));
    expect(await drawn(fixture)).toEqual(picture(LINEAR.channels, autoStretch(LINEAR.channels.map(statisticsOf))));
  });

  it('Curves on red and blue alone: green as it arrived; with Preview off, the image as it arrives', async () => {
    const fixture = TestBed.createComponent(CurvesPreview);
    const settings = curvesSettingsOf({
      points: [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.9 },
        { x: 1, y: 1 },
      ],
      green: false,
    });
    fixture.componentRef.setInput('url', '/api/pictures/colour');
    fixture.componentRef.setInput('settings', settings);
    const expected = out();
    renderCurves(COLOUR.channels, settings, curveOf(settings), expected);
    expect(expected[1]).toEqual(COLOUR.channels[1]);
    const shown = await drawn(fixture);
    expect(shown).toEqual(picture(expected));
    expect(shown).not.toEqual(picture(COLOUR.channels));
    fixture.componentRef.setInput('applied', false);
    expect(await drawn(fixture)).toEqual(picture(COLOUR.channels));
  });

  it('Channel combination: the weighted channels of the real images put together, a linear one with a screen stretch of its own', async () => {
    const fixture = TestBed.createComponent(CombinationPreview);
    const combination = { weights: { r: 0.5, g: 1, b: 1.5, l: 1 } };
    fixture.componentRef.setInput('sources', { r: '/api/pictures/r', g: '/api/pictures/g', b: '/api/pictures/b' });
    fixture.componentRef.setInput('combination', combination);
    const [r, g, b] = COLOUR.channels;
    if (!r || !g || !b) throw new Error('no channels');
    const expected = out();
    renderCombination({ r, g, b }, expected, combination);
    expect(await drawn(fixture)).toEqual(picture(expected));
  });
});
