import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { LiveValuesPicture, type ValuedPicture } from './live-values-picture';
import { PictureData } from './picture-values';

/** What the test's `read` makes of the pictures: how many there were, and how wide the first was. */
interface Source {
  readonly count: number;
  readonly width: number;
}
type Draw = (source: Source, target: ImageData, comparing: boolean) => void | Promise<void>;

const STATISTICS: PictureStatistics = { channels: [{ median: 0.5, mad: 0.1, minimum: 0, maximum: 1, mean: 0.5 }], stretch: null };
/** Every image here is 4 by 2 pixels. */
const IMAGE: PictureValues = { width: 4, height: 2, channels: [new Float32Array(8)] };

// What every live picture shares (live-picture.ts), on the one made of it. jsdom has no canvas to draw on: one
// that notes what is done to it stands in; and the values of an image are had a moment after they are asked
// for (unless the address says they are missing).
describe('LivePictureBase', () => {
  let fixture: ComponentFixture<LiveValuesPicture<Source>>;
  let page: HTMLElement;
  /** The drawings waiting for a frame. */
  let frames: Map<number, FrameRequestCallback>;
  /** What was put on the canvas, and what `draw` was called with to make it. */
  let put: { width: number; height: number }[];
  let drawn: { by: string; source: Source; comparing: boolean }[];
  let loaded: Source[];
  const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');

  const settle = async () => {
    // (a turn of the event loop: the pictures load in promises that Angular does not wait for)
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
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
  const said = () => [...page.querySelectorAll('p')].map((p) => p.textContent.trim());
  /** A drawing that can be told from another by its name. */
  const draw =
    (by: string): Draw =>
    (source, _target, comparing) => {
      drawn.push({ by, source, comparing });
    };
  const show = async (
    urls: readonly string[],
    read = (pictures: readonly ValuedPicture[]): Source => ({ count: pictures.length, width: pictures[0]?.values.width ?? 0 }),
  ) => {
    fixture.componentRef.setInput('urls', urls);
    fixture.componentRef.setInput('read', read);
    fixture.componentRef.setInput('draw', draw('first'));
    fixture.componentRef.setInput('hint', 'Hold to see it plain');
    fixture.componentRef.setInput('held', 'Plain.');
    fixture.detectChanges();
  };

  beforeEach(() => {
    frames = new Map();
    put = [];
    drawn = [];
    loaded = [];
    let next = 0;
    // (Angular asks for frames of its own: they wait here with the drawings, and do nothing when their turn comes late)
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++next, callback);
      return next;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const pixels = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
    const context = {
      createImageData: pixels,
      putImageData: (target: { width: number; height: number }) => put.push({ width: target.width, height: target.height }),
    };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => context });

    const data: Pick<PictureData, 'whole' | 'statistics'> = {
      whole: async (url) => {
        if (url.includes('missing')) throw new Error('404');
        return IMAGE;
      },
      statistics: async () => STATISTICS,
    };
    TestBed.configureTestingModule({ providers: [{ provide: PictureData, useValue: data }] });
    fixture = TestBed.createComponent<LiveValuesPicture<Source>>(LiveValuesPicture);
    fixture.componentInstance.loaded.subscribe((source) => loaded.push(source));
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (getContext) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', getContext);
  });

  it('says that the pictures are loading, then shows what is drawn from them at the size of the first', async () => {
    await show(['/api/pictures/r', '/api/pictures/g', '/api/pictures/b']);
    expect(said()).toEqual(['Loading the pictures of the inputs…']);
    expect(canvas().hidden).toBe(true);
    expect(loaded).toEqual([]);

    await settle();
    expect(loaded).toEqual([{ count: 3, width: 4 }]);
    expect(canvas().hidden).toBe(false);
    expect(canvas().title).toBe('Hold to see it plain');
    expect(said()).toEqual(['Live, from every pixel of the image at full resolution. Hold it to compare.']);
    // nothing is drawn before a frame comes
    expect(drawn).toEqual([]);
    frame();
    expect(drawn).toEqual([{ by: 'first', source: { count: 3, width: 4 }, comparing: false }]);
    expect(put).toEqual([{ width: 4, height: 2 }]);
    expect([canvas().width, canvas().height]).toEqual([4, 2]);
  });

  it('speaks of one picture where there is one, and gives a warning once it has loaded', async () => {
    await show(['/api/pictures/in']);
    fixture.componentRef.setInput('warning', 'Mind the grey.');
    fixture.detectChanges();
    expect(said()).toEqual(['Loading the picture of the input…']);
    await settle();
    expect(said()).toEqual(['Live, from every pixel of the image at full resolution. Hold it to compare.', 'Mind the grey.']);
    expect(page.querySelector('[role="status"]')?.textContent.trim()).toBe('Mind the grey.');
  });

  it('draws once per frame, with the newest drawing, however often that changes in between', async () => {
    await show(['/api/pictures/in']);
    await settle();
    frame();
    drawn = [];
    put = [];

    for (const by of ['second', 'third', 'fourth']) {
      fixture.componentRef.setInput('draw', draw(by));
      await settle();
    }
    expect(drawn).toEqual([]);
    frame();
    expect(drawn.map(({ by }) => by)).toEqual(['fourth']);
    expect(put.length).toBe(1);

    // and not again until something changes
    await settle();
    frame();
    expect(drawn.length).toBe(1);
  });

  it('shows the picture without what the step does for as long as it is held', async () => {
    await show(['/api/pictures/in']);
    await settle();
    frame();
    drawn = [];

    for (const release of ['pointerup', 'pointerleave', 'pointercancel']) {
      canvas().dispatchEvent(new Event('pointerdown'));
      await settle();
      expect(said()).toEqual(['Plain.']);
      frame();
      canvas().dispatchEvent(new Event(release));
      await settle();
      expect(said()).toEqual(['Live, from every pixel of the image at full resolution. Hold it to compare.']);
      frame();
    }
    expect(drawn.map(({ comparing }) => comparing)).toEqual([true, false, true, false, true, false]);
  });

  it('says so when a picture cannot be loaded or will not do, draws nothing, and recovers with other pictures', async () => {
    await show(['/api/pictures/r', '/api/pictures/missing']);
    await settle();
    expect(page.querySelector('[role="alert"]')?.textContent.trim()).toBe(
      'The values of the input images are not there: generate the steps before again.',
    );
    expect(canvas().hidden).toBe(true);
    frame();
    expect(drawn).toEqual([]);
    expect(loaded).toEqual([]);

    fixture.componentRef.setInput('urls', ['/api/pictures/r']);
    fixture.detectChanges();
    expect(said()).toEqual(['Loading the picture of the input…']);
    await settle();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    frame();
    expect(drawn.length).toBe(1);

    // pictures that `read` turns down are as good as none
    await show(['/api/pictures/other'], () => {
      throw new Error('not enough pictures');
    });
    await settle();
    expect(said()).toEqual(['The values of the input image are not there: generate the step before again.']);
    expect(canvas().hidden).toBe(true);
  });

  it('keeps the picture it has while a drawing given as a promise is under way, and then does only the newest asked for meanwhile', async () => {
    await show(['/api/pictures/in']);
    await settle();
    frame();
    drawn = [];
    put = [];
    let finish: () => void = () => undefined;
    const slow: Draw = (source, _target, comparing) => {
      drawn.push({ by: 'slow', source, comparing });
      return new Promise<void>((resolve) => (finish = resolve));
    };
    fixture.componentRef.setInput('draw', slow);
    await settle();
    frame();
    expect(drawn.map(({ by }) => by)).toEqual(['slow']);
    // asked for while it is under way: none begins, however many frames come
    for (const by of ['second', 'third']) {
      fixture.componentRef.setInput('draw', draw(by));
      await settle();
      frame();
    }
    expect(drawn.map(({ by }) => by)).toEqual(['slow']);
    expect(put).toEqual([]);
    finish();
    await settle();
    expect(put.length).toBe(1);
    frame();
    expect(drawn.map(({ by }) => by)).toEqual(['slow', 'third']);
    expect(put.length).toBe(2);
  });
});
