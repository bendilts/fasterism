import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { toRgba } from '@fasterism/shared/picture/stretch';
import { LiveValuesPicture, type ValuedPicture } from './live-values-picture';
import { cropBox, cropFromDrag, relativeTo, within, WHOLE, type Crop } from './picture-crop';
import { PictureData } from './picture-values';
import { cutOut } from './sketch-testing';

/** Two crops the same but for rounding. */
const near = (actual: Crop, wanted: Crop) => {
  for (const key of ['x', 'y', 'w', 'h'] as const) expect(actual[key]).toBeCloseTo(wanted[key], 9);
};

describe('the parts of an image a live picture zooms in on', () => {
  it('turns a rectangle drawn on what is seen into a part of the whole image, and a click into one four times closer', () => {
    const half: Crop = { x: 0.5, y: 0, w: 0.5, h: 0.5 };
    expect(within(half, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 })).toEqual({ x: 0.75, y: 0.25, w: 0.25, h: 0.25 });
    expect(relativeTo(half, { x: 0.75, y: 0.25, w: 0.25, h: 0.25 })).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    // a drag from either corner
    near(cropFromDrag(WHOLE, { x: 0.6, y: 0.8 }, { x: 0.2, y: 0.4 }, 4000, 4000, false), { x: 0.2, y: 0.4, w: 0.4, h: 0.4 });
    // a click: a quarter of what is seen, about the point, kept on the image
    near(cropFromDrag(WHOLE, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 4000, 4000, true), { x: 0.375, y: 0.375, w: 0.25, h: 0.25 });
    near(cropFromDrag(WHOLE, { x: 0.02, y: 0.98 }, { x: 0.02, y: 0.98 }, 4000, 4000, true), { x: 0, y: 0.75, w: 0.25, h: 0.25 });
    // within a part, closer still; and never under LEAST_CROP_PIXELS of the image
    const close = cropFromDrag({ x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, { x: 0, y: 0 }, { x: 0.01, y: 0.01 }, 1000, 1000, false);
    expect([close.w, close.h]).toEqual([0.048, 0.048]);
    // in pixels: whole ones, within the image
    expect(cropBox({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 }, 6217, 3733)).toEqual({ left: 1554, top: 1866, right: 4663, bottom: 3733 });
  });
});

const STATISTICS: PictureStatistics = {
  channels: [{ median: 0.01, mad: 0.002, minimum: 0, maximum: 1, mean: 0.02 }],
  stretch: null,
};
/** A greyscale image of 200 × 200 pixels, each a value of its own (its column and row). */
const BIG: PictureValues = {
  width: 200,
  height: 200,
  channels: [Float32Array.from({ length: 200 * 200 }, (_, i) => ((i % 200) + Math.floor(i / 200)) / 400)],
};

describe('a live picture zoomed in on a part', () => {
  let fixture: ComponentFixture<LiveValuesPicture<readonly ValuedPicture[]>>;
  let page: HTMLElement;
  let frames: Map<number, FrameRequestCallback>;
  let put: { width: number; height: number; data: number[] }[];
  let asked: string[];
  let cropFails: boolean;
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
  const canvas = () => {
    const element = page.querySelector('canvas');
    if (!element) throw new Error('no canvas');
    return element;
  };
  const button = (label: string) => {
    const found = [...page.querySelectorAll<HTMLButtonElement>('.zoom button')].find((each) => each.textContent.trim() === label);
    if (!found) throw new Error(`no button ${label}`);
    return found;
  };
  const said = () => [...page.querySelectorAll('p')].map((p) => p.textContent.trim());
  /** The picture as it is: what is drawn is the values loaded. */
  const draw = ([picture]: readonly ValuedPicture[], target: ImageData): void => {
    if (!picture) throw new Error('no picture');
    toRgba(picture.values.channels, null, target.data);
  };
  /** A press, a move and a let go on the picture, at these places of its 200 × 200 screen pixels. */
  const drag = (from: readonly [number, number], to: readonly [number, number]) => {
    const view = page.querySelector<HTMLElement>('.view');
    if (!view) throw new Error('no view');
    Object.defineProperty(view, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) }),
    });
    const at = (type: string, [x, y]: readonly [number, number]) =>
      canvas().dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y }));
    at('pointerdown', from);
    at('pointermove', to);
    at('pointerup', to);
  };

  beforeEach(async () => {
    frames = new Map();
    put = [];
    asked = [];
    cropFails = false;
    let next = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++next, callback);
      return next;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const context = {
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: (target: { width: number; height: number; data: Uint8ClampedArray }) =>
        put.push({ width: target.width, height: target.height, data: [...target.data] }),
    };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => context });
    const data: Pick<PictureData, 'whole' | 'statistics' | 'crop' | 'size'> = {
      whole: async () => BIG,
      size: async () => ({ width: BIG.width, height: BIG.height }),
      statistics: async () => STATISTICS,
      crop: async (url, crop) => {
        asked.push(`crop of ${url} at ${[crop.x, crop.y, crop.w, crop.h].join(',')}`);
        if (cropFails) throw new Error('404');
        return cutOut(BIG, crop);
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: PictureData, useValue: data }] });
    fixture = TestBed.createComponent<LiveValuesPicture<readonly ValuedPicture[]>>(LiveValuesPicture);
    page = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('urls', ['/api/pictures/abc']);
    fixture.componentRef.setInput('read', (pictures: readonly ValuedPicture[]) => pictures);
    fixture.componentRef.setInput('draw', draw);
    fixture.componentRef.setInput('hint', 'Hold to compare');
    fixture.componentRef.setInput('held', 'As it arrives.');
    fixture.detectChanges();
    await settle();
    frame();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (getContext) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', getContext);
  });

  it('loads a part at full size once it is drawn, shows the picture enlarged meanwhile, and goes back to the whole', async () => {
    expect([canvas().width, canvas().height]).toEqual([200, 200]);
    expect(button('Whole image').disabled).toBe(true);

    button('Zoom in').click();
    await settle();
    expect(button('Zoom in').getAttribute('aria-pressed')).toBe('true');
    // a press only draws the part now: it does not compare
    drag([50, 100], [150, 150]);
    fixture.detectChanges();
    expect(asked).toEqual(['crop of /api/pictures/abc at 0.25,0.5,0.5,0.25']);
    expect(button('Zoom in').getAttribute('aria-pressed')).toBe('false');

    await settle();
    frame();
    // the part, at its own pixels: 100 × 50 of the image
    expect([canvas().width, canvas().height]).toEqual([100, 50]);
    const expected = new Uint8ClampedArray(100 * 50 * 4);
    toRgba(cutOut(BIG, { x: 0.25, y: 0.5, w: 0.5, h: 0.25 }).channels, null, expected);
    expect(put.at(-1)?.data).toEqual([...expected]);
    expect(said()).toContain('Live, a part at the image’s full resolution. Hold it to compare.');
    expect(page.querySelector('.size')?.textContent.trim()).toBe('100 × 50 px');
    expect(canvas().classList.contains('placed')).toBe(false);

    // back to the whole: what was loaded of it before, at once
    button('Whole image').click();
    await settle();
    frame();
    expect([canvas().width, canvas().height]).toEqual([200, 200]);
    expect(button('Whole image').disabled).toBe(true);
  });

  it('enlarges what it has while a part is coming, and says so', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const data = TestBed.inject(PictureData);
    const crop = data.crop.bind(data);
    vi.spyOn(data, 'crop').mockImplementation(async (url, part) => (await gate, crop(url, part)));
    button('Zoom in').click();
    await settle();
    // a click: four times closer, about the middle
    drag([100, 100], [100, 100]);
    await settle();
    expect(said()).toContain('Loading that part at full resolution…');
    expect(canvas().classList.contains('placed')).toBe(true);
    expect(canvas().style.width).toBe('400%');
    expect(canvas().style.left).toBe('-150%');
    release?.();
    await settle();
    expect(canvas().classList.contains('placed')).toBe(false);
  });

  it('stays as it was, and says so, when the part cannot be had', async () => {
    cropFails = true;
    button('Zoom in').click();
    await settle();
    drag([0, 0], [100, 100]);
    await settle();
    frame();
    expect([canvas().width, canvas().height]).toEqual([200, 200]);
    expect(said().some((line) => line.startsWith('That part could not be had at full resolution'))).toBe(true);
    expect(button('Whole image').disabled).toBe(true);
  });
});
