import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  InjectionToken,
  Injector,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { UserFilter } from '@fasterism/shared/filters';
import { isSettings, newStepUnder, type Settings } from '@fasterism/shared/settings';
import { isOutputConnected } from '@fasterism/shared/workflow/connect';
import {
  addStep,
  addStepConnected,
  connect,
  EditError,
  insertStepInNewRow,
  insertStepInRow,
  landing,
  type NewStep,
  type WorkflowEdit,
} from '@fasterism/shared/workflow/edit';
import type { OutputRef } from '@fasterism/shared/workflow/graph';
import { isFrameId, isNodeId, type FrameId, type NodeId } from '@fasterism/shared/workflow/ids';
import { cellKey, frameAt, occupants, spanOf } from '@fasterism/shared/workflow/layout';
import type { ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';
import { apiGet } from '../api';
import { SavedComposites } from '../composites/saved-composites';
import { HistoryBanner } from '../files/history-banner';
import { StarnetBanner } from './starnet-banner';
import { WorkflowFile } from '../files/workflow-file';
import { Breadcrumb } from './breadcrumb';
import { Canvas } from './canvas';
import { CanvasClipboard } from './canvas-clipboard';
import { CanvasKeys, editsText } from './canvas-keys';
import { CanvasLines, cellPadding } from './canvas-lines';
import { CanvasMemory } from './canvas-memory';
import { CanvasMotion } from './canvas-motion';
import { CanvasPointer } from './canvas-pointer';
import { CANVAS_MARGIN, type CanvasPosition, CanvasView, CELL_HEIGHT, CELL_WIDTH } from './canvas-view';
import { ConnectPicker, type ConnectChoice } from './connect-picker';
import { ClaudePanel } from '../claude/claude-panel';
import { EditorToolbar } from './editor-toolbar';
import { Frames } from './frames';
import { GoToStep } from './go-to-step';
import { gapKey, GridCell, type Cell, type GapAdd, type PickPlace } from './grid-cell';
import { Lines } from './lines';
import { LinkOverlay } from './link-overlay';
import { Linking, type LinkTarget } from './linking';
import { NodeFrame } from './node-frame';
import { Selection } from './selection';
import { reusing } from './stable';
import { StarterWizard } from '../starter/starter-wizard';
import { ToolPicker } from './tool-picker';
import { WorkflowConflict } from './workflow-conflict';
import { UserFilters } from './user-filters';
import { WorkflowStore } from './workflow-store';

/**
 * How many rows a step that the editor adds is to span, where something knows better than what a step of its
 * kind is expected to need (`expectedSpan`, shared/src/workflow/span.ts): undefined leaves it at that.
 */
export const NEW_STEP_SPAN = new InjectionToken<(step: NewStep) => number | undefined>('NEW_STEP_SPAN');

/** Where a popup of the canvas appears, in viewport pixels, and what it gives the focus back to when it closes. */
interface Popup {
  readonly anchor: { left: number; top: number };
  /** What opened it: a + of a cell, or the dot of an output. */
  readonly opener: HTMLElement;
}

/** Where a step is being added: the click target (by a key of its own), and the edit that adds there. */
interface Picking extends Popup {
  readonly key: string;
  readonly edit: (step: NewStep) => WorkflowEdit;
  /** The output the new step is to be connected to, if it is being added from one. */
  readonly from?: OutputRef;
}

/** A line is being drawn from the keyboard: from which output, and the inputs it may end on. */
interface Connecting extends Popup {
  readonly label: string;
  readonly targets: ReadonlyMap<string, LinkTarget>;
  readonly choices: readonly ConnectChoice[];
}

/** How far below the top of the window a step that is shown (`showStep`) and is too tall to be in the middle of it has its top, in pixels. */
const SHOW_MARGIN = 16;

const sameCell = (a: Cell, b: Cell): boolean =>
  a.node === b.node &&
  a.span === b.span &&
  a.crowdedRight === b.crowdedRight &&
  a.crowdedBelow === b.crowdedBelow &&
  a.padding === b.padding &&
  JSON.stringify([a.right, a.below]) === JSON.stringify([b.right, b.below]);

const NO_ADDS: readonly GapAdd[] = [];
const BETWEEN_RIGHT: readonly GapAdd[] = [
  { side: 'mid', inside: undefined, title: 'Add a step here, moving the rest of this row to the right' },
];
const BETWEEN_BELOW: readonly GapAdd[] = [{ side: 'mid', inside: undefined, title: 'Add a step here, in a new row' }];

/**
 * The +s in the gap between a step's cell and the next one (to its right, or below it), given the frame each of
 * the two cells is in and whether there is a step in the next one. On the same side of every edge: the one +
 * between two steps, as ever. Across a frame's edge: one on the step's side (in its frame, which grows; or
 * outside the frame that starts there, which makes way), and, where a step is on the other side too, one there.
 */
function gapAdds(
  where: 'right' | 'below',
  here: FrameId | undefined,
  next: FrameId | undefined,
  crowded: boolean,
  name: (frame: FrameId) => string,
): readonly GapAdd[] {
  if (here === next) return crowded ? (where === 'right' ? BETWEEN_RIGHT : BETWEEN_BELOW) : NO_ADDS;
  const how = where === 'right' ? 'here' : 'in a new row';
  const near: GapAdd =
    here !== undefined
      ? { side: 'near', inside: here, title: `Add a step ${how}, in the frame ${name(here)}, which grows` }
      : { side: 'near', inside: null, title: `Add a step ${how}, outside the frame ${next === undefined ? '' : name(next)}` };
  if (!crowded) return [near];
  const far: GapAdd =
    next !== undefined
      ? { side: 'far', inside: where === 'right' ? undefined : next, title: `Add a step ${how}, in the frame ${name(next)}` }
      : { side: 'far', inside: undefined, title: `Add a step ${how}, outside the frame ${here === undefined ? '' : name(here)}` };
  return [near, far];
}

/** Cells of the grid that are marked while something is dragged: where steps would land, or how far a step would reach. */
interface DropMark {
  readonly key: string;
  readonly column: number;
  readonly row: number;
  readonly span: number;
  /** A step that stays is there, and would be pushed aside. */
  readonly push: boolean;
}

/**
 * The main window: the workflow as a grid. The grid is the workflow's layout (its columns and rows), and it
 * goes on beyond the last column and row for as far as the window reaches, and always at least one further:
 * a cell out there is no different from an empty one inside. A cell holds one step or none, and every empty cell offers to add one.
 *
 * What is done on the canvas is done by five helpers of its own, each about one thing: how the canvas is looked
 * at (`CanvasView`: the zoom, the size of the window), where its lines are drawn (`CanvasLines`), what the
 * pointer does on it (`CanvasPointer`), what the keyboard does (`CanvasKeys`) and what copying and pasting do
 * (`CanvasClipboard`). What is left here is the grid
 * itself, and adding to it: the cells, the tool search, and the list of ports to connect to from the keyboard.
 */
@Component({
  selector: 'app-editor',
  imports: [
    Breadcrumb,
    ConnectPicker,
    EditorToolbar,
    Frames,
    GridCell,
    HistoryBanner,
    StarnetBanner,
    Lines,
    LinkOverlay,
    NodeFrame,
    RouterLink,
    StarterWizard,
    ToolPicker,
    WorkflowConflict,
  ],
  providers: [CanvasView, CanvasMemory, CanvasMotion, CanvasLines, CanvasPointer, CanvasKeys, CanvasClipboard],
  styleUrl: './editor.scss',
  templateUrl: './editor.html',
  host: {
    '(document:keydown)': 'keys.key($event, picking() !== undefined || connecting() !== undefined)',
    '(document:copy)': 'onCopy($event)',
    '(document:cut)': 'onCut($event)',
    '(document:paste)': 'onPaste($event)',
    '(document:pointermove)': 'onPointerMove($event)',
    '(document:pointerup)': 'pointer.up($event)',
    '(document:pointercancel)': 'pointer.cancelled($event)',
    '[class.linking]': 'linking.drag()?.dragging',
    '[class.locked]': 'store.locked()',
    '[class.moving]': 'pointer.moving() !== undefined',
  },
})
export class EditorPage {
  protected readonly store = inject(WorkflowStore);
  private readonly userFilters = inject(UserFilters);
  protected readonly linking = inject(Linking);
  protected readonly selection = inject(Selection);
  protected readonly file = inject(WorkflowFile);
  private readonly canvas = inject(Canvas);
  protected readonly view = inject(CanvasView);
  private readonly memory = inject(CanvasMemory);
  protected readonly lines = inject(CanvasLines);
  protected readonly pointer = inject(CanvasPointer);
  protected readonly keys = inject(CanvasKeys);
  private readonly clipboard = inject(CanvasClipboard);
  /** (made with the editor: nothing asks for it that would make it otherwise but the lines, and it is what moves the steps) */
  protected readonly motion = inject(CanvasMotion);
  private readonly injector = inject(Injector);
  private readonly goToStep = inject(GoToStep);
  private readonly spanOfNew = inject(NEW_STEP_SPAN, { optional: true }) ?? (() => undefined);

  /**
   * The library path of the workflow to edit: the page's `path` query parameter, which the router puts here.
   * Whenever it names another workflow than the one in the store, that one is read from the server.
   */
  readonly path = input<string>();
  protected readonly cellWidth = CELL_WIDTH;
  protected readonly cellHeight = CELL_HEIGHT;

  /** The app's settings, once they have arrived: what a new step is made under (newStepUnder). Without them a step has its tool's defaults. */
  private settings: Settings | undefined;

  /** The user's filters, once the settings have arrived: what "Start from your frames" needs to plan with. */
  protected readonly starterFilters = signal<readonly UserFilter[] | undefined>(undefined);
  /**
   * Whether the canvas is the empty top of a workflow that can be changed: where "Start from your frames"
   * (docs/starting.md) is offered.
   */
  protected readonly blank = computed(
    () =>
      !this.file.loading() &&
      this.file.loadError() === undefined &&
      !this.store.readOnly() &&
      this.store.path().length === 0 &&
      Object.keys(this.store.document().graph.nodes).length === 0,
  );
  /** "Start from your frames" is open. */
  protected readonly starting = signal(false);
  /** The workflow "Start from your frames" opened by itself for: once for each workflow opened empty. */
  #offeredFor: string | undefined;

  /** The tool search is open: where, and what picking a tool does. */
  protected readonly picking = signal<Picking | undefined>(undefined);
  protected readonly pickingKey = computed(() => this.picking()?.key);
  /** The list of the inputs a line may end on is open (see `activate`). */
  protected readonly connecting = signal<Connecting | undefined>(undefined);

  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');
  private readonly grid = viewChild.required<ElementRef<HTMLElement>>('grid');
  private readonly sizer = viewChild.required<ElementRef<HTMLElement>>('sizer');
  /** Where on screen the pointer was last seen: a paste goes to the cell under it. */
  private pointerAt: { readonly x: number; readonly y: number } | undefined;

  /**
   * Where a drop of the dragged steps would put them: the cells they land in (each as many rows as its step
   * spans), or the row above which they get new rows. And for a step whose lower edge is being dragged, the
   * rows it would span.
   */
  protected readonly drop = computed((): { readonly marks: readonly DropMark[]; readonly row: number | undefined } => {
    const layout = this.canvas.layout();
    const resizing = this.pointer.resizing();
    const resized = resizing && this.canvas.places().get(resizing.id);
    if (resizing && resized) {
      return { marks: [{ key: resizing.id, column: resized.column, row: resized.row, span: resizing.span, push: false }], row: undefined };
    }
    const framing = this.pointer.framing();
    const held = framing?.moves ? this.canvas.frames().get(framing.id) : undefined;
    if (framing && held) {
      // the selected steps that go with the dragged frame and are in none that does: as far as it goes
      const [right, down] = [framing.box.left - held.left, framing.box.top - held.top];
      const carried = new Set([framing.id, ...framing.others.map(([id]) => id)]);
      const frames = this.canvas.frames();
      const marks: DropMark[] = [];
      for (const id of framing.steps) {
        const place = this.canvas.places().get(id);
        const frame = place && frameAt(frames, place.column, place.row);
        if (!place || (frame !== undefined && carried.has(frame))) continue;
        marks.push({ key: id, column: place.column + right, row: place.row + down, span: place.span, push: false });
      }
      return { marks, row: undefined };
    }
    const moving = this.pointer.moving();
    if (!moving?.target) return { marks: [], row: undefined };
    if (moving.target.kind === 'rows') return { marks: [], row: moving.target.row };
    const taken = occupants(layout);
    const marks: DropMark[] = [];
    for (const [id, { column, row }] of landing(layout, moving.ids, moving.anchor, moving.target, moving.frames)) {
      const span = spanOf(layout, id);
      const push = Array.from({ length: span }, (_, covered) => taken.get(cellKey(column, row + covered))).some(
        (occupant) => occupant !== undefined && !moving.ids.has(occupant),
      );
      marks.push({ key: id, column, row, span, push });
    }
    return { marks, row: undefined };
  });

  /** The heights of the grid's rows, as CSS (CanvasLines.rowHeights). */
  protected readonly rowTemplate = computed(() =>
    this.lines
      .rowHeights()
      .map((height) => `${height}px`)
      .join(' '),
  );

  /**
   * The cells of the grid: the layout's, and as many empty ones beyond it as the window reaches (and always one
   * column and row more than the layout has). They follow from where the steps are, where the lines run (the
   * padding) and how far the window reaches, not from the steps' settings; and a cell that comes out as it was
   * is the object it was, so that only the cells that changed are drawn again.
   */
  protected readonly cells = reusing<readonly Cell[]>((previous) => {
    const layout = this.canvas.layout();
    const routing = this.canvas.routing();
    const reach = this.view.reach();
    // (where the document is only looked at for good there is the workflow and no more: CanvasView.bare)
    const bare = this.store.locked();
    const columns = bare ? Math.max(1, layout.columns.length) : Math.max(layout.columns.length + 1, reach.columns);
    const rows = bare ? Math.max(1, layout.rows.length) : Math.max(layout.rows.length + 1, reach.rows);
    const places = this.canvas.places();
    const frames = this.canvas.frames();
    const edges = this.lines.frameEdges();
    const frameName = (frame: FrameId): string => `“${frames.get(frame)?.title || 'Frame'}”`;
    /** What is in a cell: the step whose own cell it is, or that covers it. */
    const taken = occupants(layout);
    const before = new Map(previous?.map((cell) => [cell.key, cell]));
    const cells: Cell[] = [];
    let same = previous !== undefined;
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const node = taken.get(cellKey(column, row));
        const place = node === undefined ? undefined : places.get(node);
        // (a cell that a step from above covers is part of that step's cell)
        if (place && place.row !== row) continue;
        const span = place?.span ?? 1;
        const crowdedRight = node !== undefined && taken.has(cellKey(column + 1, row));
        const crowdedBelow = node !== undefined && taken.has(cellKey(column, row + span));
        const here = frames.size > 0 ? frameAt(frames, column, row) : undefined;
        const cell: Cell = {
          key: `${column}:${row}`,
          column,
          row,
          span,
          node,
          crowdedRight,
          crowdedBelow,
          right: node === undefined ? NO_ADDS : gapAdds('right', here, frameAt(frames, column + 1, row), crowdedRight, frameName),
          below: node === undefined ? NO_ADDS : gapAdds('below', here, frameAt(frames, column, row + span), crowdedBelow, frameName),
          padding: node === undefined ? null : cellPadding(routing, column, row, span, edges),
        };
        const old = before.get(cell.key);
        const kept = old && sameCell(old, cell) ? old : cell;
        // (also the order counts: the cells are drawn in it)
        if (kept !== previous?.[cells.length]) same = false;
        cells.push(kept);
      }
    }
    return previous && same && previous.length === cells.length ? previous : cells;
  });

  constructor() {
    // Where the document is only looked at for good (the viewer of a shared workflow) the canvas is the workflow
    // alone, and each level of it is first shown with its whole height in the window: nothing scrolls up and
    // down until whoever looks zooms in (CanvasView.fitHeight, which follows what it measures).
    effect(() => {
      const locked = this.store.locked();
      this.view.bare.set(locked);
      this.view.still.set(this.store.single());
      if (locked && !this.file.loading()) this.view.fitHeight(`${this.file.path() ?? ''}:${this.store.level()}`);
    });
    // (they change only on the settings page, which is another page than this one)
    apiGet(isSettings, '/api/settings').then(
      (settings) => {
        this.settings = settings;
        this.userFilters.set(settings.filters);
        this.starterFilters.set(settings.filters);
      },
      () => undefined,
    );
    // a workflow that opens empty is offered "Start from your frames" at once, once (docs/starting.md)
    effect(() => {
      const path = this.path();
      if (!this.blank() || this.starterFilters() === undefined || path === undefined || this.#offeredFor === path) return;
      this.#offeredFor = path;
      untracked(() => this.starting.set(true));
    });
    effect(() => {
      const furthest = this.view.minZoom();
      if (furthest >= 1 || performance.now() > this.#fitUntil) return;
      this.#fitUntil = 0;
      untracked(() => this.view.glideTo(furthest));
    });
    const destroyRef = inject(DestroyRef);
    const scroller = () => this.scroller().nativeElement;
    const grid = () => this.grid().nativeElement;
    this.view.attach({ scroller, grid, sizer: () => this.sizer().nativeElement });
    this.pointer.attach({
      toGrid: () => this.view.toGrid(),
      // optional call: not every DOM has it (jsdom)
      elementAt: (point) => document.elementFromPoint?.(point.x, point.y) ?? null,
      steps: () =>
        [...grid().querySelectorAll<HTMLElement>('app-node[data-node]')].flatMap((element) => {
          const id = element.dataset['node'];
          return isNodeId(id) ? [[id, element.getBoundingClientRect()] as const] : [];
        }),
      frames: () =>
        [...grid().querySelectorAll<HTMLElement>('[data-frame-shade]')].flatMap((element) => {
          const id = element.dataset['frameShade'];
          return isFrameId(id) ? [[id, element.getBoundingClientRect()] as const] : [];
        }),
      lines: () => this.lines.points(),
      rowBoundary: (y) => this.lines.rowBoundary(y),
      rowAt: (y) => this.lines.rowAt(y),
      viewport: () => {
        // (without the scrollbars: the pointer on one of them is past the edge)
        const element = scroller();
        const bounds = element.getBoundingClientRect();
        const left = bounds.left + element.clientLeft;
        const top = bounds.top + element.clientTop;
        return { left, top, right: left + element.clientWidth, bottom: top + element.clientHeight };
      },
      scrollBy: (x, y) => {
        const element = scroller();
        const { scrollLeft, scrollTop } = element;
        element.scrollLeft += x;
        element.scrollTop += y;
        return element.scrollLeft !== scrollLeft || element.scrollTop !== scrollTop;
      },
      offer: (from, handle) => this.pickFrom(from, handle),
    });
    this.keys.attach({ scroller, focusStep: (id) => this.focusStep(id) });
    this.clipboard.attach({ pointerCell: () => this.pointerCell(), focusStep: (id) => this.focusStep(id) });
    // so that the tool search has the saved composites when it first opens, and need not put them in under the pointer
    void inject(SavedComposites).refresh();

    // Another part of the document is on the canvas (a composite step was opened or left, see the store's
    // `level`): whatever the pointer was doing there ends. A composite just opened is shown from its top left
    // corner; a part gone back out to is shown as it was looked at when it was left, if it was in this editor.
    let shown = this.store.level();
    /** How each part of the workflow was looked at when it was left for another, by its `level`. */
    const left = new Map<string, CanvasPosition>();
    let destroyed = false;
    destroyRef.onDestroy(() => (destroyed = true));
    /** Whether this editor has had a workflow on its canvas yet. */
    let opened = false;
    const open = async (path: string) => {
      const before = this.file.path();
      await this.file.open(path);
      if (destroyed || this.file.path() !== path) return;
      // A workflow is on the canvas that was not there before (in this editor, or at all), and not just under
      // another name: it is looked at where it last was (after a reload of the page, for one). That may be
      // inside a composite, which is then no change of level to show from the corner.
      if (!opened || before !== path) {
        left.clear(); // (of another workflow)
        if (this.memory.restore()) shown = this.store.level();
      }
      opened = true;
      const wanted = this.goToStep.take(path);
      if (wanted) this.showStep(wanted.id);
    };
    effect(() => {
      const path = this.path();
      if (path !== undefined) untracked(() => void open(path));
    });
    // a step asked to be shown in the workflow that is open already (one of another is shown once it is open, above;
    // it only changes when a step is asked for, so never between a workflow arriving and `open` looking at it)
    effect(() => {
      if (!this.goToStep.wanted()) return;
      untracked(() => {
        const wanted = this.file.loading() ? undefined : this.goToStep.take(this.file.path());
        if (wanted) this.showStep(wanted.id);
      });
    });
    // the Claude panel coming and going at the left moves the page, not what is looked at on the canvas
    destroyRef.onDestroy(inject(ClaudePanel).keepSteady((by) => this.view.shift(by)));
    // leaving the editor leaves the past: the document itself is what is there on coming back
    destroyRef.onDestroy(() => this.file.closeHistory());
    effect(() => {
      const level = this.store.level();
      if (level === shown) return;
      const from = shown;
      shown = level;
      untracked(() => {
        // (the canvas still has the part that was left on it: it is drawn anew only after this)
        const position = this.view.position();
        if (position) left.set(from, position);
        this.pointer.cancel(false);
        this.picking.set(undefined);
        this.connecting.set(undefined);
        const entered = level.startsWith(from === '' ? '' : `${from}/`) && level.length > from.length;
        const before = entered ? undefined : left.get(level);
        if (before) this.view.show(before);
        else this.view.home();
      });
    });
    afterNextRender(() => {
      // A pen that drags on the empty canvas draws the selection rectangle. Where the browser would scroll
      // with it instead, as it does with a finger, only this stops it: a listener that is not passive (which
      // is why it is not in the template), on the move, so that a tap is still a click.
      const element = scroller();
      const onTouchMove = (event: TouchEvent) => {
        if (this.pointer.keepsFromScrolling() && event.cancelable) event.preventDefault();
      };
      element.addEventListener('touchmove', onTouchMove, { passive: false });
      destroyRef.onDestroy(() => element.removeEventListener('touchmove', onTouchMove));
    });
  }

  /**
   * Shows a step by its place in the document (GenerationStep.id: the composites it is inside of, then itself):
   * inside those composites, selected, at actual size, in the middle of the window, or, where it is taller than
   * the window less a margin of SHOW_MARGIN above and below, with its top that far below the window's
   * (docs/generating.md, "Going to a step"). A step that is not there (any more) changes nothing.
   */
  private showStep(place: string): void {
    const ids = place.split('/');
    const id = ids.pop();
    const before = this.store.path().map((level) => level.id);
    this.store.leaveTo(0);
    for (const composite of ids) if (isNodeId(composite)) this.store.enter(composite);
    if (this.store.path().length !== ids.length || !isNodeId(id) || !Object.hasOwn(this.store.workflow().graph.nodes, id)) {
      this.store.leaveTo(0);
      for (const composite of before) this.store.enter(composite);
      return;
    }
    this.selection.set([id], []);
    // once the part of the document it is in is on the canvas, where it can be measured
    afterNextRender(
      () => {
        const step = this.grid().nativeElement.querySelector<HTMLElement>(`app-node[data-node="${id}"]`);
        const scroller = this.scroller().nativeElement;
        if (!step) return;
        const zoom = this.view.zoom();
        const grid = this.grid().nativeElement.getBoundingClientRect();
        const bounds = step.getBoundingClientRect();
        // its place and size at actual size, in the grid's own pixels
        const x = (bounds.left - grid.left) / zoom;
        const y = (bounds.top - grid.top) / zoom;
        const width = bounds.width / zoom;
        const height = bounds.height / zoom;
        const free = scroller.clientHeight - height;
        // (the grid starts CANVAS_MARGIN in from the corner of what is scrolled, at any zoom)
        this.view.show({
          zoom: 1,
          left: CANVAS_MARGIN + x - (scroller.clientWidth - width) / 2,
          top: CANVAS_MARGIN + y - (free >= 2 * SHOW_MARGIN ? free / 2 : SHOW_MARGIN),
        });
        step.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  /** Puts the keyboard focus on a step of the canvas. */
  private focusStep(id: NodeId): void {
    this.grid().nativeElement.querySelector<HTMLElement>(`app-node[data-node="${id}"]`)?.focus();
  }

  protected onPointerMove(event: PointerEvent): void {
    this.pointerAt = { x: event.clientX, y: event.clientY };
    this.pointer.move(event);
  }

  /** The cell of the grid the pointer is over, if it is over one: not while it is on the toolbar, a popup or outside the window's canvas. */
  private pointerCell(): { column: number; row: number } | undefined {
    const point = this.pointerAt;
    // optional call: not every DOM has it (jsdom)
    const cell = point && document.elementFromPoint?.(point.x, point.y)?.closest<HTMLElement>('.cell');
    if (!cell || !this.grid().nativeElement.contains(cell)) return undefined;
    const [column, row] = (cell.dataset['cell'] ?? '').split(':').map(Number);
    if (column === undefined || row === undefined || !Number.isInteger(column) || !Number.isInteger(row)) return undefined;
    return { column, row };
  }

  /**
   * Opens the tool search on one of a cell's click targets: the empty cell itself ('in'), or the boundary
   * between it and the occupied cell to its right or below it, where adding first makes room: in that row
   * only, or with a whole new row.
   */
  /**
   * Puts what "Start from your frames" built on the canvas, as one edit (undone like any other), under the
   * workflow's own title. Only onto an empty canvas: one that gained steps meanwhile (in another window) is left.
   */
  protected startFrom(built: ReadonlyWorkflow): void {
    this.starting.set(false);
    this.store.apply((current) => {
      if (Object.keys(current.graph.nodes).length > 0) throw new EditError('the canvas is not empty any more');
      return { workflow: { ...built, title: current.title }, label: 'Start from your frames' };
    });
    this.selection.clear();
    this.view.home();
    // the whole of what was built, to see its shape: as far out as the canvas goes, once it has been measured
    // (which is after it is drawn), and only for a moment after building
    this.#fitUntil = performance.now() + 2000;
  }
  /** Until when the canvas is to be zoomed out to all of it once it has been measured: just after "Start from your frames" built. */
  #fitUntil = 0;

  protected pick(cell: Cell, where: PickPlace, target: HTMLElement, gap?: GapAdd): void {
    const { left, top } = target.getBoundingClientRect();
    const at = { column: cell.column, row: cell.row };
    // (at a frame's edge, the + says which side of it the step is to be on)
    const inside = gap?.inside;
    const edit =
      where === 'in'
        ? (step: NewStep) => addStep(step, at, this.spanOfNew(step))
        : where === 'right'
          ? (step: NewStep) => insertStepInRow(step, { ...at, column: at.column + 1 }, this.spanOfNew(step), inside)
          : (step: NewStep) => insertStepInNewRow(step, { ...at, row: at.row + cell.span }, this.spanOfNew(step), inside);
    const key = where === 'in' || !gap ? where : gapKey(where, gap);
    this.picking.set({ key: `${cell.key}:${key}`, anchor: { left: left + 12, top: top + 12 }, opener: target, edit });
  }

  /**
   * Opens the tool search for a step after `from`'s: the same place, and the same making of room, as the + to
   * the right of that step, and the new step's first input that can take the line is connected to `from`.
   */
  private pickFrom(from: OutputRef, handle: HTMLElement): void {
    const cell = this.cells().find((candidate) => candidate.node === from.node);
    if (!cell) return;
    const at = { column: cell.column + 1, row: cell.row };
    const { left, top } = handle.getBoundingClientRect();
    this.picking.set({
      key: cell.crowdedRight ? `${cell.key}:right` : `${at.column}:${at.row}:in`,
      anchor: { left: left + 12, top: top + 12 },
      opener: handle,
      from,
      edit: (step) =>
        addStepConnected(
          from,
          cell.crowdedRight ? insertStepInRow(step, at, this.spanOfNew(step)) : addStep(step, at, this.spanOfNew(step)),
        ),
    });
  }

  /**
   * A tool was picked: the step is added. The focus goes back to what opened the search, or, where that is
   * gone (the + of a cell that is now taken), to the new step.
   */
  protected add(picking: Picking, step: NewStep): void {
    const before = this.canvas.nodes();
    this.picking.set(undefined);
    // (as the app's settings make a new step: shared/src/settings.ts, newStepUnder)
    const settings = this.settings;
    const edit = picking.edit(settings ? newStepUnder(settings, step) : step);
    // (a step added from an output is connected to it: addStepConnected)
    if (picking.from) this.store.applyLine(edit);
    else this.store.apply(edit);
    const added = Object.keys(this.canvas.nodes()).find((id) => !Object.hasOwn(before, id));
    afterNextRender(
      () => {
        if (picking.opener.isConnected) picking.opener.focus();
        else if (isNodeId(added)) this.focusStep(added);
      },
      { injector: this.injector },
    );
  }

  /** A popup of the canvas was closed without anything being picked: the focus goes back to what opened it. */
  protected close(popup: Popup): void {
    this.picking.set(undefined);
    this.connecting.set(undefined);
    if (popup.opener.isConnected) popup.opener.focus();
  }

  /**
   * An output's dot was used from the keyboard (Enter or Space on it): what a click and a drag do with the
   * pointer. One with no line yet opens the tool search for the step after it, as a click does, and the search
   * also offers to connect it to a step that is there; one that has a line opens that list at once (`connectFrom`).
   */
  protected activate(from: OutputRef, handle: HTMLElement): void {
    if (this.store.readOnly()) return;
    if (isOutputConnected(this.store.workflow().graph, from)) this.connectFrom(from, handle);
    else this.pickFrom(from, handle);
  }

  /** Opens the list of the inputs a line from `from` may end on (the ones that light up when a line is dragged from it). */
  protected connectFrom(from: OutputRef, opener: HTMLElement): void {
    const targets = this.linking.targets({ side: 'output', ref: from });
    const choices = [...targets]
      .filter(([, target]) => !target.issue)
      .map(([key, target]) => ({
        key,
        name: this.canvas.portName(target.to),
        ...(target.warning === undefined ? {} : { warning: target.warning }),
      }));
    const { left, top } = opener.getBoundingClientRect();
    this.picking.set(undefined);
    this.connecting.set({
      anchor: { left: left + 12, top: top + 12 },
      opener,
      label: `Connect ${this.canvas.portName(from)} to`,
      targets,
      choices,
    });
  }

  /** An input was picked from the list: the line is drawn, as the edit `connect`. */
  protected connectTo(connecting: Connecting, key: string): void {
    const target = connecting.targets.get(key);
    if (target && !target.issue) this.store.applyLine(connect(target.from, target.to));
    this.close(connecting);
  }

  /** A copy anywhere on the page but in a popup: of the selected steps, if that is what it is of (CanvasClipboard). */
  protected onCopy(event: ClipboardEvent): void {
    if (!this.picking() && !this.connecting()) this.clipboard.copy(event);
  }

  protected onCut(event: ClipboardEvent): void {
    if (!this.picking() && !this.connecting()) this.clipboard.cut(event);
  }

  /**
   * A paste that is not into a box to type in: of steps copied here (or in another workflow, or another
   * window), which it puts on the canvas (CanvasClipboard). Any other paste means nothing here.
   */
  protected onPaste(event: ClipboardEvent): void {
    if (this.store.readOnly() || editsText(event.target) || this.picking() || this.connecting()) return;
    this.clipboard.paste(event);
  }
}
