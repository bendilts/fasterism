import { afterNextRender, computed, inject, Injectable, Injector, signal } from '@angular/core';
import { moveSteps, removeItems, resizeStep } from '@fasterism/shared/workflow/edit';
import { MAX_SPAN, movedSteps } from '@fasterism/shared/workflow/layout';
import { isEdgeId, isNodeId, type NodeId } from '@fasterism/shared/workflow/ids';
import { Canvas } from './canvas';
import { CanvasPointer } from './canvas-pointer';
import { entry } from './lookup';
import { dropTarget } from './moving';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

/** The types of input that are typed into: there, Backspace and Ctrl/Cmd+Z belong to the box. A slider or a checkbox has no text to undo. */
const TEXT_INPUTS: ReadonlySet<string> = new Set([
  'text',
  'search',
  'number',
  'url',
  'email',
  'password',
  'tel',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
]);

export function editsText(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return TEXT_INPUTS.has(target.type);
  return target instanceof HTMLElement && target.isContentEditable;
}

/** The four ways an arrow key points, as steps across and down the grid. */
const ARROWS: Readonly<Record<string, { readonly dx: number; readonly dy: number }>> = {
  ArrowLeft: { dx: -1, dy: 0 },
  ArrowRight: { dx: 1, dy: 0 },
  ArrowUp: { dx: 0, dy: -1 },
  ArrowDown: { dx: 0, dy: 1 },
};

interface Place {
  readonly column: number;
  readonly row: number;
}

/**
 * The step an arrow key leads to from `from`: the nearest one that way in its own row (or column, for up and
 * down); if there is none, the nearest row (or column) that way that has a step, and in it the step nearest to
 * straight ahead. Undefined if no step lies that way at all.
 */
export function neighbour(
  places: ReadonlyMap<NodeId, Place>,
  from: NodeId,
  { dx, dy }: { readonly dx: number; readonly dy: number },
): NodeId | undefined {
  const here = places.get(from);
  if (!here) return undefined;
  let best: { readonly id: NodeId; readonly ahead: number; readonly aside: number } | undefined;
  for (const [id, place] of places) {
    const across = place.column - here.column;
    const down = place.row - here.row;
    const ahead = dx !== 0 ? across * dx : down * dy;
    const aside = Math.abs(dx !== 0 ? down : across);
    if (ahead <= 0) continue;
    // straight ahead before anything else; then the nearer line of the grid, and in it the nearer step
    const straight = aside === 0;
    const better = !best
      ? true
      : straight !== (best.aside === 0)
        ? straight
        : straight
          ? ahead < best.ahead
          : ahead < best.ahead || (ahead === best.ahead && aside < best.aside);
    if (better) best = { id, ahead, aside };
  }
  return best?.id;
}

/**
 * Which of Z and Y a key is, for undo and redo; undefined for any other key.
 *
 * The letter the key types is what counts, wherever the key is: Dvorak has Z where QWERTY has the slash, and
 * AZERTY where it has W. Only on a layout that types another script (Cyrillic, Greek, Hebrew, Arabic) is there
 * no Z to type: there, and only for a key that types a letter of that script, the key in the place where
 * QWERTY has Z or Y counts, which is where the shortcut is on those keyboards.
 */
function undoKey(event: KeyboardEvent): 'z' | 'y' | undefined {
  const key = event.key.toLowerCase();
  if (key === 'z' || key === 'y') return key;
  if (!/^\p{L}$/u.test(event.key) || /^\p{Script=Latin}$/u.test(event.key)) return undefined;
  return event.code === 'KeyZ' ? 'z' : event.code === 'KeyY' ? 'y' : undefined;
}

/** What the keyboard's doings need of the page. The editor is this. */
export interface KeySurface {
  /** The element the canvas scrolls in: the keys that act on the selection count only there. */
  scroller(): HTMLElement | undefined;
  /** Puts the keyboard focus on a step of the page. */
  focusStep(id: NodeId): void;
}

/**
 * The keyboard on the canvas. The editor hands it every key pressed anywhere on the page (`key`); what it does
 * with one depends on where the focus is:
 *
 *  - anywhere but in a box to type in: Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes;
 *  - on the canvas (a step, a line, the canvas itself) or nowhere (`<body>`): Delete or Backspace removes
 *    everything selected, as one edit. Not with the focus on a control, in a step or outside the canvas: a
 *    Backspace on a drop-down, a checkbox or a toolbar button is not about the selection;
 *  - on a step: Enter or Space selects it (with Shift, Ctrl or Cmd: adds it or takes it out, as a click does),
 *    the arrow keys go to the neighbouring step (`neighbour`), Home and End to the first and the last, and
 *    Alt with an arrow key moves the selected steps one cell that way (`nudge`), and Alt and Shift with the
 *    up or down arrow makes the step span a row fewer or a row more (`resizeStep`);
 *  - on a line: Enter or Space selects it the same way.
 * Escape ends a drag without doing anything, or else clears the selection. During a drag no other key does
 * anything: it was begun on the workflow as it is, and what is dragged must still be there when it is dropped.
 *
 * One step at a time is where Tab stops (`tabStop`): the one the focus was on last. From it the arrow keys
 * reach the others, so that Tab goes through one step's controls and on, not through every step of the canvas.
 */
@Injectable()
export class CanvasKeys {
  private readonly store = inject(WorkflowStore);
  private readonly canvas = inject(Canvas);
  private readonly selection = inject(Selection);
  private readonly pointer = inject(CanvasPointer);
  private readonly injector = inject(Injector);
  private surface: KeySurface | undefined;

  /** The step the keyboard focus is on, or was on last. */
  readonly #current = signal<NodeId | undefined>(undefined);
  /** The one step Tab stops at: the one the focus was on last, or else the first. */
  readonly tabStop = computed((): NodeId | undefined => {
    const places = this.canvas.places();
    const current = this.#current();
    if (current !== undefined && places.has(current)) return current;
    const [first] = places.keys();
    return first;
  });

  attach(surface: KeySurface): void {
    this.surface = surface;
  }

  /** The focus went to something on the canvas: if it is a step, or in one, that step is where Tab stops from now on. */
  focused(target: EventTarget | null): void {
    const id = target instanceof Element ? target.closest<HTMLElement>('app-node')?.dataset['node'] : undefined;
    if (isNodeId(id)) this.#current.set(id);
  }

  /** Whether the keys that act on the selection are meant for it: the focus is on the canvas, or on nothing. */
  private onCanvas(target: EventTarget | null): boolean {
    if (target === null || target === document || target === document.body) return true;
    const scroller = this.surface?.scroller();
    if (!(target instanceof Element) || !scroller?.contains(target)) return false;
    // (of a frame, its title is on the canvas like a step; the box its title is typed in and its colours are controls)
    if (editsText(target) || (target.closest('app-frames') !== null && !target.matches('.title'))) return false;
    // a step itself, or what is around the steps (a line, the + of a cell, which is where the focus is left by a
    // rectangle drawn from an empty cell); not a control in a step
    const step = target.closest('app-node');
    return step === null || step === target;
  }

  /** A key was pressed, anywhere on the page. `popup`: the tool search or another popup of the canvas is open, and has the keys. */
  key(event: KeyboardEvent, popup: boolean): void {
    if (this.store.readOnly()) return; // an earlier version is on the canvas: there is nothing to delete or undo
    const busy = this.pointer.busy();
    if (event.key === 'Escape') {
      if (busy) this.pointer.cancel();
      else if (!editsText(event.target) && !popup) this.selection.clear();
      return;
    }
    if (busy || popup) return;
    const command = event.metaKey || event.ctrlKey;
    if ((event.key === 'Delete' || event.key === 'Backspace') && !command && !event.altKey) {
      if (!this.onCanvas(event.target) || this.selection.empty()) return;
      event.preventDefault();
      this.store.apply(removeItems({ nodes: this.selection.nodes(), edges: this.selection.edges(), frames: this.selection.frames() }));
      return;
    }
    if (command && !event.altKey) {
      const letter = undoKey(event);
      const redo = (letter === 'z' && event.shiftKey) || (letter === 'y' && !event.shiftKey);
      if ((redo || letter === 'z') && !editsText(event.target)) {
        event.preventDefault();
        if (redo) this.store.redo();
        else this.store.undo();
        return;
      }
    }
    const target = event.target;
    if (!(target instanceof Element) || !this.surface?.scroller()?.contains(target)) return;
    const step = target.matches('app-node') && target instanceof HTMLElement ? target.dataset['node'] : undefined;
    if (isNodeId(step)) this.stepKey(event, step);
    const line = target instanceof SVGElement ? target.dataset['hit'] : undefined;
    if (isEdgeId(line) && (event.key === 'Enter' || event.key === ' ') && !event.altKey) {
      event.preventDefault();
      if (event.shiftKey || command) this.selection.toggle({ edge: line });
      else this.selection.set([], [line]);
    }
  }

  /** A key was pressed with the focus on a step itself (not on something in it). */
  private stepKey(event: KeyboardEvent, id: NodeId): void {
    const command = event.metaKey || event.ctrlKey;
    if ((event.key === 'Enter' || event.key === ' ') && !event.altKey) {
      event.preventDefault(); // Space would scroll the canvas
      if (event.shiftKey || command) this.selection.toggle({ node: id });
      else this.selection.set([id], []);
      return;
    }
    const arrow = entry(ARROWS, event.key);
    // Alt and Shift with the up or down arrow: the step spans a row fewer, or a row more
    if (arrow && arrow.dy !== 0 && event.altKey && event.shiftKey && !command) {
      event.preventDefault();
      const span = (this.canvas.places().get(id)?.span ?? 1) + arrow.dy;
      if (span >= 1 && span <= MAX_SPAN) this.store.apply(resizeStep(id, span));
      afterNextRender(() => this.surface?.focusStep(id), { injector: this.injector });
      return;
    }
    if (command || event.shiftKey) return;
    if (arrow && event.altKey) {
      event.preventDefault();
      this.nudge(id, arrow);
      return;
    }
    if (event.altKey) return;
    const places = this.canvas.places();
    const to = arrow
      ? neighbour(places, id, arrow)
      : event.key === 'Home'
        ? [...places.keys()][0]
        : event.key === 'End'
          ? [...places.keys()].at(-1)
          : undefined;
    if (!arrow && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault(); // the arrow keys would scroll the canvas
    if (to !== undefined) this.surface?.focusStep(to);
  }

  /**
   * Moves steps one cell across or down, as the one edit `moveSteps`: the selected ones, and the selected
   * frames with what is in them, if the step the focus is on is among them, or else that step alone, which is then what is selected (as when a step that is not
   * selected is dragged). It is the drop a drag would make with the pointer in the next cell that way
   * (moving.ts): a free cell is simply the place; a step that stays there is pushed right, and moving right
   * goes past it, into the cell after it, as a drop on the right half of its cell does.
   */
  private nudge(id: NodeId, { dx, dy }: { readonly dx: number; readonly dy: number }): void {
    if (!this.selection.nodes().has(id)) this.selection.set([id], []);
    const frames = this.selection.frames();
    const moved = movedSteps(this.canvas.layout(), this.selection.nodes(), frames);
    const from = this.canvas.places().get(id);
    if (!from) return;
    const to = { column: from.column + dx, row: from.row + dy };
    if (to.column < 0 || to.row < 0) return; // the grid ends there
    this.store.apply(moveSteps(moved, id, dropTarget(this.canvas.layout(), moved, { ...to, fx: dx > 0 ? 0.75 : 0.25, fy: 0.5 }), frames));
    // the step is drawn anew in its new cell: the focus goes with it
    afterNextRender(() => this.surface?.focusStep(id), { injector: this.injector });
  }
}
