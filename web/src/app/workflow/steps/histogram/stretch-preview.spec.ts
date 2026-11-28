import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { autoStretch, statisticsOf, stretched } from '@fasterism/shared/picture/stretch';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { DEFAULT_MTF, type MtfSettings } from '@fasterism/shared/tool/mtf';
import { PictureData } from '../picture-values';
import { StretchPreview } from './stretch-preview';

/** The screen stretch the engine gave the picture of the linear image. */
const SCREEN = { c0: 0.001, m: 0.01, c1: 1 };
const STATISTICS: PictureStatistics = {
  channels: [{ median: 0.002, mad: 0.0005, minimum: 0, maximum: 0.5, mean: 0.003 }],
  stretch: SCREEN,
};
/** A linear greyscale image of 2 by 2 pixels: all but black as it is. */
const LINEAR: PictureValues = { width: 2, height: 2, channels: [Float32Array.from([0.001, 0.002, 0.003, 0.5])] };
/** A colour image of 2 by 1. */
const COLOUR: PictureValues = {
  width: 2,
  height: 1,
  channels: [Float32Array.from([0.2, 0.5]), Float32Array.from([0.2, 0.5]), Float32Array.from([0.2, 0.5])],
};
const level = (value: number): number => new Uint8ClampedArray([value * 255])[0] ?? 0;

// jsdom has no canvas to draw on: one that notes what is put on it stands in.
describe('the picture of a histogram transformation', () => {
  let fixture: ComponentFixture<StretchPreview>;
  let page: HTMLElement;
  let frames: Map<number, FrameRequestCallback>;
  let put: number[][];
  const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');

  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const frame = () => {
    const waiting = [...frames.values()];
    frames.clear();
    for (const callback of waiting) callback(0);
  };
  const show = async (url: string, settings: MtfSettings) => {
    fixture.componentRef.setInput('url', url);
    fixture.componentRef.setInput('settings', settings);
    await settle();
    frame();
  };
  const greys = (drawn: number[] | undefined): number[] => (drawn ?? []).filter((_, at) => at % 4 === 0);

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
      whole: async (url) => (url.includes('colour') ? COLOUR : LINEAR),
      statistics: async () => STATISTICS,
    };
    TestBed.configureTestingModule({ providers: [{ provide: PictureData, useValue: data }] });
    fixture = TestBed.createComponent(StretchPreview);
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (getContext) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', getContext);
  });

  it('shows a stretch as it is, and what the levels leave linear with a screen stretch of its own, as the engine will', async () => {
    // untouched, or only the black point moved: still linear (execution/linearity.ts), so stretched for the screen
    await show('/api/pictures/linear', DEFAULT_MTF);
    const screen = (values: readonly number[]) => {
      const channel = Float32Array.from(values);
      const own = autoStretch([statisticsOf(channel)]);
      return [...channel].map((value) => level(own ? stretched(own, value) : value));
    };
    expect(greys(put[0])).toEqual(screen([...(LINEAR.channels[0] ?? [])]));
    expect(greys(put[0])).not.toEqual([0, 1, 1, 128]);
    await show('/api/pictures/linear', { ...DEFAULT_MTF, low: 0.0015 });
    expect(greys(put.at(-1))).toEqual(screen([0, (0.002 - 0.0015) / 0.9985, (0.003 - 0.0015) / 0.9985, (0.5 - 0.0015) / 0.9985]));
    put.length = 1;
    // with a stretch, each pixel is what the stretch makes of its value, and nothing more
    const stretch = { c0: 0.001, m: 0.004, c1: 1 };
    await show('/api/pictures/linear', { low: stretch.c0, mid: stretch.m, high: stretch.c1, channels: 'all' });
    expect(greys(put[1])).toEqual([...(LINEAR.channels[0] ?? [])].map((value) => level(stretched(stretch, value))));
    expect(greys(put[1])[1]).toBe(51);
  });

  it('shows the image as it arrives while it is held: as its own picture shows it, through the screen stretch', async () => {
    await show('/api/pictures/linear', { ...DEFAULT_MTF, mid: 0.25 });
    const canvas = page.querySelector('canvas');
    canvas?.dispatchEvent(new Event('pointerdown'));
    await settle();
    frame();
    expect(greys(put[1])).toEqual([...(LINEAR.channels[0] ?? [])].map((value) => level(stretched(SCREEN, value))));
    expect(page.textContent).toContain('As it arrives, as its own picture shows it.');
    canvas?.dispatchEvent(new Event('pointerup'));
    await settle();
    frame();
    expect(put[2]).toEqual(put[0]);
  });

  it('stretches the channels chosen of a colour image and leaves the others, and says what a mask would change', async () => {
    const stretch = { c0: 0.1, m: 0.25, c1: 1 };
    await show('/api/pictures/colour', { low: 0.1, mid: 0.25, high: 1, channels: 'RB' });
    const through = (value: number): number => level(stretched(stretch, value));
    expect(put[0]).toEqual([...[through(0.2), level(0.2), through(0.2), 255], ...[through(0.5), level(0.5), through(0.5), 255]]);
    expect(page.querySelector('.warning')).toBeNull();
    fixture.componentRef.setInput('masked', true);
    await settle();
    expect(page.querySelector('.warning')?.textContent).toContain('A mask is connected');
  });
});
