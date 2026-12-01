import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { selectSubframes, type MeasuredFrame, type SelectionRule } from '@fasterism/shared/execution/subframes';
import type { GenerationEvent, GenerationStep } from '@fasterism/shared/generation';
import { SELECT, SELECT_SUBFRAMES } from '@fasterism/shared/tool/custom';
import { addStep as addStepOfSpan, connect, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../../../execution/generations';
import { fakeBackend } from '../../../files/fake-backend';
import { EditorPage } from '../../editor';
import { WorkflowStore } from '../../workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

// Measurements of a synthetic night (server/test/fixtures/subframes/): a blurred
// frame (sub_04), an elongated one (sub_06), one through cloud (sub_08).
const measured = (name: string, FWHM: number, Eccentricity: number, Stars: number, PSFSignalWeight: number): MeasuredFrame => ({
  name: `${name}.fit`,
  hash: `hash-${name}`,
  scale: null,
  measurement: { FWHM, Eccentricity, Stars, PSFSignalWeight, Noise: 3.9e-4, SNRWeight: 44, PSFSNR: 0.016, Median: 0.023 },
});
const FRAMES: MeasuredFrame[] = [
  measured('sub_01', 3.63, 0.123, 143, 0.00274),
  measured('sub_02', 3.68, 0.107, 143, 0.00341),
  measured('sub_03', 3.47, 0.102, 143, 0.0028),
  measured('sub_04', 6.99, 0.244, 126, 0.000376),
  measured('sub_05', 3.64, 0.116, 142, 0.00293),
  measured('sub_06', 4.13, 0.843, 136, 0.00101),
  measured('sub_08', 3.57, 0.188, 144, 0.000221),
];
const RULE: SelectionRule = {
  maxFwhm: 30,
  maxEccentricity: 0.7,
  minStars: 50,
  minPsfSignal: 50,
  maxNoise: 0,
  approval: '',
  weightExpression: 'PSFSignalWeight',
  overrides: [],
};
const RESULTS = selectSubframes(FRAMES, RULE);
const LISTED = FRAMES.map((frame) => ({ name: frame.name, picture: `/api/frames/kept/out_files/${frame.hash}`, hash: frame.hash }));

describe('the Select subframes step', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let generations: Generations;

  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
    }
  };
  const body = (): HTMLElement => {
    const found = page.querySelector<HTMLElement>('[data-node="node_2"] app-subframes-step');
    if (!found) throw new Error('no Select subframes step');
    return found;
  };
  const rows = (): string[][] =>
    [...body().querySelectorAll('app-subframe-table tbody tr')].map((row) =>
      [...row.querySelectorAll('td')].map((cell) => cell.textContent.trim()),
    );
  const names = (): string[] => rows().map((row) => row[0] ?? '');
  const approved = (): string[] =>
    rows()
      .filter((row) => row[8] === 'yes')
      .map((row) => row[0] ?? '');
  const summary = (): string => body().querySelector('.summary')?.textContent.trim() ?? '';
  const overrides = (): unknown => store.workflow().graph.nodes['node_2']?.params['overrides' as never];
  const print = (node: string): string => fingerprints(flatten(store.document())).get(node) ?? '';
  const generated = (steps: readonly (Partial<GenerationStep> & { readonly id: string })[]) => {
    const event: GenerationEvent = {
      type: 'snapshot',
      now: 2000,
      generations: [
        {
          id: `generation-${Math.random()}`,
          path: ['node_2'],
          label: 'Select subframes',
          workflow: 'Test',
          status: 'completed',
          queuedAt: 1000,
          startedAt: 1000,
          finishedAt: 2000,
          error: null,
          steps: steps.map((step) => ({
            label: step.id,
            tool: 'tool',
            fingerprint: print(step.id),
            status: 'completed',
            startedAt: 1000,
            finishedAt: 2000,
            message: null,
            ...step,
          })),
        },
      ],
    };
    generations.receive(JSON.stringify(event));
  };
  const choose = async (frame: string, value: 'rule' | 'keep' | 'drop') => {
    const select = body().querySelector<HTMLSelectElement>(`select[aria-label="Keep or drop ${frame}"]`);
    if (!select) throw new Error(`no choice for ${frame}`);
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  };

  beforeEach(async () => {
    fakeBackend((request) => (request.path === '/api/frames' ? { body: { frames: LISTED } } : undefined));
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    generations = TestBed.inject(Generations);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    store.apply(addStep(SELECT.id, { column: 0, row: 0 }));
    store.apply(addStep(SELECT_SUBFRAMES.id, { column: 1, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_frames' }));
    await settle();
  });

  afterEach(() => fixture.destroy());

  it('shows the limits first, and asks for a run before there is anything to show', () => {
    const labels = [...body().querySelectorAll('app-setting-groups:first-of-type > .fields app-field .name')].map((name) =>
      name.textContent.trim(),
    );
    expect(labels[0]).toContain('FWHM');
    expect(labels).toHaveLength(5);
    expect(body().querySelector('app-subframe-table')).toBeNull();
    expect(body().textContent).toContain('Generate this step to measure its frames.');
    const look = [...body().querySelectorAll<HTMLButtonElement>('.actions button')][0];
    expect(look?.disabled).toBe(true);
    expect(body().querySelector('.actions a')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('shows what the run measured and decided, sorted by any column', async () => {
    generated([
      { id: 'node_1', counts: { out_files: 7 }, outputs: 'kept' },
      { id: 'node_2', outputs: 'selected', results: RESULTS },
    ]);
    await settle();
    expect(summary()).toBe('4 of 7 frames approved; 3 dropped (FWHM 1, eccentricity 1, PSF signal weight 1).');
    expect(names()).toEqual(['sub_01.fit', 'sub_02.fit', 'sub_03.fit', 'sub_04.fit', 'sub_05.fit', 'sub_06.fit', 'sub_08.fit']);
    expect(approved()).toEqual(['sub_01.fit', 'sub_02.fit', 'sub_03.fit', 'sub_05.fit']);
    expect(rows()[3]?.[10]).toContain('FWHM 6.99 px, limit');
    const heading = (label: string): HTMLButtonElement | undefined =>
      [...body().querySelectorAll<HTMLButtonElement>('th button')].find((button) => button.textContent.trim().startsWith(label));
    heading('FWHM')?.click();
    await settle();
    expect(names().slice(0, 2)).toEqual(['sub_03.fit', 'sub_08.fit']);
    expect(heading('FWHM')?.closest('th')?.getAttribute('aria-sort')).toBe('ascending');
    heading('FWHM')?.click();
    await settle();
    expect(names()[0]).toBe('sub_04.fit');
    expect(body().querySelector('.actions a')?.getAttribute('href')).toBe('/api/outputs/selected/out_table');
  });

  it('keeps or drops a frame by hand as one edit, and shows at once what the settings now decide', async () => {
    generated([
      { id: 'node_1', counts: { out_files: 7 }, outputs: 'kept' },
      { id: 'node_2', outputs: 'selected', results: RESULTS },
    ]);
    await settle();
    await choose('sub_04.fit', 'keep');
    expect(overrides()).toEqual([{ name: 'sub_04.fit', hash: 'hash-sub_04', keep: true }]);
    // (no longer generated as it is: decided here from the last run's measurements)
    expect(body().textContent).toContain('this is what they decide on its measurements');
    expect(approved()).toContain('sub_04.fit');
    expect(summary()).toBe('5 of 7 frames approved; 2 dropped (eccentricity 1, PSF signal weight 1).');
    await choose('sub_01.fit', 'drop');
    expect(approved()).not.toContain('sub_01.fit');
    expect(summary()).toContain('by hand 1');
    store.undo();
    await settle();
    expect(approved()).toContain('sub_01.fit');
    await choose('sub_04.fit', 'rule');
    expect(overrides()).toEqual([]);
    // a limit changed: decided again too (a limit below the set's median, 0.123, is the median: never more than
    // half the set is dropped for it)
    store.apply(setParam('node_2', 'maxEccentricity', 0.12));
    await settle();
    expect(approved()).toEqual(['sub_01.fit', 'sub_02.fit', 'sub_03.fit', 'sub_05.fit']);
  });

  it('says what is wrong with an expression, and cannot decide on one that reads what the table does not keep', async () => {
    generated([
      { id: 'node_1', counts: { out_files: 7 }, outputs: 'kept' },
      { id: 'node_2', outputs: 'selected', results: RESULTS },
    ]);
    await settle();
    store.apply(setParam('node_2', 'approval', 'FWMH < 4'));
    await settle();
    expect(body().querySelector('.problem')?.textContent).toContain('Approval expression: Unknown name: FWMH');
    store.apply(setParam('node_2', 'approval', 'FWHMSigma < 1'));
    await settle();
    expect(body().querySelector('.problem')).toBeNull();
    expect(approved()).not.toContain('sub_06.fit');
    store.apply(setParam('node_2', 'approval', 'StarResidual < 1'));
    await settle();
    expect(body().textContent).toContain('cannot be worked out here');
  });

  it('opens the frames with their measurements, and keeps or drops one from there with a key', async () => {
    generated([
      { id: 'node_1', counts: { out_files: 7 }, outputs: 'kept' },
      { id: 'node_2', outputs: 'selected', results: RESULTS },
    ]);
    await settle();
    body().querySelector<HTMLButtonElement>('app-subframe-table tbody tr:nth-child(4) .name')?.click();
    await settle();
    expect(document.querySelector('dialog .where')?.textContent.trim()).toBe('4 of 7 · sub_04.fit');
    expect(document.querySelector('dialog .note .text')?.textContent).toContain('FWHM 6.99 px');
    expect(document.querySelector('dialog .note .state')?.textContent).toContain('Dropped: FWHM');
    const view = document.querySelector<HTMLElement>('dialog .view');
    view?.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, cancelable: true }));
    await settle();
    expect(overrides()).toEqual([{ name: 'sub_04.fit', hash: 'hash-sub_04', keep: true }]);
    expect(document.querySelector('dialog .note .state')?.textContent.trim()).toBe('Approved (kept by hand)');
    view?.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true, cancelable: true }));
    await settle();
    expect(overrides()).toEqual([]);
    view?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await settle();
    const drop = [...document.querySelectorAll<HTMLButtonElement>('dialog .marks button')].find(
      (button) => button.textContent.trim() === 'Drop',
    );
    drop?.click();
    await settle();
    expect(overrides()).toEqual([{ name: 'sub_03.fit', hash: 'hash-sub_03', keep: false }]);
  });
});
