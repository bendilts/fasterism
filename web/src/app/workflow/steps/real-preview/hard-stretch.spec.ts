import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { hardStretch } from '@fasterism/shared/picture/hardstretch';
import { statisticsOf, stretched } from '@fasterism/shared/picture/stretch';
import { encodeValues } from '@fasterism/shared/picture/values';
import type { RealPreviewPicture } from '@fasterism/shared/realpreview';
import { HardStretch } from './hard-stretch';

const picture = (name: string, label: string): RealPreviewPicture => ({
  name,
  label,
  url: `/api/previews/p/${name}.jpg`,
  values: `/api/previews/p/${name}.values`,
});
const PICTURES = [picture('before', 'Before'), picture('after', 'After'), picture('model', 'Model')];

/** Four pixels of grey: a sky with a slope in "before", flat in "after", the slope alone in "model". */
const VALUES: Record<string, number[]> = {
  before: [0.1, 0.11, 0.12, 0.5],
  after: [0.1, 0.102, 0.098, 0.48],
  model: [0.0, 0.01, 0.02, 0.03],
};

describe('the hard stretch of a real preview', () => {
  let fixture: ComponentFixture<HardStretch>;
  let host: HTMLElement;
  let fetched: string[];
  /** What was put on each canvas drawn, in order: the pixels' grey levels. */
  let drawn: number[][];
  let revoked: string[];
  let failing: boolean;
  const getContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');
  const toBlob = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob');
  const { createObjectURL, revokeObjectURL } = URL;

  const turns = async () => {
    for (let i = 0; i < 6; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const slider = () => {
    const found = host.querySelector<HTMLInputElement>('input[type="range"]');
    if (!found) throw new Error('no slider');
    return found;
  };
  const slide = async (value: number) => {
    slider().value = String(value);
    slider().dispatchEvent(new Event('input'));
    await turns();
  };
  const sources = () => [...host.querySelectorAll<HTMLImageElement>('app-compare-pictures img')].map((img) => img.getAttribute('src'));
  const results = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('[aria-label="The result shown"] button')];

  beforeEach(async () => {
    fetched = [];
    drawn = [];
    revoked = [];
    failing = false;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = String(input);
      fetched.push(url);
      const name = /\/(\w+)\.values$/.exec(url)?.[1] ?? '';
      const values = VALUES[name];
      if (failing || !values) return Promise.resolve(new Response('', { status: 404 }));
      return Promise.resolve(new Response(encodeValues({ width: 2, height: 2, channels: [Float32Array.from(values)] })));
    }) as typeof fetch;
    // jsdom has no canvas: one that keeps what is put on it stands in, and a PNG is an address made up of a number
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value: () => ({
        createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
        putImageData: (image: { data: Uint8ClampedArray }) => drawn.push([...image.data].filter((_, i) => i % 4 === 0)),
      }),
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: (callback: (blob: Blob | null) => void) => callback(new Blob(['png'])),
    });
    let made = 0;
    URL.createObjectURL = () => `blob:drawn-${++made}`;
    URL.revokeObjectURL = (url: string) => void revoked.push(url);
    await TestBed.configureTestingModule({ imports: [HardStretch] }).compileComponents();
    fixture = TestBed.createComponent(HardStretch);
    fixture.componentRef.setInput('pictures', PICTURES);
    fixture.componentRef.setInput('width', 2);
    fixture.componentRef.setInput('height', 2);
    host = fixture.nativeElement as HTMLElement;
    await turns();
  });

  afterEach(() => {
    if (getContext) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', getContext);
    if (toBlob) Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', toBlob);
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  });

  it('starts at the screen stretch: the pictures as the engine made them, and nothing fetched', () => {
    expect(slider().value).toBe('0');
    expect(slider().getAttribute('aria-valuetext')).toBe('Screen');
    expect(sources()).toEqual(['/api/previews/p/after.jpg', '/api/previews/p/before.jpg']);
    expect(fetched).toEqual([]);
  });

  it('draws the pictures from their values under a harder stretch: before and after alike, from after; the model on its own', async () => {
    await slide(100);
    expect(slider().getAttribute('aria-valuetext')).toBe('Hard 100 %');
    expect(fetched.sort()).toEqual(['/api/previews/p/after.values', '/api/previews/p/before.values', '/api/previews/p/model.values']);
    expect(sources()).toEqual(['blob:drawn-2', 'blob:drawn-1']);
    const fromAfter = hardStretch([statisticsOf(Float32Array.from(VALUES['after'] ?? []))], 1);
    const ofModel = hardStretch([statisticsOf(Float32Array.from(VALUES['model'] ?? []))], 1);
    if (!fromAfter || !ofModel) throw new Error('nothing to stretch');
    const levels = (values: number[], s: typeof fromAfter) => values.map((v) => Math.round(stretched(s, Math.fround(v)) * 255));
    expect(drawn).toEqual([
      levels(VALUES['before'] ?? [], fromAfter),
      levels(VALUES['after'] ?? [], fromAfter),
      levels(VALUES['model'] ?? [], ofModel),
    ]);
    // the model, drawn too, is one of the results to choose
    results()
      .find((button) => button.textContent.trim() === 'Model')
      ?.click();
    await turns();
    expect(sources()).toEqual(['blob:drawn-3', 'blob:drawn-1']);
  });

  it('fetches the values once, lets go of the pictures it drew when it draws others, and goes back to the JPEGs at 0', async () => {
    await slide(50);
    await slide(100);
    expect(fetched.length).toBe(3);
    expect(revoked).toEqual(['blob:drawn-1', 'blob:drawn-2', 'blob:drawn-3']);
    await slide(0);
    expect(sources()).toEqual(['/api/previews/p/after.jpg', '/api/previews/p/before.jpg']);
  });

  it('says so, and shows the JPEGs, when the values cannot be had', async () => {
    failing = true;
    await slide(60);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('could not be had');
    expect(sources()).toEqual(['/api/previews/p/after.jpg', '/api/previews/p/before.jpg']);
  });
});
