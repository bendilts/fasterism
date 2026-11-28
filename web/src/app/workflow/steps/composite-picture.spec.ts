import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { previewUrl } from '@fasterism/shared/generation';
import {
  addStep as addStepOfSpan,
  connect,
  groupSteps,
  insideComposite,
  promoteSetting,
  setParam,
  setPromotedRange,
  type NewStep,
} from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { Generations } from '../../execution/generations';
import { fakeBackend } from '../../files/fake-backend';
import { EditorPage } from '../editor';
import { Selection } from '../selection';
import { WorkflowStore } from '../workflow-store';
import { CompositePicture } from './composite-picture';
import { liveImageAt } from './live-arriving';
import { generatedEvent } from './sketch-testing';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const PICTURE = 'ef'.repeat(32);
const PARAMETERS = 'g = 3, k=0.35';

describe('a composite of a formula and the colour taken out after it, with the constants of the formula as its sliders', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let composite: NodeId;
  let display: NodeId;

  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const body = () => page.querySelector<HTMLElement>('app-composite-step');
  const fields = () => [...(body()?.querySelectorAll<HTMLElement>(':scope > app-field') ?? [])];
  const names = () => fields().map((field) => field.querySelector('.name')?.textContent.trim());
  const inside = (id: NodeId): Readonly<Record<string, unknown>> => {
    const step = store.document().graph.nodes[composite];
    if (step?.tool !== 'tool_app_composite') throw new Error('no composite');
    return { ...step.params.graph.nodes[id]?.params };
  };
  /** What the picture beside the composite is worked out from, if it is the composite's own. */
  const giving = () => {
    const picture = fixture.debugElement.query(By.directive(CompositePicture));
    return picture ? (picture.componentInstance as CompositePicture).chain() : undefined;
  };
  const use = async (index: number) => {
    fields()[index]?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await settle();
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    // a stretch that feeds a composite of a Pixel math step and a Remove green noise step
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 0 }));
    store.apply(addStep('tool_siril_pm', { column: 1, row: 0 }));
    store.apply(addStep('tool_siril_rmgreen', { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    store.apply(setParam('node_2', 'singleExpression', false));
    store.apply(setParam('node_2', 'expressionRed', 'min(g*I1, 1)'));
    store.apply(setParam('node_2', 'expressionGreen', '~(~I1*~(k*I1))'));
    store.apply(setParam('node_2', 'expressionBlue', 'I1'));
    store.apply(setParam('node_2', 'parameters', PARAMETERS));
    store.apply(groupSteps(['node_2', 'node_3']));
    const made = Object.entries(store.document().graph.nodes).find(([, step]) => step.tool === 'tool_app_composite');
    composite = made?.[0] as NodeId;
    // the composite shows two constants of the formula, one of them as a slider, and the amount of the green removal
    const g = { node: 'node_2', field: 'parameters', parameter: 'g' } as const;
    store.apply(promoteSetting(composite, g, 'SII lift'));
    store.apply(setPromotedRange(composite, g, { min: 1, max: 6 }));
    store.apply(promoteSetting(composite, { node: 'node_2', field: 'parameters', parameter: 'k' }, 'Gold'));
    store.apply(promoteSetting(composite, { node: 'node_3', field: 'amount' }, 'Green removed'));
    // and an "Image to display" step inside says which image it shows
    store.apply(insideComposite(composite, addStep('tool_app_displayimage', { column: 6, row: 5 })));
    const step = store.document().graph.nodes[composite];
    if (step?.tool !== 'tool_app_composite') throw new Error('no composite');
    display = Object.entries(step.params.graph.nodes).find(([, node]) => node.tool === 'tool_app_displayimage')?.[0] as NodeId;
    store.apply(insideComposite(composite, connect({ node: 'node_3', port: 'out_image' }, { node: display, port: 'in_image' })));
    // the step before the composite has been generated as it is now, and gave an image
    const print = fingerprints(flatten(store.document())).get('node_1') ?? '';
    TestBed.inject(Generations).receive(JSON.stringify(generatedEvent([{ node: 'node_1', fingerprint: print, image: PICTURE }])));
    await settle();
  });

  it('shows each constant as a number of its own, a slider where it was given two ends, and sets only that number', async () => {
    expect(names()).toEqual(['SII lift', 'Gold', 'Green removed']);
    const slider = fields()[0]?.querySelector<HTMLInputElement>('input[type="range"]');
    expect([slider?.min, slider?.max]).toEqual(['1', '6']);
    // (a constant has no range of its own: without ends it is a number in a box)
    expect(fields()[1]?.querySelector('input[type="range"]')).toBeNull();
    const box = fields()[1]?.querySelector<HTMLInputElement>('input[type="number"]');
    expect(box?.value).toBe('0.35');
    if (!box) throw new Error('no box');
    box.value = '0.5';
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(inside('node_2')['parameters']).toBe('g = 3, k=0.5');
  });

  it('opens the preview of the setting’s own step, unless the image it displays is to follow its settings', async () => {
    await use(0);
    expect([...TestBed.inject(Selection).nodes()]).toEqual([composite]);
    expect(giving()).toBeUndefined();
    expect(body()?.querySelector('app-pixelmath-step')?.classList).toContain('preview-only');
    await use(2);
    expect(body()?.querySelector('app-remove-green-step')?.classList).toContain('preview-only');
  });

  it('shows its own result beside it, worked out through both steps, where the image it displays follows its settings', async () => {
    store.apply(insideComposite(composite, setParam(display, 'live', true)));
    await settle();
    expect(body()?.querySelector('.preview')).toBeNull();

    // a constant of the formula: the formula and the green removal after it, drawn as one on the picture arriving
    await use(0);
    expect(body()?.querySelector('app-pixelmath-step')).toBeNull();
    const tools = () => giving()?.steps.map((step) => step.tool);
    const parameters = () => giving()?.steps[0]?.params['parameters'];
    expect(giving()?.image).toBe(previewUrl(PICTURE));
    expect(tools()).toEqual(['tool_siril_pm', 'tool_siril_rmgreen']);
    expect(parameters()).toBe(PARAMETERS);

    // dragged, the slider is followed by the picture, and nothing is in the workflow until it is let go
    const slider = fields()[0]?.querySelector<HTMLInputElement>('input[type="range"]');
    if (!slider) throw new Error('no slider');
    slider.value = '4.5';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(parameters()).toBe('g = 4.5, k=0.35');
    expect(inside('node_2')['parameters']).toBe(PARAMETERS);
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(inside('node_2')['parameters']).toBe('g = 4.5, k=0.35');
    expect(parameters()).toBe('g = 4.5, k=0.35');

    // the amount of the last step: that step alone is drawn, on the formula's result as it is now (worked out live)
    await use(2);
    expect(tools()).toEqual(['tool_siril_rmgreen']);
    expect(liveImageAt(giving()?.image ?? '')).toMatchObject({ tool: 'tool_siril_pm', image: previewUrl(PICTURE), steps: 1 });

    // the picture goes with the selection
    TestBed.inject(Selection).clear();
    await settle();
    expect(body()?.querySelector('.preview')).toBeNull();
  });

  it('offers each parameter that is a number inside the composite, to be shown on it or not', async () => {
    store.enter(composite);
    await settle();
    const rows = () => [...page.querySelectorAll<HTMLElement>('app-pixelmath-step .constant')];
    expect(rows().map((row) => row.querySelector<HTMLInputElement>('.hoisted')?.value)).toEqual(['SII lift', 'Gold']);
    // the one that is a slider says its ends; the other has the boxes for them, empty
    const ends = (row: HTMLElement | undefined) => [...(row?.querySelectorAll<HTMLInputElement>('app-hoist-range input') ?? [])];
    expect(ends(rows()[0]).map((box) => box.value)).toEqual(['1', '6']);
    expect(ends(rows()[1]).map((box) => box.value)).toEqual(['', '']);
    const [least, most] = ends(rows()[1]);
    if (!least || !most) throw new Error('no boxes');
    least.value = '0';
    least.dispatchEvent(new Event('change', { bubbles: true }));
    most.value = '1';
    most.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    const step = store.document().graph.nodes[composite];
    expect(step?.tool === 'tool_app_composite' && step.params.promoted[1]).toEqual({
      label: 'Gold',
      targets: [{ node: 'node_2', field: 'parameters', parameter: 'k' }],
      range: { min: 0, max: 1 },
    });
    // turned off, the constant is no longer shown on the composite
    rows()[1]?.querySelector<HTMLButtonElement>('.hoist')?.click();
    await settle();
    const after = store.document().graph.nodes[composite];
    expect(after?.tool === 'tool_app_composite' && after.params.promoted.map((promoted) => promoted.label)).toEqual([
      'SII lift',
      'Green removed',
    ]);
  });
});
