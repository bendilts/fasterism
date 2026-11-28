import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { PictureStatistics, PictureValues } from '@fasterism/shared/picture/values';
import { toRgba } from '@fasterism/shared/picture/stretch';
import { LiveValuesPicture, type ValuedPicture } from './live-values-picture';
import { PictureData } from './picture-values';
import { gpuDrew, gpuFailed, gpuRetry, gpuTrouble } from './sketch/gpu';

const STATISTICS: PictureStatistics = {
  channels: [{ median: 0.002, mad: 0.0005, minimum: 0, maximum: 0.5, mean: 0.003 }],
  stretch: { c0: 0.001, m: 0.01, c1: 1 },
};
/** A linear image of 2 by 2 pixels: all but black as it is. */
const SMALL: PictureValues = { width: 2, height: 2, channels: [Float32Array.from([0.001, 0.002, 0.003, 0.5])] };
/** Another of 4 by 2, in colour. */
const WIDE: PictureValues = {
  width: 4,
  height: 2,
  channels: [new Float32Array(8).fill(0.1), new Float32Array(8).fill(0.2), Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8])],
};

// jsdom has no canvas to draw on: one that notes what is put on it stands in.
describe('LiveValuesPicture', () => {
  let fixture: ComponentFixture<LiveValuesPicture<readonly ValuedPicture[]>>;
  let page: HTMLElement;
  let frames: Map<number, FrameRequestCallback>;
  let put: { width: number; height: number; data: number[] }[];
  /** What was asked of the pictures, in order. */
  let asked: string[];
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
  const canvas = () => {
    const element = page.querySelector('canvas');
    if (!element) throw new Error('no canvas');
    return element;
  };
  const said = () => [...page.querySelectorAll('p')].map((p) => p.textContent.trim());
  /** The sketch of a step that doubles every value; held, the image as it arrived. Shown through the screen stretch either way. */
  const draw = ([picture]: readonly ValuedPicture[], target: ImageData, comparing: boolean): void => {
    if (!picture) throw new Error('no picture');
    const channels = comparing ? picture.values.channels : picture.values.channels.map((channel) => channel.map((value) => value * 2));
    toRgba(channels, picture.statistics.stretch, target.data);
  };
  const show = (urls: readonly string[]) => {
    fixture.componentRef.setInput('urls', urls);
    fixture.componentRef.setInput('read', (pictures: readonly ValuedPicture[]) => pictures);
    fixture.componentRef.setInput('draw', draw);
    fixture.componentRef.setInput('hint', 'Hold to see the image as it arrives');
    fixture.componentRef.setInput('held', 'As it arrives.');
    fixture.detectChanges();
  };

  beforeEach(() => {
    frames = new Map();
    put = [];
    asked = [];
    let next = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++next, callback);
      return next;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const pixels = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
    const context = {
      createImageData: pixels,
      putImageData: (target: { width: number; height: number; data: Uint8ClampedArray }) =>
        put.push({ width: target.width, height: target.height, data: [...target.data] }),
    };
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, value: () => context });
    const of = (url: string): PictureValues => {
      if (url.includes('old')) throw new Error('404');
      return url.includes('wide') ? WIDE : SMALL;
    };
    const data: Pick<PictureData, 'whole' | 'statistics'> = {
      whole: async (url) => (asked.push(`whole of ${url}`), of(url)),
      statistics: async (url) => (asked.push(`statistics of ${url}`), STATISTICS),
    };
    TestBed.configureTestingModule({ providers: [{ provide: PictureData, useValue: data }] });
    fixture = TestBed.createComponent<LiveValuesPicture<readonly ValuedPicture[]>>(LiveValuesPicture);
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (getContext) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', getContext);
  });

  it('loads the values of the whole image and its statistics, and draws from them (an image this small at its own size)', async () => {
    show(['/api/pictures/abc']);
    expect(said()).toEqual(['Loading the picture of the input…']);
    expect(canvas().hidden).toBe(true);
    await settle();
    expect(asked).toEqual(['whole of /api/pictures/abc', 'statistics of /api/pictures/abc']);
    expect(said()).toEqual(['Live, from every pixel of the image at full resolution. Hold it to compare.']);
    expect(canvas().hidden).toBe(false);
    frame();
    expect([canvas().width, canvas().height]).toEqual([2, 2]);
    expect(put.length).toBe(1);
    // the values doubled and then stretched for the screen: grey, opaque, and far from black
    const expected = new Uint8ClampedArray(16);
    toRgba([SMALL.channels[0]?.map((value) => value * 2) ?? new Float32Array(4)], STATISTICS.stretch, expected);
    expect(put[0]?.data).toEqual([...expected]);
    expect(put[0]?.data.slice(4, 8)).toEqual([59, 59, 59, 255]);
  });

  it('a green light while the GPU draws; when it does not, that and why, and asked for again the picture is drawn again', async () => {
    // (jsdom has no WebGPU: a browser that gives a device stands in, until it is taken away below)
    const device = { lost: new Promise(() => undefined), destroy: () => undefined };
    const requestAdapter = () => Promise.resolve({ limits: {}, requestDevice: () => Promise.resolve(device) });
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter } });
    await gpuRetry();
    show(['/api/pictures/abc']);
    await settle();
    frame();
    expect(page.querySelector('.on-gpu')).toBeNull();
    expect(page.querySelector('.gpu')).toBeNull();
    gpuDrew();
    await settle();
    expect(page.querySelector('.on-gpu')?.textContent).toContain('GPU');

    gpuFailed(new Error('the device was lost'));
    await settle();
    expect(page.querySelector('.on-gpu')).toBeNull();
    const notice = page.querySelector('.gpu');
    expect(notice?.querySelector('.what')?.textContent).toContain('worked out on the CPU');
    expect(notice?.querySelector('.why')?.textContent).toContain('the device was lost');

    Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
    const drawn = put.length;
    notice?.querySelector('button')?.click();
    await settle();
    frame();
    expect(put.length).toBe(drawn + 1);
    // (no WebGPU any more: that is said in its place, with nothing more to try)
    expect(gpuTrouble()?.retry).toBe(false);
    expect(page.querySelector('.gpu .why')?.textContent).toContain('no WebGPU');
    expect(page.querySelector('.gpu button')).toBeNull();
  });

  it('shows the image as it arrived for as long as it is held', async () => {
    show(['/api/pictures/abc']);
    await settle();
    frame();
    canvas().dispatchEvent(new Event('pointerdown'));
    await settle();
    expect(said()).toEqual(['As it arrives.']);
    frame();
    const expected = new Uint8ClampedArray(16);
    toRgba(SMALL.channels, STATISTICS.stretch, expected);
    expect(put[1]?.data).toEqual([...expected]);
    canvas().dispatchEvent(new Event('pointerup'));
    await settle();
    frame();
    expect(put[2]?.data).toEqual(put[0]?.data);
  });

  it('brings the values of every picture to the size of the first', async () => {
    let read: readonly ValuedPicture[] = [];
    show(['/api/pictures/abc', '/api/pictures/wide']);
    fixture.componentInstance.loaded.subscribe((pictures) => (read = pictures));
    expect(said()).toEqual(['Loading the pictures of the inputs…']);
    await settle();
    expect(read.map(({ values }) => [values.width, values.height, values.channels.length])).toEqual([
      [2, 2, 1],
      [2, 2, 3],
    ]);
    expect(read[0]?.values).toBe(SMALL);
    expect([...(read[1]?.values.channels[2] ?? [])]).toEqual([2, 4, 6, 8]);
    expect(read[1]?.statistics).toBe(STATISTICS);
  });

  it('says what to do about a picture from before the values were kept, and recovers with another', async () => {
    show(['/api/pictures/old']);
    await settle();
    expect(page.querySelector('[role="alert"]')?.textContent.trim()).toBe(
      'The values of the input image are not there: generate the step before again.',
    );
    expect(canvas().hidden).toBe(true);
    frame();
    expect(put).toEqual([]);

    fixture.componentRef.setInput('urls', ['/api/pictures/abc', '/api/pictures/old']);
    await settle();
    expect(page.querySelector('[role="alert"]')?.textContent.trim()).toBe(
      'The values of the input images are not there: generate the steps before again.',
    );

    fixture.componentRef.setInput('urls', ['/api/pictures/abc']);
    await settle();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    frame();
    expect(put.length).toBe(1);
  });
});
