import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { StepResults } from '@fasterism/shared/execution/results';
import type { GenerationEvent, GenerationStep } from '@fasterism/shared/generation';
import { CALIBRATE, PICK, REGISTER, SELECT, SKY_MATCHING, STACK } from '@fasterism/shared/tool/custom';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../../execution/generations';
import { fakeBackend, type FakeRequest } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const FRAMES = ['a.fit', 'b.fit', 'c.fit'].map((name, index) => ({ name, picture: `/api/frames/kept/out_files/${index}` }));

const MEASURED: StepResults = {
  kind: 'integration',
  rejection: 'winsorized sigma clipping',
  rejected: [{ low: 0.00032, high: 0.00318 }],
  stacked: 2,
  total: 2,
  noise: [4.6781e-4],
};

describe('the steps of the stages of preprocessing, which work on sets of frames', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let requests: FakeRequest[];
  let generations: Generations;

  const settle = async () => {
    // (the frames are asked of the backend: a few turns until the answer is in)
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const body = (node = 'node_2'): HTMLElement => {
    const found = page.querySelector<HTMLElement>(`[data-node="${node}"] app-preprocessing-step`);
    if (!found) throw new Error(`no preprocessing step on ${node}`);
    return found;
  };
  const notes = (): HTMLElement[] => [...body().querySelectorAll<HTMLElement>('app-generic-step .field-note')];
  /** The line said under the setting of this name. */
  const noteUnder = (name: string): HTMLElement | undefined =>
    notes().find((note) => note.previousElementSibling?.querySelector('.name')?.textContent.trim() === name);
  const fields = (node = 'node_2') =>
    [...body(node).querySelectorAll('app-generic-step > app-field .name')].map((name) => name.textContent.trim());
  const params = (node: NodeId = 'node_2'): Record<string, unknown> => ({ ...store.workflow().graph.nodes[node]?.params });
  const button = (label: string, node = 'node_2'): HTMLButtonElement => {
    const found = [...body(node).querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent.trim() === label);
    if (!found) throw new Error(`no button ${label}`);
    return found;
  };
  const print = (node: string): string => fingerprints(flatten(store.document())).get(node) ?? '';
  /** These steps have been generated as they are now. */
  const generated = (steps: readonly (Partial<GenerationStep> & { readonly id: string })[]) => {
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: `generation-${Math.random()}`,
          path: ['node_2'],
          label: 'Stack',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: steps.map((step) => ({
            label: step.id,
            tool: 'tool',
            fingerprint: print(step.id),
            status: 'completed',
            startedAt: 1000,
            finishedAt: 2000,
            message: null,
            ...step,
          })),
        },
      ],
    };
    generations.receive(JSON.stringify(event));
  };
  /** A Select by header step (node_1) giving its frames to a step of this tool (node_2). */
  const make = async (tool: NewStep) => {
    store.apply(addStep(SELECT.id, { column: 0, row: 0 }));
    store.apply(addStep(tool, { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_frames' }));
    await settle();
  };
  const lines = () => [...body().querySelectorAll('app-step-results p')];

  beforeEach(async () => {
    requests = fakeBackend((request) => (request.path === '/api/frames' ? { body: { frames: FRAMES } } : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    generations = TestBed.inject(Generations);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => fixture.destroy());

  describe('Stack', () => {
    beforeEach(() => make(STACK.id));

    it('is the generic step’s settings', () => {
      expect(fields().slice(0, 2)).toEqual(['Method', 'Rejection']);
    });

    it('says beside `rejection` what the choice by the number of frames comes to, once that number is known', async () => {
      expect(notes()).toEqual([]);
      generated([{ id: 'node_1', counts: { out_files: 5 }, outputs: 'kept' }]);
      await settle();
      expect(params()['rejection']).toBe('auto');
      expect(noteUnder('Rejection')?.textContent.trim()).toBe('5 frames arrive: they are stacked with Percentile clipping.');
      expect(noteUnder('Rejection')?.querySelector('button')).toBeNull();
    });

    it('suggests a rejection where the one chosen does not suit the frames, and sets the choice by their number as one edit', async () => {
      store.apply(setParam('node_2', 'rejection', 'winsorized'));
      generated([{ id: 'node_1', counts: { out_files: 5 }, outputs: 'kept' }]);
      await settle();
      const note = () => noteUnder('Rejection');
      expect(note()?.textContent).toContain('5 frames arrive: Percentile clipping is the usual choice for that many.');
      const use = note()?.querySelector('button');
      expect(use?.textContent.trim()).toBe('Choose by the number of frames');
      use?.click();
      await settle();
      expect(params()['rejection']).toBe('auto');
      expect(note()?.querySelector('button')).toBeNull();
      store.undo();
      await settle();
      expect(params()['rejection']).toBe('winsorized');
      expect(note()?.querySelector('button')).not.toBeNull();
      // a stack that does not reject has nothing to choose
      store.apply(setParam('node_2', 'method', 'med'));
      await settle();
      expect(notes()).toEqual([]);
    });

    it('counts the frames by listing them where several lines bring them', async () => {
      store.apply(addStep(SELECT.id, { column: 0, row: 1 }));
      store.apply(setParam('node_3', 'filter', 'R')); // (another step than the first, with a fingerprint of its own)
      store.apply(connect({ node: 'node_3', port: 'out_files' }, { node: 'node_2', port: 'in_frames' }));
      await settle();
      generated([
        { id: 'node_1', counts: { out_files: 2 }, outputs: 'kept' },
        { id: 'node_3', counts: { out_files: 2 }, outputs: 'other' },
      ]);
      await settle();
      expect(
        requests
          .find((request) => request.path === '/api/frames')
          ?.query.getAll('from')
          .sort(),
      ).toEqual(['kept/out_files', 'other/out_files']);
      // (the backend's list has three: one frame came along both lines)
      expect(noteUnder('Rejection')?.textContent).toContain('3 frames arrive');
    });

    it('says what a rejection that takes no sigmas takes for its limits while they are sigmas, and sets them as one edit', async () => {
      store.apply(setParam('node_2', 'rejection', 'generalized'));
      await settle();
      const [note] = notes();
      expect(note?.textContent).toContain('The step would fail: The ESD test takes no sigmas');
      note?.querySelector('button')?.click();
      await settle();
      expect([params()['sigmaLow'], params()['sigmaHigh']]).toEqual([0.3, 0.05]);
      expect(notes()).toEqual([]);
      store.undo();
      await settle();
      expect([params()['sigmaLow'], params()['sigmaHigh']]).toEqual([3, 3]);

      store.apply(setParam('node_2', 'rejection', 'percentile'));
      await settle();
      expect(notes()[0]?.textContent).toContain('Percentile clipping takes two fractions');
      notes()[0]?.querySelector('button')?.click();
      await settle();
      expect([params()['sigmaLow'], params()['sigmaHigh']]).toEqual([0.2, 0.1]);
    });

    it('shows what the run measured once it is generated as it is now, and nothing once it is edited', async () => {
      expect(body().querySelector('app-step-results')).toBeNull();
      generated([
        { id: 'node_1', counts: { out_files: 2 }, outputs: 'kept' },
        { id: 'node_2', counts: { out_image: 1 }, outputs: 'stacked', results: MEASURED },
      ]);
      await settle();
      expect(lines().map((line) => line.textContent.trim())).toEqual([
        '2 frames stacked.',
        'Rejected 0.032% low, 0.32% high.',
        'Background noise of the result: 4.68e-4.',
      ]);
      // (a stack has no frames to list)
      expect(body().querySelector('app-step-results .heading')).toBeNull();

      store.apply(setParam('node_2', 'sigmaHigh', 2.5));
      await settle();
      expect(body().querySelector('app-step-results')).toBeNull();
      store.undo();
      await settle();
      expect(body().querySelector('app-step-results')).not.toBeNull();
    });

    it('opens the frames arriving one at a time, once they are known', async () => {
      const frames = button('Frames in');
      expect(frames.disabled).toBe(true);
      expect(frames.title).toContain('Generate what is before this step');
      generated([{ id: 'node_1', counts: { out_files: 3 }, outputs: 'kept' }]);
      await settle();
      expect(button('Frames in').disabled).toBe(false);
      button('Frames in').click();
      await settle();
      expect(document.querySelector('dialog h2')?.textContent).toBe('Frames arriving at Stack');
      expect(document.querySelector('dialog .where')?.textContent.trim()).toBe('1 of 3 · a.fit');
      document.querySelector<HTMLButtonElement>('dialog .close')?.click();
      await settle();
      expect(document.querySelector('dialog')).toBeNull();
      // a stack gives one image, not a set
      expect(() => button('Frames out')).toThrow();
    });
  });

  describe('Calibrate', () => {
    beforeEach(() => make(CALIBRATE.id));

    it('says which masters are connected', async () => {
      const words = () => body().querySelector('.masters')?.textContent.trim();
      expect(words()).toBe('No master is used: nothing is subtracted or divided.');

      store.apply(addStep(PICK.id, { column: 0, row: 1 }));
      store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_2', port: 'in_dark' }));
      await settle();
      expect(words()).toBe('Calibrated with a master dark; no master bias or master flat connected.');
      // a master along which nothing arrives is not used
      generated([{ id: 'node_3', counts: { out_image: 0 }, status: 'skipped', message: 'Nothing arrives on “Files”' }]);
      await settle();
      expect(words()).toBe('No master is used: nothing is subtracted or divided; nothing arrives as the master dark, so it is not used.');
    });

    it('opens the frames it gave, as well as those arriving', async () => {
      expect(button('Frames out').disabled).toBe(true);
      generated([
        { id: 'node_1', counts: { out_files: 3 }, outputs: 'kept' },
        { id: 'node_2', counts: { out_files: 3 }, outputs: 'calibrated' },
      ]);
      await settle();
      button('Frames out').click();
      await settle();
      expect(document.querySelector('dialog h2')?.textContent).toBe('Frames given by Calibrate');
      expect(
        requests
          .filter((request) => request.path === '/api/frames')
          .at(-1)
          ?.query.getAll('from'),
      ).toEqual(['calibrated/out_files']);
    });
  });

  describe('Register', () => {
    it('shows which frames failed to register, the frame they were aligned to and how sharp they are', async () => {
      await make(REGISTER.id);
      expect(body().querySelector('.masters')).toBeNull();
      generated([
        { id: 'node_1', counts: { out_files: 2 }, outputs: 'kept' },
        {
          id: 'node_2',
          counts: { out_files: 1 },
          outputs: 'registered',
          results: {
            kind: 'registration',
            reference: 'a.fit',
            frames: [
              { name: 'a.fit', registered: true, fwhm: 3.21, roundness: 0.92, stars: 63, background: 0.0012 },
              { name: 'b.fit', registered: false, fwhm: null, roundness: null, stars: 0, background: null },
            ],
          },
        },
      ]);
      await settle();
      expect(lines().map((line) => line.textContent.trim())).toEqual([
        '1 of 2 frames registered.',
        'Not registered: b.fit.',
        'Aligned to a.fit.',
      ]);
      expect(lines().map((line) => line.classList.contains('warning'))).toEqual([false, true, false]);
      const heading = body().querySelector<HTMLButtonElement>('app-step-results .heading');
      expect(heading?.textContent.trim()).toBe('The 2 frames given');
      expect(heading?.getAttribute('aria-expanded')).toBe('false');
      expect(body().querySelector('app-step-results table')).toBeNull();
      heading?.click();
      await settle();
      expect(heading?.getAttribute('aria-expanded')).toBe('true');
      const rows = [...body().querySelectorAll('app-step-results tbody tr')];
      expect(rows.map((row) => row.classList.contains('failed'))).toEqual([false, true]);
      expect(rows.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent.trim()))).toEqual([
        ['a.fit (reference)', '3.21 px', '0.92', '63', '1.20e-3', 'yes'],
        ['b.fit', '–', '–', '0', '–', 'no'],
      ]);
      expect(body().querySelector('app-step-results .rows')?.getAttribute('data-drag')).toBe('own');
      // it gives a set, to look at frame by frame
      expect(button('Frames out').disabled).toBe(false);
    });
  });

  describe('Sky matching', () => {
    it('shows whose sky the frames were given and the transparency of each', async () => {
      await make(SKY_MATCHING.id);
      generated([
        { id: 'node_1', counts: { out_files: 2 }, outputs: 'kept' },
        {
          id: 'node_2',
          counts: { out_files: 2 },
          outputs: 'matched',
          results: {
            kind: 'skymatch',
            reference: 'a.fit',
            chosen: true,
            frames: [
              { name: 'a.fit', reference: true, transparency: [1], skyLow: [0], skyHigh: [0], residual: [1.01] },
              { name: 'b.fit', reference: false, transparency: [0.95], skyLow: [0.0002], skyHigh: [0.0011], residual: [1.04] },
            ],
          },
        },
      ]);
      await settle();
      expect(lines().map((line) => line.textContent.trim())).toEqual([
        '2 frames given the sky of a.fit (the most like all of theirs); transparency from 0.95 (b.fit) to 1 (a.fit).',
      ]);
      expect(body().querySelector<HTMLButtonElement>('app-step-results .heading')?.textContent.trim()).toBe('The 2 frames given');
      // it gives a set, to look at frame by frame
      expect(button('Frames out').disabled).toBe(false);
    });
  });
});
