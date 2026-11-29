import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Generation, GenerationEvent, GenerationStep } from '@fasterism/shared/generation';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import { newStep } from '@fasterism/shared/workflow/graph';
import { emptyWorkflow } from '@fasterism/shared/workflow/workflow';
import { App } from '../app';
import { routes } from '../app.routes';
import { WorkflowFile } from '../files/workflow-file';
import { Selection } from '../workflow/selection';
import { WorkflowStore } from '../workflow/workflow-store';
import { formatDuration } from './duration';
import { Generations } from './generations';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const step = (id: string, status: GenerationStep['status'], more: Partial<GenerationStep> = {}): GenerationStep => ({
  id,
  label: id,
  tool: 'Tool',
  fingerprint: `print of ${id}`,
  status,
  startedAt: null,
  finishedAt: null,
  message: null,
  ...more,
});

const generation = (id: string, more: Partial<Generation> = {}): Generation => ({
  id,
  path: ['node_x'],
  label: `Target ${id}`,
  workflow: 'Wizard',
  status: 'queued',
  queuedAt: 1000,
  startedAt: null,
  finishedAt: null,
  error: null,
  steps: [],
  ...more,
});

describe('the execution history', () => {
  let fixture: ComponentFixture<App>;
  let page: HTMLElement;
  let generations: Generations;
  let requests: { url: string; method: string; body: unknown }[];

  const send = (event: GenerationEvent) => {
    generations.receive(JSON.stringify(event));
    fixture.detectChanges();
  };
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const button = (text: string) => [...page.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(text));

  beforeEach(async () => {
    requests = [];
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push({ url, method: init?.method ?? 'GET', body });
      if (url === '/api/health') return Promise.reject(new Error('no backend in tests'));
      if (url.startsWith('/api/steps/log')) return Promise.resolve(new Response(JSON.stringify({ text: 'Integrating…\ndone' })));
      if (url.startsWith('/api/workflows/file') && init?.method === undefined) {
        return Promise.resolve(Response.json({ path: 'W', workflow: { ...emptyWorkflow(), title: 'W' }, revision: 1 }));
      }
      const queued = url === '/api/generations' && init?.method === 'POST' ? [generation('a'), generation('b')] : [];
      return Promise.resolve(new Response(JSON.stringify({ now: 5000, generations: queued })));
    }) as typeof fetch;
    await TestBed.configureTestingModule({ imports: [App], providers: [provideRouter(routes)] }).compileComponents();
    fixture = TestBed.createComponent(App);
    generations = TestBed.inject(Generations);
    await fixture.whenStable();
    page = fixture.nativeElement as HTMLElement;
  });

  it('generates the selected steps in reading order, and leaves the history closed until it is asked for', async () => {
    // only the editor has steps to generate (an empty workflow comes back from this backend)
    await TestBed.inject(Router).navigateByUrl('/workflow?path=W');
    await TestBed.inject(WorkflowFile).open('W');
    await settle();
    const store = TestBed.inject(WorkflowStore);
    store.apply(addStep(newStep('tool_app_files'), { column: 1, row: 0 }));
    store.apply(addStep(newStep('tool_app_jpeg'), { column: 0, row: 0 }));
    fixture.detectChanges();
    expect(button('Generate')?.disabled).toBe(true);
    expect(page.querySelector('app-execution-history')).toBeNull();

    const { layout } = store.workflow();
    const ids = layout.columns.map((column) => Object.values(layout.cells[column] ?? {})[0]);
    TestBed.inject(Selection).set(ids.flatMap((id) => (id ? [id] : [])).reverse(), []);
    fixture.detectChanges();
    expect(button('Generate')?.textContent).toContain('(2)');
    button('Generate')?.click();
    await settle();

    const request = requests.find((candidate) => candidate.method === 'POST');
    expect(request?.url).toBe('/api/generations');
    expect((request?.body as { targets: string[][] }).targets).toEqual(ids.map((id) => [id]));
    expect((request?.body as { file?: string }).file).toBe('W'); // (where the workflow is: the history links to it)
    // the panel does not open by itself: the button counts what is going on, and opens it
    expect(page.querySelector('app-execution-history')).toBeNull();
    expect(page.querySelector('.badge')?.textContent).toBe('2');
    page.querySelector<HTMLButtonElement>('.toolbar .runs')?.click();
    fixture.detectChanges();
    // it shows what the server answered, newest on top
    const cards = [...page.querySelectorAll('app-generation .label')].map((label) => label.textContent);
    expect(cards).toEqual(['Target b', 'Target a']);
    expect(page.querySelector('.badge')?.textContent).toBe('2');
  });

  it('generates everything with All: the steps that nothing reads, whatever is selected or open', async () => {
    await TestBed.inject(Router).navigateByUrl('/workflow?path=W');
    await settle();
    const store = TestBed.inject(WorkflowStore);
    expect(button('All')?.disabled).toBe(true);
    store.apply(addStep(newStep('tool_app_select'), { column: 0, row: 0 }));
    store.apply(addStep(newStep('tool_app_pick'), { column: 1, row: 0 }));
    store.apply(addStep(newStep('tool_app_jpeg'), { column: 2, row: 0 }));
    store.apply(addStep(newStep('tool_app_files'), { column: 0, row: 1 }));
    const { layout } = store.workflow();
    const at = (column: number, row: number) => {
      const [col, line] = [layout.columns[column], layout.rows[row]];
      return (col !== undefined && line !== undefined ? layout.cells[col]?.[line] : undefined) ?? 'node_none';
    };
    store.apply(connect({ node: at(0, 0), port: 'out_files' }, { node: at(1, 0), port: 'in_files' }));
    store.apply(connect({ node: at(1, 0), port: 'out_image' }, { node: at(2, 0), port: 'in_image' }));
    fixture.detectChanges();
    // nothing is selected: Generate has nothing to do, All does
    expect(button('Generate')?.disabled).toBe(true);
    expect(button('All')?.disabled).toBe(false);
    button('All')?.click();
    await settle();

    const request = requests.find((candidate) => candidate.method === 'POST');
    expect(request?.url).toBe('/api/generations');
    // the stray Files step and the JPEG, in reading order; not the two steps that something reads
    expect((request?.body as { targets: string[][] }).targets).toEqual([[at(0, 1)], [at(2, 0)]]);
    expect(page.querySelector('app-execution-history')).toBeNull();
  });

  it('queues the fewest generations for the selected steps: one that another reads goes with it', async () => {
    await TestBed.inject(Router).navigateByUrl('/workflow?path=W');
    await settle();
    const store = TestBed.inject(WorkflowStore);
    store.apply(addStep(newStep('tool_app_select'), { column: 0, row: 0 }));
    store.apply(addStep(newStep('tool_app_pick'), { column: 1, row: 0 }));
    store.apply(addStep(newStep('tool_app_jpeg'), { column: 2, row: 0 }));
    store.apply(addStep(newStep('tool_app_files'), { column: 0, row: 1 }));
    const { layout } = store.workflow();
    const at = (column: number, row: number) => {
      const [col, line] = [layout.columns[column], layout.rows[row]];
      return (col !== undefined && line !== undefined ? layout.cells[col]?.[line] : undefined) ?? 'node_none';
    };
    store.apply(connect({ node: at(0, 0), port: 'out_files' }, { node: at(1, 0), port: 'in_files' }));
    store.apply(connect({ node: at(1, 0), port: 'out_image' }, { node: at(2, 0), port: 'in_image' }));
    // the first and the last of a chain, and a step beside it
    TestBed.inject(Selection).set([at(0, 0), at(2, 0), at(0, 1)], []);
    fixture.detectChanges();
    // the button counts the steps, and says what becomes of them
    expect(button('Generate')?.textContent).toContain('(3)');
    expect(button('Generate')?.title).toContain('as 2 generations');
    button('Generate')?.click();
    await settle();

    const request = requests.find((candidate) => candidate.method === 'POST');
    expect((request?.body as { targets: string[][] }).targets).toEqual([[at(0, 1)], [at(2, 0)]]);
  });

  it('is on the right in the place of the workflow history, and that in its place: never both', async () => {
    await TestBed.inject(Router).navigateByUrl('/workflow?path=W');
    await settle();
    const file = TestBed.inject(WorkflowFile);
    const toggle = () => {
      page.querySelector<HTMLButtonElement>('.toolbar .runs')?.click();
      fixture.detectChanges();
    };
    const showing = () => [page.querySelector('app-workflow-history') !== null, page.querySelector('app-execution-history') !== null];

    file.openHistory();
    fixture.detectChanges();
    expect(showing()).toEqual([true, false]);
    toggle();
    expect(file.historyOpen()).toBe(false);
    expect(generations.open()).toBe(true);
    file.openHistory();
    fixture.detectChanges();
    expect(file.historyOpen()).toBe(true);
    expect(generations.open()).toBe(false);
    // closing the one does not bring the other back
    file.closeHistory();
    fixture.detectChanges();
    expect(showing()).toEqual([false, false]);
  });

  it('shows what the server sends: each generation with its steps, their status and their times', () => {
    generations.open.set(true);
    // (every step: see below for what the filters leave out)
    generations.hideCached.set(false);
    generations.hideSkipped.set(false);
    send({ type: 'snapshot', now: 10_000, generations: [] });
    expect(page.querySelector('.empty')).not.toBeNull();

    const steps = [
      step('Files', 'completed', { startedAt: 2000, finishedAt: 2400, message: '12 files' }),
      step('Master', 'cached', { startedAt: 2400, finishedAt: 2400 }),
      step('Flat', 'skipped', { startedAt: 2400, finishedAt: 2400, message: 'Nothing arrives on “Frames”' }),
      step('Stack', 'working', { startedAt: 2500 }),
      step('JPEG', 'pending'),
    ];
    send({ type: 'update', now: 10_000, generation: generation('a', { status: 'running', startedAt: 2000, steps }) });
    send({ type: 'update', now: 10_000, generation: generation('b', { file: 'Nebulas/Wizard' }) });

    const cards = [...page.querySelectorAll('app-generation')];
    expect(cards.map((card) => card.querySelector('.label')?.textContent)).toEqual(['Target b', 'Target a']);
    // the queued one is folded, the running one open; both say which workflow they are of
    expect(cards[0]?.querySelector('ol')).toBeNull();
    expect(cards[0]?.querySelector('header .status')?.textContent).toBe('Queued');
    expect(cards.map((card) => card.querySelector('.workflow')?.textContent?.trim())).toEqual(['Wizard', 'Wizard']);
    // a link to the workflow where the server knows where it is; only its name where it does not
    expect(cards[0]?.querySelector('a.workflow')?.getAttribute('href')).toBe('/workflow?path=Nebulas%2FWizard');
    expect(cards[1]?.querySelector('a.workflow')).toBeNull();
    const running = cards[1];
    expect(running?.querySelector('.status')?.textContent).toBe('Running');
    expect(running?.querySelector('.state .time')?.textContent).toBe('8.0 s');
    expect(running?.querySelector('.summary')?.textContent).toBe('5 steps · 1 from cache · 1 skipped');
    const rows = [...(running?.querySelectorAll('li') ?? [])];
    expect(rows.map((row) => row.className)).toEqual(['completed', 'cached', 'skipped', 'working', 'pending']);
    expect(rows.map((row) => row.querySelector('.dot')?.getAttribute('aria-label'))).toEqual([
      'Completed',
      'Completed from cache',
      'Skipped: nothing to work on',
      'Working',
      'Not started',
    ]);
    expect(rows.map((row) => row.querySelector('.time')?.textContent)).toEqual(['0.4 s', 'cached', '', '7.5 s', '']);
    expect(rows[0]?.querySelector('.message')?.textContent).toBe('12 files');

    // an update replaces the generation in place; an error shows its message
    const failed = steps.map((s) =>
      s.id === 'Stack' ? step('Stack', 'error', { startedAt: 2500, finishedAt: 64_500, message: 'The stacking failed' }) : s,
    );
    send({
      type: 'update',
      now: 70_000,
      generation: generation('a', { status: 'error', startedAt: 2000, finishedAt: 64_500, steps: failed }),
    });
    const after = page.querySelectorAll('app-generation')[1];
    // once finished it folds to a summary row: what, how it went, how long
    expect(after?.querySelector('ol')).toBeNull();
    expect(after?.querySelector('.summary')).toBeNull();
    expect(after?.querySelector('.label')?.textContent).toBe('Target a');
    expect(after?.querySelector('header .status')?.textContent).toBe('Failed');
    expect(after?.querySelector('header .time')?.textContent).toBe('1 min 03 s');
    expect(after?.querySelector('.workflow')?.textContent).toBe('Wizard'); // (folded, it still says of which workflow)
    after?.querySelector<HTMLButtonElement>('button.what')?.click();
    fixture.detectChanges();
    expect(after?.querySelector('.status')?.textContent).toBe('Failed');
    expect(after?.querySelector('.state .time')?.textContent).toBe('1 min 03 s');
    expect(after?.querySelector('li.error .message')?.textContent).toBe('The stacking failed');
    expect(after?.querySelector('.cancel')).toBeNull();
  });

  it('cancels a generation, clears the finished ones, and closes', async () => {
    generations.open.set(true);
    send({
      type: 'snapshot',
      now: 1,
      generations: [generation('b'), generation('a', { status: 'completed', startedAt: 1, finishedAt: 2 })],
    });
    page.querySelector<HTMLButtonElement>('app-generation .cancel')?.click();
    await settle();
    expect(requests.at(-1)).toEqual({ url: '/api/generations/cancel', method: 'POST', body: { id: 'b' } });

    button('Clear')?.click();
    await settle();
    expect(requests.at(-1)?.method).toBe('DELETE');
    expect(page.querySelectorAll('app-generation').length).toBe(0); // what the server said is left
    expect(button('Clear')?.disabled).toBe(true);

    page.querySelector<HTMLButtonElement>('app-execution-history .close')?.click();
    fixture.detectChanges();
    expect(page.querySelector('app-execution-history')).toBeNull();
    // (its button is in the editor's toolbar: there is none on this page)
    expect(page.querySelector('.toolbar')).toBeNull();
    expect(generations.open()).toBe(false);
  });

  it('opens the log of a step that has one', async () => {
    generations.open.set(true);
    const steps = [step('Files', 'completed'), step('Stack', 'working', { log: undefined }), step('JPEG', 'pending')];
    send({ type: 'update', now: 1, generation: generation('a', { status: 'running', startedAt: 1, steps }) });
    expect(page.querySelector('li button')).toBeNull(); // nothing has been printed yet

    const done = steps.map((s) => (s.id === 'Stack' ? step('Stack', 'completed', { log: 'abc123' }) : s));
    send({ type: 'update', now: 2, generation: generation('a', { status: 'running', startedAt: 1, steps: done }) });
    const rows = [...page.querySelectorAll('li')];
    expect(rows.map((row) => row.querySelector('button') !== null)).toEqual([false, true, false]);
    rows[1]?.querySelector('button')?.click();
    await settle();
    await settle();

    expect(requests.at(-1)?.url).toBe('/api/steps/log?id=abc123');
    const dialog = document.querySelector('body > app-modal dialog'); // (a modal moves itself to the end of the page)
    expect(dialog?.getAttribute('aria-label')).toBe('Log of Stack');
    expect(dialog?.querySelector('pre')?.textContent).toBe('Integrating…\ndone');
    dialog?.querySelector<HTMLButtonElement>('.close')?.click();
    fixture.detectChanges();
    expect(document.querySelector('app-modal')).toBeNull();
  });

  it('shows a step on the canvas from its dot: inside the composites it is in, selected', async () => {
    await TestBed.inject(Router).navigateByUrl('/workflow?path=W');
    await TestBed.inject(WorkflowFile).open('W');
    await settle();
    const store = TestBed.inject(WorkflowStore);
    const selection = TestBed.inject(Selection);
    store.apply(addStep(newStep('tool_app_files'), { column: 0, row: 0 }));
    const [files] = Object.keys(store.workflow().graph.nodes);
    store.apply(addStep(newStep('tool_app_composite'), { column: 1, row: 0 }));
    const composite = Object.keys(store.workflow().graph.nodes).find((id) => id !== files) ?? '';
    store.enter(composite as never);
    store.apply(addStep(newStep('tool_app_jpeg'), { column: 0, row: 0 }));
    const [inner] = Object.keys(store.workflow().graph.nodes);
    store.leaveTo(0);
    fixture.detectChanges();

    generations.open.set(true);
    generations.hideCached.set(false);
    const steps = [step(`${composite}/${inner}`, 'completed'), step('node_gone', 'completed'), step(files ?? '', 'cached')];
    send({ type: 'update', now: 1, generation: generation('a', { status: 'running', startedAt: 1, steps, file: 'W' }) });
    const dots = () => [...page.querySelectorAll<HTMLButtonElement>('app-generation li button.go')];
    expect(dots().map((dot) => dot.title)).toEqual([
      'Completed: show this step in the workflow',
      'Completed: show this step in the workflow',
      'Completed from cache: show this step in the workflow',
    ]);

    dots()[0]?.click();
    await settle();
    expect(store.path().map((level) => level.id)).toEqual([composite]);
    expect([...selection.nodes()]).toEqual([inner]);

    // a step that is not there any more changes nothing
    dots()[1]?.click();
    await settle();
    expect(store.path().map((level) => level.id)).toEqual([composite]);
    expect([...selection.nodes()]).toEqual([inner]);

    // one at the top leaves the composite
    dots()[2]?.click();
    await settle();
    expect(store.path()).toEqual([]);
    expect([...selection.nodes()]).toEqual([files]);
  });

  it('leaves the cached and the skipped steps out of the cards, until asked not to', () => {
    generations.open.set(true);
    const steps = [
      step('Files', 'completed'),
      step('Master', 'cached'),
      step('Dark', 'cached'),
      step('Flat', 'skipped'),
      step('Stack', 'working'),
      step('JPEG', 'pending'),
    ];
    send({ type: 'update', now: 1, generation: generation('a', { status: 'running', startedAt: 1, steps }) });
    const names = () =>
      [...page.querySelectorAll('app-generation li')].map((row) => (row.querySelector('.name') ?? row).textContent?.trim());
    const box = (text: string) =>
      [...page.querySelectorAll('.filters label')].find((label) => label.textContent?.includes(text))?.querySelector('input');
    expect(box('Hide cached')?.checked).toBe(true);
    expect(box('Hide skipped')?.checked).toBe(true);
    expect(names()).toEqual(['Files', 'Stack', 'JPEG', '2 from cache and 1 skipped not shown']);
    expect(page.querySelector('app-generation .summary')?.textContent).toBe('6 steps · 2 from cache · 1 skipped');

    const untick = (input: HTMLInputElement | null | undefined) => {
      if (!input) return;
      input.checked = false;
      input.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    untick(box('Hide cached'));
    expect(names()).toEqual(['Files', 'Master', 'Dark', 'Stack', 'JPEG', '1 skipped not shown']);
    untick(box('Hide skipped'));
    expect(names()).toEqual(['Files', 'Master', 'Dark', 'Flat', 'Stack', 'JPEG']);
  });

  it('has no button on the dots of a generation that does not say where its workflow is', () => {
    generations.open.set(true);
    send({ type: 'update', now: 1, generation: generation('a', { status: 'running', startedAt: 1, steps: [step('Files', 'completed')] }) });
    expect(page.querySelector('li .dot')).not.toBeNull();
    expect(page.querySelector('li button.go')).toBeNull();
  });

  it('formats durations', () => {
    expect([400, 9940, 42_300, 185_000, 3_725_000].map(formatDuration)).toEqual(['0.4 s', '9.9 s', '42 s', '3 min 05 s', '1 h 02 min']);
  });
});
