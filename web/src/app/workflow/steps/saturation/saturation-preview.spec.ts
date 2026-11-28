import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { sirilStatistic } from '@fasterism/shared/tool/sirilpm-statistics';
import { PictureData } from '../picture-values';
import { renderSaturation, type SaturationSettings } from './satu';
import { SaturationPreview } from './saturation-preview';

/** A stretched colour image of 2 by 2: a grey sky, a dim and a bright coloured pixel, and a bright grey one. */
const COLOUR: PictureValues = {
  width: 2,
  height: 2,
  channels: [Float32Array.from([0.1, 0.3, 0.8, 0.9]), Float32Array.from([0.1, 0.2, 0.4, 0.9]), Float32Array.from([0.1, 0.25, 0.3, 0.9])],
};
const GREY: PictureValues = { width: 2, height: 1, channels: [Float32Array.from([0.1, 0.5])] };
const STATISTICS: PictureStatistics = {
  channels: [0, 1, 2].map(() => ({ median: 0.2, mad: 0.1, minimum: 0, maximum: 1, mean: 0.3 })),
  stretch: null,
};
const level = (value: number): number => new Uint8ClampedArray([value * 255])[0] ?? 0;

// jsdom has no canvas to draw on: one that notes what is put on it stands in.
describe('the picture of a Saturation step', () => {
  let fixture: ComponentFixture<SaturationPreview>;
  let page: HTMLElement;
  let frames: Map<number, FrameRequestCallback>;
  let put: number[][];
  const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  const frame = () => {
    const waiting = [...frames.values()];
    frames.clear();
    for (const callback of waiting) callback(0);
  };
  const show = async (url: string, settings: SaturationSettings) => {
    fixture.componentRef.setInput('url', url);
    fixture.componentRef.setInput('settings', settings);
    await settle();
    frame();
    await settle();
    frame();
  };
  /** What the step makes of the image with this threshold, as the picture shows it. */
  const expected = (amount: number, threshold: number): number[] => {
    const out = COLOUR.channels.map((channel) => new Float32Array(channel.length));
    renderSaturation(COLOUR.channels, { amount, threshold, range: 6 }, out);
    return [0, 1, 2, 3].flatMap((i) => [...out.map((channel) => level(channel[i] ?? 0)), 255]);
  };

  beforeEach(() => {
    frames = new Map();
    put = [];
    let next = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++next, callback);
      return next;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const context = {
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (target: { data: Uint8ClampedArray }) => put.push([...target.data]),
    };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => context });
    const data: Pick<PictureData, 'whole' | 'statistics'> = {
      whole: async (url) => (url.includes('grey') ? GREY : COLOUR),
      statistics: async (url) => (url.includes('grey') ? { channels: STATISTICS.channels.slice(0, 1), stretch: null } : STATISTICS),
    };
    TestBed.configureTestingModule({ providers: [{ provide: PictureData, useValue: data }] });
    fixture = TestBed.createComponent(SaturationPreview);
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (getContext) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', getContext);
  });

  it('changes every pixel with no background factor', async () => {
    await show('/api/pictures/colour', { amount: 1, backgroundFactor: 0, hueRange: 'all' });
    expect(put.at(-1)).toEqual(expected(1, 0));
    expect(page.textContent).toContain('Every pixel is changed');
  });

  it('works the threshold out from the green of the whole image, as Siril does, and says what it is', async () => {
    await show('/api/pictures/colour', { amount: 1, backgroundFactor: 1, hueRange: 'all' });
    const green = { values: COLOUR.channels[1] ?? new Float32Array(0), width: 2, height: 2 };
    const threshold = (sirilStatistic(green, 'median') ?? 0) + (sirilStatistic(green, 'sdev') ?? 0);
    expect(put.at(-1)).toEqual(expected(1, threshold));
    // (the sky and the dim pixel are under it: left as they are)
    expect(put.at(-1)?.slice(0, 4)).toEqual([level(0.1), level(0.1), level(0.1), 255]);
    expect(page.textContent).toContain(`Only pixels of a lightness above ${threshold.toPrecision(4)} are changed`);
  });

  it('says that a greyscale image is not one the step takes', async () => {
    await show('/api/pictures/grey', { amount: 1, backgroundFactor: 0, hueRange: 'all' });
    expect(page.querySelector('.warning')?.textContent).toContain('takes colour images only');
  });
});
