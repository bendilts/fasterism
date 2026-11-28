import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, groupSteps, promoteSetting, type NewStep } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../execution/generations';
import { fakeBackend } from '../../files/fake-backend';
import { EditorPage } from '../editor';
import { Selection } from '../selection';
import { WorkflowStore } from '../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('a composite that shows a setting of a step with a live preview', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let composite: NodeId;

  const settle = async () => {
    // (the size of the image is asked of the backend: a few turns until the answer is in)
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const body = () => page.querySelector<HTMLElement>('app-composite-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = body()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  /** The crop step inside the composite, as the document has it. */
  const inner = (): Record<string, unknown> => {
    const step = store.document().graph.nodes[composite];
    if (step?.tool !== 'tool_app_composite') throw new Error('no composite');
    return { ...step.params.graph.nodes['node_2']?.params };
  };
  const margins = () => ['leftMargin', 'topMargin', 'rightMargin', 'bottomMargin'].map((field) => inner()[field]);
  const pointer = async (type: string, x: number, y: number, on = '.stage') => {
    one('.stage').getBoundingClientRect = () => new DOMRect(0, 0, 600, 400);
    one(on).dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x / 10, clientY: y / 10 }));
    await settle();
  };

  beforeEach(async () => {
    fakeBackend((request) => (request.path === '/api/pictures/abc/size' ? { body: { width: 6000, height: 4000 } } : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    // a crop that feeds a composite of two crops; the composite shows the left margin of the first as its own
    for (const column of [0, 1, 2]) store.apply(addStep('tool_siril_crop', { column, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    store.apply(groupSteps(['node_2', 'node_3']));
    const made = Object.entries(store.document().graph.nodes).find(([, step]) => step.tool === 'tool_app_composite');
    composite = made?.[0] as NodeId;
    store.apply(promoteSetting(composite, { node: 'node_2', field: 'leftMargin' }, 'Left'));
    // the step before the composite has been generated as it is now, and gave an image
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'a',
          path: ['node_1'],
          label: 'Crop',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: [
            {
              id: 'node_1',
              label: 'Crop',
              tool: 'Crop',
              fingerprint: print,
              status: 'completed',
              startedAt: 1000,
              finishedAt: 2000,
              message: null,
              images: { out_image: 'abc' },
            },
          ],
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
    await settle();
  });

  it('opens that step’s preview beside the composite when the setting is used, and what is done on it is done to the step', async () => {
    const shown = () => one<HTMLInputElement>(':scope > app-field input[type="number"]').value;
    expect([...(body()?.querySelectorAll(':scope > app-field .name') ?? [])].map((name) => name.textContent.trim())).toEqual(['Left']);
    expect(body()?.querySelector('.preview')).toBeNull();

    one('app-field').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect([...TestBed.inject(Selection).nodes()]).toEqual([composite]);
    // the crop step's own preview, of the image arriving at that step inside; its settings are not shown a second time
    expect(one<HTMLImageElement>('.preview .stage img').getAttribute('src')).toBe('/api/pictures/abc');
    expect(body()?.querySelectorAll(':scope > app-field').length).toBe(1);
    expect(one('app-crop-step').classList).toContain('preview-only');

    // a drag of a corner: the setting shown here follows it, and nothing is in the workflow until the pointer comes up
    await pointer('pointerdown', 0, 0, '.grip.nw');
    await pointer('pointermove', 600, 400);
    // (the margins are fractions of the image's size: a tenth of 6000 × 4000 each way)
    expect(margins()).toEqual([0, 0, 0, 0]);
    expect(shown()).toBe('-0.1');
    await pointer('pointerup', 600, 400);
    // then all of it is the step's, the margin that is not shown here too: one edit
    expect(margins()).toEqual([-0.1, -0.1, 0, 0]);
    expect(shown()).toBe('-0.1');
    expect(store.undoLabel()).toBe('Change crop');
    store.undo();
    await settle();
    expect(margins()).toEqual([0, 0, 0, 0]);
    expect(shown()).toBe('0');

    // the preview goes with the selection
    TestBed.inject(Selection).clear();
    await settle();
    expect(body()?.querySelector('.preview')).toBeNull();
  });
});
