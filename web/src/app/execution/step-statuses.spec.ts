import { TestBed } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { Generation, GenerationEvent, GenerationStep } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, renameStep, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { newStep } from '@fasterism/shared/workflow/graph';
import { at } from '../workflow/lookup';
import { WorkflowStore } from '../workflow/workflow-store';
import { Generations } from './generations';
import { ASK_AGAIN_MS, StepStatuses } from './step-statuses';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the status of the steps on the canvas', () => {
  let store: WorkflowStore;
  let generations: Generations;
  let statuses: StepStatuses;
  let asked: string[][];
  /** The server does not answer what it is asked. */
  let unreachable: boolean;
  /** What the server remembers, by fingerprint. */
  let remembered: Record<string, { status: string; message: string | null; at: number; images?: Record<string, string> }>;

  const prints = () => fingerprints(flatten(store.document()));
  const print = (id: string) => prints().get(id) ?? '';
  const step = (id: string, status: GenerationStep['status'], more: Partial<GenerationStep> = {}): GenerationStep => ({
    id,
    label: id,
    tool: 'Tool',
    fingerprint: print(id),
    status,
    startedAt: null,
    finishedAt: null,
    message: null,
    ...more,
  });
  const generation = (status: Generation['status'], steps: GenerationStep[]): Generation => ({
    id: 'a',
    path: ['node_3'],
    label: 'Pick one frame',
    workflow: 'Test',
    status,
    queuedAt: 1000,
    startedAt: 1000,
    finishedAt: null,
    error: null,
    steps,
  });
  const send = (event: GenerationEvent) => {
    generations.receive(JSON.stringify(event));
    TestBed.tick();
  };
  const settle = async () => {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  };
  const shown = () => ['node_1', 'node_2', 'node_3'].map((id) => statuses.of([id as 'node_1']).status);

  beforeEach(() => {
    asked = [];
    unreachable = false;
    remembered = {};
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      if (url !== '/api/steps/statuses' || typeof init?.body !== 'string') return Promise.reject(new Error('unexpected'));
      const { fingerprints: wanted } = JSON.parse(init.body) as { fingerprints: string[] };
      asked.push(wanted);
      if (unreachable) return Promise.reject(new Error('offline'));
      const found = Object.fromEntries(Object.entries(remembered).filter(([key]) => wanted.includes(key)));
      return Promise.resolve(new Response(JSON.stringify({ statuses: found })));
    }) as typeof fetch;
    store = TestBed.inject(WorkflowStore);
    generations = TestBed.inject(Generations);
    statuses = TestBed.inject(StepStatuses);
    // Files → Select by header → Pick one frame
    store.apply(addStep(newStep('tool_app_files'), { column: 0, row: 0 }));
    store.apply(addStep(newStep('tool_app_select'), { column: 1, row: 0 }));
    store.apply(addStep(newStep('tool_app_pick'), { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_files' }, { node: 'node_3', port: 'in_files' }));
  });

  it('follows a generation step by step, and keeps the outcome when the history is cleared', () => {
    expect(shown()).toEqual(['stale', 'stale', 'stale']);
    send({
      type: 'snapshot',
      now: 1000,
      generations: [generation('queued', [step('node_1', 'pending'), step('node_2', 'pending'), step('node_3', 'pending')])],
    });
    expect(shown()).toEqual(['queued', 'queued', 'queued']);

    const running = [
      step('node_1', 'completed', { finishedAt: 1100, message: '12 files' }),
      step('node_2', 'working'),
      step('node_3', 'pending'),
    ];
    send({ type: 'update', now: 1200, generation: generation('running', running) });
    expect(shown()).toEqual(['completed', 'working', 'queued']);
    expect(statuses.of(['node_1']).label).toBe('Generated: 12 files');

    // Select fails: Pick was never attempted, and is as it was before
    const failed = [at(running, 0), step('node_2', 'error', { finishedAt: 1300, message: 'No such keyword' }), step('node_3', 'pending')];
    send({ type: 'update', now: 1300, generation: generation('error', failed) });
    expect(shown()).toEqual(['completed', 'error', 'stale']);
    expect(statuses.of(['node_2']).label).toBe('Failed: No such keyword');

    send({ type: 'snapshot', now: 1400, generations: [] });
    expect(shown()).toEqual(['completed', 'error', 'stale']);
  });

  it('turns a step grey when it or anything upstream of it is edited, and back when that is undone', () => {
    const done = ['node_1', 'node_2', 'node_3'].map((id, index) => step(id, index === 2 ? 'cached' : 'completed', { finishedAt: 1100 }));
    send({ type: 'snapshot', now: 1200, generations: [{ ...generation('completed', done), finishedAt: 1200 }] });
    expect(shown()).toEqual(['completed', 'completed', 'completed']);

    // a name is not what a step does
    store.apply(renameStep('node_1', 'Lights'));
    expect(shown()).toEqual(['completed', 'completed', 'completed']);

    store.apply(setParam('node_2', 'filter', 'Ha'));
    expect(shown()).toEqual(['completed', 'stale', 'stale']);
    store.undo();
    expect(shown()).toEqual(['completed', 'completed', 'completed']);

    store.apply(setParam('node_1', 'path', 'lights'));
    expect(shown()).toEqual(['stale', 'stale', 'stale']);
  });

  it('asks the server about the steps of a workflow that is opened, and about what an edit makes new', async () => {
    remembered = {
      [print('node_1')]: { status: 'completed', message: null, at: 500 },
      [print('node_2')]: { status: 'skipped', message: 'Nothing arrives on “Files”', at: 600 },
    };
    generations.connected.set(true);
    await settle();
    expect(asked.length).toBe(1);
    expect([...at(asked, 0)].sort()).toEqual([...prints().values()].sort());
    expect(shown()).toEqual(['completed', 'skipped', 'stale']);

    store.apply(setParam('node_3', 'index', 2));
    await settle();
    expect(asked.length).toBe(2);
    expect(asked[1]).toEqual([print('node_3')]);

    // nothing new: nothing is asked
    store.undo();
    await settle();
    expect(asked.length).toBe(2);
  });

  describe('when the server does not answer what it is asked', () => {
    afterEach(() => vi.useRealTimers());
    const turn = async () => {
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(0);
      TestBed.tick();
    };

    it('asks again when the connection is back, about everything', async () => {
      vi.useFakeTimers();
      remembered = { [print('node_1')]: { status: 'completed', message: null, at: 500 } };
      unreachable = true;
      generations.connected.set(true);
      await turn();
      expect(asked.length).toBe(1);
      expect(shown()).toEqual(['stale', 'stale', 'stale']);

      generations.connected.set(false);
      await turn();
      await vi.advanceTimersByTimeAsync(10 * ASK_AGAIN_MS);
      expect(asked.length).toBe(1); // nobody there to ask

      unreachable = false;
      generations.connected.set(true);
      await turn();
      expect(asked.length).toBe(2);
      expect([...at(asked, 1)].sort()).toEqual([...prints().values()].sort());
      expect(shown()).toEqual(['completed', 'stale', 'stale']);
    });

    it('asks again after a moment while the connection is still there, without waiting for an edit', async () => {
      vi.useFakeTimers();
      remembered = { [print('node_1')]: { status: 'completed', message: null, at: 500 } };
      unreachable = true;
      generations.connected.set(true);
      await turn();
      expect(asked.length).toBe(1);
      unreachable = false;
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS - 1);
      TestBed.tick();
      expect(asked.length).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await turn();
      expect(asked.length).toBe(2);
      expect(shown()).toEqual(['completed', 'stale', 'stale']);
      // answered: not asked again
      await vi.advanceTimersByTimeAsync(10 * ASK_AGAIN_MS);
      await turn();
      expect(asked.length).toBe(2);
    });
  });

  it('says where the pictures of the images a step is made of are', () => {
    // Pick one frame → Blend A and C, and → a second Pick → Blend B
    store.apply(addStep(newStep('tool_app_pick'), { column: 2, row: 1 }));
    store.apply(connect({ node: 'node_2', port: 'out_files' }, { node: 'node_4', port: 'in_files' }));
    store.apply(addStep(newStep('tool_app_blend'), { column: 3, row: 0 }));
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_5', port: 'in_a' }));
    store.apply(connect({ node: 'node_4', port: 'out_image' }, { node: 'node_5', port: 'in_b' }));
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_5', port: 'in_c' }));
    // nothing generated: none
    expect(statuses.madeOf(['node_5'])).toEqual([]);

    const done = [
      step('node_1', 'completed', { finishedAt: 1100 }),
      step('node_2', 'completed', { finishedAt: 1100 }),
      step('node_3', 'completed', { finishedAt: 1100, images: { out_image: 'abc' }, outputs: 'k1' }),
    ];
    send({ type: 'snapshot', now: 1200, generations: [{ ...generation('completed', done), finishedAt: 1200 }] });
    // the one of the two that has a picture, once though it arrives twice
    expect(statuses.madeOf(['node_5'])).toEqual(['/api/pictures/abc']);
    // a set of files is no image, and a step with no line is made of nothing
    expect(statuses.madeOf(['node_3'])).toEqual([]);
    expect(statuses.madeOf(['node_1'])).toEqual([]);
    expect(statuses.madeOf(['node_9' as 'node_1'])).toEqual([]);
  });

  it('warns on a Select by header that was given files and picked none of them', () => {
    const done = [
      step('node_1', 'completed', { finishedAt: 1100, message: '3 files', counts: { out_files: 3 } }),
      step('node_2', 'completed', { finishedAt: 1100, message: '0 of 3 files', counts: { out_files: 0 } }),
      step('node_3', 'skipped', { finishedAt: 1100, message: 'Nothing arrives on “Frames”' }),
    ];
    send({ type: 'snapshot', now: 1200, generations: [{ ...generation('completed', done), finishedAt: 1200 }] });
    const warning =
      '“Select by header” picks none of the 3 files that arrive, so the steps after it get nothing: check its filter and its “Other keywords” rows';
    expect(statuses.shown(['node_2']).lines).toEqual([
      { text: warning, failed: false, warning: true, title: `Warning: ${warning}` },
      { text: '0 of 3 files', failed: false, title: 'Select by header: 0 of 3 files' },
    ]);
    expect(statuses.shown(['node_1']).lines.some((line) => line.warning)).toBe(false);
  });

  it('shows on a step the line and the picture of its last run as it is now', () => {
    store.apply(addStep(newStep('tool_app_pick'), { column: 2, row: 1 }));
    store.apply(connect({ node: 'node_2', port: 'out_files' }, { node: 'node_4', port: 'in_files' }));
    expect(statuses.shown(['node_4'])).toEqual({ lines: [], image: undefined, expectsImage: true });

    const done = [
      step('node_1', 'completed', { finishedAt: 1100, message: '12 files' }),
      step('node_2', 'error', { finishedAt: 1100, message: 'No such keyword' }),
      step('node_4', 'cached', { finishedAt: 1100, message: 'l1.fit', images: { out_image: 'abc' }, outputs: 'k1' }),
    ];
    send({ type: 'snapshot', now: 1200, generations: [{ ...generation('error', done), finishedAt: 1200 }] });
    expect(statuses.shown(['node_1'])).toEqual({
      lines: [{ text: '12 files', failed: false, title: 'Files: 12 files' }],
      image: undefined,
      expectsImage: false,
    });
    expect(statuses.shown(['node_2']).lines).toEqual([
      { text: 'No such keyword', failed: true, title: 'Select by header: No such keyword' },
    ]);
    expect(statuses.shown(['node_4'])).toEqual({
      lines: [{ text: 'l1.fit', failed: false, title: 'Pick one frame: l1.fit' }],
      image: {
        url: '/api/pictures/abc',
        id: 'abc',
        alt: 'Pick one frame: Image',
        full: '/api/pictures/abc/large',
        original: '/api/pictures/abc/full',
      },
      expectsImage: true,
    });

    // a click on a JPEG step's picture opens the JPEG itself
    store.apply(addStep(newStep('tool_app_jpeg'), { column: 3, row: 1 }));
    store.apply(connect({ node: 'node_4', port: 'out_image' }, { node: 'node_5', port: 'in_image' }));
    send({
      type: 'snapshot',
      now: 1300,
      generations: [
        {
          ...generation('completed', [
            ...done,
            step('node_5', 'completed', { finishedAt: 1250, images: { out_image: 'def' }, outputs: 'k2' }),
          ]),
          finishedAt: 1300,
        },
      ],
    });
    expect(statuses.shown(['node_5']).image).toEqual({
      url: '/api/pictures/def',
      id: 'def',
      alt: 'JPEG: JPEG',
      full: '/api/outputs/k2/out_image',
    });

    // a step whose one file is not an image keeps no room for a picture
    store.apply(addStep(newStep('tool_app_writeup'), { column: 3, row: 2 }));
    expect(statuses.shown(['node_6']).expectsImage).toBe(false);

    // and the file itself is to be had, of a step that gave one
    expect(statuses.output(['node_4'], 'out_image')).toBe('/api/outputs/k1/out_image');
    expect(statuses.output(['node_2'], 'out_files')).toBeUndefined();

    // and the lines from an output say how many files it gave; nothing for a step that failed
    expect(statuses.sent(['node_1'], 'out_files')).toBeUndefined(); // (heard of without a count)
    send({
      type: 'snapshot',
      now: 1400,
      generations: [
        { ...generation('completed', [step('node_1', 'completed', { finishedAt: 1350, counts: { out_files: 12 } })]), finishedAt: 1400 },
      ],
    });
    expect(statuses.sent(['node_1'], 'out_files')).toBe(12);
    expect(statuses.sent(['node_2'], 'out_files')).toBeUndefined();
    expect(statuses.sent(['node_9'], 'out_files')).toBeUndefined();

    // edited upstream: what it shows was of another step
    store.apply(setParam('node_2', 'filter', 'Ha'));
    expect(statuses.shown(['node_4'])).toEqual({ lines: [], image: undefined, expectsImage: true });
    expect(statuses.output(['node_4'], 'out_image')).toBeUndefined();
    store.undo();
    expect(statuses.shown(['node_4']).image?.url).toBe('/api/pictures/abc');
    expect(statuses.output(['node_4'], 'out_image')).toBe('/api/outputs/k1/out_image');
  });
});
