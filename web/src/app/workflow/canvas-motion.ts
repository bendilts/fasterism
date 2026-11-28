import { afterRenderEffect, inject, Injectable, signal } from '@angular/core';
import { WorkflowFile } from '../files/workflow-file';
import { animateOnLayer, EASE_IN, EASE_OUT, MOTION_FAST_MS, MOTION_MS, motionAllowed } from '../motion';
import { Canvas } from './canvas';
import { CanvasView } from './canvas-view';
import type { Point } from './routing/draw';
import { WorkflowStore } from './workflow-store';

/** Where something of the canvas is laid out, in the grid's own pixels: where it is once nothing moves. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What moves: a step, the shade of a frame (which also changes size), a frame's title. */
type Kind = 'step' | 'shade' | 'label';

interface Drawn extends Box {
  readonly kind: Kind;
  readonly element: HTMLElement;
}

/** Beyond this many steps appearing or going in one change (a large paste, or its undo), they do so at once: each would be a layer of its own. */
const MOST_AT_ONCE = 24;

/** Where an element is laid out in the grid: transforms, which is all that moves anything here, leave that as it is. */
function boxIn(grid: HTMLElement, element: HTMLElement): Box {
  let x = 0;
  let y = 0;
  for (let at: Element | null = element; at instanceof HTMLElement && at !== grid; at = at.offsetParent) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return { x, y, width: element.offsetWidth, height: element.offsetHeight };
}

/** How far an element is from where it is laid out, on its way there (its `translate`, which is what moves it). */
function offsetOf(element: HTMLElement): Point {
  const [x, y] = getComputedStyle(element)
    .translate.split(/\s+/)
    .map((part) => Number.parseFloat(part));
  return { x: x !== undefined && Number.isFinite(x) ? x : 0, y: y !== undefined && Number.isFinite(y) ? y : 0 };
}

/**
 * What moves on the canvas when an edit changes where things are (docs/editor.md, "Motion"): a step goes to
 * its new place rather than being there at once, a new step appears and a removed one goes over a moment,
 * and the frames follow theirs. The layout itself is never in between: the page is laid out as the workflow
 * says in the one render, and what was elsewhere before is then drawn where it was and let go, by a transform
 * that runs out (which the compositor does by itself: nothing is laid out or painted again on the way, and
 * each thing that moves is on a layer of its own for as long as it does: `animateOnLayer`).
 *
 * A step that moves to another cell is another element there (the editor's cells are what is kept), so the
 * steps are followed by their ids, not their elements. And the lines cannot follow a step on its way (they
 * are routed, not stretched), so they are taken away as the steps set off and come back as they arrive.
 *
 * Whoever measures the canvas while something moves asks `settled` for where it will be (CanvasLines does).
 *
 * It belongs to one editor, whose grid (`CanvasView`) is what it looks at.
 */
@Injectable()
export class CanvasMotion {
  private readonly canvas = inject(Canvas);
  private readonly view = inject(CanvasView);
  private readonly store = inject(WorkflowStore);
  private readonly file = inject(WorkflowFile);

  /** Everything that was on the canvas when it was last drawn, and where. */
  private drawn = new Map<string, Drawn>();
  /** What that was a drawing of: the layout and the routes (which the room between the cells goes by), and which canvas (the workflow, and the composite of it that is open). */
  private seen: { readonly layout: unknown; readonly routing: unknown; readonly place: string } | undefined;
  /** What is on its way, each with what moves it. */
  private readonly moving = new Map<HTMLElement, Animation>();

  /** Counts the times everything that moved has arrived: what was measured on the way can be measured as it is. */
  readonly #rested = signal(0);
  readonly rested = this.#rested.asReadonly();

  constructor() {
    afterRenderEffect({
      read: () => {
        const layout = this.canvas.layout();
        const routing = this.canvas.routing();
        const place = `${this.file.path() ?? ''}#${this.store.level()}`;
        // (a step that grew by itself moves its neighbours too: that has been seen already, and is only taken note of)
        this.view.resized();
        const grid = this.view.grid();
        if (!grid) return;
        const before = this.drawn;
        const now = this.measure(grid);
        this.drawn = now;
        const changed = this.seen?.layout !== layout || this.seen.routing !== routing;
        const elsewhere = this.seen?.place !== place;
        this.seen = { layout, routing, place };
        if (!changed || !motionAllowed()) return;
        // another canvas altogether (a workflow was opened, a composite entered or left): it appears as a whole
        if (elsewhere) this.appear(grid, MOTION_MS);
        else this.move(grid, before, now);
      },
    });
  }

  /**
   * For a step that is on its way: what turns a position on screen that is within it into the grid's own pixels
   * as they are once it has arrived. Undefined for a step that is where it is laid out, which is measured as it is.
   */
  settled(grid: HTMLElement, step: HTMLElement, zoom: number): ((x: number, y: number) => Point) | undefined {
    if (!this.moving.has(step)) return undefined;
    const shown = step.getBoundingClientRect();
    const place = boxIn(grid, step);
    // (a step that is appearing is drawn a little smaller than it is)
    const scale = (place.width > 0 && shown.width > 0 ? shown.width / (place.width * zoom) : 1) * zoom;
    return (x, y) => ({ x: place.x + (x - shown.left) / scale, y: place.y + (y - shown.top) / scale });
  }

  private measure(grid: HTMLElement): Map<string, Drawn> {
    const now = new Map<string, Drawn>();
    const add = (kind: Kind, selector: string, key: (element: HTMLElement) => string | undefined) => {
      for (const element of grid.querySelectorAll<HTMLElement>(selector)) {
        const id = key(element);
        if (id !== undefined) now.set(`${kind}:${id}`, { kind, element, ...boxIn(grid, element) });
      }
    };
    add('step', 'app-node[data-node]', (element) => element.dataset['node']);
    add('shade', '[data-frame-shade]', (element) => element.dataset['frameShade']);
    add('label', '[data-frame-label]', (element) => element.dataset['frameLabel']);
    return now;
  }

  /** Lets go of what the last edit moved, from where it was; shows what it added, and what it took away going. */
  private move(grid: HTMLElement, before: ReadonlyMap<string, Drawn>, now: ReadonlyMap<string, Drawn>): void {
    const added = [...now].filter(([key]) => !before.has(key)).map(([, drawn]) => drawn);
    const removed = [...before]
      .filter(([key, was]) => !now.has(key) && was.kind === 'step' && !was.element.isConnected)
      .map(([, was]) => was);
    const many = added.length + removed.length > MOST_AT_ONCE;
    let slid = false;
    for (const [key, drawn] of now) {
      const was = before.get(key);
      if (!was) continue;
      // (from where it is seen, which is not where it was laid out if it was still on its way)
      const underway = was.element === drawn.element && this.moving.has(drawn.element) ? offsetOf(drawn.element) : { x: 0, y: 0 };
      const dx = was.x + underway.x - drawn.x;
      const dy = was.y + underway.y - drawn.y;
      const resized = drawn.kind === 'shade' && (was.width !== drawn.width || was.height !== drawn.height);
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && !resized) continue;
      slid ||= drawn.kind === 'step';
      const from: Keyframe = { translate: `${dx}px ${dy}px` };
      const to: Keyframe = { translate: '0px 0px' };
      if (resized && drawn.width > 0 && drawn.height > 0) {
        // a frame around other cells: its shade is drawn at the size it was, from its corner, and let go
        Object.assign(from, { scale: `${was.width / drawn.width} ${was.height / drawn.height}`, transformOrigin: '0 0' });
        Object.assign(to, { scale: '1 1', transformOrigin: '0 0' });
      }
      this.animate(drawn.element, [from, to], { duration: MOTION_MS, easing: EASE_OUT });
    }
    if (!many) {
      for (const drawn of added) {
        const from: Keyframe = drawn.kind === 'step' ? { opacity: 0, scale: '0.97' } : { opacity: 0 };
        this.animate(drawn.element, [from, { opacity: 1, scale: '1' }], { duration: MOTION_MS, easing: EASE_OUT });
      }
      for (const was of removed) this.leave(grid, was);
    }
    // the lines are where the steps will be: not seen while the steps are not there yet
    if (slid) {
      for (const lines of grid.querySelectorAll<HTMLElement>('app-lines, app-link-overlay')) {
        animateOnLayer(lines, [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], {
          duration: MOTION_MS + 90,
          easing: 'linear',
        });
      }
    }
  }

  /** The whole canvas appears. */
  private appear(grid: HTMLElement, duration: number): void {
    for (const animation of [...this.moving.values()]) animation.cancel();
    grid.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: EASE_OUT });
  }

  /** Moves an element, in place of whatever moved it until now. */
  private animate(element: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
    this.moving.get(element)?.cancel();
    const animation = animateOnLayer(element, keyframes, options, (over) => {
      if (this.moving.get(element) !== over) return;
      this.moving.delete(element);
      if (this.moving.size === 0) this.#rested.update((count) => count + 1);
    });
    this.moving.set(element, animation);
  }

  /**
   * A step that was removed is seen going: its element, which is no longer anybody's, is put back where it was
   * (over the grid, in nobody's way, and no step to anything that looks for steps) for as long as that takes.
   */
  private leave(grid: HTMLElement, was: Drawn): void {
    const ghost = was.element;
    ghost.removeAttribute('data-node');
    ghost.removeAttribute('tabindex');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.classList.remove('moving');
    Object.assign(ghost.style, {
      position: 'absolute',
      left: `${was.x}px`,
      top: `${was.y}px`,
      width: `${was.width}px`,
      height: `${was.height}px`,
      margin: '0',
      pointerEvents: 'none',
    });
    grid.append(ghost);
    animateOnLayer(
      ghost,
      [
        { opacity: 1, scale: '1' },
        { opacity: 0, scale: '0.97' },
      ],
      { duration: MOTION_FAST_MS, easing: EASE_IN, fill: 'forwards' },
      () => ghost.remove(),
    );
  }
}
