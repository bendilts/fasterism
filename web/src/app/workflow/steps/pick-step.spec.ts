import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { PICK, SELECT } from '@fasterism/shared/tool/custom';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../execution/generations';
import { fakeBackend, type FakeRequest } from '../../files/fake-backend';
import { EditorPage } from '../editor';
import { WorkflowStore } from '../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the pick one frame step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let requests: FakeRequest[];

  const FRAMES = ['a.fit', 'b.fit', 'c.fit', 'd.fit'].map((name, index) => ({ name, picture: `/api/frames/kept/out_files/${index}` }));

  const settle = async () => {
    // (the frames are asked of the backend: a few turns until the answer is in)
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const step = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-pick-step');
  const buttons = () => [...(step()?.querySelectorAll<HTMLButtonElement>('.frame') ?? [])];
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  const touch = async () => {
    step()?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
  };
  /** The step before has been generated as it is now, and what it gave is kept under `kept`. */
  const generated = () => {
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'a',
          path: ['node_1'],
          label: 'Select by header',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: [
            {
              id: 'node_1',
              label: 'Select by header',
              tool: 'Select by header',
              fingerprint: print,
              status: 'completed',
              startedAt: 1000,
              finishedAt: 2000,
              message: null,
              outputs: 'kept',
            },
          ],
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
  };

  beforeEach(async () => {
    requests = fakeBackend((request) => (request.path === '/api/frames' ? { body: { frames: FRAMES } } : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep(SELECT.id, { column: 0, row: 0 }));
    store.apply(addStep(PICK.id, { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    await settle();
  });

  it('says what is missing until the step before has been generated', async () => {
    await touch();
    expect(step()?.querySelector('.preview')?.textContent).toContain('Generate the step before this one');
    expect(buttons()).toEqual([]);
    expect(requests.some((request) => request.path === '/api/frames')).toBe(false);
  });

  it('lists the frames arriving in the order of their positions, with the picked one marked', async () => {
    generated();
    store.apply(setParam('node_2', 'index', 2));
    await touch();
    expect(requests.find((request) => request.path === '/api/frames')?.query.getAll('from')).toEqual(['kept/out_files']);
    expect(buttons().map((button) => button.querySelector('.name')?.textContent.trim())).toEqual(['0 · a', '1 · b', '2 · c', '3 · d']);
    expect(buttons().map((button) => button.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true', 'false']);
  });

  it('asks for the pictures a few at a time', async () => {
    generated();
    await touch();
    const pictures = () => buttons().map((button) => button.querySelector('img')?.getAttribute('src') ?? null);
    expect(pictures()).toEqual([FRAMES[0]?.picture, FRAMES[1]?.picture, null, null]);
    buttons()[0]?.querySelector('img')?.dispatchEvent(new Event('load'));
    await settle();
    expect(pictures()).toEqual([FRAMES[0]?.picture, FRAMES[1]?.picture, FRAMES[2]?.picture, null]);
  });

  it('picks the frame that is clicked, by its name, as one edit', async () => {
    generated();
    store.apply(setParam('node_2', 'by', 'stars'));
    await touch();
    expect(buttons().every((button) => button.getAttribute('aria-selected') === 'false')).toBe(true);
    buttons()[3]?.click();
    await settle();
    expect([params()['by'], params()['frame']]).toEqual(['name', 'd']);
    expect(buttons()[3]?.getAttribute('aria-selected')).toBe('true');
    store.undo();
    await settle();
    expect([params()['by'], params()['frame']]).toEqual(['stars', '']);
  });

  it('marks the named frame wherever it is among the frames, with what processes add to its name', async () => {
    generated();
    store.apply(setParam('node_2', 'by', 'name'));
    store.apply(setParam('node_2', 'frame', 'b_c_cc.fit'));
    await touch();
    expect(buttons().map((button) => button.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false', 'false']);
    store.apply(setParam('node_2', 'frame', 'z'));
    await settle();
    expect(buttons().every((button) => button.getAttribute('aria-selected') === 'false')).toBe(true);
  });
});
