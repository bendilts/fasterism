import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import type { RealPreviewDone } from '@fasterism/shared/realpreview';
import { REAL_PREVIEWS, type RealPreviewSpec } from '@fasterism/shared/tool/realpreview';
import {
  addStep as addStepOfSpan,
  connect,
  groupSteps,
  promoteSetting,
  setParam,
  setPromoted,
  type NewStep,
} from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../../execution/generations';
import { EditorPage } from '../../editor';
import { Selection } from '../../selection';
import { WorkflowStore } from '../../workflow-store';
import { PreviewRegions } from './preview-regions';
import { RERUN_DELAY } from './real-previewed-step';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** A preview the backend was asked for, to be answered when the test says. */
interface Asked {
  readonly body: {
    readonly workflow: { readonly graph: { readonly nodes: Record<string, { readonly params: Record<string, unknown> }> } };
    readonly target: readonly string[];
    readonly region: Record<string, unknown>;
    readonly session: string;
  };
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

const CENTRE = { kind: 'crop', left: 2744, top: 1744, right: 3256, bottom: 2256 };

describe('a step with a real preview', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let asked: Asked[];
  let abandoned: unknown[];
  /** Where the step body is looked for: the step itself, or the composite that hosts it. */
  let within = '[data-node="node_2"] app-real-preview-step';

  const turns = async () => {
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  /** Until the settings have held still for long enough that the preview is run. */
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
  const button = (label: string): HTMLButtonElement => {
    const found = [...(body()?.querySelectorAll<HTMLButtonElement>('.preview button') ?? [])].find(
      (each) => each.textContent.trim() === label,
    );
    if (!found) throw new Error(`no button ${label}`);
    return found;
  };
  /** A pointer event on the picture of the image arriving, at pixels of the image: the picture is given a tenth of the image's size. */
  const pointer = async (type: string, x: number, y: number, on = 'app-region-picker .stage') => {
    one('app-region-picker .stage').getBoundingClientRect = () => new DOMRect(0, 0, 600, 400);
    one(on).dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x / 10, clientY: y / 10 }));
    await turns();
  };
  /** The step before has been generated as it is now, and gave an image. */
  const generated = () => {
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'a',
          path: ['node_1'],
          label: 'Stretch',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: [
            {
              id: 'node_1',
              label: 'Stretch',
              tool: 'Stretch',
              fingerprint: print,
              status: 'completed',
              startedAt: 1000,
              finishedAt: 2000,
              message: null,
              images: { out_image: 'abc' },
              outputs: 'f'.repeat(64),
            },
          ],
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
  };
  /** The step is touched, which opens its preview, and the preview has been asked for. */
  const open = async () => {
    generated();
    await turns();
    one('app-generic-step').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
  };

  beforeEach(async () => {
    asked = [];
    abandoned = [];
    within = '[data-node="node_2"] app-real-preview-step';
    localStorage.clear();
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      const sent: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
      if (url.pathname === '/api/previews') {
        return new Promise<Response>((resolve) =>
          asked.push({ body: sent as Asked['body'], answer: (response, status = 200) => resolve(json(response, status)) }),
        );
      }
      if (url.pathname === '/api/previews/abandon') {
        abandoned.push(sent);
        return Promise.resolve(json({}));
      }
      if (url.pathname === '/api/pictures/abc/size') return Promise.resolve(json({ width: 6000, height: 4000 }));
      return Promise.resolve(json({ error: `no such route: ${url.pathname}` }, 404));
    }) as typeof fetch;
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_unsharp', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await turns();
  });

  it('has the generic settings, and no preview until it is touched', () => {
    expect(body()?.querySelector('app-generic-step app-field')).not.toBeNull();
    expect(body()?.querySelector('.preview')).toBeNull();
    expect(asked).toEqual([]);
  });

  it('says what is missing while nothing arrives that has been generated', async () => {
    one('app-generic-step').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(text('.preview')).toContain('There is no image arriving here to preview yet');
    expect(asked).toEqual([]);
  });

  it('runs the step on the middle of the image arriving when it opens, and shows before and after', async () => {
    await open();
    // the picture of the image arriving, with the rectangle in its middle: 512 of 6000 × 4000 pixels
    expect(one<HTMLImageElement>('app-region-picker img').getAttribute('src')).toBe('/api/pictures/abc');
    const box = one('app-region-picker .box').style;
    expect([box.left, box.top, box.width, box.height].map((value) => Number.parseFloat(value).toFixed(2))).toEqual([
      '45.73',
      '43.60',
      '8.53',
      '12.80',
    ]);
    expect(text('.numbers')).toBe('512 × 512 px of 6000 × 4000, from 2744, 1744.');

    expect(asked.length).toBe(1);
    expect(asked[0]?.body.target).toEqual(['node_2']);
    expect(asked[0]?.body.region).toEqual(CENTRE);
    expect(asked[0]?.body.session).toBeTruthy();
    expect(asked[0]?.body.workflow.graph.nodes['node_2']?.params['sigma']).toBe(2);
    // while the worker is at it
    expect(text('.running')).toBe('Running Unsharp mask on this part…');
    expect(button('Stop').disabled).toBe(false);
    expect(button('Run again').disabled).toBe(true);
    expect(body()?.querySelector('app-compare-pictures .stage')).toBeNull();

    asked[0]?.answer(done('one'));
    await turns();
    expect(body()?.querySelector('.running')).toBeNull();
    expect(one<HTMLImageElement>('app-compare-pictures img.before').getAttribute('src')).toBe('/api/previews/one/before.jpg');
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/api/previews/one/after.jpg');
    expect(one('app-compare-pictures .stage').classList).not.toContain('stale');
    expect(text('.preview')).toContain('The image is linear');
    expect(button('Stop').disabled).toBe(true);
    expect(button('Run again').disabled).toBe(false);
  });

  it('moves the rectangle by a drag, which is one new preview when the pointer comes up and no change to the workflow', async () => {
    await open();
    asked[0]?.answer(done('one'));
    await turns();
    const print = () => fingerprints(flatten(store.document())).get('node_2');
    const before = { print: print(), undo: store.undoLabel(), document: store.document() };

    // taken hold of inside, and moved 1000 pixels left and 500 up
    await pointer('pointerdown', 3000, 2000, 'app-region-picker .box');
    await pointer('pointermove', 2000, 1500);
    expect(text('.numbers')).toBe('512 × 512 px of 6000 × 4000, from 1744, 1244.');
    await new Promise((resolve) => setTimeout(resolve, RERUN_DELAY + 40));
    expect(asked.length).toBe(1);
    await pointer('pointerup', 2000, 1500);
    await settle();
    expect(asked.length).toBe(2);
    expect(asked[1]?.body.region).toEqual({ kind: 'crop', left: 1744, top: 1244, right: 2256, bottom: 1756 });
    // what is shown meanwhile is the preview of the other part, marked as that
    expect(one('app-compare-pictures .stage').classList).toContain('stale');
    asked[1]?.answer(done('two'));
    await turns();
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/api/previews/two/after.jpg');

    // it is kept with the step, for the editor only: the workflow is what it was
    expect(TestBed.inject(PreviewRegions).of(undefined, ['node_2'])?.box).toEqual({ left: 1744, top: 1244, right: 2256, bottom: 1756 });
    expect(store.document()).toBe(before.document);
    expect({ print: print(), undo: store.undoLabel() }).toEqual({ print: before.print, undo: before.undo });

    // a drag that is called off changes nothing
    await pointer('pointerdown', 2000, 1500, 'app-region-picker .box');
    await pointer('pointermove', 4000, 3000);
    await pointer('pointercancel', 4000, 3000);
    expect(text('.numbers')).toBe('512 × 512 px of 6000 × 4000, from 1744, 1244.');
  });

  it('draws the rectangle anew, resizes it by a corner, puts it where the picture is clicked, and moves it with the arrow keys', async () => {
    await open();
    await pointer('pointerdown', 100, 200);
    await pointer('pointermove', 900, 800);
    await pointer('pointerup', 900, 800);
    expect(text('.numbers')).toBe('800 × 600 px of 6000 × 4000, from 100, 200.');

    await pointer('pointerdown', 900, 800, '.grip.se');
    await pointer('pointermove', 1100, 1000);
    await pointer('pointerup', 1100, 1000);
    expect(text('.numbers')).toBe('1000 × 800 px of 6000 × 4000, from 100, 200.');

    // a click outside it: its middle goes there
    await pointer('pointerdown', 3000, 2000);
    await pointer('pointerup', 3000, 2000);
    expect(text('.numbers')).toBe('1000 × 800 px of 6000 × 4000, from 2500, 1600.');

    const key = async (name: string, shiftKey = false, on = 'app-region-picker .box') => {
      one(on).dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }));
      await turns();
    };
    await key('ArrowLeft');
    await key('ArrowDown', true);
    expect(text('.numbers')).toBe('1000 × 800 px of 6000 × 4000, from 2484, 1728.');
    await key('ArrowRight', false, '.grip.se');
    expect(text('.numbers')).toBe('1016 × 800 px of 6000 × 4000, from 2484, 1728.');

    // only the last of it is run, once it has held still
    await settle();
    expect(asked.at(-1)?.body.region).toEqual({ kind: 'crop', left: 2484, top: 1728, right: 3500, bottom: 2528 });
  });

  it('runs again when a setting has changed, drops what was overtaken, and shows a preview seen before without asking', async () => {
    await open();
    asked[0]?.answer(done('sigma2'));
    await turns();

    store.apply(setParam('node_2', 'sigma', 5));
    await turns();
    // not yet: a number typed in is several changes
    expect(asked.length).toBe(1);
    expect(one('app-compare-pictures .stage').classList).toContain('stale');
    await settle();
    expect(asked.length).toBe(2);
    expect(asked[1]?.body.workflow.graph.nodes['node_2']?.params['sigma']).toBe(5);
    expect(asked[1]?.body.session).toBe(asked[0]?.body.session);

    // changed again before the worker has answered: what comes back for the setting that is no more is not shown
    store.apply(setParam('node_2', 'sigma', 7));
    await settle();
    expect(asked.length).toBe(3);
    asked[1]?.answer({ status: 'abandoned' });
    await turns();
    expect(text('.running')).toContain('Running Unsharp mask');
    asked[2]?.answer(done('sigma7'));
    await turns();
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/api/previews/sigma7/after.jpg');

    // back to the first setting: that preview was seen, and is shown at once
    store.undo();
    store.undo();
    await turns();
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/api/previews/sigma2/after.jpg');
    expect(one('app-compare-pictures .stage').classList).not.toContain('stale');
    await settle();
    expect(asked.length).toBe(3);

    // what is edited elsewhere, or is no setting, runs nothing
    store.apply(setParam('node_1', 'low', 0.01));
    await settle();
    // (the step before is another step now, which has not been generated: there is nothing to preview)
    expect(text('.preview')).toContain('There is no image arriving here to preview yet');
    expect(asked.length).toBe(3);
  });

  it('wipes between before and after with the line, by pointer and keys, and shows before whole while held or flipped', async () => {
    await open();
    asked[0]?.answer(
      done('one', {
        pictures: [
          { name: 'before', label: 'Before', url: '/b.jpg' },
          { name: 'after', label: 'Starless', url: '/a.jpg' },
          { name: 'stars', label: 'Stars', url: '/s.jpg' },
        ],
      }),
    );
    await turns();
    const stage = one('app-compare-pictures .stage');
    stage.getBoundingClientRect = () => new DOMRect(0, 0, 500, 500);
    const clip = () => one('app-compare-pictures img.before').style.clipPath;
    const line = one('app-compare-pictures .line');
    const on = async (target: Element, type: string, x = 0) => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 10 }));
      await turns();
    };
    // half and half to begin with: before on the left
    expect(clip()).toBe('inset(0 50% 0 0)');
    expect(line.getAttribute('aria-valuenow')).toBe('50');

    await on(line, 'pointerdown', 250);
    await on(stage, 'pointermove', 100);
    expect(clip()).toBe('inset(0 80% 0 0)');
    await on(stage, 'pointerup', 100);
    await on(stage, 'pointermove', 400);
    expect(clip()).toBe('inset(0 80% 0 0)');

    const key = async (name: string, shiftKey = false) => {
      line.dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }));
      await turns();
    };
    await key('ArrowRight');
    expect(line.getAttribute('aria-valuenow')).toBe('22');
    await key('ArrowLeft', true);
    expect(line.getAttribute('aria-valuenow')).toBe('12');
    await key('End');
    expect(clip()).toBe('inset(0 0% 0 0)');
    await key('Home');
    expect(clip()).toBe('inset(0 100% 0 0)');

    // held: the whole of before, for as long as it is
    await on(stage, 'pointerdown', 300);
    expect(clip()).toBe('inset(0 0% 0 0)');
    await on(stage, 'pointerup', 300);
    expect(clip()).toBe('inset(0 100% 0 0)');
    // and the same from a button, for the keyboard
    const flip = button('Before');
    flip.click();
    await turns();
    expect(flip.getAttribute('aria-pressed')).toBe('true');
    expect(clip()).toBe('inset(0 0% 0 0)');
    flip.click();
    await turns();
    expect(clip()).toBe('inset(0 100% 0 0)');

    // a preview with more results than one: each can be the one compared with before
    const radios = [...(body()?.querySelectorAll<HTMLButtonElement>('app-compare-pictures [role="radio"]') ?? [])];
    expect(radios.map((radio) => [radio.textContent.trim(), radio.getAttribute('aria-checked')])).toEqual([
      ['Starless', 'true'],
      ['Stars', 'false'],
    ]);
    radios[1]?.click();
    await turns();
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/s.jpg');
    expect(one('app-compare-pictures [role="radio"][aria-checked="true"]').textContent.trim()).toBe('Stars');
  });

  it('says why a preview could not be made, and runs it again when asked', async () => {
    await open();
    asked[0]?.answer({ error: 'Unsharp mask failed (Siril: invalid arguments)' }, 502);
    await turns();
    expect(text('[role="alert"]')).toBe('Unsharp mask failed (Siril: invalid arguments)');
    expect(body()?.querySelector('.running')).toBeNull();
    await settle();
    expect(asked.length).toBe(1);

    button('Run again').click();
    await settle();
    expect(asked.length).toBe(2);
    asked[1]?.answer(done('one'));
    await turns();
    expect(body()?.querySelector('[role="alert"]')).toBeNull();
    expect(one<HTMLImageElement>('app-compare-pictures img.after').getAttribute('src')).toBe('/api/previews/one/after.jpg');
  });

  it('stops a preview that takes too long, and tells the server when nobody looks at it any more', async () => {
    await open();
    const session = asked[0]?.body.session;
    button('Stop').click();
    await turns();
    expect(abandoned).toEqual([{ session, stop: true }]);
    expect(text('.preview')).toContain('Stopped.');
    // what comes back for it is nobody's
    asked[0]?.answer(done('one'));
    await settle();
    expect(body()?.querySelector('app-compare-pictures .stage')).toBeNull();
    expect(asked.length).toBe(1);

    button('Run again').click();
    await settle();
    expect(asked.length).toBe(2);
    // the preview goes with the selection, and what it was waiting for is abandoned (and not stopped)
    TestBed.inject(Selection).clear();
    await turns();
    expect(body()?.querySelector('.preview')).toBeNull();
    expect(abandoned).toEqual([{ session, stop: true }, { session }]);
  });

  it('offers the forms its tool has, and says which settings the reduced form divides', async () => {
    const table = REAL_PREVIEWS as Record<string, RealPreviewSpec>;
    const usual = table['tool_siril_unsharp'];
    table['tool_siril_unsharp'] = {
      forms: ['crop', 'reduced'],
      scaled: ['sigma'],
      caution: { reduced: 'Fine detail is not what the reduced image shows.' },
    };
    try {
      await open();
      asked[0]?.answer(done('one'));
      await turns();
      const forms = () => [...(body()?.querySelectorAll<HTMLButtonElement>('.forms [role="radio"]') ?? [])];
      expect(forms().map((form) => [form.textContent.trim(), form.getAttribute('aria-checked')])).toEqual([
        ['A part, full size', 'true'],
        ['Whole image, reduced', 'false'],
      ]);
      expect(body()?.querySelector('.caution')).toBeNull();

      forms()[1]?.click();
      await settle();
      expect(asked.length).toBe(2);
      expect(asked[1]?.body.region).toEqual({ kind: 'reduced', size: 1024 });
      expect(body()?.querySelector('app-region-picker')).toBeNull();
      expect(text('.numbers')).toBe('The whole image, 6000 × 4000 px, reduced 6 × to 1000 × 666 px.');
      expect(text('[role="note"]')).toBe('Counted in pixels, so run on the reduced image divided by 6: Sigma (px) 2 as 0.3333.');
      expect(text('.caution')).toBe('Fine detail is not what the reduced image shows.');
      expect(text('.running')).toBe('Running Unsharp mask on the reduced image…');
      // the form is kept with the step, as the rectangle is
      expect(TestBed.inject(PreviewRegions).of(undefined, ['node_2'])?.form).toBe('reduced');
    } finally {
      if (usual) table['tool_siril_unsharp'] = usual;
    }
  });

  it('is hosted by a composite that shows a setting of its step: the preview opens beside the composite and follows that setting', async () => {
    store.apply(addStep('tool_siril_unsharp', { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    store.apply(groupSteps(['node_2', 'node_3']));
    const composite = Object.entries(store.document().graph.nodes).find(([, step]) => step.tool === 'tool_app_composite')?.[0] as NodeId;
    store.apply(promoteSetting(composite, { node: 'node_2', field: 'sigma' }, 'Sharpening radius'));
    within = 'app-composite-step';
    generated();
    await turns();
    expect(body()?.querySelector('.preview')).toBeNull();

    one('app-field').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect([...TestBed.inject(Selection).nodes()]).toEqual([composite]);
    expect(one('app-real-preview-step').classList).toContain('preview-only');
    expect(one<HTMLImageElement>('.preview app-region-picker img').getAttribute('src')).toBe('/api/pictures/abc');
    // the step is named by where it is: inside the composite
    expect(asked.length).toBe(1);
    expect(asked[0]?.body.target).toEqual([composite, 'node_2']);
    asked[0]?.answer(done('one'));
    await turns();

    // the setting changed on the composite is the step's: the preview is run with it
    store.apply(setPromoted(composite, 0, 4));
    await settle();
    expect(asked.length).toBe(2);
    const inside = asked[1]?.body.workflow.graph.nodes[composite]?.params as unknown as {
      graph: { nodes: Record<string, { params: Record<string, unknown> }> };
    };
    expect(inside.graph.nodes['node_2']?.params['sigma']).toBe(4);
    // and the rectangle is that step's, wherever it is shown
    expect(TestBed.inject(PreviewRegions).of(undefined, [composite, 'node_2'])).toBeUndefined();
    await pointer('pointerdown', 100, 100);
    await pointer('pointerup', 100, 100);
    expect(TestBed.inject(PreviewRegions).of(undefined, [composite, 'node_2'])?.box).toEqual({ left: 0, top: 0, right: 512, bottom: 512 });
  });
});
