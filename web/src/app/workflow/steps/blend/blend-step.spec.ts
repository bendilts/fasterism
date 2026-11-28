import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';
import { PixelMathPreview } from '../pixelmath/pixelmath-preview';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the Blend images step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const body = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-blend-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = body()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const slider = (label: string) => one<HTMLInputElement>(`input[type="range"][aria-label="${label}"]`);
  const box = (label: string) => {
    const exact = slider(label).closest('.slider')?.querySelector<HTMLInputElement>('input[type="number"]');
    if (!exact) throw new Error(`no box beside ${label}`);
    return exact;
  };
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_2']?.params });
  const move = async (input: HTMLInputElement, value: string, ...events: string[]) => {
    input.value = value;
    for (const type of events) input.dispatchEvent(new Event(type, { bubbles: true }));
    await settle();
  };
  const preview = () => body()?.querySelector<HTMLElement>('.preview') ?? null;
  const sketch = () => fixture.debugElement.query(By.directive(PixelMathPreview))?.componentInstance as PixelMathPreview | undefined;
  /** The step before (node_1) has been generated as it is now. */
  const generate = () => {
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    const step = { id: 'node_1', label: 'Files', tool: 'Files', fingerprint: print, status: 'completed' as const };
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'a',
          path: ['node_1'],
          label: 'Files',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: [{ ...step, startedAt: 1000, finishedAt: 2000, message: null, images: { out_image: 'abc' } }],
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_blend', { column: 1, row: 0 }));
    store.apply(setParam('node_2', 'wb', 0.7));
    await settle();
  });

  it('shows the inputs in use and one more, and the weight of each image connected besides A and B', async () => {
    const inputs = () =>
      [...page.querySelectorAll('[data-node="node_2"] .inputs li, app-node-frame .inputs li')].map((li) => li.textContent.trim());
    const weights = () =>
      [...page.querySelectorAll<HTMLInputElement>('input[type="range"][aria-label^="Weight"]')].map((input) =>
        input.getAttribute('aria-label'),
      );
    expect(inputs().filter((label) => /^[A-H]$/.test(label))).toEqual(['A', 'B']);
    expect(weights()).toEqual(['Weight A', 'Weight B']);
    for (const port of ['in_a', 'in_b'] as const) store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port }));
    await settle();
    expect(inputs().filter((label) => /^[A-H]$/.test(label))).toEqual(['A', 'B', 'C']);
    expect(weights()).toEqual(['Weight A', 'Weight B']);
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_c' }));
    await settle();
    expect(inputs().filter((label) => /^[A-H]$/.test(label))).toEqual(['A', 'B', 'C', 'D']);
    expect(weights()).toEqual(['Weight A', 'Weight B', 'Weight C']);
  });

  it('has each weight as a slider from 0 to 4 on the row of its name, with a stop at 1', async () => {
    for (const port of ['in_a', 'in_b', 'in_c'] as const)
      store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port }));
    await settle();
    for (const label of ['Weight A', 'Weight B', 'Weight C']) {
      expect([slider(label).min, slider(label).max, slider(label).step]).toEqual(['0', '4', '0.02']);
      expect(slider(label).closest('app-field')?.querySelector('.name')?.textContent.trim()).toBe(label);
    }
    expect([slider('Weight B').value, box('Weight B').value]).toEqual(['0.7', '0.7']);
    expect(one('.track.marked').style.getPropertyValue('--detent')).toBe('0.25');
  });

  it('changes a weight when its slider is let go, as one edit, and takes any number typed', async () => {
    const before = store.undoLabel();
    await move(slider('Weight A'), '2.5', 'input');
    // nothing is in the workflow while it is dragged; the box follows
    expect(params()['wa']).toBe(1);
    expect(box('Weight A').value).toBe('2.5');
    expect(store.undoLabel()).toBe(before);
    await move(slider('Weight A'), '2.6', 'input', 'change');
    expect(params()['wa']).toBe(2.6);
    expect(store.undoLabel()).toBe('Change Weight A');
    // beyond the slider's ends, which are not the setting's: a negative weight subtracts
    await move(box('Weight B'), '-1', 'change');
    expect(params()['wb']).toBe(-1);
    await move(box('Weight B'), '9', 'change');
    expect(params()['wb']).toBe(9);
    expect(slider('Weight B').value).toBe('4');
  });

  it('says what is missing while A or B has no image, and sketches the blend once they have', async () => {
    slider('Weight A').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(preview()?.textContent).toContain('nothing is connected to “A” yet');
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_a' }));
    await settle();
    expect(preview()?.textContent).toContain('nothing is connected to “B” yet');
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_b' }));
    await settle();
    expect(preview()?.textContent).toContain('There is no picture of the image on “A” yet');

    generate();
    await settle();
    // the worker's arithmetic as Siril's PixelMath, with A as the image the sketch is of (I1) and B as I2: C is not connected
    expect(sketch()?.settings().expression).toBe('(1*I1 + 0.7*I2)/1.7');
    expect(sketch()?.clip()).toBe(true);
    expect(
      sketch()
        ?.images()
        .map((image) => [image.name, image.url !== undefined]),
    ).toEqual([
      ['I1', true],
      ['I2', true],
    ]);

    // dragged: the sketch follows, the workflow does not
    await move(slider('Weight B'), '2', 'input');
    expect(sketch()?.settings().expression).toBe('(1*I1 + 2*I2)/3');
    expect(params()['wb']).toBe(0.7);
    await move(slider('Weight B'), '2', 'input', 'change');
    expect(params()['wb']).toBe(2);
    // and an undo is not undone by what was dragged
    store.undo();
    await settle();
    expect(sketch()?.settings().expression).toBe('(1*I1 + 0.7*I2)/1.7');
  });

  it('screens the images when that is the blend, and counts C once it is connected', async () => {
    for (const port of ['in_a', 'in_b', 'in_c'] as const)
      store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port }));
    store.apply(setParam('node_2', 'mode', 'screen'));
    generate();
    slider('Weight A').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(sketch()?.settings().expression).toBe('~(~(1*I1)*~(0.7*I2)*~(1*I3))');
    expect(
      sketch()
        ?.images()
        .map((image) => image.name),
    ).toEqual(['I1', 'I2', 'I3']);
  });
});
