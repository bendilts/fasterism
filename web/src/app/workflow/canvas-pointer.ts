import { computed, inject, Injectable, signal } from '@angular/core';
import { isOutputConnected } from '@fasterism/shared/workflow/connect';
import {
  connect,
  framesLanding,
  moveFrames,
  moveSteps,
  reconnect,
  resizeFrame,
  resizeStep,
  type MoveTarget,
} from '@fasterism/shared/workflow/edit';
import type { OutputRef } from '@fasterism/shared/workflow/graph';
import { isEdgeId, isNodeId, type EdgeId, type FrameId, type NodeId } from '@fasterism/shared/workflow/ids';
import { frameProblem, MAX_SPAN, type FrameBox } from '@fasterism/shared/workflow/layout';
import { Canvas } from './canvas';
import { Linking, type LinkDrag } from './linking';
import { entry } from './lookup';
import { movedSteps } from '@fasterism/shared/workflow/layout';
import { dropTarget } from './moving';
import type { Point } from './routing/draw';
import { portKey } from './routing/route';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

/** How far the pointer moves, in pixels, before a press (on an output port, a step, the empty canvas) is a drag and not a click. */
export const DRAG_START = 4;

/** How near an edge of the visible canvas, in pixels, a drag begins to scroll it. */
export const EDGE_ZONE = 48;
/** How fast a drag scrolls the canvas at most, in pixels a second: with the pointer on the edge, or beyond it. */
export const EDGE_SPEED = 1200;

/** The controls in a step that a press is left to: it neither selects the step nor drags it. */
const CONTROLS = 'input, textarea, select, button';
/**
 * The parts of a step that do something of their own with a drag (a picture that is drawn on, text that is
 * selected, a box that scrolls): they say so with `data-drag="own"`, and a drag there does not move the step.
 */
const OWN_DRAG = '[data-drag="own"]';

/** A rectangle: in the grid's own pixels, unless it says otherwise. */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export const overlap = (a: Rect, b: Rect): boolean => a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;

/** Whether a line through `points` passes through `rect`. Its pieces are horizontal or vertical, so each is its own bounding box. */
export function crosses(points: readonly Point[], rect: Rect): boolean {
  return points.some((to, index) => {
    const from = points[index - 1];
    if (!from) return false;
    const piece = {
      left: Math.min(from.x, to.x),
      right: Math.max(from.x, to.x),
      top: Math.min(from.y, to.y),
      bottom: Math.max(from.y, to.y),
    };
    return overlap(piece, rect);
  });
}

/**
 * How fast a drag with the pointer at `pointer` scrolls the canvas seen in `viewport` (both on screen), in
 * pixels a second each way. Nothing until the pointer is within `EDGE_ZONE` of an edge; from there faster the
 * nearer it gets, slowly at first, so that the scrolling sets in and lets up without a jerk.
 */
export function edgeSpeed(pointer: Point, viewport: Rect): Point {
  const along = (at: number, from: number, to: number): number => {
    // a canvas too small for two zones has them meet in its middle
    const zone = Math.min(EDGE_ZONE, (to - from) / 2);
    if (zone <= 0) return 0;
    const depth = (distance: number) => Math.min(1, Math.max(0, (zone - distance) / zone)) ** 2;
    return EDGE_SPEED * (depth(to - at) - depth(at - from));
  };
  return { x: along(pointer.x, viewport.left, viewport.right), y: along(pointer.y, viewport.top, viewport.bottom) };
}

/**
 * The pointer is down on something that a click selects and a drag may do more with.
 *  - a step: a drag (where it is `draggable`, see `down`) moves it, and everything selected with it.
 *  - the empty canvas: a drag draws a rectangle that selects what it touches (unless a finger is what drags:
 *    `draws` false, see `down`). `nodes` and `edges` are what was selected before, which the rectangle
 *    replaces, adds to (Shift) or toggles in (Ctrl/Cmd).
 *  - the lower edge of a step (`resize`): a drag makes the step span more rows, or fewer.
 * `pointerId` is the pointer that is down (a finger, the mouse): what another one does meanwhile is not about this.
 */
type Press =
  | { readonly kind: 'resize'; readonly pointerId: number | undefined; readonly id: NodeId }
  | {
      /** A frame's title (`edges` empty: a click selects the frame, a drag moves it) or one of its grips (a drag moves those edges). */
      readonly kind: 'frame';
      readonly wasSelected: boolean;
      readonly pointerId: number | undefined;
      readonly id: FrameId;
      readonly start: Point;
      readonly additive: boolean;
      readonly edges: string;
    }
  | {
      readonly kind: 'node';
      readonly pointerId: number | undefined;
      readonly id: NodeId;
      readonly start: Point;
      readonly additive: boolean;
      readonly wasSelected: boolean;
      readonly draggable: boolean;
    }
  | {
      readonly kind: 'canvas';
      readonly pointerId: number | undefined;
      readonly start: Point;
      /** Where the pointer went down, in the grid's own pixels: the rectangle's fixed corner, also if the canvas scrolls. */
      readonly origin: Point;
      readonly mode: 'replace' | 'add' | 'toggle';
      readonly draws: boolean;
      /** A pen is what is down: the browser must not take its drag for scrolling (see `keepsFromScrolling`). */
      readonly pen: boolean;
      readonly nodes: ReadonlySet<NodeId>;
      readonly edges: ReadonlySet<EdgeId>;
      readonly frames: ReadonlySet<FrameId>;
    };

/** Steps being dragged to another place: which, the one under the pointer, and where a drop now would put it. */
export interface Moving {
  readonly ids: ReadonlySet<NodeId>;
  readonly anchor: NodeId;
  /** The selected frames, which go with them (`ids` has the steps in those too). */
  readonly frames: ReadonlySet<FrameId>;
  readonly target: MoveTarget | undefined;
}

/**
 * A frame that is being dragged, by its title (to another place, with what is in it) or by a grip (its edges):
 * the cells it would be around if let go now, and why it cannot be there, if it cannot. Moved, everything
 * else that is selected goes with it: `others` are the frames that do (the selected ones, and those every step
 * of which is selected) and where they would be, and `steps` the selected steps.
 */
export interface Framing {
  readonly id: FrameId;
  readonly box: FrameBox;
  readonly others: readonly (readonly [FrameId, FrameBox])[];
  readonly steps: ReadonlySet<NodeId>;
  readonly moves: boolean;
  readonly problem: string | undefined;
}

/** A step whose lower edge is being dragged, and the number of rows it would span if let go now. */
export interface Resizing {
  readonly id: NodeId;
  readonly span: number;
}

/**
 * What the pointer's doings need to know of the page, and the one thing they ask of it. The editor is this;
 * a test is it without a page.
 */
export interface PointerSurface {
  /**
   * Turns positions on screen into the grid's own pixels. The grid is measured when this is called, once for
   * as many positions as are then asked about.
   */
  toGrid(): (point: Point) => Point;
  /** What is on top at a position on screen. */
  elementAt(point: Point): Element | null;
  /** Every step on the page with the box it takes up on screen. */
  steps(): Iterable<readonly [NodeId, Rect]>;
  /** Every frame on the page with the box it takes up on screen. */
  frames?(): Iterable<readonly [FrameId, Rect]>;
  /** The corners of every line that is drawn, in the grid's own pixels. */
  lines(): ReadonlyMap<EdgeId, readonly Point[]>;
  /** The line between two rows nearest to a height in the grid's own pixels, as the number of the row under it. */
  rowBoundary(y: number): number;
  /** The row a height in the grid's own pixels is in. */
  rowAt?(y: number): number;
  /** The part of the screen the canvas is seen in. */
  viewport(): Rect;
  /** Scrolls the canvas by so many pixels, as far as it goes, and says whether that moved it at all. */
  scrollBy(x: number, y: number): boolean;
  /** An output that has no line was clicked: offer a step to add after it. `handle` is the port's dot. */
  offer(from: OutputRef, handle: HTMLElement): void;
}

/**
 * What the pointer does on the canvas between going down and coming up: a click selects, and a drag moves the
 * selected steps, draws the rectangle that selects what it touches, or takes the end of a line to a port
 * (which begins elsewhere, on an output's dot or a handle of the selected line: `Linking`, `reconnect`; it is
 * followed and ended here). A drag that comes near an edge of the visible canvas scrolls it that way, for as
 * long as it stays there and there is more of the canvas to see (`edgeSpeed`).
 *
 * It knows the page only through its `PointerSurface`, and the pointer only through the events it is handed:
 * `down` from the canvas, `move`, `up` and `cancelled` from the whole document, since a drag goes on wherever
 * the pointer is. One pointer is followed at a time: the one that went down. What another finger does in the
 * meantime, or the mouse while a finger drags, changes nothing.
 */
@Injectable()
export class CanvasPointer {
  private readonly store = inject(WorkflowStore);
  private readonly canvas = inject(Canvas);
  private readonly linking = inject(Linking);
  private readonly selection = inject(Selection);
  private surface: PointerSurface | undefined;

  /** The pointer is down on a step or on the empty canvas, and may yet turn out to be dragging. */
  private press: Press | undefined;
  /** The steps being dragged to another place. */
  readonly #moving = signal<Moving | undefined>(undefined);
  readonly moving = this.#moving.asReadonly();
  /** The step whose lower edge is being dragged. */
  readonly #resizing = signal<Resizing | undefined>(undefined, { equal: (a, b) => a?.id === b?.id && a?.span === b?.span });
  readonly resizing = this.#resizing.asReadonly();
  /** The frame that is being dragged, or whose edges are. */
  readonly #framing = signal<Framing | undefined>(undefined, { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  readonly framing = this.#framing.asReadonly();
  /** The rectangle being drawn on the empty canvas to select what is in it, in the grid's own pixels. */
  readonly #marquee = signal<Rect | undefined>(undefined);
  readonly marquee = this.#marquee.asReadonly();

  /**
   * Something is being dragged (a line, steps, the selection rectangle): the lines and the handles are then
   * not in the way of what the pointer is over.
   */
  readonly dragging = computed(
    () =>
      this.linking.drag()?.dragging === true ||
      this.#moving() !== undefined ||
      this.#marquee() !== undefined ||
      this.#resizing() !== undefined ||
      this.#framing() !== undefined,
  );
  /** A line is held (dragged yet or not), or steps or the rectangle are being dragged: the keyboard waits (all but Escape). */
  readonly busy = computed(
    () =>
      this.linking.drag() !== undefined ||
      this.#moving() !== undefined ||
      this.#marquee() !== undefined ||
      this.#resizing() !== undefined ||
      this.#framing() !== undefined,
  );

  /** Where the followed pointer was last seen, on screen: what is dragged is still there when the canvas scrolls under it. */
  private last: Point | undefined;
  /** The next look at whether the drag is near an edge (see `watchEdges`), while one is due. */
  private frame: number | undefined;
  /** The parts of a pixel the canvas has yet to scroll: it scrolls by whole ones. */
  private carry: Point = { x: 0, y: 0 };

  attach(surface: PointerSurface): void {
    this.surface = surface;
  }

  /** Whether an event is about the pointer that is being followed. */
  private follows(event: PointerEvent): boolean {
    const drag = this.linking.drag();
    if (drag) return drag.pointerId === event.pointerId;
    return this.press !== undefined && this.press.pointerId === event.pointerId;
  }

  /**
   * The pointer went down somewhere on the canvas. What it is on decides what a click and a drag mean:
   *  - a line: selects it (with Shift, Ctrl or Cmd: adds it to the selection or takes it out);
   *  - a step, outside its controls: selects it the same way, and a drag moves it together with everything
   *    else that is selected, steps and frames (a frame with what is in it). The mouse drags it by any part that does nothing of its own with a drag
   *    (`OWN_DRAG`); a finger or a pen by its title bar only, as their drag anywhere else scrolls the canvas;
   *  - the empty canvas: a click clears the selection, a drag draws a rectangle that selects what it touches.
   *    Not the drag of a finger: that scrolls the canvas, as it does any page, and the browser then takes the
   *    pointer away (`cancelled`). A pen draws the rectangle, like the mouse.
   * The dots of the outputs and the handles at the ends of a selected line start lines of their own (startLink
   * in NodePorts, `reconnect`), and controls inside a step are left to themselves. So is a second finger
   * (a pointer that is not the primary one of its kind): two fingers are the browser's to zoom with.
   */
  down(event: PointerEvent): void {
    const target = event.target;
    if (event.button !== 0 || event.isPrimary === false || !(target instanceof Element)) return;
    // an earlier version is only looked at: nothing in it is selected, moved or connected
    if (this.store.readOnly()) return;
    // (a frame's title and grips say what a press on them is themselves: `holdFrame`)
    if (target.closest('.handle, .outputs .dot, .resize, app-frames')) return;
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    const start = { x: event.clientX, y: event.clientY };
    const pointerId = event.pointerId;

    const edge = target.closest<SVGElement>('[data-hit]')?.dataset['hit'];
    if (isEdgeId(edge)) {
      if (additive) this.selection.toggle({ edge });
      else this.selection.set([], [edge]);
      return;
    }

    const node = target.closest<HTMLElement>('app-node');
    if (node) {
      const id = node.dataset['node'];
      if (!isNodeId(id) || target.closest(CONTROLS)) return;
      const wasSelected = this.selection.nodes().has(id);
      // An unselected step is selected at once, so that a drag moves it. A selected one keeps the selection as
      // it is until the pointer comes up, as this may be the start of dragging all of it.
      if (!wasSelected) {
        if (additive) this.selection.toggle({ node: id });
        else this.selection.set([id], []);
      }
      const scrolls = event.pointerType === 'touch' || event.pointerType === 'pen';
      const draggable = target.closest('header') !== null || (!scrolls && target.closest(OWN_DRAG) === null);
      this.press = { kind: 'node', pointerId, id, start, additive, wasSelected, draggable };
      return;
    }

    this.press = {
      kind: 'canvas',
      pointerId,
      start,
      origin: this.surface?.toGrid()(start) ?? start,
      mode: event.shiftKey ? 'add' : additive ? 'toggle' : 'replace',
      draws: event.pointerType !== 'touch',
      pen: event.pointerType === 'pen',
      nodes: this.selection.nodes(),
      edges: this.selection.edges(),
      frames: this.selection.frames(),
    };
  }

  /**
   * Whether the touch that is beginning must not scroll the canvas: a pen has just gone down on the empty
   * canvas, to draw the selection rectangle. Where the browser scrolls with a pen as it does with a finger (a
   * tablet), only a `touchstart` listener that prevents it stops that; the editor has one, and asks here.
   */
  keepsFromScrolling(): boolean {
    return this.press?.kind === 'canvas' && this.press.pen;
  }

  /**
   * The pointer went down on a handle at one end of the selected line: that end is dragged to another port,
   * as a new line is dragged from an output, while the other end stays.
   */
  reconnect(id: EdgeId, end: 'from' | 'to', event: PointerEvent): void {
    const edge = entry(this.canvas.edges(), id);
    if (event.button !== 0 || event.isPrimary === false || !edge || this.store.readOnly()) return;
    event.preventDefault();
    const anchor = end === 'to' ? ({ side: 'output', ref: edge.from } as const) : ({ side: 'input', ref: edge.to } as const);
    this.linking.begin(anchor, { x: event.clientX, y: event.clientY }, { edge: id, pointerId: event.pointerId });
  }

  /**
   * The pointer went down on the lower edge of a step: dragged from there, the step spans the rows down to the
   * line between two rows that the pointer is nearest to (the edit `resizeStep`, when the pointer comes up).
   */
  resize(id: NodeId, event: PointerEvent): void {
    const place = this.canvas.places().get(id);
    if (event.button !== 0 || event.isPrimary === false || !place || this.store.readOnly()) return;
    event.preventDefault();
    this.press = { kind: 'resize', pointerId: event.pointerId, id };
    this.#resizing.set({ id, span: place.span });
  }

  /**
   * The pointer went down on a frame: on its title (`edges` empty), where a click selects it (with Shift, Ctrl
   * or Cmd: adds it to the selection or takes it out) and a drag moves it with what is in it, together with
   * everything else that is selected, steps and frames, exactly as a press on a step does (`down`; the edit
   * `moveFrames`); or on one of its grips, named by the edges it moves ("e", "s", "nw"), where a drag puts
   * those edges on the lines between the cells nearest the pointer (the edit `resizeFrame`).
   */
  holdFrame(id: FrameId, edges: string, event: PointerEvent): void {
    if (event.button !== 0 || event.isPrimary === false || this.store.readOnly() || !this.canvas.frames().has(id)) return;
    if (edges !== '') event.preventDefault();
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    const wasSelected = this.selection.frames().has(id);
    // (as with a step: one that is not selected is selected at once, so that a drag moves it, and it alone)
    if (edges === '' && !wasSelected) {
      if (additive) this.selection.toggle({ frame: id });
      else this.selection.set([], [], [id]);
    }
    const start = { x: event.clientX, y: event.clientY };
    this.press = { kind: 'frame', pointerId: event.pointerId, id, start, additive, edges, wasSelected };
  }

  /** The cell under a position on screen: the column of the cell that is there, and the row that height is in. */
  private cellUnder(point: Point): { column: number; row: number } | undefined {
    const surface = this.surface;
    const cell = surface?.elementAt(point)?.closest<HTMLElement>('.cell');
    const [column, top] = (cell?.dataset['cell'] ?? '').split(':').map(Number);
    if (!surface || column === undefined || top === undefined || !Number.isInteger(column) || !Number.isInteger(top)) return undefined;
    // (the cell of a step that spans several rows is all of them: the height says which)
    return { column, row: surface.rowAt?.(surface.toGrid()(point).y) ?? top };
  }

  /** Whatever the pointer went down on is followed here: once it has moved a little, it is a drag. */
  move(event: PointerEvent): void {
    if (!this.follows(event)) return;
    // The button is no longer down, and no pointerup said so (it went to a context menu, or to a scrollbar):
    // whatever was begun is over, or it would follow the pointer about with nothing held.
    if ((event.buttons & 1) === 0) {
      this.cancel();
      return;
    }
    this.last = { x: event.clientX, y: event.clientY };
    this.follow(this.last);
    if (this.dragging()) this.watchEdges();
  }

  /** What is held goes where the pointer is: because the pointer moved, or because the canvas scrolled under it. */
  private follow(pointer: Point): void {
    const drag = this.linking.drag();
    if (drag) {
      this.linking.pointer.set(pointer);
      if (!drag.dragging && Math.hypot(pointer.x - drag.start.x, pointer.y - drag.start.y) <= DRAG_START) return;
      this.linking.start();
      const held = this.linking.drag();
      if (held) this.linking.hover(this.portUnder(pointer, held));
      return;
    }
    const press = this.press;
    if (!press) return;
    if (press.kind === 'resize') {
      const place = this.canvas.places().get(press.id);
      const surface = this.surface;
      if (!place || !surface) return;
      const below = surface.rowBoundary(surface.toGrid()(pointer).y);
      this.#resizing.set({ id: press.id, span: Math.min(MAX_SPAN, Math.max(1, below - place.row)) });
      return;
    }
    const far = Math.hypot(pointer.x - press.start.x, pointer.y - press.start.y) > DRAG_START;
    if (press.kind === 'frame') {
      const frame = this.canvas.frames().get(press.id);
      const cell = this.cellUnder(pointer);
      if (!frame || (!far && !this.#framing()) || !cell) return;
      const box = { left: frame.left, right: frame.right, top: frame.top, bottom: frame.bottom };
      if (press.edges === '') {
        // by its title, which is in its first cell: that cell goes where the pointer is
        const steps = this.selection.nodes();
        const landed = framesLanding(this.canvas.layout(), this.selection.frames(), press.id, cell, steps);
        const others = [...landed].filter(([id]) => id !== press.id);
        this.#framing.set({ id: press.id, moves: true, problem: undefined, box: landed.get(press.id) ?? box, others, steps });
        return;
      }
      if (press.edges.includes('e')) box.right = Math.max(box.left, cell.column);
      if (press.edges.includes('w')) box.left = Math.min(box.right, cell.column);
      if (press.edges.includes('s')) box.bottom = Math.max(box.top, cell.row);
      if (press.edges.includes('n')) box.top = Math.min(box.bottom, cell.row);
      this.#framing.set({
        id: press.id,
        moves: false,
        box,
        others: [],
        steps: new Set(),
        problem: frameProblem(this.canvas.layout(), box, press.id),
      });
      return;
    }
    if (press.kind === 'canvas') {
      if (press.draws && (far || this.#marquee())) this.select(press, pointer);
      return;
    }
    let moving = this.#moving();
    if (!moving && far && press.draggable) {
      const frames = this.selection.frames();
      moving = { ids: movedSteps(this.canvas.layout(), this.selection.nodes(), frames), anchor: press.id, frames, target: undefined };
    }
    if (!moving) return;
    const target = this.dropUnder(pointer, moving);
    if (moving !== this.#moving() || JSON.stringify(target) !== JSON.stringify(moving.target)) this.#moving.set({ ...moving, target });
  }

  /**
   * While something is dragged, looks once a frame whether the pointer is near an edge of the visible canvas,
   * and scrolls it that way by as much as the time since the last look comes to. What is dragged then follows
   * the pointer as if that had moved. `before` is when the last look was.
   */
  private watchEdges(before?: number): void {
    if (this.frame !== undefined || typeof requestAnimationFrame === 'undefined') return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = undefined;
      const pointer = this.last;
      const surface = this.surface;
      if (!pointer || !surface || !this.dragging()) return;
      // (a frame that was long in coming, in a window that was hidden, is no reason to jump)
      const seconds = before === undefined ? 0 : Math.min(now - before, 50) / 1000;
      const speed = edgeSpeed(pointer, surface.viewport());
      const x = speed.x === 0 ? 0 : this.carry.x + speed.x * seconds;
      const y = speed.y === 0 ? 0 : this.carry.y + speed.y * seconds;
      const whole = { x: Math.trunc(x), y: Math.trunc(y) };
      this.carry = { x: x - whole.x, y: y - whole.y };
      // a new object, as the line that is drawn to the pointer is drawn again only for another one
      if ((whole.x !== 0 || whole.y !== 0) && surface.scrollBy(whole.x, whole.y)) this.follow({ ...pointer });
      this.watchEdges(now);
    });
  }

  /**
   * The port a dragged line would end on if dropped now. Right on a port: that port, whether the line may end
   * there or not (a port that is not in `drag.targets` is of the wrong kind). Elsewhere on a step: its first port the line may end on, or, if a loop is what rules the
   * step out, the first that would close one, so that dropping a line on a step upstream says why not.
   */
  private portUnder(point: Point, drag: LinkDrag): string | undefined {
    const element = this.surface?.elementAt(point);
    const node = element?.closest<HTMLElement>('app-node')?.dataset['node'];
    if (node === undefined || node === drag.anchor.ref.node) return undefined;
    // any port, also one of the wrong kind (an output, for a line that is looking for an input): see CanvasLines.linkError
    const port = element?.closest<HTMLElement>('.inputs li, .outputs li')?.dataset['port'];
    if (port !== undefined) return portKey(node, port);
    const onStep = [...drag.targets].filter(([, target]) => (drag.anchor.side === 'output' ? target.to.node : target.from.node) === node);
    const found = onStep.find(([, target]) => !target.issue) ?? onStep.find(([, target]) => target.issue?.kind === 'loop');
    return found?.[0];
  }

  /** Where the dragged steps would go if dropped now: decided by the cell under the pointer and where in it the pointer is (moving.ts). */
  private dropUnder(point: Point, moving: Moving): MoveTarget | undefined {
    const cell = this.surface?.elementAt(point)?.closest<HTMLElement>('.cell');
    const [column, row] = (cell?.dataset['cell'] ?? '').split(':').map(Number);
    if (!cell || column === undefined || row === undefined || !Number.isInteger(column) || !Number.isInteger(row)) return undefined;
    const bounds = cell.getBoundingClientRect();
    const fx = bounds.width > 0 ? (point.x - bounds.left) / bounds.width : 0.5;
    const fy = bounds.height > 0 ? (point.y - bounds.top) / bounds.height : 0.5;
    return dropTarget(this.canvas.layout(), moving.ids, { column, row, fx, fy });
  }

  /** Draws the selection rectangle from where the pointer went down to where it is, and selects what it touches. */
  private select(press: Press & { kind: 'canvas' }, pointer: Point): void {
    const surface = this.surface;
    if (!surface) return;
    // the grid is measured once for this move of the pointer, not once for every corner of every step
    const toGrid = surface.toGrid();
    const here = toGrid(pointer);
    const rect: Rect = {
      left: Math.min(press.origin.x, here.x),
      top: Math.min(press.origin.y, here.y),
      right: Math.max(press.origin.x, here.x),
      bottom: Math.max(press.origin.y, here.y),
    };
    this.#marquee.set(rect);
    const nodes = new Set<NodeId>();
    for (const [id, bounds] of surface.steps()) {
      const from = toGrid({ x: bounds.left, y: bounds.top });
      const to = toGrid({ x: bounds.right, y: bounds.bottom });
      if (overlap({ left: from.x, top: from.y, right: to.x, bottom: to.y }, rect)) nodes.add(id);
    }
    const edges = new Set<EdgeId>();
    for (const [id, points] of surface.lines()) if (crosses(points, rect)) edges.add(id);
    // a frame is its edge: the rectangle selects it by touching that, or by holding all of it, not from within it
    const frames = new Set<FrameId>();
    for (const [id, bounds] of surface.frames?.() ?? []) {
      const from = toGrid({ x: bounds.left, y: bounds.top });
      const to = toGrid({ x: bounds.right, y: bounds.bottom });
      const edge: Rect = { left: from.x, top: from.y, right: to.x, bottom: to.y };
      const within = rect.left > edge.left && rect.right < edge.right && rect.top > edge.top && rect.bottom < edge.bottom;
      if (overlap(edge, rect) && !within) frames.add(id);
    }
    // replace: what is in the rectangle; add: that and what was selected; toggle: what is in one of the two only
    const combined = <T>(before: ReadonlySet<T>, inside: ReadonlySet<T>): Set<T> =>
      press.mode === 'replace'
        ? new Set(inside)
        : press.mode === 'add'
          ? new Set([...before, ...inside])
          : new Set([...before, ...inside].filter((id) => before.has(id) !== inside.has(id)));
    this.selection.set(combined(press.nodes, nodes), combined(press.edges, edges), combined(press.frames, frames));
  }

  /**
   * The pointer came up. A dragged line that is on a port it may end on is drawn, or moved there. A click on
   * an output with no line yet offers a step to add to its right, which is then connected to it. Dragged steps
   * are moved to where they were dropped. A click on a step or on the empty canvas settles the selection.
   */
  up(event: PointerEvent): void {
    if (!this.follows(event)) return;
    const drag = this.linking.drag();
    const press = this.press;
    const moving = this.#moving();
    const resizing = this.#resizing();
    const framing = this.#framing();
    const selected = this.#marquee() !== undefined;
    this.cancel(false);
    if (press?.kind === 'frame') {
      if (framing) {
        if (framing.moves) {
          const to = { column: framing.box.left, row: framing.box.top };
          this.store.apply(moveFrames(this.selection.frames(), framing.id, to, framing.steps));
        } else if (framing.problem === undefined) this.store.apply(resizeFrame(framing.id, framing.box));
        this.swallowClick();
      } else if (press.edges === '' && press.wasSelected) {
        if (press.additive) this.selection.toggle({ frame: press.id });
        else this.selection.set([], [], [press.id]);
      }
      return;
    }
    if (resizing) {
      this.store.apply(resizeStep(resizing.id, resizing.span));
      this.swallowClick();
      return;
    }
    if (drag) {
      if (drag.dragging) {
        const target = drag.hover !== undefined ? drag.targets.get(drag.hover) : undefined;
        if (target && !target.issue) {
          this.store.applyLine(drag.edge !== undefined ? reconnect(drag.edge, target) : connect(target.from, target.to));
        }
      } else if (drag.anchor.side === 'output' && drag.handle && !isOutputConnected(this.store.workflow().graph, drag.anchor.ref)) {
        this.surface?.offer(drag.anchor.ref, drag.handle);
      }
      return;
    }
    if (moving) {
      if (moving.target) this.store.apply(moveSteps(moving.ids, moving.anchor, moving.target, moving.frames));
      this.swallowClick();
    } else if (selected) {
      this.swallowClick();
    } else if (press?.kind === 'node' && press.wasSelected) {
      if (press.additive) this.selection.toggle({ node: press.id });
      else this.selection.set([press.id], []);
    } else if (press?.kind === 'canvas' && press.mode === 'replace') {
      this.selection.clear();
    }
  }

  /** The browser took the pointer away (a finger's drag became scrolling, the window lost it): what it was doing is not done. */
  cancelled(event: PointerEvent): void {
    if (this.follows(event)) this.cancel();
  }

  /**
   * Ends whatever the pointer is doing without doing it: a line being dragged is not drawn, dragged steps
   * stay, and (`restore`) a selection rectangle leaves what was selected before it.
   */
  cancel(restore = true): void {
    const press = this.press;
    if (restore && press?.kind === 'canvas' && this.#marquee()) this.selection.set(press.nodes, press.edges, press.frames);
    this.press = undefined;
    this.last = undefined;
    this.carry = { x: 0, y: 0 };
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.linking.drag.set(undefined);
    this.#moving.set(undefined);
    this.#resizing.set(undefined);
    this.#framing.set(undefined);
    this.#marquee.set(undefined);
  }

  /**
   * The click that follows a drag which began and ended on the same thing (an empty cell's +, a step's picture,
   * which is a link) is not a click on it.
   */
  private swallowClick(): void {
    const swallow = (event: Event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }));
  }
}
