import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { addStep as addStepOfSpan, connect, type NewStep } from '@fasterism/shared/workflow/edit';
import { emptyWorkflow } from '@fasterism/shared/workflow/workflow';
import { EditorPage } from './editor';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

describe('copy, cut and paste on the canvas', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let selection: Selection;
  /** What the clipboard holds: the events below read and write it as the browser's would. */
  let clipboard: string;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  /** A copy, cut or paste with the focus on `target`, as the browser reports it; says whether what it does by itself was prevented. */
  const fire = async (type: 'copy' | 'cut' | 'paste', target: EventTarget = document.body) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        getData: (kind: string) => (kind === 'text/plain' ? clipboard : ''),
        setData: (kind: string, text: string) => {
          if (kind === 'text/plain') clipboard = text;
        },
      },
    });
    target.dispatchEvent(event);
    await settle();
    return event.defaultPrevented;
  };
  const placed = () => {
    const { layout } = store.workflow();
    return layout.rows.map((row) => layout.columns.map((column) => layout.cells[column]?.[row] ?? null));
  };
  const lines = () => Object.values(store.workflow().graph.edges).map((edge) => `${edge.from.node}>${edge.to.node}`);

  beforeEach(async () => {
    clipboard = '';
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    selection = TestBed.inject(Selection);
    // Files → Select by header → Select by header in a row
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_select', { column: 1, row: 0 }));
    store.apply(addStep('tool_app_select', { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_files' }, { node: 'node_3', port: 'in_files' }));
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('copies the selected steps with the lines between them, and pastes them as one edit, selected', async () => {
    // nothing selected, or lines alone: nothing to copy
    expect(await fire('copy')).toBe(false);
    selection.set([], ['edge_1']);
    expect(await fire('copy')).toBe(false);
    expect(clipboard).toBe('');

    selection.set(['node_2', 'node_3'], []);
    expect(await fire('copy')).toBe(true);
    expect(clipboard).toContain('fasterism/steps');
    expect(store.undoLabel()).toBe('Connect Select by header to Select by header'); // copying is no edit

    expect(await fire('paste')).toBe(true);
    expect(placed()).toEqual([
      ['node_1', 'node_2', 'node_3'],
      ['node_4', 'node_5', null],
    ]);
    expect(lines()).toEqual(['node_1>node_2', 'node_2>node_3', 'node_4>node_5']);
    expect(store.undoLabel()).toBe('Paste 2 steps');
    expect([...selection.nodes()]).toEqual(['node_4', 'node_5']);
    expect([...selection.edges()]).toEqual(['edge_3']);
    expect(document.activeElement).toBe(page.querySelector('app-node[data-node="node_4"]'));

    // and again: the clipboard still holds them
    await fire('paste');
    expect(Object.keys(store.workflow().graph.nodes)).toHaveLength(7);
    store.undo();
    store.undo();
    expect(placed()).toEqual([['node_1', 'node_2', 'node_3']]);
  });

  it('pastes into another workflow', async () => {
    selection.set(['node_1', 'node_2'], []);
    await fire('copy');
    store.load(emptyWorkflow());
    await settle();
    expect(await fire('paste')).toBe(true);
    expect(placed()).toEqual([['node_1', 'node_2']]);
    expect(lines()).toEqual(['node_1>node_2']);
  });

  it('cuts: the steps go to the clipboard and off the canvas, as one edit', async () => {
    selection.set(['node_2'], []);
    expect(await fire('cut')).toBe(true);
    expect(placed()).toEqual([['node_1', null, 'node_3']]);
    expect(lines()).toEqual([]);
    expect(store.undoLabel()).toBe('Cut Select by header');
    await fire('paste');
    expect(Object.keys(store.workflow().graph.nodes)).toHaveLength(3);
  });

  it('leaves a box to type in, and any other text, to the browser', async () => {
    selection.set(['node_2'], []);
    const box = page.querySelector<HTMLElement>('app-node input[type=text]')!;
    expect(await fire('copy', box)).toBe(false);
    expect(await fire('cut', box)).toBe(false);
    expect(clipboard).toBe('');
    expect(Object.keys(store.workflow().graph.nodes)).toHaveLength(3);

    await fire('copy');
    expect(await fire('paste', box)).toBe(false);
    clipboard = 'just some text';
    expect(await fire('paste')).toBe(false);
    expect(Object.keys(store.workflow().graph.nodes)).toHaveLength(3);
  });

  it('copies from a version that is only looked at, and changes nothing there', async () => {
    selection.set(['node_1'], []);
    store.view(store.document());
    await settle();
    expect(await fire('cut')).toBe(false);
    expect(await fire('copy')).toBe(true);
    expect(await fire('paste')).toBe(false);
    store.view(undefined);
    await settle();
    expect(await fire('paste')).toBe(true);
    expect(Object.keys(store.workflow().graph.nodes)).toHaveLength(4);
  });
});
