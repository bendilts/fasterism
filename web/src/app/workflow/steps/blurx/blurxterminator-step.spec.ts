import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import type { PsfResults } from '@fasterism/shared/execution/results';
import type { GenerationEvent, GenerationStep } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, groupSteps, interior, type NewStep } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import type { ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';
import { Generations } from '../../../execution/generations';
import { EditorPage } from '../../editor';
import { stepBodyFor } from '../../step-registry';
import { WorkflowStore } from '../../workflow-store';
import { BlurXTerminatorStep, psfDiameter } from './blurxterminator-step';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const BXT = 'tool_app_blurxterminator';

const MEASURED: PsfResults = { kind: 'psf', fwhm: 3.08, along: 3.39, across: 2.8, theta: 30, model: 'moffat', beta: 2.51, stars: 30 };

describe('the PSF diameter for a measured FWHM', () => {
  it('is rounded to 0.1 px, and no more than the 8 px BlurXTerminator takes', () => {
    expect(psfDiameter(3.08)).toEqual({ value: 3.1, clamped: false });
    expect(psfDiameter(8.04)).toEqual({ value: 8, clamped: false });
    expect(psfDiameter(9.7)).toEqual({ value: 8, clamped: true });
  });
});

describe('the BlurXTerminator step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const body = () => page.querySelector<HTMLElement>('app-blurxterminator-step');
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = body()?.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  const text = (selector: string) => one(selector).textContent.replace(/\s+/g, ' ').trim();
  const button = () => one<HTMLButtonElement>('button.use');
  /** The settings of the BlurXTerminator step, wherever it is (`path`: the composites, then the step). */
  const params = (path: readonly NodeId[] = ['node_2']): Record<string, unknown> => {
    let workflow: ReadonlyWorkflow | undefined = store.document();
    for (const id of path.slice(0, -1)) workflow = workflow && interior(workflow, id);
    const last = path.at(-1);
    return { ...(last === undefined ? undefined : workflow?.graph.nodes[last])?.params };
  };

  /** These steps have been generated as the document is now, Measure PSF (node_3) with `results`. */
  const generated = (nodes: readonly string[], results: PsfResults = MEASURED) => {
    const prints = fingerprints(flatten(store.document()));
    const steps = nodes.map((node): GenerationStep => ({
      id: node,
      label: node,
      tool: node,
      fingerprint: prints.get(node) ?? '',
      status: 'completed',
      startedAt: 1000,
      finishedAt: 2000,
      message: null,
      images: { out_image: 'abc' },
      outputs: 'f'.repeat(64),
      ...(node === 'node_3' ? { results } : {}),
    }));
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: 'g',
          path: ['node_1'],
          label: 'Test',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps,
        },
      ],
    };
    TestBed.inject(Generations).receive(JSON.stringify(event));
  };

  beforeEach(async () => {
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/steps/statuses') return Promise.resolve(new Response(JSON.stringify({ statuses: {} })));
      return Promise.resolve(new Response(JSON.stringify({ error: 'no such file' }), { status: 404 }));
    });
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    // Stretch → BlurXTerminator
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 0 }));
    store.apply(addStep(BXT, { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_2', port: 'in_image' }));
    await settle();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('is the body of BlurXTerminator, with the real preview and the settings', () => {
    expect(stepBodyFor(BXT)).toBe(BlurXTerminatorStep);
    expect(body()?.querySelector('app-generic-step')).not.toBeNull();
  });

  it('says what to do while there is no measurement, with the button there and disabled', async () => {
    expect(text('.measured')).toContain('Add a Measure PSF step on the same image');
    expect(button().disabled).toBe(true);
    expect(button().querySelector('[data-icon="straighten"]')).not.toBeNull();

    // a Measure PSF step on another image is not one on this image
    store.apply(addStep('tool_siril_mtf', { column: 0, row: 1 }));
    store.apply(addStep('tool_app_measurepsf', { column: 1, row: 1 }));
    store.apply(connect({ node: 'node_3', port: 'out_image' }, { node: 'node_4', port: 'in_image' }));
    await settle();
    expect(text('.measured')).toContain('Add a Measure PSF step on the same image');
    expect(button().disabled).toBe(true);
  });

  it('shows the PSF measured on the same image, and uses it as one edit: the automatic PSF off, the diameter typed in', async () => {
    store.apply(addStep('tool_app_measurepsf', { column: 1, row: 1 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    await settle();
    expect(text('.measured')).toContain('There is a Measure PSF step on this image');
    expect(text('.measured')).toContain('generate it');
    expect(button().disabled).toBe(true);

    generated(['node_1', 'node_3']);
    await settle();
    expect(text('.measured')).toBe('Measured PSF: FWHM 3.1 px (3.4 × 2.8 px, Moffat, 30 stars).');
    expect(body()?.querySelector('.advice')).toBeNull();
    expect(button().disabled).toBe(false);
    expect(params()['auto_nonstellar_psf']).toBe(true);

    button().click();
    await settle();
    expect(params()['auto_nonstellar_psf']).toBe(false);
    expect(params()['nonstellar_diameter']).toBe(3.1);
    expect(store.undoLabel()).toBe('Use the measured PSF');
    // the settings match it now: nothing more to do
    expect(button().disabled).toBe(true);

    // undone as one
    store.undo();
    await settle();
    expect(params()['auto_nonstellar_psf']).toBe(true);
    expect(params()['nonstellar_diameter']).toBe(0);
  });

  it('types in no more than 8 px, and says that the image is oversampled', async () => {
    store.apply(addStep('tool_app_measurepsf', { column: 1, row: 1 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    generated(['node_1', 'node_3'], { ...MEASURED, fwhm: 9.7, along: 10.1, across: 9.3 });
    await settle();
    expect(text('.advice')).toContain('the image is oversampled');
    expect(text('.advice')).toContain('Binning it 2× is advised');
    button().click();
    await settle();
    expect(params()['nonstellar_diameter']).toBe(8);
  });

  it('finds the measurement through a composite it is inside of, and changes the step inside', async () => {
    store.apply(addStep('tool_app_measurepsf', { column: 1, row: 1 }));
    store.apply(connect({ node: 'node_1', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    // [BlurXTerminator → JPEG] as a composite, the Measure PSF outside it
    store.apply(addStep('tool_app_jpeg', { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_4', port: 'in_image' }));
    store.apply(groupSteps(['node_2', 'node_4']));
    const composite = Object.entries(store.document().graph.nodes).find(([, step]) => step.tool === 'tool_app_composite')?.[0] as NodeId;
    const inner = [...flatten(store.document()).values()].find((step) => step.tool.id === BXT)?.path;
    expect(inner?.[0]).toBe(composite);
    generated(['node_1', 'node_3']);
    store.enter(composite);
    await settle();
    expect(text('.measured')).toBe('Measured PSF: FWHM 3.1 px (3.4 × 2.8 px, Moffat, 30 stars).');
    button().click();
    await settle();
    expect(params(inner)['auto_nonstellar_psf']).toBe(false);
    expect(params(inner)['nonstellar_diameter']).toBe(3.1);
  });
});
