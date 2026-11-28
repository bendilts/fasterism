import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { MaskOverlay } from './mask-overlay';

interface Pixels {
  readonly width: number;
  readonly height: number;
  /** One grey level per pixel. */
  readonly levels: readonly number[];
}

/** The pictures there are to load, by address. */
const PICTURES: Readonly<Record<string, Pixels>> = {
  '/image.jpg': { width: 2, height: 1, levels: [0, 100] },
  '/other-image.jpg': { width: 2, height: 1, levels: [200, 50] },
  // black over the first pixel of the image, white over the second
  '/mask.jpg': { width: 2, height: 1, levels: [0, 255] },
  // twice the size of the image: the centres of the image's pixels fall in the second and fourth pixel of its
  // second row, so brought to the image's size it is white then black
  '/big-mask.jpg': { width: 4, height: 2, levels: [9, 9, 9, 9, 9, 255, 9, 0] },
};

// jsdom loads no pictures and has no canvas to draw on, so both are stood in for: a picture "loads" a moment
// after it is given its address, if it is one of those above, and a canvas hands out the pixels of the
// picture last drawn on it and notes what is put on it.
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  pixels: Pixels | undefined;
  get naturalWidth(): number {
    return this.pixels?.width ?? 0;
  }
  get naturalHeight(): number {
    return this.pixels?.height ?? 0;
  }
  set src(url: string) {
    loads.push(url);
    this.pixels = PICTURES[url];
    queueMicrotask(() => (this.pixels ? this.onload?.() : this.onerror?.()));
  }
}

/** Every address a picture was asked for at, in order. */
let loads: string[];

describe('MaskOverlay', () => {
  let fixture: ComponentFixture<MaskOverlay>;
  let page: HTMLElement;
  /** What was put on the canvas, newest last: its size and its pixels as [red, green, blue, alpha]. */
  let put: { width: number; height: number; pixels: number[][] }[];
  const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');

  const settle = async () => {
    // (a turn of the event loop: the pictures load in promises that Angular does not wait for)
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const canvas = () => {
    const element = page.querySelector('canvas');
    if (!element) throw new Error('no canvas');
    return element;
  };
  const show = async (image: string, mask: string) => {
    fixture.componentRef.setInput('image', image);
    fixture.componentRef.setInput('mask', mask);
    fixture.componentRef.setInput('label', 'Curves: the image arriving, with its mask');
    fixture.detectChanges();
    await settle();
  };

  beforeEach(() => {
    loads = [];
    put = [];
    vi.stubGlobal('Image', FakeImage);
    const contexts = new WeakMap<HTMLCanvasElement, unknown>();
    const contextOf = (owner: HTMLCanvasElement) => {
      let on: Pixels | undefined;
      const blank = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
      return {
        drawImage: (image: FakeImage) => (on = image.pixels),
        getImageData: () => {
          if (!on) throw new Error('nothing was drawn');
          return {
            width: on.width,
            height: on.height,
            data: Uint8ClampedArray.from(on.levels.flatMap((level) => [level, level, level, 255])),
          };
        },
        createImageData: blank,
        putImageData: (target: { width: number; height: number; data: Uint8ClampedArray }) => {
          const pixels: number[][] = [];
          for (let at = 0; at < target.data.length; at += 4) pixels.push([...target.data.slice(at, at + 4)]);
          // (as a canvas does, only what fits the canvas as it is sized then is kept: the size is noted)
          put.push({ width: owner.width, height: owner.height, pixels });
        },
      };
    };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value(this: HTMLCanvasElement) {
        let context = contexts.get(this);
        if (!context) contexts.set(this, (context = contextOf(this)));
        return context;
      },
    });
    fixture = TestBed.createComponent(MaskOverlay);
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (getContext) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', getContext);
  });

  it('shows nothing while the pictures load, then the image with what the mask protects in red', async () => {
    fixture.componentRef.setInput('image', '/image.jpg');
    fixture.componentRef.setInput('mask', '/mask.jpg');
    fixture.componentRef.setInput('label', 'Curves: the image arriving, with its mask');
    fixture.detectChanges();
    expect(canvas().hidden).toBe(true);
    expect(page.querySelector('p')).toBeNull();
    expect(put).toEqual([]);

    await settle();
    expect(loads).toEqual(['/image.jpg', '/mask.jpg']);
    expect(canvas().hidden).toBe(false);
    // the first pixel is protected (black in the mask): 255 × 0.6 of red on its black; the second is the image
    expect(put).toEqual([
      {
        width: 2,
        height: 1,
        pixels: [
          [153, 0, 0, 255],
          [100, 100, 100, 255],
        ],
      },
    ]);
    // and it is a picture with a name, where it is not seen
    expect(canvas().getAttribute('role')).toBe('img');
    expect(canvas().getAttribute('aria-label')).toBe('Curves: the image arriving, with its mask');
    expect(canvas().title).toBe('Curves: the image arriving, with its mask');
  });

  it('follows the way round, the colour and the opacity without loading anything anew', async () => {
    await show('/image.jpg', '/mask.jpg');
    fixture.componentRef.setInput('inverted', true);
    await settle();
    // now white protects: the second pixel, 100 + 155 × 0.6 and 100 × 0.4
    expect(put.at(-1)?.pixels).toEqual([
      [0, 0, 0, 255],
      [193, 40, 40, 255],
    ]);
    fixture.componentRef.setInput('colour', [0, 0, 255]);
    fixture.componentRef.setInput('opacity', 1);
    await settle();
    expect(put.at(-1)?.pixels).toEqual([
      [0, 0, 0, 255],
      [0, 0, 255, 255],
    ]);
    expect(put.length).toBe(3);
    expect(loads).toEqual(['/image.jpg', '/mask.jpg']);
  });

  it('has the size of the image, and brings a mask of another size to it', async () => {
    await show('/image.jpg', '/big-mask.jpg');
    // the first pixel is let through, the second protected: 100 + 155 × 0.6 and 100 × 0.4
    expect(put).toEqual([
      {
        width: 2,
        height: 1,
        pixels: [
          [0, 0, 0, 255],
          [193, 40, 40, 255],
        ],
      },
    ]);
    expect([canvas().width, canvas().height]).toEqual([2, 1]);
  });

  it('loads anew for other pictures, and shows nothing of the old ones meanwhile', async () => {
    await show('/image.jpg', '/mask.jpg');
    fixture.componentRef.setInput('image', '/other-image.jpg');
    fixture.detectChanges();
    expect(canvas().hidden).toBe(true);
    await settle();
    expect(canvas().hidden).toBe(false);
    // 200 under the mask's black pixel: 200 + 55 × 0.6, 200 × 0.4; and 50 under its white one
    expect(put.at(-1)?.pixels).toEqual([
      [233, 80, 80, 255],
      [50, 50, 50, 255],
    ]);
    expect(loads.slice(2)).toEqual(['/other-image.jpg', '/mask.jpg']);
  });

  it('says so when a picture cannot be loaded, and recovers with ones that can', async () => {
    await show('/image.jpg', '/gone.jpg');
    expect(page.querySelector('[role="alert"]')?.textContent.trim()).toBe(
      'The mask could not be laid over the image: a picture did not load.',
    );
    expect(canvas().hidden).toBe(true);
    expect(put).toEqual([]);

    await show('/image.jpg', '/mask.jpg');
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(canvas().hidden).toBe(false);
    expect(put.length).toBe(1);
  });

  it('drops pictures that were overtaken by others before they loaded', async () => {
    fixture.componentRef.setInput('image', '/image.jpg');
    fixture.componentRef.setInput('mask', '/gone.jpg');
    fixture.componentRef.setInput('label', 'It');
    fixture.detectChanges();
    // (before the first pair has loaded, or failed to)
    fixture.componentRef.setInput('mask', '/mask.jpg');
    fixture.detectChanges();
    await settle();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(put.length).toBe(1);
  });
});
