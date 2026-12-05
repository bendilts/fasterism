import { afterNextRender, afterRenderEffect, computed, DestroyRef, inject, Injectable, signal, untracked } from '@angular/core';
import { ROW_HEIGHT } from '@fasterism/shared/workflow/span';
import { MOTION_MS, motionAllowed } from '../motion';
import { Canvas } from './canvas';
import type { Point } from './routing/draw';

/** The least a column of the grid measures, in pixels: a column grows with the steps in it. */
export const CELL_WIDTH = 448;
/** The height of every row of the grid, in pixels (CanvasLines.rowHeights: a little more where many lines pass between two rows). */
export const CELL_HEIGHT = ROW_HEIGHT;

/**
 * The room above and left of the whole grid, in pixels on screen whatever the zoom (the sizer's padding, in
 * editor.scss, which must say the same): what is drawn over the grid's edge there has it to be in, as the
 * title of a frame in the first row is when it is drawn larger (frames.ts).
 */
export const CANVAS_MARGIN = 40;

/**
 * The furthest out the canvas ever zooms. It usually stops sooner, where the whole workflow is in view (see
 * minZoom).
 */
const MIN_ZOOM = 0.2;
/** The furthest out where the canvas is the workflow alone (`bare`): 10%, at which a workflow of forty rows is seen whole in a small window. */
const BARE_MIN_ZOOM = 0.1;
/** The room kept for a scroll bar along the bottom of the canvas when its height is fitted, in pixels. */
const SCROLL_BAR = 18;
/** The furthest in the canvas ever zooms: 300%. */
export const MAX_ZOOM = 3;
/** The stops of the zoom buttons. */
const ZOOM_STOPS = [0.2, 0.25, 0.33, 0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * The elements the canvas is: the one that scrolls, the grid in it, which is what is zoomed, and the box
 * between them that is given the size the grid is drawn at, which is what the scroller makes room for.
 */
export interface CanvasElements {
  readonly scroller: () => HTMLElement;
  readonly grid: () => HTMLElement;
  readonly sizer: () => HTMLElement;
}

/** A way of looking at the canvas: how large it is drawn, and how far it is scrolled, in pixels as drawn at that zoom. */
export interface CanvasPosition {
  readonly zoom: number;
  readonly left: number;
  readonly top: number;
}

/**
 * How the canvas is looked at: how large it is drawn, how much of it the window shows, and where that is.
 * None of it is part of the workflow, so none of it is an edit and undo does not touch it.
 *
 * It belongs to one editor, which gives it the elements to measure and to scroll (`attach`) and draws the
 * grid with its `zoom` and as many cells as `reach` says.
 */
@Injectable()
export class CanvasView {
  private readonly canvas = inject(Canvas);
  private readonly destroyRef = inject(DestroyRef);
  private elements: CanvasElements | undefined;

  /** How large the canvas is drawn: 1 is actual size, smaller is zoomed out. */
  readonly #zoom = signal(1);
  readonly zoom = this.#zoom.asReadonly();
  /**
   * The size of the workflow at actual size, in pixels: its columns and rows, and one empty column and row
   * beyond them, where it is added to. Measured, as a cell grows with the step in it.
   */
  private readonly extent = signal<Size>({ width: 0, height: 0 });
  /** The size of the visible part of the canvas, in pixels. */
  private readonly viewport = signal<Size>({ width: 0, height: 0 });
  /**
   * How far out the canvas zooms: until the whole workflow is in view, with the empty column and row beyond it
   * to add to, as there is nothing more to see from further out. So a workflow that fits at actual size
   * does not zoom at all.
   */
  readonly minZoom = computed(() => {
    const viewport = this.viewport();
    const extent = this.extent();
    if (viewport.width <= 0 || viewport.height <= 0) return MIN_ZOOM; // not measured (yet)
    if (extent.width <= 0 || extent.height <= 0) return 1;
    return Math.min(1, Math.max(this.floor(), Math.min(viewport.width / extent.width, viewport.height / extent.height)));
  });

  /** The furthest out there is: further where the canvas is the workflow alone, which is then seen whole however tall it is. */
  private floor(): number {
    return this.bare() ? BARE_MIN_ZOOM : MIN_ZOOM;
  }

  /**
   * Zooms out until the whole height of the workflow is in the window (never in: a workflow that fits is at
   * actual size), from its top left corner: nothing scrolls up and down until whoever looks zooms in. Done
   * once for each level (`level` names it), when it has been measured; and again while it is still as it was
   * fitted and the window's height changes. Reads the measurements: an effect that calls it follows them.
   */
  fitHeight(level: string): void {
    if (this.still()) return;
    const viewport = this.viewport();
    const extent = this.extent();
    if (!this.elements || this.measuredOf() !== this.canvas.layout() || viewport.height <= 0 || extent.height <= 0) return;
    const before = this.fitted.get(level);
    if (before !== undefined && before !== untracked(() => this.#zoom())) return; // zoomed since: it is as its viewer left it
    // (the margin above the grid, and the room a scroll bar along the bottom takes where it takes any)
    const zoom = Math.min(1, Math.max(this.floor(), (viewport.height - CANVAS_MARGIN - SCROLL_BAR) / extent.height));
    const rounded = Math.floor(zoom * 1000) / 1000;
    this.fitted.set(level, rounded);
    if (rounded === before) return;
    untracked(() => {
      this.endGlide();
      this.anchor = undefined;
      this.placing = true;
      this.scrollTarget.set({ left: 0, top: 0 });
      this.#zoom.set(rounded);
    });
  }
  /**
   * The canvas is the workflow and no more: no empty column and row beyond it to add to, and no empty cells to
   * fill the window with. So it is where the document is only looked at for good (the viewer of a shared
   * workflow: docs/sharing.md, "The viewer"), where room nobody can put anything in only makes for scrolling.
   */
  readonly bare = signal(false);
  /**
   * The canvas stays at its own size: nothing zooms it, not the wheel, a pinch, a key nor a fit to the window.
   * So it is where one step is shown alone (`WorkflowStore.single`), in a frame made as large as the step.
   */
  readonly still = signal(false);
  /** The layout the extent was measured of: what tells a measurement of the level on the canvas from one of the level before. */
  private readonly measuredOf = signal<unknown>(undefined);
  /** The levels that were fitted to the window's height (`fitHeight`), each with the zoom that gave it. */
  private readonly fitted = new Map<string, number>();

  /** Where the canvas is to be scrolled to once the current zoom is on the page: what keeps the zoom's fixed point still. */
  private readonly scrollTarget = signal({ left: 0, top: 0 });
  /** The zoom the page currently shows. */
  private renderedZoom = 1;
  /**
   * The exact spot a zoom holds still: a cell, how far into it (as fractions of its size), and where in the
   * window that spot is to stay. The arithmetic of scrollTarget alone is a few pixels off, because the
   * browser rounds sizes at every zoom and a canvas at 79% is not exactly 0.79 of itself.
   */
  private anchor: { cell: Element; fx: number; fy: number; clientX: number; clientY: number } | undefined;
  /** The canvas is to be scrolled to scrollTarget after the next render, whether or not the zoom changes (see `show`). */
  private placing = false;
  /** A zoom that is on its way to a stop (`glideTo`): where to, and the frame asked for that takes it on. */
  private glide: { readonly to: number; frame: number } | undefined;

  /** Counts the times the grid or the window changed size by itself (a step grew): what was measured on the grid may have moved. */
  readonly #resized = signal(0);
  readonly resized = this.#resized.asReadonly();

  /**
   * How many columns and rows of cells of the least size it takes to fill the window from where a zoom
   * scrolls to (and one more, as that is an estimate), not just from the top left corner.
   */
  readonly reach = computed(() => {
    const { width, height } = this.viewport();
    const zoom = this.#zoom();
    const { left, top } = this.scrollTarget();
    return { columns: Math.ceil((left + width) / (CELL_WIDTH * zoom)) + 1, rows: Math.ceil((top + height) / (CELL_HEIGHT * zoom)) + 1 };
  });

  constructor() {
    // After a zoom has been rendered (the grid's new scale, and the cells that make it reach far enough),
    // scroll to where the zoom's fixed point stays still. Same frame as the render, so nothing is seen in between.
    afterRenderEffect({
      write: () => {
        const zoom = this.#zoom();
        const { left, top } = this.scrollTarget();
        if ((zoom === this.renderedZoom && !this.placing) || !this.elements) return;
        this.placing = false;
        this.renderedZoom = zoom;
        // first the room to scroll in at the new scale, or the scroll is cut short at the old edge
        this.fit();
        const scroller = this.elements.scroller();
        scroller.scrollLeft = left;
        scroller.scrollTop = top;
        const anchor = this.anchor;
        this.anchor = undefined;
        if (!anchor?.cell.isConnected) return;
        const cell = anchor.cell.getBoundingClientRect();
        scroller.scrollLeft += cell.left + anchor.fx * cell.width - anchor.clientX;
        scroller.scrollTop += cell.top + anchor.fy * cell.height - anchor.clientY;
      },
    });
    // The workflow's size changes with where its steps are: measure it again once a change to that is on the
    // page. (A step that grows where it is changes the size of the grid, which is watched below.)
    afterRenderEffect({
      read: () => {
        this.canvas.layout();
        this.measure();
      },
    });
  }

  /**
   * Says which elements the canvas is. From then on their sizes are followed: the window's, and the grid's,
   * which changes with the size of any step, whatever the reason.
   */
  attach(elements: CanvasElements): void {
    this.elements = elements;
    afterNextRender(() => {
      const scroller = elements.scroller();
      // Listened to here rather than in the template: stopping the browser's own zoom needs a listener that is
      // not passive. And on the window rather than the canvas: a pinch over a toolbar or a panel zooms the
      // canvas too, never the page.
      const onWheel = (event: WheelEvent) => this.onWheel(event);
      window.addEventListener('wheel', onWheel, { passive: false, capture: true });
      this.destroyRef.onDestroy(() => window.removeEventListener('wheel', onWheel, { capture: true }));
      this.destroyRef.onDestroy(() => this.endGlide());
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        this.fit();
        this.measure();
        this.#resized.update((count) => count + 1);
      });
      observer.observe(scroller);
      observer.observe(elements.grid());
      this.destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  /** The grid, once the editor has said which element it is. */
  grid(): HTMLElement | undefined {
    return this.elements?.grid();
  }

  /** The element the canvas scrolls in, once the editor has said which it is. */
  scroller(): HTMLElement | undefined {
    return this.elements?.scroller();
  }

  /**
   * Gives the sizer the size the grid is drawn at. A transform leaves the grid's layout as it is, so without
   * this the scroller would make room for it at actual size whatever the zoom.
   */
  private fit(): void {
    if (!this.elements) return;
    const grid = this.elements.grid();
    const sizer = this.elements.sizer();
    sizer.style.width = `${grid.offsetWidth * this.renderedZoom}px`;
    sizer.style.height = `${grid.offsetHeight * this.renderedZoom}px`;
  }

  /** Measures the visible part of the canvas, and the workflow in it. */
  private measure(): void {
    if (!this.elements) return;
    const scroller = this.elements.scroller();
    const viewport = { width: scroller.clientWidth, height: scroller.clientHeight };
    const layout = this.canvas.layout();
    const extent = { width: 0, height: 0 };
    // from the grid's corner to the far corner of the cell one past the workflow's last column and row (the
    // grid always goes on at least that far)
    const grid = this.elements.grid();
    // (or, where the canvas is the workflow alone, of its own last cell)
    const beyond = this.bare() ? 1 : 0;
    const last = grid.querySelector(`[data-cell="${layout.columns.length - beyond}:${layout.rows.length - beyond}"]`);
    if (last) {
      const from = grid.getBoundingClientRect();
      const to = last.getBoundingClientRect();
      // the browser reports sizes as zoomed
      extent.width = (to.right - from.left) / this.renderedZoom;
      extent.height = (to.bottom - from.top) / this.renderedZoom;
    }
    // only set when different, as each is a new object and everything drawn from it would be drawn again
    const differs = (a: Size, b: Size) => Math.abs(a.width - b.width) >= 0.5 || Math.abs(a.height - b.height) >= 0.5;
    if (differs(viewport, this.viewport())) this.viewport.set(viewport);
    if (differs(extent, this.extent())) this.extent.set(extent);
    if (last) this.measuredOf.set(layout);
  }

  /**
   * Zooms to `zoom` (kept between the furthest out and MAX_ZOOM), holding still the point of the canvas
   * that is at `fixed`, a position in the visible part of the canvas; by default its middle.
   *
   * The zoom is a `scale` transform of the grid, which only changes how it is drawn, not its layout: a new
   * zoom is not laid out again, which CSS `zoom` would be, step by step and line by line. The scrollable
   * area is the sizer around the grid, sized to the grid as drawn (`fit`); the positions the browser reports
   * are as drawn, and `toGrid` takes the zoom out of them.
   *
   * Nothing is changed on the page here. The new zoom and the scroll position that keeps the point still go
   * into signals; the grid then gets its zoom and the empty cells it needs to reach that far in the same
   * render, and only after that is it scrolled (see the constructor), first by arithmetic and then exactly,
   * by where the cell under the fixed point ended up. Scrolling before the cells are there would be cut short
   * at the old edge of the grid, and the canvas would jump.
   */
  zoomTo(zoom: number, fixed?: Point): void {
    if (!this.elements || this.still()) return;
    // Already further out than the limit (the workflow got smaller, or the window larger, since): that stays
    // as it is, but zooming out does not zoom in.
    const furthest = Math.min(this.minZoom(), this.#zoom());
    const after = Math.min(MAX_ZOOM, Math.max(furthest, zoom));
    if (after === this.#zoom()) return;
    const scroller = this.elements.scroller();
    const x = fixed?.x ?? scroller.clientWidth / 2;
    const y = fixed?.y ?? scroller.clientHeight / 2;
    // what is on the page now, which is behind the signal when several wheel events arrive within one frame
    const before = this.renderedZoom;
    this.scrollTarget.set({
      // (the grid starts CANVAS_MARGIN in from the corner, at any zoom)
      left: Math.max(0, ((scroller.scrollLeft + x - CANVAS_MARGIN) / before) * after + CANVAS_MARGIN - x),
      top: Math.max(0, ((scroller.scrollTop + y - CANVAS_MARGIN) / before) * after + CANVAS_MARGIN - y),
    });
    this.#zoom.set(after);

    const bounds = scroller.getBoundingClientRect();
    const clientX = bounds.left + x;
    const clientY = bounds.top + y;
    // optional call: not every DOM has it (jsdom)
    const cell = document.elementFromPoint?.(clientX, clientY)?.closest('.cell');
    const within = cell?.getBoundingClientRect();
    this.anchor =
      cell && within && within.width > 0 && within.height > 0
        ? {
            cell,
            fx: (clientX - within.left) / within.width,
            fy: (clientY - within.top) / within.height,
            clientX,
            clientY,
          }
        : undefined;
  }

  /**
   * Zooms to `zoom` about the middle of the window as `zoomTo` does, but over a moment, not at once (the zoom
   * buttons: docs/editor.md, "Motion"): a zoom of its own every frame on the way, each of which is no more than
   * one notch of the wheel is. Where nothing is to move (motion.ts), it is `zoomTo`.
   */
  glideTo(zoom: number): void {
    this.endGlide();
    const from = this.#zoom();
    if (!this.elements || !motionAllowed() || from <= 0 || zoom <= 0) return this.zoomTo(zoom);
    const start = performance.now();
    const glide = { to: zoom, frame: 0 };
    const step = (now: number): void => {
      if (this.glide !== glide) return;
      const done = Math.min(1, (now - start) / MOTION_MS);
      if (done >= 1) {
        this.endGlide();
        this.zoomTo(zoom);
        return;
      }
      // (evenly in what is seen, which is the ratio; quick at first, settling in)
      this.zoomTo(from * (zoom / from) ** (1 - (1 - done) ** 3));
      glide.frame = requestAnimationFrame(step);
    };
    this.glide = glide;
    // On the way the grid is a layer that is only scaled, not drawn again at every size (it is, sharp, on arriving).
    this.elements.grid().style.willChange = 'transform';
    glide.frame = requestAnimationFrame(step);
  }

  /** A zoom that was on its way stays where it has got to. */
  private endGlide(): void {
    if (!this.glide) return;
    cancelAnimationFrame(this.glide.frame);
    this.glide = undefined;
    const grid = this.elements?.grid();
    if (grid) grid.style.willChange = '';
  }

  /** One stop out (-1) or in (+1) on the zoom buttons' scale: from where a zoom that is on its way is going, so that two presses are two stops. */
  zoomStep(direction: -1 | 1): void {
    const zoom = this.glide?.to ?? this.#zoom();
    // (never further out than the canvas goes: a stop beyond that would be gone to and not arrived at)
    const furthest = Math.min(this.minZoom(), this.#zoom());
    const next =
      direction < 0 ? [...ZOOM_STOPS].reverse().find((stop) => stop < zoom - 0.001) : ZOOM_STOPS.find((stop) => stop > zoom + 0.001);
    if (next !== undefined) this.glideTo(Math.min(MAX_ZOOM, Math.max(furthest, next)));
  }

  /**
   * Ctrl or Cmd with the wheel zooms about the pointer, and so does a pinch on a trackpad, which browsers
   * report as a wheel event with Ctrl. Any other wheel event scrolls as usual. That is so wherever in the
   * window the pointer is: off the canvas (over a toolbar, say), the zoom is about the point of the canvas
   * nearest to it.
   */
  private onWheel(event: WheelEvent): void {
    // (a canvas that stays at its own size leaves the gesture to the page around it)
    if (!(event.ctrlKey || event.metaKey) || !this.elements || this.still()) return;
    event.preventDefault(); // or the browser zooms the whole page
    // over a modal dialog the gesture is for what is in it (the picture shown large zooms itself): the canvas behind stays
    if (event.target instanceof Element && event.target.closest('dialog')) return;
    this.endGlide();
    const bounds = this.elements.scroller().getBoundingClientRect();
    // lines (a mouse wheel in some browsers) are bigger steps than pixels
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * 16;
    this.zoomTo(this.#zoom() * Math.exp(-delta / 100), {
      x: Math.min(bounds.width, Math.max(0, event.clientX - bounds.left)),
      y: Math.min(bounds.height, Math.max(0, event.clientY - bounds.top)),
    });
  }

  /** How the canvas is looked at now: its zoom, and how far it is scrolled at that zoom. Undefined before `attach`. */
  position(): CanvasPosition | undefined {
    const scroller = this.elements?.scroller();
    return scroller && { zoom: this.#zoom(), left: scroller.scrollLeft, top: scroller.scrollTop };
  }

  /**
   * Looks at the canvas as it was looked at before (a `position` of then). Like a zoom, it is on the page only
   * after the next render, once the grid has its zoom and the cells that make it reach that far.
   */
  show(position: CanvasPosition): void {
    if (!this.elements) return;
    this.measure(); // the window's size, which says how many cells that takes, may not have been measured yet
    this.endGlide();
    this.anchor = undefined;
    this.placing = true;
    this.scrollTarget.set({ left: Math.max(0, position.left), top: Math.max(0, position.top) });
    this.#zoom.set(Math.min(MAX_ZOOM, Math.max(this.floor(), position.zoom)));
  }

  /**
   * The canvas was just laid out `by` pixels further right in the window (the Claude panel took its room at
   * the left, or gave it back: negative): scrolled by as much, as far as it goes, what is on it stays where it was.
   */
  shift(by: number): void {
    const scroller = this.elements?.scroller();
    if (scroller) scroller.scrollLeft += by;
  }

  /** Shows the canvas from its top left corner: another part of the document is on it. */
  home(): void {
    this.scrollTarget.set({ left: 0, top: 0 });
    const scroller = this.elements?.scroller();
    if (!scroller) return;
    scroller.scrollLeft = 0;
    scroller.scrollTop = 0;
  }

  /**
   * Turns positions on screen into the grid's own pixels (what is drawn inside the grid is placed in):
   * relative to the grid's corner, with the zoom taken out. The grid is measured once, for as many positions
   * as are then asked about; it is not where it was after anything scrolls or is drawn.
   */
  toGrid(): (point: Point) => Point {
    const bounds = this.elements?.grid().getBoundingClientRect();
    const zoom = this.#zoom();
    return (point) => ({ x: (point.x - (bounds?.left ?? 0)) / zoom, y: (point.y - (bounds?.top ?? 0)) / zoom });
  }
}
