import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { layoutOf } from '@fasterism/shared/tool/layout';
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
  /** The labels of the settings shown first: the ones before the headings. */
  const first = () => [...body().querySelectorAll(':scope > app-field .name')].map((name) => name.textContent.trim());
  const shown = () => [...body().querySelectorAll('app-field .name')].map((name) => name.textContent.trim());
  const titles = () => [...body().querySelectorAll('app-setting-groups .heading')].map((heading) => heading.textContent.trim());
  const inside = (title: string) => {
    const group = [...body().querySelectorAll('app-setting-groups .group')].find(
      (candidate) => candidate.querySelector('.heading')?.textContent.trim() === title,
    );
    if (!group) throw new Error(`no group ${title}`);
    return [...group.querySelectorAll('app-field .name')].map((name) => name.textContent.trim());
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

  it('lists the settings that decide the result first and the rest under headings, with nothing folded or held back', () => {
    expect(first()).toEqual(ESSENTIALS);
    expect(titles()).toEqual(['Richardson-Lucy', 'PSF']);
    expect(inside('Richardson-Lucy')).toContain('Gradient descent step');
    expect(inside('PSF')).toEqual(["PSF size (px, odd; 0 = Siril's own)", 'Symmetric PSF']);
    // every setting that applies is there, once, and nothing in the body is a button that shows more
    const layout = layoutOf(RL, params(), new Set());
    expect(shown().length).toBe(layout.visible.length);
    expect(shown()).toEqual([...first(), ...inside('Richardson-Lucy'), ...inside('PSF')]);
    expect(body().querySelector('button[aria-expanded]')).toBeNull();
    // (nothing is measured here, so nothing is cut off: the frame has no button either)
    expect(page.querySelector('app-node > .more')).toBeNull();
  });

  it('leaves out what does not apply, and has it back with the value that makes it apply', async () => {
    // (the numbers of a PSF that is estimated blind are not there for one that is not)
    expect(shown()).not.toContain('Blind method');
    expect(Object.keys(params())).toContain('blindMethod');
    await choose('PSF', 'blind');
    expect(params()['psf']).toBe('blind');
    expect(inside('PSF')).toEqual([
      "PSF size (px, odd; 0 = Siril's own)",
      'Blind method',
      'Multi-scale estimate',
      'Regularisation constant (lambda)',
    ]);
    expect(shown()).not.toContain('Symmetric PSF');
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

  it('has the toggle that shows a setting on a composite on every setting, under a heading or not', async () => {
    store.apply(addStep('tool_app_composite', { column: 1, row: 0 }));
    store.enter('node_2');
    await settle();
    store.apply(addStep(DECONVOLUTION, { column: 0, row: 0 }));
    await settle();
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

describe('the button where a step is cut off', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  /** What the frames were told to look at again by: called, the sizes are read anew. */
  let measure: (() => void)[];
  /** How much of what is under a step's ports there is room for, in pixels; every setting is a row of 20. */
  let room: number;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const resized = async () => {
    for (const again of measure) again();
    await settle();
  };
  const button = () => page.querySelector<HTMLButtonElement>('app-node > .more');
  const fields = () => [...page.querySelectorAll<HTMLElement>('app-node app-field')];

  beforeEach(async () => {
    measure = [];
    room = 10_000;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          measure.push(callback);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    // sizes as a browser would have them: a row of 20 pixels for each setting, and `room` of them in sight
    const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('inner') ? fields().length * 20 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('content') ? room : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const row = fields().indexOf(this);
      return { ...box(row < 0 ? 0 : row * 20, row < 0 ? room : 20), toJSON: () => ({}) };
    });
    fakeBackend(() => undefined);
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep(DECONVOLUTION, { column: 0, row: 0 }));
    await settle();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is there only while something does not fit, and counts the settings that are cut off', async () => {
    await resized();
    expect(button()).toBeNull();

    room = 85; // four rows, and a part of the fifth
    await resized();
    expect(button()?.textContent.trim()).toBe(`${fields().length - 4} more settings`);
    expect(button()?.getAttribute('aria-expanded')).toBe('false');

    room = (fields().length - 1) * 20;
    await resized();
    expect(button()?.textContent.trim()).toBe('1 more setting');

    room = 10_000;
    await resized();
    expect(button()).toBeNull();
  });

  it('says how many of the settings that are cut off are not at their default', async () => {
    room = 80;
    store.apply(setParam('node_1', 'stepSize', 0.001));
    await settle();
    await resized();
    expect(button()?.querySelector('.changed')?.textContent.trim()).toBe('(1 changed)');
    // one that is in sight is not counted
    store.apply(setParam('node_1', 'iterations', 3));
    await settle();
    await resized();
    expect(button()?.querySelector('.changed')?.textContent.trim()).toBe('(1 changed)');
  });

  it('shows the whole step on a click, with a way back and one to keep it that tall', async () => {
    room = 80;
    await resized();
    button()?.click();
    await settle();
    expect(page.querySelector('app-node')?.classList.contains('expanded')).toBe(true);
    const less = page.querySelector<HTMLButtonElement>('app-node > .whole .less');
    expect(less?.textContent.trim()).toBe('Show less');
    expect(page.querySelector('app-node > .whole .keep')?.textContent.trim()).toBe('Keep this size');
    less?.click();
    await settle();
    expect(page.querySelector('app-node > .whole')).toBeNull();
    expect(button()).not.toBeNull();

    button()?.click();
    await settle();
    page.querySelector<HTMLButtonElement>('app-node > .whole .keep')?.click();
    await settle();
    // one edit, the one a double click on the lower edge makes, and the step is a step like any other again
    expect(store.workflow().layout.spans?.['node_1']).toBeGreaterThan(1);
    expect(page.querySelector('app-node > .whole')).toBeNull();
  });
});
