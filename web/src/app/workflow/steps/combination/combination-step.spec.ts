import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { GenerationEvent } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { Selection } from '../../selection';
import { WorkflowStore } from '../../workflow-store';
import { generatedEvent } from '../sketch-testing';
import { CombinationPreview } from './combination-preview';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('the combination step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let selection: Selection;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const body = () => page.querySelector<HTMLElement>('[data-node="node_2"] app-combination-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = body()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const sliders = () => [...(body()?.querySelectorAll('input[type="range"]') ?? [])].map((slider) => slider.getAttribute('aria-label'));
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
  /** A Curves step (node_1) and a combination of this tool (node_2). */
  const make = async (tool: 'tool_siril_rgbcomp' | 'tool_siril_lrgb') => {
    store.apply(addStep('tool_app_curves', { column: 0, row: 0 }));
    store.apply(addStep(tool, { column: 1, row: 0 }));
    await settle();
  };
  const wire = async (...ports: ('in_r' | 'in_g' | 'in_b' | 'in_l' | 'in_rgb')[]) => {
    for (const port of ports) store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port }));
    await settle();
  };
  /** node_1 has been generated as it is now, and gave an image. */
  const generated = (): GenerationEvent =>
    generatedEvent([{ node: 'node_1', fingerprint: fingerprints(flatten(store.document())).get('node_1') ?? '', image: 'abc' }]);
  const preview = () => body()?.querySelector('.preview') ?? null;
  const drawn = () => fixture.debugElement.query(By.directive(CombinationPreview))?.componentInstance as CombinationPreview | undefined;

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
  });

  it('has a slider and a box for each weight of a channel combination, both at the value from the start', async () => {
    await make('tool_siril_rgbcomp');
    store.apply(setParam('node_2', 'kG', 0.5));
    await settle();
    expect(sliders()).toEqual(['Weight R', 'Weight G', 'Weight B']);
    for (const label of ['Weight R', 'Weight G', 'Weight B']) {
      expect([slider(label).min, slider(label).max, slider(label).step]).toEqual(['0', '4', '0.02']);
    }
    expect([slider('Weight G').value, box('Weight G').value]).toEqual(['0.5', '0.5']);
    expect([slider('Weight R').value, box('Weight R').value]).toEqual(['1', '1']);
    // (the detent: a weight of 1, a quarter of the way along)
    expect(one('.track.marked').style.getPropertyValue('--detent')).toBe('0.25');
  });

  it('has the weight of L and, of an LRGB combination, those of the channel images that are connected', async () => {
    await make('tool_siril_lrgb');
    expect(sliders()).toEqual(['Weight L']);
    await wire('in_r', 'in_b');
    expect(sliders()).toEqual(['Weight L', 'Weight R', 'Weight B']);
    await wire('in_g');
    expect(sliders()).toEqual(['Weight L', 'Weight R', 'Weight G', 'Weight B']);
  });

  it('changes a weight when the slider is let go, as one edit, and by the number typed', async () => {
    await make('tool_siril_rgbcomp');
    const before = store.undoLabel();
    await move(slider('Weight R'), '1.5', 'input');
    // nothing is in the workflow while it is dragged; the box follows
    expect(params()['kR']).toBe(1);
    expect(box('Weight R').value).toBe('1.5');
    expect(store.undoLabel()).toBe(before);
    await move(slider('Weight R'), '1.6', 'input', 'change');
    expect(params()['kR']).toBe(1.6);
    expect(store.undoLabel()).toBe('Change Weight R');

    await move(box('Weight B'), '0.123', 'change');
    expect(params()['kB']).toBe(0.123);
    // the box takes what the setting does, beyond the slider's end too; below what it takes is brought into it
    await move(box('Weight B'), '7', 'change');
    expect(params()['kB']).toBe(7);
    await move(box('Weight B'), '-1', 'change');
    expect(params()['kB']).toBe(0);
  });

  it('stops at the detent when dragged near it, and not when stepped by a key', async () => {
    await make('tool_siril_rgbcomp');
    const range = slider('Weight R');
    await move(range, '1.04', 'input');
    expect(range.value).toBe('1.04');
    range.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await move(range, '1.04', 'input');
    expect(range.value).toBe('1');
    await move(range, '1.2', 'input', 'change');
    expect(params()['kR']).toBe(1.2);
    // let go: the keys step freely again
    await move(range, '0.98', 'input', 'change');
    expect(params()['kR']).toBe(0.98);
  });

  it('has the preview follow a weight while it is dragged, and the workflow only when it is let go', async () => {
    await make('tool_siril_rgbcomp');
    await wire('in_r', 'in_g', 'in_b');
    TestBed.inject(Generations).receive(JSON.stringify(generated()));
    slider('Weight G').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(drawn()?.combination().weights).toEqual({ r: 1, g: 1, b: 1, l: 1 });
    expect(drawn()?.luminance()).toBe(false);

    const before = store.undoLabel();
    await move(slider('Weight G'), '0.6', 'input');
    expect(drawn()?.combination().weights.g).toBe(0.6);
    expect(params()['kG']).toBe(1);
    expect(store.undoLabel()).toBe(before);
    await move(slider('Weight G'), '0.6', 'input', 'change');
    expect(params()['kG']).toBe(0.6);
    expect(store.undoLabel()).toBe('Change Weight G');
    // and an undo is not undone by what was dragged
    store.undo();
    await settle();
    expect(drawn()?.combination().weights.g).toBe(1);
    expect(slider('Weight G').value).toBe('1');
  });

  it('shows the preview once the step is used, until it is no longer selected or has been generated', async () => {
    await make('tool_siril_rgbcomp');
    selection.set(['node_2'], []);
    await settle();
    expect(preview()).toBeNull();

    // using a slider selects its step, too
    selection.clear();
    slider('Weight R').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect([...selection.nodes()]).toEqual(['node_2']);
    // nothing is connected: the step says what it would fail with
    expect(preview()?.textContent).toContain('Nothing arrives on R, G or B');

    // the step before has been generated as it is now, and gave an image: the picture is of the channels that
    // have a line (one without is black)
    await wire('in_r', 'in_g');
    TestBed.inject(Generations).receive(JSON.stringify(generated()));
    await settle();
    expect(preview()?.querySelector('app-combination-preview')).not.toBeNull();
    expect(Object.keys(drawn()?.sources() ?? {})).toEqual(['r', 'g']);
    await wire('in_b');
    expect(Object.keys(drawn()?.sources() ?? {})).toEqual(['r', 'g', 'b']);

    // generating the step closes it: first waiting in a generation, then done
    const own = fingerprints(flatten(store.document())).get('node_2') ?? '';
    const before = generated();
    const generating = (status: 'pending' | 'completed'): GenerationEvent => ({
      type: 'snapshot',
      now: 3000,
      generations: [
        {
          id: 'b',
          path: ['node_2'],
          label: 'Channel combination',
          workflow: 'Test',
          status: status === 'pending' ? 'running' : 'completed',
          queuedAt: 2500,
          startedAt: 2500,
          finishedAt: status === 'pending' ? null : 3000,
          error: null,
          steps: [
            {
              id: 'node_2',
              label: 'Channel combination',
              tool: 'Channel combination',
              fingerprint: own,
              status,
              startedAt: 2500,
              finishedAt: status === 'pending' ? null : 3000,
              message: null,
              images: status === 'pending' ? undefined : { out_image: 'def' },
            },
          ],
        },
        ...(before.type === 'snapshot' ? before.generations : []),
      ],
    });
    TestBed.inject(Generations).receive(JSON.stringify(generating('pending')));
    await settle();
    expect(preview()).not.toBeNull();
    TestBed.inject(Generations).receive(JSON.stringify(generating('completed')));
    await settle();
    expect(preview()).toBeNull();
    // and using the step again opens it again
    slider('Weight R').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(preview()).not.toBeNull();

    selection.clear();
    await settle();
    expect(preview()).toBeNull();
    selection.set(['node_2'], []);
    await settle();
    expect(preview()).toBeNull();
  });
});
