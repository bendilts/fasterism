import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { addStep as addStepOfSpan, connect, moveSteps, renameStep, setParam, type NewStep } from '@fasterism/shared/workflow/edit';
import { Canvas } from './canvas';
import { EditorPage } from './editor';
import { GridCell, type Cell } from './grid-cell';
import { Lines } from './lines';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

/** What an edit costs: a change to one step's setting must not be a change to the canvas. */
describe('the canvas after an edit', () => {
  let fixture: ComponentFixture<EditorPage>;
  let page: HTMLElement;
  let store: WorkflowStore;
  let canvas: Canvas;

  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const cells = (): Cell[] =>
    fixture.debugElement.queryAll(By.directive(GridCell)).map((cell) => (cell.componentInstance as GridCell).cell());
  const drawn = () => (fixture.debugElement.query(By.directive(Lines)).componentInstance as Lines).lines();
  /** Everything drawn that is derived from the workflow, as the objects it is now. */
  const derived = () => ({
    layout: canvas.layout(),
    edges: canvas.edges(),
    routing: canvas.routing(),
    ports: canvas.ports(),
    names: canvas.names(),
    runs: canvas.runs(),
    cells: cells(),
    lines: drawn(),
    selected: TestBed.inject(Selection).nodes(),
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [EditorPage] }).compileComponents();
    store = TestBed.inject(WorkflowStore);
    canvas = TestBed.inject(Canvas);
    // Files → Pick one frame → JPEG
    store.apply(addStep('tool_app_files', { column: 0, row: 0 }));
    store.apply(addStep('tool_app_pick', { column: 1, row: 0 }));
    store.apply(addStep('tool_app_jpeg', { column: 2, row: 0 }));
    store.apply(connect({ node: 'node_1', port: 'out_files' }, { node: 'node_2', port: 'in_files' }));
    store.apply(connect({ node: 'node_2', port: 'out_image' }, { node: 'node_3', port: 'in_image' }));
    TestBed.inject(Selection).set(['node_1'], []);
    fixture = TestBed.createComponent(EditorPage);
    page = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('routes no line, makes no cell anew and measures no port for a change to a setting', async () => {
    const before = derived();
    expect(before.lines).toHaveLength(2);
    expect(before.cells.filter((cell) => cell.node !== undefined)).toHaveLength(3);
    // every measurement of the page is counted: where the ports are is measured from their dots
    const measured: Element[] = [];
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      measured.push(this);
      return new DOMRect(0, 0, 0, 0);
    });
    try {
      store.apply(setParam('node_3', 'quality', 50));
      await settle();
    } finally {
      rects.mockRestore();
    }
    // the change is on the page
    expect(page.querySelector<HTMLInputElement>('app-jpeg-step input[type=number]')?.value).toBe('50');
    expect(store.workflow().layout).toBe(before.layout);

    const after = derived();
    // `route` gives a new object whenever it runs: the same one means it did not
    expect(after.routing).toBe(before.routing);
    expect(after.ports).toBe(before.ports);
    expect(after.names).toBe(before.names);
    expect(after.selected).toBe(before.selected);
    expect(after.lines).toBe(before.lines);
    expect(after.cells).toHaveLength(before.cells.length);
    after.cells.forEach((cell, index) => expect(cell).toBe(before.cells[index]));
    expect(measured.filter((element) => element.matches('.dot, .cell, .grid'))).toEqual([]);
    // what the steps show of their runs is the same object for each step that shows the same
    for (const id of ['node_1', 'node_2', 'node_3'] as const) expect(after.runs.get(id)).toBe(before.runs.get(id));
  });

  it('keeps for every step but the one that changed the very object it is drawn from', async () => {
    const before = { ...canvas.nodes() };
    store.apply(setParam('node_3', 'quality', 50));
    store.apply(renameStep('node_2', 'Best frame'));
    const after = canvas.nodes();
    expect(after['node_1']).toBe(before['node_1']);
    expect(after['node_2']).not.toBe(before['node_2']);
    expect(after['node_3']).not.toBe(before['node_3']);
    // a name is one entry of the names: the map is another, the lines' routes are not
    expect(canvas.names().get('node_2')).toBe('Best frame');
    await settle();
    expect(page.querySelector('app-node[data-node="node_2"] .title')?.textContent?.trim()).toBe('Best frame');
  });

  it('does again what a change is a change to: the routes for a line, the cells that changed for a move', async () => {
    const before = derived();
    store.undo(); // the line into the JPEG step goes
    await settle();
    const fewer = derived();
    expect(fewer.routing).not.toBe(before.routing);
    expect(fewer.lines).toHaveLength(1);
    expect(fewer.layout).toBe(before.layout);

    store.apply(moveSteps(['node_3'], 'node_3', { kind: 'cell', column: 2, row: 1 }));
    await settle();
    const moved = derived();
    const at = (list: Cell[], key: string) => list.find((cell) => cell.key === key);
    expect(at(moved.cells, '2:1')?.node).toBe('node_3');
    expect(at(moved.cells, '2:0')?.node).toBeUndefined();
    // a cell that is as it was is the object it was; the one that lost its neighbour (and the + between them) is not
    expect(at(moved.cells, '0:0')).toBe(at(fewer.cells, '0:0'));
    expect(at(moved.cells, '1:0')).not.toBe(at(fewer.cells, '1:0'));
    expect(at(moved.cells, '1:0')?.crowdedRight).toBe(false);
  });
});
