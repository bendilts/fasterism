import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { everything, layoutOf } from '@fasterism/shared/tool/layout';
import { RL, SUBSKY } from '@fasterism/shared/tool/siril';
import { addStep as addStepOfSpan, connect, removeItems, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { isEdgeId } from '@fasterism/shared/workflow/ids';
import { fakeBackend } from '../../files/fake-backend';
import { EditorPage } from '../editor';
import { WorkflowStore } from '../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

// (Deconvolution: a tool with a layout of its own, shared/src/tool/layouts.ts `rl`. Its body is the generic step
// with a real preview beside it, which is no matter here.)
const DECONVOLUTION = RL.id;

describe('the generic step of a tool with a layout', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const body = (): HTMLElement => {
    const found = page.querySelector<HTMLElement>('app-generic-step');
    if (!found) throw new Error('no generic step');
    return found;
  };
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_1']?.params });
  /** The labels of the settings shown first: the ones outside the folded groups. */
  const first = () => [...body().querySelectorAll(':scope > app-field .name')].map((name) => name.textContent.trim());
  const shown = () => [...body().querySelectorAll('app-field .name')].map((name) => name.textContent.trim());
  const more = (): HTMLButtonElement => {
    // (the button of the step's frame: the one there is for everything a step does not show, StepExpansion)
    const button = page.querySelector<HTMLButtonElement>('app-node > .more');
    if (!button) throw new Error('no button for the rest');
    return button;
  };
  const headings = () => [...body().querySelectorAll<HTMLButtonElement>('app-setting-groups .heading')];
  const titles = () => headings().map((button) => button.querySelector('.title')?.textContent);
  const heading = (title: string): HTMLButtonElement => {
    const found = headings().find((button) => button.querySelector('.title')?.textContent === title);
    if (!found) throw new Error(`no group ${title}`);
    return found;
  };
  const inside = (title: string) =>
    [...(heading(title).closest('.group')?.querySelectorAll('app-field .name') ?? [])].map((name) => name.textContent.trim());
  const click = async (element: HTMLElement) => {
    element.click();
    await settle();
  };
  /** The control of the setting with this label, among what is shown. */
  const control = <E extends HTMLElement>(label: string, selector: string): E => {
    const row = [...body().querySelectorAll('app-field')].find((field) => field.querySelector('.name')?.textContent.trim() === label);
    const found = row?.querySelector<E>(selector);
    if (!found) throw new Error(`no ${selector} for ${label}`);
    return found;
  };
  const choose = async (label: string, value: string) => {
    const select = control<HTMLSelectElement>(label, 'select');
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  };
  /** What the step's first settings are called, as the tool's layout has them for these settings. */
  const ESSENTIALS = ['Method', 'Iterations', 'Regularisation (alpha; lower regularises more)', 'PSF'];

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep(DECONVOLUTION, { column: 0, row: 0 }));
    await settle();
  });

  it('shows the settings that decide the result first, and only those until it is asked for the rest', async () => {
    expect(first()).toEqual(ESSENTIALS);
    expect(shown()).toEqual(first());
    expect(body().querySelector('app-setting-groups')).toBeNull();
    // (every setting but "Invert mask", which the step's frame shows beside the mask)
    const all = Object.keys(params()).length - 1;
    expect(layoutOf(RL, params(), new Set()).total).toBe(all);
    expect(more().textContent.trim()).toBe(`+${all - first().length} more`);
    expect(more().getAttribute('aria-expanded')).toBe('false');
  });

  it('lists the rest under headings that fold, in the order of the tool, with every setting in reach', async () => {
    await click(more());
    expect(more().textContent.trim()).toBe('Show less');
    expect(more().getAttribute('aria-expanded')).toBe('true');
    // (the numbers of a PSF that is estimated blind or drawn from numbers are among what does not apply)
    expect(titles()).toEqual(['Richardson-Lucy', 'PSF', 'Not applicable now']);
    expect(titles()).toEqual(everything(layoutOf(RL, params(), new Set())).map((group) => group.title));
    // all folded: the step is no longer than its headings
    expect(headings().map((button) => button.getAttribute('aria-expanded'))).toEqual(Array(3).fill('false'));
    expect(shown()).toEqual(first());

    await click(heading('Richardson-Lucy'));
    expect(shown().slice(first().length)).toEqual(inside('Richardson-Lucy'));
    expect(inside('Richardson-Lucy')).toContain('Gradient descent step');
    await click(heading('Richardson-Lucy'));
    expect(shown()).toEqual(first());

    // opened, the groups hold every setting of the tool exactly once
    for (const button of headings()) await click(button);
    expect(body().querySelectorAll('app-field').length).toBe(Object.keys(params()).length - 1);

    await click(more());
    expect(body().querySelector('app-setting-groups')).toBeNull();
    expect(shown()).toEqual(first());
  });

  it('follows the controlling value inside a group too, and lists what does not apply at the end', async () => {
    await click(more());
    await click(heading('PSF'));
    await click(heading('Not applicable now'));
    expect(inside('PSF')).toEqual(["PSF size (px, odd; 0 = Siril's own)", 'Symmetric PSF']);
    expect(inside('Not applicable now')).toContain('Blind method');
    expect(heading('Not applicable now').closest('.group')?.querySelector('.note')?.textContent).toContain('They keep their values');

    await choose('PSF', 'blind');
    expect(params()['psf']).toBe('blind');
    expect(inside('PSF')).toEqual([
      "PSF size (px, odd; 0 = Siril's own)",
      'Blind method',
      'Multi-scale estimate',
      'Regularisation constant (lambda)',
    ]);
    expect(inside('Not applicable now')).not.toContain('Blind method');
    expect(inside('Not applicable now')).toContain('Symmetric PSF');
  });

  it('shows a setting that goes with a line to a port exactly while there is that line', async () => {
    // a PSF that arrives as an image is not made from the settings: they go while it is connected
    store.apply(addStep('tool_app_measurepsf', { column: 0, row: 1 }));
    store.apply(connect({ node: 'node_2', port: 'out_psf' }, { node: 'node_1', port: 'in_psf' }));
    await settle();
    expect(first()).toEqual(ESSENTIALS.filter((label) => label !== 'PSF'));
    const line = Object.keys(store.workflow().graph.edges)[0];
    if (line === undefined || !isEdgeId(line)) throw new Error('no line');
    store.apply(removeItems({ nodes: [], edges: [line] }));
    await settle();
    expect(first()).toEqual(ESSENTIALS);
  });

  it('names the values of a choice for people', () => {
    const options = [...control<HTMLSelectElement>('Method', 'select').options].map((option) => option.textContent.trim());
    expect(options).toEqual(['Richardson-Lucy', 'Split Bregman', 'Wiener']);
  });

  it('has the toggle that shows a setting on a composite on every setting, folded away or not', async () => {
    store.apply(addStep('tool_app_composite', { column: 1, row: 0 }));
    store.enter('node_2');
    await settle();
    store.apply(addStep(DECONVOLUTION, { column: 0, row: 0 }));
    await settle();
    await click(more());
    await click(heading('Richardson-Lucy'));
    const fields = body().querySelectorAll('app-field');
    expect(fields.length).toBeGreaterThan(first().length);
    expect(body().querySelectorAll('app-field .hoist').length).toBe(fields.length);

    const row = [...fields].find((field) => field.querySelector('.name')?.textContent.trim() === 'Gradient descent step');
    row?.querySelector<HTMLButtonElement>('.hoist')?.click();
    await settle();
    const composite = store.document().graph.nodes['node_2'];
    expect(composite?.tool === 'tool_app_composite' ? composite.params.promoted : undefined).toEqual([
      { label: 'Gradient descent step', targets: [{ node: 'node_1', field: 'stepSize' }] },
    ]);
    // the composite shows it as its own, whatever the step's layout does with it
    store.leaveTo(0);
    await settle();
    expect([...page.querySelectorAll('app-composite-step app-field .name')].map((name) => name.textContent.trim())).toEqual([
      'Gradient descent step',
    ]);
  });
});

describe('the generic step of a tool whose settings go with a choice', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const body = () => page.querySelector<HTMLElement>('app-generic-step');
  const first = () => [...(body()?.querySelectorAll(':scope > app-field .name') ?? [])].map((name) => name.textContent.trim());
  const params = (): Record<string, unknown> => ({ ...store.workflow().graph.nodes['node_1']?.params });
  const control = <E extends HTMLElement>(label: string, selector: string): E => {
    const row = [...(body()?.querySelectorAll('app-field') ?? [])].find(
      (field) => field.querySelector('.name')?.textContent.trim() === label,
    );
    const found = row?.querySelector<E>(selector);
    if (!found) throw new Error(`no ${selector} for ${label}`);
    return found;
  };
  const choose = async (label: string, value: string) => {
    const select = control<HTMLSelectElement>(label, 'select');
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  };

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep(SUBSKY.id, { column: 0, row: 0 }));
    await settle();
  });

  it('shows a setting that goes with a choice exactly while that choice is made, and keeps its value meanwhile', async () => {
    const usual = [
      'Model',
      'Smoothing',
      'Samples per line',
      'Tolerance (MAD above the median)',
      'Dither (against banding in faint gradients)',
    ];
    expect(first()).toEqual(usual);
    await choose('Model', 'polynomial');
    expect(params()['model']).toBe('polynomial');
    expect(first()).toEqual(['Model', 'Polynomial degree', ...usual.slice(2)]);

    // the value of a setting that no longer applies is kept, and it is back as it was with the choice
    store.apply(setParam('node_1', 'smoothing', 0.8));
    await settle();
    expect(first()).not.toContain('Smoothing');
    expect(params()['smoothing']).toBe(0.8);
    await choose('Model', 'rbf');
    expect(control<HTMLInputElement>('Smoothing', 'input[type=number]').value).toBe('0.8');
    store.undo();
    await settle();
    expect(first()).not.toContain('Smoothing');
  });
});

describe('the generic step of a tool with no layout', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  beforeEach(async () => {
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
  });

  it('shows all of a short tool’s settings and no button', async () => {
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    await fixture.whenStable();
    const body = page.querySelector('app-generic-step');
    expect(body?.querySelectorAll('app-field').length).toBe(Object.keys(store.workflow().graph.nodes['node_1']?.params ?? {}).length);
    expect(page.querySelector('app-node > .more')).toBeNull();
    expect(body?.querySelector('app-setting-groups')).toBeNull();
  });
});
