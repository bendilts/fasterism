import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent, GenerationStep } from '@fasterism/shared/generation';
import type { RealPreviewDone } from '@fasterism/shared/realpreview';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';
import { RERUN_DELAY } from './real-previewed-step';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

// The real previews of the tools that run a neural network (shared/src/tool/realpreview.ts): a tool run over a
// set of frames previewed on one frame of it, the caution of BlurXTerminator, the least rectangle StarNet takes,
// and the stars a star remover takes out as one more result to compare.

interface Asked {
  readonly body: { readonly region: Record<string, unknown>; readonly frame?: string; readonly target: readonly string[] };
  answer(response: unknown, status?: number): void;
}

const done = (id: string, more: Partial<RealPreviewDone> = {}): RealPreviewDone => ({
  status: 'done',
  id,
  pictures: ['before', 'after'].map((name) => ({
    name,
    label: name === 'before' ? 'Before' : 'After',
    url: `/api/previews/${id}/${name}.jpg`,
  })),
  width: 512,
  height: 512,
  imageWidth: 6000,
  imageHeight: 4000,
  factor: 1,
  linear: true,
  message: null,
  cached: false,
  ...more,
});

const FRAME_A = 'a'.repeat(64);
const FRAME_B = 'b'.repeat(64);
const OUTPUTS = 'f'.repeat(64);

describe('the real previews of the neural network tools', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let asked: Asked[];
  /** Every address fetched, in order. */
  let fetched: string[];
  let within: string;

  const turns = async () => {
    for (let i = 0; i < 6; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const settle = async () => {
    await turns();
    await new Promise((resolve) => setTimeout(resolve, RERUN_DELAY + 40));
    await turns();
  };
  const body = () => page.querySelector<HTMLElement>(within);
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = body()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const text = (selector: string) => one(selector).textContent.replace(/\s+/g, ' ').trim();
  const radios = () =>
    [...(body()?.querySelectorAll<HTMLButtonElement>('app-compare-pictures [role="radio"]') ?? [])].map((radio) => [
      radio.textContent.trim(),
      radio.getAttribute('aria-checked'),
    ]);

  /** These steps have been generated as they are now: each gave an image, or (with `files`) a set kept in the cache. */
  const generated = (steps: readonly { readonly node: string; readonly files?: boolean }[]) => {
    const prints = fingerprints(flatten(store.document()));
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'a',
          path: ['node_1'],
          label: 'Test',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: steps.map(({ node, files }): GenerationStep => ({
            id: node,
            label: node,
            tool: node,
            fingerprint: prints.get(node) ?? '',
            status: 'completed',
            startedAt: 1000,
            finishedAt: 2000,
            message: null,
            ...(files ? { outputs: OUTPUTS } : { images: { out_image: 'abc' }, outputs: OUTPUTS }),
          })),
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
  };
  const open = async (on = 'app-generic-step') => {
    await turns();
    one(on).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
  };

  beforeEach(async () => {
    asked = [];
    fetched = [];
    localStorage.clear();
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      fetched.push(`${url.pathname}${url.search}`);
      const sent: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
      if (url.pathname === '/api/previews') {
        return new Promise<Response>((resolve) =>
          asked.push({ body: sent as Asked['body'], answer: (response, status = 200) => resolve(json(response, status)) }),
        );
      }
      if (url.pathname === '/api/previews/abandon') return Promise.resolve(json({}));
      if (url.pathname === '/api/frames' && url.searchParams.get('from') === `${OUTPUTS}/out_files`) {
        return Promise.resolve(
          json({
            frames: [FRAME_A, FRAME_B].map((hash, index) => ({
              name: `light_${index + 1}.fit`,
              picture: `/api/frames/${OUTPUTS}/out_files/${hash}`,
            })),
          }),
        );
      }
      // (the picture of a frame is made when it is first asked for)
      if (url.pathname.startsWith(`/api/frames/${OUTPUTS}/out_files/`)) return Promise.resolve(new Response('jpeg'));
      if (url.pathname === `/api/pictures/${FRAME_A}/size`) return Promise.resolve(json({ width: 6000, height: 4000 }));
      if (url.pathname === '/api/pictures/abc/size') return Promise.resolve(json({ width: 6000, height: 4000 }));
      return Promise.resolve(json({ error: `no such route: ${url.pathname}` }, 404));
    }) as typeof fetch;
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
  });

  it('previews BlurXTerminator on the first frame of the set it is run over, and says what its automatic PSF is read from', async () => {
    // Files → Select → BlurXTerminator, run over the set on its image
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_select', { column: 1, row: 0 }));
    store.apply(addStep('tool_app_blurxterminator', { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_files' }, { node: 'node_3', port: 'in_image' }));
    within = '[data-node="node_3"] app-blurxterminator-step';
    generated([
      { node: 'node_1', files: true },
      { node: 'node_2', files: true },
    ]);
    await open();

    // the frames that arrive are listed, the first one's picture made, and its size read under its own hash
    expect(fetched).toContain(`/api/frames?from=${encodeURIComponent(`${OUTPUTS}/out_files`)}`);
    expect(fetched).toContain(`/api/frames/${OUTPUTS}/out_files/${FRAME_A}`);
    expect(fetched).toContain(`/api/pictures/${FRAME_A}/size`);
    expect(one<HTMLImageElement>('app-region-picker img').getAttribute('src')).toBe(`/api/frames/${OUTPUTS}/out_files/${FRAME_A}`);
    expect(text('.numbers')).toBe('512 × 512 px of 6000 × 4000, from 2744, 1744.');
    // the request names the frame
    expect(asked.length).toBe(1);
    expect(asked[0]?.body.target).toEqual(['node_3']);
    expect(asked[0]?.body.frame).toBe(FRAME_A);
    expect(asked[0]?.body.region).toEqual({ kind: 'crop', left: 2744, top: 1744, right: 3256, bottom: 2256 });
    expect(text('.caution')).toContain('The automatic PSF is measured on the stars of the rectangle alone');

    asked[0]?.answer(done('frame'));
    await turns();
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/api/previews/frame/after.jpg');
  });

  it('keeps a crop for StarNet at least 512 pixels a side, which it needs', async () => {
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_starnet', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    within = '[data-node="node_2"] app-real-preview-step';
    generated([{ node: 'node_1' }]);
    await open();
    asked[0]?.answer(done('one'));
    await turns();
    // a rectangle drawn smaller grows about its middle to 512
    one('app-region-picker .stage').getBoundingClientRect = () => new DOMRect(0, 0, 600, 400);
    const pointer = async (type: string, x: number, y: number) => {
      one('app-region-picker .stage').dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x / 10, clientY: y / 10 }));
      await turns();
    };
    await pointer('pointerdown', 1000, 1000);
    await pointer('pointermove', 1200, 1100);
    await pointer('pointerup', 1200, 1100);
    expect(text('.numbers')).toBe('512 × 512 px of 6000 × 4000, from 844, 794.');
  });

  it('offers the stars a star remover took out beside what is left, as one more result to compare', async () => {
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_starxterminator', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    within = '[data-node="node_2"] app-real-preview-step';
    generated([{ node: 'node_1' }]);
    await open();
    const pictures = [
      ['before', 'Before'],
      ['after', 'After'],
      ['stars', 'Stars'],
    ].map(([name = '', label = '']) => ({ name, label, url: `/api/previews/stars/${name}.jpg` }));
    asked[0]?.answer(done('stars', { pictures, linear: false }));
    await turns();
    expect(radios()).toEqual([
      ['After', 'true'],
      ['Stars', 'false'],
    ]);
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/api/previews/stars/after.jpg');

    [...(body()?.querySelectorAll<HTMLButtonElement>('app-compare-pictures [role="radio"]') ?? [])][1]?.click();
    await turns();
    expect(radios()).toEqual([
      ['After', 'false'],
      ['Stars', 'true'],
    ]);
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/api/previews/stars/stars.jpg');
    expect(one<HTMLImageElement>('app-compare-pictures img.before').getAttribute('src')).toBe('/api/previews/stars/before.jpg');
  });
});
