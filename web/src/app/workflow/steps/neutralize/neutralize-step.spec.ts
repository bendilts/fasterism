import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the Background neutralization step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  /** What the backend says the size of the image arriving is; undefined: it does not know. */
  let size: { width: number; height: number } | undefined;

  const settle = async () => {
    // (the size of the image is asked of the backend: a few turns until the answer is in)
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const step = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-neutralize-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = step()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  const region = () => ['left', 'top', 'width', 'height'].map((field) => params()[field]);
  /** A pointer event on the picture, at pixels of the image. Nothing is laid out where the tests run, so the picture is given a size: a tenth of the image's. */
  const pointer = async (type: string, x: number, y: number, on = '.stage') => {
    one('.stage').getBoundingClientRect = () => new DOMRect(0, 0, 600, 400);
    one(on).dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x / 10, clientY: y / 10 }));
    await settle();
  };
  const drag = async (on: string, from: readonly [number, number], to: readonly [number, number]) => {
    await pointer('pointerdown', ...from, on);
    await pointer('pointermove', ...to);
    await pointer('pointerup', ...to);
  };
  /** The step before has been generated as it is now, and gave an image; the crop step is then touched. */
  const open = async () => {
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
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
    one('button.pick').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
  };

  beforeEach(async () => {
    size = { width: 6000, height: 4000 };
    fakeBackend((request) => (request.path === '/api/pictures/abc/size' && size ? { body: size } : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_siril_crop', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_neutralize', { column: 1, row: 0 }));
    await settle();
  });

  it('picks the region on the picture of the image arriving, and keeps it as one edit', async () => {
    await open();
    one<HTMLButtonElement>('button.pick').click();
    await settle();
    expect(one<HTMLImageElement>('.stage img').getAttribute('src')).toBe('/api/pictures/abc');
    // no region yet: the whole image is marked; a drag draws the region
    await drag('.stage', [1000, 500], [2200, 1300]);
    expect(region()).toEqual([1000, 500, 1200, 800]);
    expect(store.undoLabel()).toBe('Change region');
    store.undo();
    expect(region()).toEqual([0, 0, 0, 0]);
  });

  it('says to generate the step before where the image arriving has no picture to pick on', async () => {
    one('button.pick').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    one<HTMLButtonElement>('button.pick').click();
    await settle();
    expect(step()?.querySelector('.preview')?.textContent).toContain('generate the step before this one first');
  });
});
