import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the crop step', () => {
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
  const step = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-crop-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = step()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  const margins = () => ['leftMargin', 'topMargin', 'rightMargin', 'bottomMargin'].map((field) => params()[field]);
  const shownMargins = () =>
    [...(step()?.querySelectorAll<HTMLInputElement>('app-field input[type="number"]') ?? [])].slice(0, 4).map((input) => input.value);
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
    one('button[title^="Keep the whole image"]').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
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
    store.apply(addStep('tool_siril_crop', { column: 1, row: 0 }));
    // (in pixels, which the numbers below are: the tool's own margins are fractions of the image)
    store.apply(setParam('node_2', 'mode', 'AbsolutePixels'));
    await settle();
  });

  it('shows the margins and what they are counted in, and resets the margins as one edit', async () => {
    const labels = () => [...(step()?.querySelectorAll('app-field .name') ?? [])].map((name) => name.textContent.trim());
    expect(labels()).toEqual(['Left margin', 'Top margin', 'Right margin', 'Bottom margin', 'Margins are']);
    const [reset] = [...(step()?.querySelectorAll<HTMLButtonElement>('.buttons button') ?? [])];

    expect(reset?.disabled).toBe(true);
    store.apply(setParam('node_2', 'leftMargin', -100));
    store.apply(setParam('node_2', 'bottomMargin', -50));
    await settle();
    expect(reset?.disabled).toBe(false);
    reset?.click();
    await settle();
    expect(margins()).toEqual([0, 0, 0, 0]);
    expect(store.undoLabel()).toBe('Change crop');
    store.undo();
    expect(margins()).toEqual([-100, 0, 0, -50]);
  });

  it('says what the picture is waiting for', async () => {
    const preview = () => step()?.querySelector('.preview');
    expect(preview()).toBeNull();
    one('button[title^="Keep the whole image"]').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(preview()?.textContent).toContain('no picture of the image arriving here yet');
    // a picture from before sizes were kept
    size = undefined;
    await open();
    expect(preview()?.textContent).toContain('size of the image arriving here is not known');
    expect(preview()?.querySelector('app-crop-preview')).toBeNull();
  });

  it('marks what is kept on the picture, and changes it by dragging, as one edit', async () => {
    store.apply(setParam('node_2', 'leftMargin', -600));
    await open();
    expect(one<HTMLImageElement>('.stage img').getAttribute('src')).toBe('/api/pictures/abc');
    const kept = () => {
      const { left, top, width, height } = one('.kept').style;
      return [left, top, width, height].map((length) => Math.round(parseFloat(length)));
    };
    expect(kept()).toEqual([10, 0, 90, 100]);
    expect(one('.numbers').textContent).toContain('Keeps 5400 × 4000 px of 6000 × 4000, from 600, 0.');

    // a corner: both of its sides, following the pointer; nothing is in the workflow until it comes up
    await pointer('pointerdown', 6000, 4000, '.grip.se');
    await pointer('pointermove', 4500, 3000);
    expect(margins()).toEqual([-600, 0, 0, 0]);
    expect(shownMargins()).toEqual(['-600', '0', '-1500', '-1000']);
    expect(kept()).toEqual([10, 0, 65, 75]);
    expect(one('.stage').classList.contains('dragging')).toBe(true);
    await pointer('pointerup', 4500, 3000);
    expect(margins()).toEqual([-600, 0, -1500, -1000]);
    expect(store.undoLabel()).toBe('Change crop');

    // a side moves alone, and stops at the edge of the image
    await drag('.grip.n', [3000, 0], [3200, 500]);
    expect(margins()).toEqual([-600, -500, -1500, -1000]);
    await drag('.grip.w', [600, 2000], [-900, 2000]);
    expect(margins()).toEqual([0, -500, -1500, -1000]);

    // inside: the whole of it moves, as far as there is room
    await drag('.kept', [1000, 1000], [3000, 900]);
    expect(margins()).toEqual([-1500, -400, 0, -1100]);

    // outside: a new one, between where the drag began and where it ended
    await drag('.stage', [5000, 3900], [4000, 3500]);
    expect(margins()).toEqual([-4000, -3500, -1000, -100]);

    // a press that goes nowhere changes nothing
    const before = store.undoLabel();
    await pointer('pointerdown', 100, 100);
    await pointer('pointerup', 100, 100);
    expect(margins()).toEqual([-4000, -3500, -1000, -100]);
    expect(store.undoLabel()).toBe(before);

    // each drag was one edit
    store.undo();
    expect(margins()).toEqual([-1500, -400, 0, -1100]);
  });

  it('says the margins in the mode they are in, and moves a side with the arrow keys', async () => {
    store.apply(setParam('node_2', 'mode', 'RelativeMargins'));
    await open();
    await drag('.grip.e', [6000, 2000], [4500, 2000]);
    expect(margins()).toEqual([0, 0, -0.25, 0]);

    const key = async (on: string, name: string, shiftKey = false) => {
      one(on).dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }));
      await settle();
    };
    store.apply(setParam('node_2', 'mode', 'AbsolutePixels'));
    store.apply(setParam('node_2', 'rightMargin', -100));
    await settle();
    await key('.grip.w', 'ArrowRight', true);
    await key('.grip.n', 'ArrowDown');
    await key('.grip.n', 'ArrowLeft'); // not a way the top side goes
    expect(margins()).toEqual([-10, -1, -100, 0]);
    await key('.kept', 'ArrowLeft');
    expect(margins()).toEqual([-9, -1, -101, 0]);
    // (and the steps are all still there: the keys were the picture's own)
    expect(Object.keys(store.workflow().graph.nodes)).toEqual(['node_1', 'node_2']);
  });
});
