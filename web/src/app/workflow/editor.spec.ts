import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { defaultSettings } from '@fasterism/shared/settings';
import { emptyWorkflow } from '@fasterism/shared/workflow/workflow';
import { fakeBackend } from '../files/fake-backend';
import { WorkflowFile } from '../files/workflow-file';
import { EditorPage, NEW_STEP_SPAN } from './editor';
import { at, entry } from './lookup';
import { fingerprints } from '@fasterism/shared/execution/fingerprint';
import { flatten } from '@fasterism/shared/execution/plan';
import { addStep as addStepOfSpan, connect, insideComposite, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Generations } from '../execution/generations';
import { standardWorkflows } from '@fasterism/shared/workflow/standard';
import { Selection } from './selection';
import { stepBodyFor } from './step-registry';
import { GenericStep } from './steps/generic-step';
import { searchTools } from './tool-picker';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('EditorPage', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const all = <E extends Element = HTMLElement>(selector: string) => [...page.querySelectorAll<E>(selector)];
  const one = <E extends Element = HTMLElement>(selector: string): E => {
    const element = page.querySelector<E>(selector);
    if (!element) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  /** Types into a control and leaves it, as a user would. */
  const enter = async (input: HTMLInputElement | HTMLSelectElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
    await settle();
  };
  /** Opens the search box on the empty cell at a position and picks the first match for `query`. */
  const addAt = async (column: number, row: number, query: string) => {
    const cell = all('.cell').find((c) => c.dataset['cell'] === `${column}:${row}`);
    cell?.querySelector<HTMLButtonElement>('.add')?.click();
    await settle();
    await choose(query);
  };
  /** Picks the first match for `query` in the open search box. */
  const choose = async (query: string) => {
    const search = one<HTMLInputElement>('app-tool-picker input');
    search.value = query;
    search.dispatchEvent(new Event('input'));
    await settle();
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
  };
  /** What each step is called: the name it was given, or else its tool's (which the title bar shows on the right). */
  const titles = () =>
    all('app-node > header').map(
      (bar) => bar.querySelector('.title')?.textContent?.trim() || bar.querySelector('.tool')?.textContent?.trim(),
    );
  /** A step of the workflow, which must be there. */
  const node = (id: string) => {
    const step = entry(store.workflow().graph.nodes, id);
    if (!step) throw new Error(`no step ${id}`);
    return step;
  };

  beforeEach(async () => {
    // (the steps the editor adds here are one row tall, whatever their tools would be given: these tests are about where steps go, and say so in cells)
    await TestBed.configureTestingModule({
      imports: [EditorPage],
      providers: [{ provide: NEW_STEP_SPAN, useValue: () => 1 }],
    }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('starts a new Write-up step empty, whatever lines the app settings have for it (they are said when it is generated)', async () => {
    fakeBackend(({ path }) =>
      path === '/api/settings'
        ? { body: { ...defaultSettings(), writeup: { telescope: 'RedCat 51', mount: 'AM5', notes: '' } } }
        : undefined,
    );
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    await addAt(0, 0, 'write-up');
    expect(node('node_1').params).toEqual({ title: '', telescope: '', mount: '', notes: '' });
  });

  it('writes on a line that carries a set of files how many files were sent along it', async () => {
    await addAt(0, 0, 'fil');
    await addAt(1, 0, 'pick one');
    await addAt(2, 0, 'jpeg');
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    await settle();
    expect(all('.lines path[data-edge]').length).toBe(2);
    // not generated yet: nothing was sent
    expect(all('.lines text')).toEqual([]);

    const prints = fingerprints(flatten(store.document()));
    const done = (id: string, counts: Record<string, number>) => ({
      id,
      label: id,
      tool: 'Tool',
      fingerprint: prints.get(id) ?? '',
      status: 'completed' as const,
      startedAt: 1000,
      finishedAt: 1100,
      message: null,
      counts,
    });
    const generation = {
      id: 'a',
      path: ['node_2'],
      label: 'Pick one frame',
      workflow: 'Test',
      status: 'completed',
      queuedAt: 1000,
      startedAt: 1000,
      finishedAt: 1100,
      error: null,
    };
    TestBed.inject(Generations).receive(
      JSON.stringify({
        type: 'snapshot',
        now: 1200,
        generations: [{ ...generation, steps: [done('node_1', { out_files: 131 }), done('node_2', { out_image: 1 })] }],
      }),
    );
    TestBed.tick();
    await settle();
    // the set says how many; the line that carries one image says nothing
    expect(all('.lines text').map((text) => text.textContent?.trim())).toEqual(['131']);

    // the step is edited: what it gave before is not what the line carries now
    store.apply(setParam('node_1', 'path', 'elsewhere'));
    await settle();
    expect(all('.lines text')).toEqual([]);
  });

  it('adds steps through the search box of an empty cell, and undoes and redoes that', async () => {
    // an empty workflow still has a cell to start in
    expect(all('.cell .add').length).toBeGreaterThan(0);
    expect(page.querySelector('app-tool-picker')).toBeNull();

    await addAt(0, 0, 'fil');
    expect(page.querySelector('app-tool-picker')).toBeNull();
    expect(titles()).toEqual(['Files']);
    expect(all('app-node .outputs li').map((li) => li.textContent?.trim())).toEqual(['Files']);
    // the grid now reaches one column and one row past the step
    expect(all('.cell').length).toBe(4);

    await addAt(1, 1, 'jpeg');
    expect(titles()).toEqual(['Files', 'JPEG']);
    expect(store.workflow().layout.cells).toEqual({
      col_1: { row_1: 'node_1' },
      col_2: { row_2: 'node_2' },
    });

    const toolbar = all<HTMLButtonElement>('.toolbar button');
    // the first is Claude's, which is the panel's and not the editor's
    expect(at(toolbar, 0).getAttribute('aria-label')).toBe('Claude');
    const undo = at(toolbar, 1);
    const redo = at(toolbar, 2);
    expect(undo.title).toBe('Undo Add JPEG');
    undo.click();
    await settle();
    expect(titles()).toEqual(['Files']);
    redo.click();
    await settle();
    expect(titles()).toEqual(['Files', 'JPEG']);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }));
    await settle();
    expect(titles()).toEqual([]);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true }));
    await settle();
    expect(titles()).toEqual(['Files']);
  });

  it('puts a frame around the selected steps from the toolbar, which is then selected with its title to type, and is drawn around them', async () => {
    const selection = TestBed.inject(Selection);
    const button = () => page.querySelector<HTMLButtonElement>('.toolbar .frame');
    await addAt(0, 0, 'files');
    await addAt(1, 0, 'pick');
    await addAt(2, 0, 'jpeg');
    await settle();
    // the button is always there, and disabled while no step is selected
    expect(button()?.disabled).toBe(true);
    expect(button()?.title).toContain('select the steps');
    selection.set(['node_1', 'node_2'], []);
    await settle();
    expect(button()?.disabled).toBe(false);
    button()?.click();
    await settle();
    expect([...selection.frames()]).toEqual(['frame_1']);
    await enter(one<HTMLInputElement>('app-frames .naming'), 'Sulphur');
    one<HTMLInputElement>('app-frames .naming').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(store.workflow().layout.frames).toEqual({
      frame_1: { title: 'Sulphur', colour: 'red', columns: { first: 'col_1', last: 'col_2' }, rows: { first: 'row_1', last: 'row_1' } },
    });
    expect(one('app-frames .title').textContent.trim()).toBe('Sulphur');
    expect(one('app-frames .shade').style.gridColumn).toBe('1 / 3');
    // at the frame's edge there is a + on each side of it: in the frame, and outside it
    expect(all('.cell[data-cell="1:0"] .between.right').map((add) => add.title)).toEqual([
      'Add a step here, in the frame “Sulphur”, which grows',
      'Add a step here, outside the frame “Sulphur”',
    ]);
    // a frame around steps of another frame cannot be
    selection.set(['node_2', 'node_3'], []);
    await settle();
    expect(button()?.disabled).toBe(true);
    expect(button()?.title).toContain('overlap the frame “Sulphur”');
    // Delete removes the selected frame and leaves its steps
    selection.set([], [], ['frame_1']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }));
    await settle();
    expect(store.workflow().layout.frames).toBeUndefined();
    expect(Object.keys(store.workflow().graph.nodes).length).toBe(3);
  });

  it('makes one composite of the selected steps from the toolbar, when no other step is between them, and stays where it is', async () => {
    const selection = TestBed.inject(Selection);
    const button = () => page.querySelector<HTMLButtonElement>('.toolbar .group');
    // Files -> Pick one frame -> JPEG
    await addAt(0, 0, 'files');
    await addAt(1, 0, 'pick');
    await addAt(2, 0, 'jpeg');
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    await settle();
    // the button is always there, and disabled while the steps selected cannot be made into one
    expect(button()?.disabled).toBe(true);
    selection.set(['node_2'], []);
    await settle();
    expect(button()?.disabled).toBe(true); // one step is not a group
    expect(button()?.title).toContain('two or more steps');
    selection.set(['node_1', 'node_3'], []);
    await settle();
    expect(button()?.disabled).toBe(true); // Pick one frame is between them
    expect(button()?.title).toContain('Pick one frame is between them');
    selection.set(['node_2', 'node_3'], ['edge_2']);
    await settle();
    expect(button()?.disabled).toBe(false);

    button()?.click();
    await settle();
    // still the workflow itself, with the composite where the steps were, selected
    expect(store.path()).toEqual([]);
    expect(titles()).toEqual(['Files', 'Composite']);
    expect([...selection.nodes()]).toEqual(['node_4']);
    expect(store.workflow().layout.cells).toEqual({ col_1: { row_1: 'node_1' }, col_2: { row_1: 'node_4' } });
    expect(all('app-node .inputs li').map((li) => li.textContent?.trim())).toEqual(['Files']);
    expect(store.undoLabel()).toBe('Combine 2 steps into a composite');

    // inside: the steps as they were, one column to the right of the Input step
    store.enter('node_4');
    await settle();
    expect(titles()).toEqual(['Input', 'Pick one frame', 'JPEG', 'Output']);
    store.leaveTo(0);
    await settle();

    // the one composite selected: the same button puts its steps back where it is
    expect(button()?.textContent).toContain('Expand composite');
    expect(button()?.disabled).toBe(false);
    button()?.click();
    await settle();
    expect(titles()).toEqual(['Files', 'Pick one frame', 'JPEG']);
    expect(store.workflow().layout.cells).toEqual({ col_1: { row_1: 'node_1' }, col_2: { row_1: 'node_2' }, col_3: { row_1: 'node_3' } });
    expect(Object.keys(store.workflow().graph.edges).sort()).toEqual(['edge_1', 'edge_2']);
    expect([...selection.nodes()].sort()).toEqual(['node_2', 'node_3']);
    expect(button()?.textContent).toContain('Make composite');
    expect(button()?.disabled).toBe(false);
    expect(store.undoLabel()).toBe('Expand Composite');
    // a step that is not a composite has nothing to expand
    selection.set(['node_1'], []);
    await settle();
    expect(button()?.textContent).toContain('Make composite');
    expect(button()?.disabled).toBe(true);
  });

  it('shows a setting on the composite a step is inside of with the toggle before its name, under the name typed there', async () => {
    await addAt(0, 0, 'jpeg');
    // at the top of a workflow there is no composite to show a setting on
    expect(all('app-field .hoist')).toEqual([]);
    store.apply(addStep('tool_app_composite', { column: 1, row: 0 }));
    store.enter('node_2');
    await settle();
    await addAt(0, 0, 'jpeg');
    await addAt(0, 1, 'jpeg');
    const promoted = () => {
      const composite = store.document().graph.nodes['node_2'];
      return composite?.tool === 'tool_app_composite' ? composite.params.promoted : undefined;
    };
    const toggles = () => all<HTMLButtonElement>('app-field .hoist');
    const boxes = () => all<HTMLInputElement>('app-field .hoisted');
    // two JPEG steps, each with a file name and a quality
    expect(toggles().map((toggle) => toggle.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'false']);
    expect(boxes()).toEqual([]);

    at(toggles(), 1).click();
    await settle();
    expect(promoted()).toEqual([{ label: 'Quality', targets: [{ node: 'node_1', field: 'quality' }] }]);
    expect(at(toggles(), 1).getAttribute('aria-pressed')).toBe('true');
    expect(boxes().map((box) => box.value)).toEqual(['Quality']);
    // the setting is still set where it stands
    expect(all('app-field').length).toBe(4);

    // the name it has outside is typed where its label was; the same name for another setting makes them one
    await enter(at(boxes(), 0), 'How good');
    at(toggles(), 3).click();
    await settle();
    await enter(at(boxes(), 1), 'How good');
    expect(promoted()).toEqual([
      {
        label: 'How good',
        targets: [
          { node: 'node_1', field: 'quality' },
          { node: 'node_2', field: 'quality' },
        ],
      },
    ]);
    // a setting of another kind cannot be one with them: it is told apart by a number, which its box shows
    at(toggles(), 0).click();
    await settle();
    await enter(at(boxes(), 0), 'How good');
    expect(boxes().map((box) => box.value)).toEqual(['How good', 'How good (2)', 'How good (2)']);
    expect(promoted()?.map((setting) => setting.label)).toEqual(['How good (2)', 'How good']);

    // outside, the composite has them as its own settings; each change was one edit
    store.leaveTo(0);
    await settle();
    expect(all('app-composite-step app-field .name').map((name) => name.textContent?.trim())).toEqual(['How good (2)', 'How good']);
    expect(all('app-composite-step .hoist')).toEqual([]);
    expect(store.undoLabel()).toBe('Show a setting on Composite');

    // a composite inside a composite: what it shows has the toggle too, and goes on outwards by its name there
    store.enter('node_2');
    store.apply(addStep('tool_app_composite', { column: 1, row: 0 }));
    store.enter('node_3');
    await settle();
    await addAt(0, 0, 'jpeg');
    at(toggles(), 1).click();
    await settle();
    await enter(at(boxes(), 0), 'Deep');
    store.leaveTo(1);
    await settle();
    const inner = all<HTMLButtonElement>('app-composite-step app-field .hoist');
    expect(inner.length).toBe(1);
    at(inner, 0).click();
    await settle();
    expect(promoted()?.at(-1)).toEqual({ label: 'Deep', targets: [{ node: 'node_3', field: 'Deep' }] });
    at(all<HTMLButtonElement>('app-composite-step app-field .hoist'), 0).click();
    await settle();
    expect(promoted()?.map((setting) => setting.label)).toEqual(['How good (2)', 'How good']);
    store.leaveTo(0);

    // off again
    store.enter('node_2');
    await settle();
    for (const toggle of toggles().filter((candidate) => candidate.getAttribute('aria-pressed') === 'true')) toggle.click();
    await settle();
    expect(promoted()).toEqual([]);
    expect(store.undoLabel()).toBe('Stop showing a setting on Composite');
  });

  it('cleans up the layout of what is on the canvas from the toolbar, as one edit that can be undone', async () => {
    const tidy = one<HTMLButtonElement>('.toolbar .tidy');
    expect(tidy.disabled).toBe(true); // nothing to lay out
    // Files -> Pick one frame, with Files down and to the right of what reads it
    await addAt(0, 0, 'pick');
    await addAt(1, 1, 'files');
    store.apply(connect({ node: 'node_2', port: 'out_files' }, { node: 'node_1', port: 'in_files' }));
    await settle();
    expect(tidy.disabled).toBe(false);

    tidy.click();
    await settle();
    expect(store.workflow().layout).toEqual({
      columns: ['col_1', 'col_2'],
      rows: ['row_1'],
      cells: { col_1: { row_1: 'node_2' }, col_2: { row_1: 'node_1' } },
    });
    expect(titles()).toEqual(['Files', 'Pick one frame']);
    expect(store.undoLabel()).toBe('Clean up layout');
    // nothing left to clean up: no further edit
    tidy.click();
    await settle();
    store.undo();
    expect(store.workflow().layout.cells).toEqual({ col_1: { row_1: 'node_1' }, col_2: { row_2: 'node_2' } });
  });

  it('adds between two neighbouring steps: in that row only, or as a new row', async () => {
    await addAt(0, 0, 'files');
    expect(page.querySelector('.between')).toBeNull();
    await addAt(1, 0, 'jpeg');
    await addAt(0, 1, 'composite');
    await addAt(1, 1, 'composite');
    const placed = () => {
      const { layout } = store.workflow();
      return layout.rows.map((row) => layout.columns.map((column) => layout.cells[column]?.[row] ?? null));
    };
    // one strip between the two of each row, one between the two of each column
    expect(all('.between.right').length).toBe(2);
    expect(all('.between.below').length).toBe(2);

    at(all<HTMLButtonElement>('.between.right'), 0).click();
    await settle();
    await choose('files');
    expect(placed()).toEqual([
      ['node_1', 'node_5', 'node_2'],
      ['node_3', 'node_4', null],
    ]);

    at(all<HTMLButtonElement>('.between.below'), 0).click();
    await settle();
    await choose('files');
    expect(placed()).toEqual([
      ['node_1', 'node_5', 'node_2'],
      ['node_6', null, null],
      ['node_3', 'node_4', null],
    ]);
    expect(store.undoLabel()).toBe('Add Files');
    store.undo();
    store.undo();
    expect(placed()).toEqual([
      ['node_1', 'node_2'],
      ['node_3', 'node_4'],
    ]);
  });

  it('zooms out and back in, never past 300%', async () => {
    const level = () => one('.zoom .level').textContent?.trim();
    const zoom = all<HTMLButtonElement>('.zoom button');
    const out = at(zoom, 0);
    const zoomIn = at(zoom, 2);
    const cells = all('.cell').length;
    expect(level()).toBe('100%');
    expect(zoomIn.disabled).toBe(false);
    for (let i = 0; i < 20; i++) zoomIn.click();
    await settle();
    expect(level()).toBe('300%');
    expect(one('.grid').style.transform).toBe('scale(3)');
    expect(zoomIn.disabled).toBe(true);
    at(zoom, 1).click(); // back to actual size
    await settle();
    expect(level()).toBe('100%');
    out.click();
    out.click();
    await settle();
    expect(level()).toBe('80%');
    expect(one('.grid').style.transform).toBe('scale(0.8)');
    zoomIn.click();
    zoomIn.click();
    await settle();
    expect(level()).toBe('100%');
    for (let i = 0; i < 20; i++) out.click();
    await settle();
    expect(level()).toBe('20%');
    expect(out.disabled).toBe(true);
    expect(all('.cell').length).toBeGreaterThanOrEqual(cells);
    // zooming is not an edit
    expect(store.undoLabel()).toBeUndefined();
  });

  it('shows a composite from its corner, and what is around it as it was when the composite was opened', async () => {
    await addAt(0, 0, 'auto stretch');
    const scroller = one('.scroller');
    at(all<HTMLButtonElement>('.zoom button'), 0).click();
    await settle();
    scroller.scrollLeft = 120;
    scroller.scrollTop = 40;

    one<HTMLButtonElement>('app-composite-step .open').click();
    await settle();
    expect(scroller.scrollLeft).toBe(0);
    expect(scroller.scrollTop).toBe(0);
    scroller.scrollLeft = 30;
    at(all<HTMLButtonElement>('.zoom button'), 2).click();
    await settle();

    store.leaveTo(0);
    await settle();
    expect(scroller.scrollLeft).toBe(120);
    expect(scroller.scrollTop).toBe(40);
    expect(one('.zoom .level').textContent?.trim()).toBe('90%');

    // opened again, it is shown from its corner again
    one<HTMLButtonElement>('app-composite-step .open').click();
    await settle();
    expect(scroller.scrollLeft).toBe(0);
    expect(one('.zoom .level').textContent?.trim()).toBe('90%');
  });

  it('shows a workflow where it was last looked at when the page is loaded again: the open composite, the zoom and the scroll', async () => {
    sessionStorage.clear();
    await addAt(0, 0, 'auto stretch');
    const workflow = { ...store.document(), title: 'W' };
    fakeBackend(({ method, path }) => {
      if (method === 'GET' && path === '/api/workflows/file') return { body: { path: 'W', workflow, revision: 1 } };
      if (method === 'PUT' && path === '/api/workflows/file') return { body: { saves: [], revision: 1 } };
      return undefined;
    });
    const file = TestBed.inject(WorkflowFile);
    const load = async () => {
      fixture = TestBed.createComponent(EditorPage);
      page = fixture.nativeElement as HTMLElement;
      fixture.componentRef.setInput('path', 'W');
      await settle();
      await new Promise((resolve) => setTimeout(resolve)); // the workflow arrives
      await settle();
    };
    const crumbs = () => all('.breadcrumb button, .breadcrumb .current').map((crumb) => crumb.textContent?.trim());
    const level = () => one('.zoom .level').textContent?.trim();
    await load();
    expect(crumbs()).toEqual([]);
    expect(level()).toBe('100%');

    one<HTMLButtonElement>('app-composite-step .open').click();
    at(all<HTMLButtonElement>('.zoom button'), 0).click();
    await settle();
    const scroller = one('.scroller');
    scroller.scrollLeft = 120;
    scroller.scrollTop = 40;
    scroller.dispatchEvent(new Event('scroll'));
    expect(crumbs()).toEqual(['W', 'Auto stretch']);
    expect(level()).toBe('90%');

    // the page goes, and with it everything but the tab's session storage
    window.dispatchEvent(new Event('pagehide'));
    fixture.destroy();
    await file.close();
    store.load(emptyWorkflow());
    await load();
    expect(crumbs()).toEqual(['W', 'Auto stretch']);
    expect(level()).toBe('90%');
    expect(one('.scroller').scrollLeft).toBe(120);
    expect(one('.scroller').scrollTop).toBe(40);

    // a composite that is not there any more is not opened, and the canvas is at its corner
    const remembered: unknown = JSON.parse(sessionStorage.getItem('fasterism.view:W') ?? 'null');
    expect(remembered).toEqual({ entered: ['node_1'], zoom: 0.9, left: 120, top: 40 });
    fixture.destroy();
    await file.close();
    store.load(emptyWorkflow());
    sessionStorage.setItem('fasterism.view:W', JSON.stringify({ entered: ['node_99'], zoom: 0.5, left: 300, top: 300 }));
    await load();
    expect(crumbs()).toEqual([]);
    expect(level()).toBe('100%');
    await file.close();
    sessionStorage.clear();
  });

  it('zooms out no further than where the whole workflow is in view', async () => {
    // jsdom lays nothing out: a window of 800 by 600, and a workflow of two steps in a row whose empty cell
    // beyond it (one column and one row further) ends at 2000 by 600
    const scroller = one('.scroller');
    Object.defineProperty(scroller, 'clientWidth', { value: 800 });
    Object.defineProperty(scroller, 'clientHeight', { value: 600 });
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.getAttribute('data-cell') === '2:1' ? new DOMRect(1600, 0, 400, 600) : new DOMRect(0, 0, 0, 0);
    });
    try {
      await addAt(0, 0, 'files');
      await addAt(1, 0, 'jpeg');
      const level = () => one('.zoom .level').textContent?.trim();
      const zoom = all<HTMLButtonElement>('.zoom button');
      const out = at(zoom, 0);
      const zoomIn = at(zoom, 2);
      for (let i = 0; i < 20; i++) out.click();
      await settle();
      expect(level()).toBe('40%');
      expect(out.disabled).toBe(true);
      zoomIn.click();
      await settle();
      expect(level()).toBe('50%');
    } finally {
      rects.mockRestore();
    }
  });

  it('opens the search box of an empty cell on a double-click, not on a click of the mouse, which only clears', async () => {
    const add = one<HTMLButtonElement>('.cell .add');
    expect(add.title).toBe('Double-click to add a step here');
    add.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await settle();
    expect(page.querySelector('app-tool-picker')).toBeNull();
    add.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    add.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    await settle();
    expect(page.querySelector('app-tool-picker')).not.toBeNull();
  });

  it('cancels the search box without adding anything', async () => {
    one<HTMLButtonElement>('.cell .add').click();
    await settle();
    expect(page.querySelector('app-tool-picker')).not.toBeNull();
    one('.backdrop').click();
    await settle();
    expect(page.querySelector('app-tool-picker')).toBeNull();
    expect(store.workflow().graph.nodes).toEqual({});
  });

  it('edits settings, renames and deletes a step, each as one undoable edit', async () => {
    await addAt(0, 0, 'jpeg');
    const params = () => node('node_1').params;

    // the JPEG step's own component: its settings, and a Download button with nothing to download before it is generated
    await enter(one<HTMLInputElement>('app-jpeg-step input[type=number]'), '250');
    expect(params()).toEqual({ name: '', quality: 100 }); // clamped to the field's range
    expect(one<HTMLInputElement>('app-jpeg-step input[type=number]').value).toBe('100');
    expect(one<HTMLButtonElement>('app-jpeg-step button.download').disabled).toBe(true);

    // the title bar is what the step is dragged by: the name is typed after a double click, and kept on leaving the box
    expect(page.querySelector('app-node input.title')).toBeNull();
    // (a step with no name of its own has none there: its tool's name is on the right, as on every step)
    expect(one('app-node .title').textContent).toBe('');
    expect(one('app-node .tool').textContent).toBe('JPEG');
    one('app-node header').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    const name = one<HTMLInputElement>('app-node input.title');
    name.value = 'Final images';
    name.dispatchEvent(new Event('blur'));
    await settle();
    expect(page.querySelector('app-node input.title')).toBeNull();
    expect(node('node_1').label).toBe('Final images');
    expect(one('app-node .title').textContent).toBe('Final images');
    expect(one('app-node .tool').textContent).toBe('JPEG');
    expect(store.undoLabel()).toBe('Rename step');

    // the delete button is a bubble on the corner of a selected step only; the title bar has the status dot instead
    expect(page.querySelector('app-node .delete')).toBeNull();
    expect(one('app-node header app-status-dot').dataset['status']).toBe('stale');
    await press(one('app-node header'));
    one<HTMLButtonElement>('app-node.selected > .delete').click();
    await settle();
    expect(page.querySelector('app-node')).toBeNull();
    expect(store.undoLabel()).toBe('Remove Final images');
    store.undo();
    await settle();
    expect(titles()).toEqual(['Final images']);
  });

  it('runs a selected step again from the bubble beside its delete button, its cache thrown away', async () => {
    const requests = fakeBackend(({ method, path }) =>
      method === 'POST' && path === '/api/generations' ? { body: { now: 0, generations: [] } } : undefined,
    );
    await addAt(0, 0, 'jpeg');
    expect(page.querySelector('app-node .regenerate')).toBeNull();
    await press(one('app-node header'));
    const again = one<HTMLButtonElement>('app-node.selected > .regenerate');
    expect(again.getAttribute('aria-label')).toBe('Run step again');
    expect(again.disabled).toBe(false);
    again.click();
    await settle();
    const sent = requests.find((request) => request.method === 'POST' && request.path === '/api/generations');
    expect(sent?.body).toEqual(expect.objectContaining({ targets: [['node_1']], rerun: [['node_1']] }));
  });

  it('adds a standard workflow as a composite step that carries its name and its ports', async () => {
    await addAt(0, 0, 'auto stretch');
    expect(titles()).toEqual(['Auto stretch']);
    expect(store.undoLabel()).toBe('Add Auto stretch');
    expect(node('node_1').tool).toBe('tool_app_composite');
    expect(one('app-composite-step').textContent).toContain('1 step inside');
    expect(all('app-node .inputs li').map((li) => li.textContent?.trim())).toEqual(['Image']);
    expect(all('app-node .outputs li').map((li) => li.textContent?.trim())).toEqual(['Stretched']);
  });

  it('gives every folder setting a Browse button that sets it from the folder chooser', async () => {
    fakeBackend((request) =>
      request.path === '/api/directories' ? { body: { path: '/astro/out', parent: '/astro', directories: [], files: [] } } : undefined,
    );
    await addAt(0, 0, 'files');
    await addAt(1, 1, 'files');
    expect(all('app-node .browse').length).toBe(2);
    // the other texts of these steps are not folders
    expect(all('app-node app-field input[type=text]').length).toBeGreaterThan(2);

    all<HTMLButtonElement>('app-node .browse')[1]?.click();
    await settle();
    await new Promise((resolve) => setTimeout(resolve)); // the listing arrives
    await settle();
    const choose = [...document.querySelectorAll<HTMLButtonElement>('app-modal button')].find((button) =>
      button.textContent?.includes('Choose this folder'),
    );
    choose?.click();
    await settle();
    expect(document.querySelector('app-directory-browser')).toBeNull();
    expect(Object.values(store.workflow().graph.nodes).map((node) => node.tool === 'tool_app_files' && node.params.path)).toEqual([
      '',
      '/astro/out',
    ]);
    expect(store.undoLabel()).toBe('Change Folder');
  });

  it('shows the promoted settings of a composite step and writes a change to the steps inside', async () => {
    await addAt(0, 0, 'auto stretch');
    const names = () => all('app-composite-step app-field .name').map((name) => name.textContent?.trim());
    expect(names()).toEqual(['Shadows clipping (sigma)', 'Target background', 'One stretch for all channels']);
    /** The box of the target background: the second of the settings shown. */
    const background = () => {
      const box = at(all('app-composite-step app-field'), 1).querySelector<HTMLInputElement>('input');
      if (!box) throw new Error('no box for the target background');
      return box;
    };
    expect(background().value).toBe('0.25');

    await enter(background(), '0.2');
    expect(store.undoLabel()).toBe('Change Target background');
    const step = node('node_1');
    if (step.tool !== 'tool_app_composite') throw new Error('not a composite');
    expect(step.params.graph.nodes['node_stretched']?.params).toEqual({
      linked: true,
      shadowsClip: -2.8,
      targetBackground: 0.2,
      starsLuminance: false,
      invertMask: false,
    });
    expect(background().value).toBe('0.2');

    store.undo();
    await settle();
    expect(background().value).toBe('0.25');
  });

  it('shows a setting that depends on the filter as part of a filter choice, and says so under it, where it can be changed', async () => {
    store.apply(addStep('tool_app_composite', { column: 0, row: 0 }));
    store.enter('node_1');
    await settle();
    await addAt(0, 0, 'select by header');
    const promoted = () => {
      const composite = store.document().graph.nodes['node_1'];
      return composite?.tool === 'tool_app_composite' ? composite.params.promoted : undefined;
    };
    const fields = () => all('app-field');
    const takes = (field: number) => at(fields(), field).querySelector<HTMLSelectElement>('.takes');
    const choose = async (field: number, value: string) => {
      const select = takes(field);
      if (!select) throw new Error('nothing to take from the filter');
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await settle();
    };
    // the image type and the filter of Select by header: nothing says what a setting takes until it is shown
    expect(takes(0)).toBeNull();
    at(all<HTMLButtonElement>('app-field .hoist'), 1).click();
    await settle();
    // the filter is known to be one: it is called Filter and takes the filter's name, without being asked
    expect(promoted()).toEqual([{ label: 'Filter', targets: [{ node: 'node_1', field: 'filter', of: 'name' }] }]);
    expect(takes(1)?.value).toBe('name');
    expect([...(takes(1)?.options ?? [])].map((option) => option.value)).toEqual(['', 'name', 'spccName']);

    // the image type is not: shown, it is a setting like any other, and is not offered anything of the filter
    at(all<HTMLButtonElement>('app-field .hoist'), 0).click();
    await settle();
    expect(promoted()?.at(-1)).toEqual({ label: 'Image type (IMAGETYP; empty = any)', targets: [{ node: 'node_1', field: 'imageType' }] });
    expect(takes(0)).toBeNull();

    // and the filter said not to come from the filter is a setting of its own again, under the name of its field, still offered the filter
    await choose(1, '');
    expect(promoted()).toEqual([
      { label: 'Image type (IMAGETYP; empty = any)', targets: [{ node: 'node_1', field: 'imageType' }] },
      { label: 'Filter (FILTER; empty = any)', targets: [{ node: 'node_1', field: 'filter' }] },
    ]);
    expect(store.undoLabel()).toBe('Show a setting on Composite');
    expect(takes(1)?.value).toBe('');
    // renamed, a setting keeps what it takes
    await choose(1, 'spccName');
    const box = at(fields(), 1).querySelector<HTMLInputElement>('.hoisted');
    if (!box) throw new Error('no name box');
    await enter(box, 'Channel');
    expect(promoted()?.at(-1)).toEqual({ label: 'Channel', targets: [{ node: 'node_1', field: 'filter', of: 'spccName' }] });
  });

  it('offers the filters of the app settings on a filter choice, and sets the steps inside for the one chosen', async () => {
    const channel = standardWorkflows().find((standard) => standard.id === 'standard_channel');
    if (!channel) throw new Error('no standard workflow for a channel');
    fakeBackend(({ path }) => (path === '/api/settings' ? { body: defaultSettings() } : undefined));
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
    store.apply(addStep(channel.step, { column: 0, row: 0 }));
    await settle();
    const choice = () => one<HTMLSelectElement>('app-composite-step app-field select');
    // every filter of the settings has a name to pick the frames by; the block starts out set for the filter "L"
    expect([...choice().options].map((option) => option.value)).toEqual(['L', 'R', 'G', 'B', 'S', 'H', 'O']);
    expect(choice().value).toBe('L');
    expect(page.querySelector('app-composite-step .mixed')).toBeNull();

    choice().value = 'O';
    choice().dispatchEvent(new Event('change'));
    await settle();
    expect(store.undoLabel()).toBe('Change Filter');
    const inside = (id: string): Readonly<Record<string, unknown>> => {
      const step = node('node_1');
      if (step.tool !== 'tool_app_composite') throw new Error('not a composite');
      return { ...step.params.graph.nodes[id as keyof typeof step.params.graph.nodes]?.params };
    };
    // the lights and the flats are both picked by it
    expect(inside('node_light_frames')['filter']).toBe('O');
    expect(inside('node_flat_frames')['filter']).toBe('O');
    expect(choice().value).toBe('O');

    // set inside for a name that none of the filters has: nothing is shown as chosen, and the composite says so
    store.apply(insideComposite('node_1', setParam('node_flat_frames', 'filter', 'Clear')));
    await settle();
    expect(choice().value).toBe('');
    expect(page.querySelector('app-composite-step .mixed')?.textContent).toContain('none of the filters');
  });

  /** Presses, moves or releases the pointer, as the browser would report it. */
  const pointer = async (type: string, target: EventTarget, at: { x: number; y: number } = { x: 0, y: 0 }) => {
    // the primary button is held between a pointerdown and its pointerup, as a browser reports it
    const buttons = type === 'pointerup' ? 0 : 1;
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons, clientX: at.x, clientY: at.y }));
    await settle();
  };

  it('gives up a drag whose button is no longer down (its pointerup went elsewhere)', async () => {
    await addAt(0, 0, 'files');
    await pointer('pointerdown', one('app-node header'));
    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 0, clientX: 90, clientY: 10 }));
    await settle();
    expect(fixture.nativeElement.classList).not.toContain('moving');
  });

  it('offers the next step on a click on an output with no line, and connects it', async () => {
    await addAt(0, 0, 'files');
    const dot = one('app-node .outputs .dot');
    await pointer('pointerdown', dot);
    await pointer('pointerup', document);
    // the same place as the + to the right of the step
    expect(one('.cell[data-cell="1:0"] .add').classList).toContain('picking');
    await choose('pick one');
    expect(titles()).toEqual(['Files', 'Pick one frame']);
    expect(store.workflow().graph.edges).toEqual({
      edge_1: { from: { node: 'node_1', port: 'out_files' }, to: { node: 'node_2', port: 'in_files' } },
    });
    expect(all('.lines path[data-edge]').map((path) => path.dataset['edge'])).toEqual(['edge_1']);
    // the step and its line are one edit
    expect(store.undoLabel()).toBe('Add Pick one frame');
    store.undo();
    await settle();
    expect(titles()).toEqual(['Files']);
    expect(all('.lines path[data-edge]')).toEqual([]);

    // an output that has a line is not a place to add from; it can still be dragged from
    store.redo();
    await settle();
    await pointer('pointerdown', one('app-node .outputs .dot'));
    await pointer('pointerup', document);
    expect(page.querySelector('app-tool-picker')).toBeNull();
  });

  it('makes room in the row when the cell to the right of the clicked output is taken', async () => {
    await addAt(0, 0, 'files');
    await addAt(1, 0, 'files');
    await pointer('pointerdown', all('app-node .outputs .dot')[0]!);
    await pointer('pointerup', document);
    expect(one('.cell[data-cell="0:0"] .between.right').classList).toContain('picking');
    await choose('pick one');
    expect(titles()).toEqual(['Files', 'Pick one frame', 'Files']);
    expect(Object.values(store.workflow().graph.edges)).toEqual([
      { from: { node: 'node_1', port: 'out_files' }, to: { node: 'node_3', port: 'in_files' } },
    ]);
  });

  it('draws a line by dragging from an output to an input that lights up', async () => {
    await addAt(0, 0, 'files');
    await addAt(0, 1, 'files');
    await addAt(1, 0, 'pick one');
    const first = one('app-node[data-node="node_1"] .outputs .dot');
    const second = one('app-node[data-node="node_2"] .outputs .dot');
    const input = one('app-node .inputs li');
    // jsdom lays nothing out: say what is under the pointer
    let under: Element | null = null;
    document.elementFromPoint = () => under;

    await pointer('pointerdown', first, { x: 10, y: 10 });
    expect(input.classList).not.toContain('eligible'); // a press is not yet a drag
    await pointer('pointermove', document, { x: 60, y: 10 });
    expect(input.classList).toContain('eligible');
    expect(input.classList).not.toContain('target');
    under = input;
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(input.classList).toContain('target');
    await pointer('pointerup', document);
    expect(input.classList).not.toContain('eligible');
    expect(store.undoLabel()).toBe('Connect Files to Pick one frame');
    expect(page.querySelector('app-tool-picker')).toBeNull();

    // a set of files takes more lines: the input is eligible again for the other output, anywhere on its step
    under = one('app-node[data-node="node_3"] .title');
    await pointer('pointerdown', second, { x: 10, y: 10 });
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(input.classList).toContain('target');
    await pointer('pointerup', document);
    expect(Object.keys(store.workflow().graph.edges)).toEqual(['edge_1', 'edge_2']);
    expect(all('.lines path[data-edge]').length).toBe(2);

    // the line that is already there cannot be drawn again, and a drag that ends nowhere draws nothing
    await pointer('pointerdown', first, { x: 10, y: 10 });
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(input.classList).not.toContain('eligible');
    await pointer('pointerup', document);
    expect(Object.keys(store.workflow().graph.edges).length).toBe(2);
  });

  it('shows an earlier version to be looked at, marked as the past, where nothing can be changed', async () => {
    await addAt(0, 0, 'auto stretch');
    const current = store.document();
    const saves = [{ version: 0, time: 1000, label: 'Create' }];
    fakeBackend(({ method, path }) => {
      if (method === 'GET' && path === '/api/workflows/file') return { body: { path: 'W', workflow: current, revision: 1 } };
      if (method === 'GET' && path === '/api/workflows/version')
        return { body: { path: 'W', workflow: { ...emptyWorkflow(), title: 'W' } } };
      if (method === 'GET' && path === '/api/workflows/history') return { body: { saves } };
      if (method === 'PUT' && path === '/api/workflows/file') return { body: { saves: [], revision: 1 } };
      return undefined;
    });
    const file = TestBed.inject(WorkflowFile);
    await file.open('W');
    await settle();
    await addAt(1, 0, 'jpeg');
    expect(page.querySelector('app-history-banner')).toBeNull();
    expect(one('.scroller').classList).not.toContain('history');

    await file.view({ version: 0, time: 1000, label: 'Create' });
    await settle();
    expect(one('app-history-banner').textContent).toContain('An earlier version');
    expect(one('.scroller').classList).toContain('history');
    expect(one('.grid').classList).toContain('readonly');
    expect(titles()).toEqual([]);
    expect(all<HTMLButtonElement>('.toolbar button').filter((b) => b.textContent?.includes('Undo'))[0]?.disabled).toBe(true);
    // the keyboard does not reach the document behind it
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    await settle();

    const back = all<HTMLButtonElement>('app-history-banner button').find((b) => b.textContent?.includes('Back'));
    back?.click();
    await settle();
    expect(page.querySelector('app-history-banner')).toBeNull();
    expect(titles()).toEqual(['Auto stretch', 'JPEG']);

    await file.view({ version: 0, time: 1000, label: 'Create' });
    await settle();
    one<HTMLButtonElement>('app-history-banner .revert').click();
    await settle();
    expect(page.querySelector('app-history-banner')).toBeNull();
    expect(titles()).toEqual([]);
    expect(store.undoLabel()).toMatch(/^Revert to the version of /);
    await file.close();
  });

  it('stops everything with a dialog that only loading the page again gets out of, when the workflow was changed elsewhere', async () => {
    fakeBackend(({ method, path }) => {
      if (method === 'GET' && path === '/api/workflows/file')
        return { body: { path: 'W', workflow: { ...emptyWorkflow(), title: 'W' }, revision: 1 } };
      if (method === 'PUT' && path === '/api/workflows/file')
        return { status: 409, body: { error: '“W” has been changed somewhere else since it was opened here.' } };
      return undefined;
    });
    const file = TestBed.inject(WorkflowFile);
    await file.open('W');
    await settle();
    expect(document.querySelector('app-modal')).toBeNull();
    await addAt(0, 0, 'fil');
    await file.settled();
    await settle();
    const dialog = document.querySelector('app-modal');
    expect(dialog?.textContent).toContain('This workflow was changed somewhere else');
    expect([...(dialog?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim())).toEqual(['Load the page again']);
    // Escape does not close it
    dialog?.querySelector('dialog')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(document.querySelector('app-modal')).not.toBeNull();
    await file.close();
    await settle();
  });

  it('stops everything with a dialog that leads back to the workflows, when the workflow was moved or deleted elsewhere', async () => {
    fakeBackend(({ method, path }) => {
      if (method === 'GET' && path === '/api/workflows/file')
        return { body: { path: 'W', workflow: { ...emptyWorkflow(), title: 'W' }, revision: 1 } };
      if (method === 'PUT' && path === '/api/workflows/file')
        return { status: 404, body: { error: 'There is no workflow “W” (any more).' } };
      return undefined;
    });
    const file = TestBed.inject(WorkflowFile);
    await file.open('W');
    await settle();
    await addAt(0, 0, 'fil');
    await file.settled();
    await settle();
    const dialog = document.querySelector('app-modal');
    expect(dialog?.textContent).toContain('This workflow is no longer here');
    const buttons = [...(dialog?.querySelectorAll('button') ?? [])];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Back to the workflows']);
    buttons[0]?.click();
    await settle();
    expect(document.querySelector('app-modal')).toBeNull();
    expect(file.path()).toBeUndefined();
  });

  const key = async (name: string) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    await settle();
  };
  const press = async (target: EventTarget, modifiers: MouseEventInit = {}) => {
    target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, ...modifiers }));
    await settle();
    await pointer('pointerup', document);
  };
  const selected = () =>
    all('app-node.selected')
      .map((node) => node.dataset['node'])
      .sort();
  const placed = () => {
    const { layout } = store.workflow();
    return layout.rows.map((row) => layout.columns.map((column) => layout.cells[column]?.[row] ?? null));
  };

  it('selects steps and lines by clicking, with Shift and Ctrl/Cmd to add and take out, and deletes the selection', async () => {
    await addAt(0, 0, 'files');
    await addAt(0, 1, 'files');
    await addAt(1, 0, 'pick one');
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_3', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_files' }, { node: 'node_3', port: 'in_files' }));
    await settle();
    const header = (id: string) => one(`app-node[data-node="${id}"] header`);
    const line = (id: string) => one<SVGElement>(`.lines path[data-hit="${id}"]`);

    await press(header('node_1'));
    expect(selected()).toEqual(['node_1']);
    await press(header('node_2'));
    expect(selected()).toEqual(['node_2']);
    await press(header('node_3'), { shiftKey: true });
    expect(selected()).toEqual(['node_2', 'node_3']);
    await press(header('node_2'), { metaKey: true });
    expect(selected()).toEqual(['node_3']);
    // a click on one of several selected steps leaves that one
    await press(header('node_1'), { ctrlKey: true });
    await press(header('node_3'));
    expect(selected()).toEqual(['node_3']);

    // a line is selected the same way; one line alone shows a handle at each end
    await press(line('edge_1'));
    expect(selected()).toEqual([]);
    expect(all('.lines path.selected').map((path) => path.dataset['edge'])).toEqual(['edge_1']);
    await press(line('edge_2'), { shiftKey: true });
    expect(all('.lines path.selected').length).toBe(2);
    await press(header('node_2'), { shiftKey: true });

    // a click on the empty canvas selects nothing; Escape does the same
    await press(one('.scroller'));
    expect(selected()).toEqual([]);
    expect(all('.lines path.selected')).toEqual([]);

    await press(line('edge_1'));
    await press(header('node_2'), { shiftKey: true });
    await key('Delete');
    expect(Object.keys(store.workflow().graph.nodes)).toEqual(['node_1', 'node_3']);
    expect(store.workflow().graph.edges).toEqual({});
    expect(store.undoLabel()).toBe('Remove Files and 1 line');
    store.undo();
    await settle();
    // what was selected is selected again when it is back
    expect(selected()).toEqual(['node_2']);
    await key('Escape');
    expect(selected()).toEqual([]);
    await key('Backspace');
    expect(Object.keys(store.workflow().graph.nodes).length).toBe(3);
  });

  it('does not delete steps while a text box has the keys', async () => {
    await addAt(0, 0, 'jpeg');
    await press(one('app-node header'));
    const box = one<HTMLInputElement>('app-jpeg-step input');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    await settle();
    expect(titles()).toEqual(['JPEG']);
  });

  it('moves the selected steps by dragging one by its title bar, pushing aside what is in the way', async () => {
    await addAt(0, 0, 'files');
    await addAt(1, 0, 'jpeg');
    await addAt(0, 1, 'files');
    const header = (id: string) => one(`app-node[data-node="${id}"] header`);
    let under: Element | null = null;
    document.elementFromPoint = () => under;

    // into an empty cell
    await pointer('pointerdown', header('node_3'), { x: 10, y: 10 });
    expect(selected()).toEqual(['node_3']);
    under = one('.cell[data-cell="2:0"]');
    await pointer('pointermove', document, { x: 60, y: 10 });
    expect(one('app-node[data-node="node_3"]').classList).toContain('moving');
    expect(all('.grid > .drop').map((cell) => cell.dataset['drop'])).toEqual(['2:0']);
    await pointer('pointerup', document);
    expect(page.querySelector('.grid > .drop')).toBeNull();
    expect(placed()).toEqual([['node_1', 'node_2', 'node_3']]);
    expect(store.undoLabel()).toBe('Move Files');

    // two together, dragged by the second onto the cell of a step that stays: that one is pushed right
    await press(header('node_2'));
    await press(header('node_3'), { shiftKey: true });
    await pointer('pointerdown', header('node_3'), { x: 10, y: 10 });
    under = one('.cell[data-cell="1:0"]');
    await pointer('pointermove', document, { x: 60, y: 10 });
    expect(all('.grid > .drop').map((cell) => cell.dataset['drop'])).toEqual(['0:0', '1:0']);
    expect(all('.grid > .drop.push').map((cell) => cell.dataset['drop'])).toEqual(['0:0']);
    await pointer('pointerup', document);
    expect(placed()).toEqual([['node_2', 'node_3', 'node_1']]);
    expect(store.undoLabel()).toBe('Move 2 steps');
    expect(selected()).toEqual(['node_2', 'node_3']);

    // Escape ends a drag without moving anything
    await pointer('pointerdown', header('node_1'), { x: 10, y: 10 });
    under = one('.cell[data-cell="0:1"]');
    await pointer('pointermove', document, { x: 60, y: 10 });
    await key('Escape');
    await pointer('pointerup', document);
    expect(placed()).toEqual([['node_2', 'node_3', 'node_1']]);
  });

  it('refuses a line that would close a loop: the dragged line turns red and says why', async () => {
    for (const column of [0, 1, 2]) await addAt(column, 0, 'select by header');
    const out = (n: number) => ({ node: `node_${n}`, port: 'out_files' }) as const;
    const into = (n: number) => ({ node: `node_${n}`, port: 'in_files' }) as const;
    store.apply(connect(out(1), into(2)));
    store.apply(connect(out(2), into(3)));
    await settle();
    let under: Element | null = null;
    document.elementFromPoint = () => under;

    // from the end of the chain back to its start, dropped anywhere on that step
    await pointer('pointerdown', one('app-node[data-node="node_3"] .outputs .dot'), { x: 10, y: 10 });
    under = one('app-node[data-node="node_1"] header');
    await pointer('pointermove', document, { x: 90, y: 10 });
    const input = one('app-node[data-node="node_1"] .inputs li');
    expect(input.classList).toContain('blocked');
    expect(input.classList).not.toContain('eligible');
    expect(one('.link-error').textContent).toContain('“Select by header” already feeds “Select by header”, so this line would make a loop');
    await pointer('pointerup', document);
    expect(page.querySelector('.link-error')).toBeNull();
    expect(Object.keys(store.workflow().graph.edges)).toEqual(['edge_1', 'edge_2']);

    // over an output of another step: a line from an output cannot end there, and it says so
    await pointer('pointerdown', one('app-node[data-node="node_3"] .outputs .dot'), { x: 10, y: 10 });
    const output = one('app-node[data-node="node_1"] .outputs li');
    under = output;
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(output.classList).toContain('blocked');
    expect(output.classList).not.toContain('target');
    expect(one('.lines path.preview').classList).toContain('blocked');
    expect(one('.link-error').textContent).toContain('a line ends on an input, and this is an output');
    await pointer('pointerup', document);
    expect(Object.keys(store.workflow().graph.edges)).toEqual(['edge_1', 'edge_2']);
  });

  it('moves either end of the one selected line to another port by its handle, and not onto a loop', async () => {
    for (const column of [0, 1, 2]) await addAt(column, 0, 'select by header');
    await addAt(0, 1, 'select by header');
    const out = (n: number) => ({ node: `node_${n}`, port: 'out_files' }) as const;
    const into = (n: number) => ({ node: `node_${n}`, port: 'in_files' }) as const;
    store.apply(connect(out(1), into(2)));
    store.apply(connect(out(2), into(3)));
    await settle();
    let under: Element | null = null;
    document.elementFromPoint = () => under;
    const handle = (end: string) => page.querySelector<SVGElement>(`.lines .handle[data-end="${end}"]`);
    const port = (n: number, side: string) => one(`app-node[data-node="node_${n}"] .${side} li`);

    expect(handle('to')).toBeNull();
    await press(one<SVGElement>('.lines path[data-hit="edge_1"]'));
    // jsdom lays nothing out, so the ports are all measured at one spot; the handles are there all the same
    const to = handle('to');
    const from = handle('from');
    if (!to || !from) throw new Error('no handles on the selected line');

    // the input end of 1 -> 2, onto 3: allowed
    await pointer('pointerdown', to, { x: 10, y: 10 });
    under = port(3, 'inputs');
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(port(3, 'inputs').classList).toContain('target');
    expect(one('.lines path[data-edge="edge_1"]').classList).toContain('detached');
    await pointer('pointerup', document);
    expect(store.workflow().graph.edges['edge_1']).toEqual({ from: out(1), to: into(3) });
    expect(store.undoLabel()).toBe('Reconnect Select by header to Select by header');

    // its output end, onto 4: the outputs light up this time
    await pointer('pointerdown', one<SVGElement>('.lines .handle[data-end="from"]'), { x: 10, y: 10 });
    under = port(4, 'outputs');
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(port(4, 'outputs').classList).toContain('target');
    await pointer('pointerup', document);
    expect(store.workflow().graph.edges['edge_1']).toEqual({ from: out(4), to: into(3) });

    // and onto 3, which the line ends on: refused, with the reason
    await pointer('pointerdown', one<SVGElement>('.lines .handle[data-end="to"]'), { x: 10, y: 10 });
    under = port(2, 'inputs');
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(port(2, 'inputs').classList).toContain('target');
    await pointer('pointerup', document);
    expect(store.workflow().graph.edges['edge_1']).toEqual({ from: out(4), to: into(2) });
    // now 4 -> 2 -> 3: the output end of 2 -> 3 may not go to... 3 itself is skipped, and 4's line may not start at 3
    await press(one<SVGElement>('.lines path[data-hit="edge_1"]'));
    await pointer('pointerdown', one<SVGElement>('.lines .handle[data-end="from"]'), { x: 10, y: 10 });
    under = port(3, 'outputs');
    await pointer('pointermove', document, { x: 90, y: 10 });
    expect(port(3, 'outputs').classList).toContain('blocked');
    expect(one('.lines path.preview').classList).toContain('blocked');
    expect(one('.link-error').textContent).toContain('would make a loop');
    await pointer('pointerup', document);
    expect(store.workflow().graph.edges['edge_1']).toEqual({ from: out(4), to: into(2) });
  });

  it('opens a composite step to edit the steps inside, and leaves it by the breadcrumb', async () => {
    store.retitle('M31');
    await settle();
    await addAt(0, 0, 'auto stretch');
    expect(page.querySelector('.breadcrumb')).toBeNull();
    const open = () => one<HTMLButtonElement>('app-composite-step .open');
    expect(open().textContent).toContain('1 step inside');

    open().click();
    await settle();
    // (row by row: what the block shows is under the row the image goes along)
    expect(titles()).toEqual(['Input', 'Stretched', 'Output', 'Image to display']);
    expect(all('.breadcrumb button, .breadcrumb .current').map((crumb) => crumb.textContent?.trim())).toEqual(['M31', 'Auto stretch']);

    // a step added here goes inside the composite, which has Input and Output steps to offer; deeper still (under the
    // Input step, which is two rows tall as the standard workflow has it, and the Output just added)
    await addAt(0, 2, 'output');
    await addAt(0, 5, 'auto stretch');
    const inside = () => {
      const step = store.document().graph.nodes['node_1'];
      if (step?.tool !== 'tool_app_composite') throw new Error('not a composite');
      return step.params.graph.nodes;
    };
    expect(Object.keys(store.document().graph.nodes)).toEqual(['node_1']);
    expect(inside()['node_5']?.tool).toBe('tool_app_output');
    at(all<HTMLButtonElement>('app-composite-step .open'), 0).click();
    await settle();
    expect(all('.breadcrumb button, .breadcrumb .current').map((crumb) => crumb.textContent?.trim())).toEqual([
      'M31',
      'Auto stretch',
      'Auto stretch',
    ]);
    expect(titles().length).toBe(4);

    // out one layer, then all the way
    at(all<HTMLButtonElement>('.breadcrumb button'), 1).click();
    await settle();
    expect(titles().length).toBe(6);
    // removing the step a promoted setting stands for is an edit like any other, and can be undone
    const stretched = all('app-node').find((node) => node.querySelector('header')?.textContent?.includes('Stretched'));
    await press(stretched?.querySelector('header') ?? page);
    stretched?.querySelector<HTMLButtonElement>('.delete')?.click();
    await settle();
    expect(titles().length).toBe(5);
    at(all<HTMLButtonElement>('.breadcrumb button'), 0).click();
    await settle();
    expect(page.querySelector('.breadcrumb')).toBeNull();
    expect(titles()).toEqual(['Auto stretch']);
    expect(open().textContent).toContain('1 step inside');
    expect(all('app-composite-step app-field')).toEqual([]);
    expect(all('app-node .outputs li').length).toBe(2);
    store.undo();
    await settle();
    expect(all('app-composite-step app-field').length).toBe(3);

    // undoing the composite away while inside it shows what is around it
    open().click();
    await settle();
    expect(page.querySelector('.breadcrumb')).not.toBeNull();
    while (store.undoLabel() !== undefined) store.undo();
    await settle();
    expect(page.querySelector('.breadcrumb')).toBeNull();
    expect(titles()).toEqual([]);
  });

  it('shows a tool without a component of its own through the generic step', async () => {
    const tool = searchTools('').find(
      ({ step }) => typeof step === 'string' && step.startsWith('tool_siril_') && stepBodyFor(step) === GenericStep,
    );
    if (!tool) return; // (every step that is Siril commands has a body of its own)
    await addAt(0, 0, tool.name);
    expect(titles()).toEqual([tool.name]);
    const body = one('app-generic-step');
    // the settings that matter first (generic-step.spec.ts): a dozen at most, whatever the tool
    expect(body.querySelectorAll('app-field').length).toBeLessThanOrEqual(12);
    const more = body.querySelector<HTMLButtonElement>('.more');
    if (more) {
      more.click();
      await settle();
      // the rest is under headings that fold: opened, every setting is there
      for (const heading of body.querySelectorAll<HTMLButtonElement>('app-setting-groups .heading')) heading.click();
      await settle();
      const fields = Object.keys(node('node_1').params).length;
      expect(body.querySelectorAll('app-field').length).toBe(fields);
    }
  });
});
