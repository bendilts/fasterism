import { Component } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { encodeHistogram, encodeValues, type PictureStatistics } from '@fasterism/shared/picture/values';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../execution/generations';
import { PreviewedStep } from './previewed-step';
import { Selection } from './selection';
import { valueOf } from './steps/picture-values';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const STATISTICS: PictureStatistics = {
  channels: [{ median: 0.002, mad: 0.001, minimum: 0, maximum: 0.5, mean: 0.003 }],
  stretch: { c0: 0.0001, m: 0.01, c1: 1 },
};
const VALUES = { width: 2, height: 1, channels: [Float32Array.from([0.25, 0.5])] };
const HISTOGRAM = { bins: 4, channels: [Uint32Array.from([1, 0, 0, 1])] };

/** A body that wants the real values of the image arriving: the first two while its preview is open, the histogram always. */
@Component({ selector: 'app-test-body', template: '' })
class Body extends PreviewedStep {
  readonly values = this.arrivingValues('in_image');
  readonly statistics = this.arrivingStatistics('in_image');
  readonly histogram = this.arrivingHistogram('in_image', () => true);
  readonly picture = (): string | undefined => this.arriving('in_image');
  use(): void {
    this.touch();
  }
}

describe('the real values of the image arriving at a previewed step', () => {
  let fixture: ComponentFixture<Body>;
  let body: Body;
  let store: WorkflowStore;
  /** The pictures' addresses that were asked for, in order. */
  let asked: string[];
  /** The pictures whose values are not kept. */
  let old: Set<string>;

  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  /** The step before has been generated as it is now, and gave the image with this id; `at` is when, for a later time to count. */
  const generated = (image: string, at = 2000): void => {
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    const event: GenerationEvent = {
      type: 'snapshot',
      now: at,
      generations: [
        {
          id: `generation_${at}`,
          path: ['node_1'],
          label: 'Pick',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: at,
          error: null,
          steps: [
            {
              id: 'node_1',
              label: 'Pick',
              tool: 'Pick',
              fingerprint: print,
              status: 'completed',
              startedAt: 1000,
              finishedAt: at,
              message: null,
              images: { out_image: image },
            },
          ],
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
  };

  beforeEach(async () => {
    asked = [];
    old = new Set();
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const url = String(input);
      const [, id, what] = /^\/api\/pictures\/(\w+)\/(\w+)$/.exec(url) ?? [];
      if (id === undefined || old.has(id)) return Promise.resolve(new Response(JSON.stringify({ error: 'no such file' }), { status: 404 }));
      asked.push(url);
      if (what === 'values') return Promise.resolve(new Response(encodeValues(VALUES)));
      if (what === 'histogram') return Promise.resolve(new Response(encodeHistogram(HISTOGRAM)));
      return Promise.resolve(new Response(JSON.stringify(STATISTICS)));
    });
    store = TestBed.inject(WorkflowStore);
    store.apply(addStep('tool_app_pick', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_mtf', { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    fixture = TestBed.createComponent(Body);
    fixture.componentRef.setInput('nodeId', 'node_2');
    fixture.componentRef.setInput('step', store.workflow().graph.nodes['node_2']);
    body = fixture.componentInstance;
    await settle();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('is idle, and fetches nothing, while no image arrives', async () => {
    expect(body.picture()).toBeUndefined();
    expect(body.values()).toEqual({ state: 'idle' });
    expect(body.statistics()).toEqual({ state: 'idle' });
    expect(body.histogram()).toEqual({ state: 'idle' });
    expect(asked).toEqual([]);
  });

  it('fetches what is wanted at all times as soon as an image arrives, and the rest when the preview opens', async () => {
    generated('abc');
    await settle();
    expect(body.picture()).toBe('/api/pictures/abc');
    expect(valueOf(body.histogram())).toEqual(HISTOGRAM);
    expect(body.values()).toEqual({ state: 'idle' });
    expect(body.statistics()).toEqual({ state: 'idle' });
    expect(asked).toEqual(['/api/pictures/abc/histogram']);

    // the body is used: its step is selected, and the preview opens
    body.use();
    await settle();
    expect(valueOf(body.values())).toEqual(VALUES);
    expect(valueOf(body.statistics())).toEqual(STATISTICS);
    expect(asked.slice(1).sort()).toEqual(['/api/pictures/abc/statistics', '/api/pictures/abc/values']);

    // the step is no longer selected: the preview is closed, and what was for it is let go
    TestBed.inject(Selection).set([], []);
    await settle();
    expect(body.values()).toEqual({ state: 'idle' });
    expect(valueOf(body.histogram())).toEqual(HISTOGRAM);
    // opened again, nothing is fetched a second time
    body.use();
    await settle();
    expect(valueOf(body.values())).toEqual(VALUES);
    expect(asked.length).toBe(3);
  });

  it('follows the image: another one arriving is fetched in its place', async () => {
    generated('abc');
    body.use();
    await settle();
    generated('def', 3000);
    await settle();
    expect(body.picture()).toBe('/api/pictures/def');
    expect(valueOf(body.values())).toEqual(VALUES);
    expect(asked).toContain('/api/pictures/def/values');
    expect(asked).toContain('/api/pictures/def/histogram');
  });

  it('says that the values of a picture from before they were kept are missing', async () => {
    old.add('abc');
    generated('abc');
    body.use();
    await settle();
    expect(body.values()).toEqual({ state: 'missing' });
    expect(body.statistics()).toEqual({ state: 'missing' });
    expect(body.histogram()).toEqual({ state: 'missing' });
    expect(valueOf(body.values())).toBeUndefined();
  });
});
