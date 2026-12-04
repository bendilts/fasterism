import { DestroyRef, effect, inject, Injectable, untracked } from '@angular/core';
import { isArray, isNumber, isObject, type ValidatedType } from '@fasterism/shared/validator';
import { isNodeId } from '@fasterism/shared/workflow/ids';
import { WorkflowFile } from '../files/workflow-file';
import { CanvasView } from './canvas-view';
import { WorkflowStore } from './workflow-store';

/** What is remembered of how a workflow was looked at: the composites that were open, outermost first, and the canvas there. */
const isRemembered = isObject({ entered: isArray(isNodeId), zoom: isNumber, left: isNumber, top: isNumber });
type Remembered = ValidatedType<typeof isRemembered>;

/** How long the canvas has to hold still before where it is is written down: a scroll is many events. */
const WRITE_DELAY = 200;

const keyOf = (path: string) => `fasterism.view:${path}`;

/**
 * Remembers where each workflow was being looked at (which composite was open, the zoom, the scroll position),
 * so that reloading the page shows the same place again.
 *
 * It is kept in the tab's session storage, by the workflow's library path: it outlives a reload and coming
 * back from another page, belongs to this tab alone, and is not part of the address, so zooming and scrolling
 * add nothing to the browser's history. Where there is no session storage, nothing is remembered.
 *
 * It belongs to one editor, which says when a workflow has been opened in it (`restore`).
 */
@Injectable()
export class CanvasMemory {
  private readonly view = inject(CanvasView);
  private readonly store = inject(WorkflowStore);
  private readonly file = inject(WorkflowFile);

  /**
   * Nothing is written down before the editor has first put a workflow on the canvas: until then the canvas
   * is at its top left corner, which is not where anybody left it.
   */
  private ready = false;
  /** The latest look at the canvas, and the workflow it is of, until it is written down. */
  private latest: { readonly path: string; readonly remembered: Remembered } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const destroyRef = inject(DestroyRef);
    // the zoom, the composite that is open and the workflow's path (a rename) change without a scroll
    effect(() => {
      this.view.zoom();
      this.store.level();
      this.file.path();
      untracked(() => this.note());
    });
    const onScroll = (event: Event) => {
      if (event.target === this.view.scroller()) this.note();
    };
    // (scroll events do not bubble, and the scroller is not there yet: caught on their way down instead)
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    // a reload does not wait for the timer
    const write = () => this.write();
    window.addEventListener('pagehide', write);
    destroyRef.onDestroy(() => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('pagehide', write);
      // (what was last seen, not what the canvas is now: it may be off the page already)
      this.write();
      this.ready = false;
    });
  }

  /**
   * The workflow of the file has just been put on the canvas: looks at it as it was last looked at, if that
   * is remembered and it still has the composites that were open. Returns whether it does.
   */
  restore(): boolean {
    this.ready = true;
    // (a document that is only looked at for good, the viewer of a shared workflow, is shown from its start each
    // time: whatever was looked at there last was another workflow as likely as not)
    if (this.store.locked()) return false;
    const path = this.file.path();
    const remembered = path === undefined ? undefined : read(path);
    if (!remembered) return false;
    this.store.leaveTo(0);
    for (const id of remembered.entered) this.store.enter(id);
    if (this.store.path().length !== remembered.entered.length) {
      // a composite that was open is gone: the place inside it means nothing in what is around it
      this.store.leaveTo(0);
      return false;
    }
    this.view.show(remembered);
    return true;
  }

  /** Takes note of how the canvas is looked at now, to be written down once it holds still. */
  private note(): void {
    const path = this.file.path();
    const position = this.view.position();
    if (!this.ready || path === undefined || !position) return;
    this.latest = { path, remembered: { entered: this.store.path().map((level) => level.id), ...position } };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.write(), WRITE_DELAY);
  }

  private write(): void {
    clearTimeout(this.timer);
    const latest = this.latest;
    this.latest = undefined;
    if (!latest) return;
    try {
      sessionStorage.setItem(keyOf(latest.path), JSON.stringify(latest.remembered));
    } catch {
      // no storage, or no room in it: the canvas starts from its corner next time
    }
  }
}

function read(path: string): Remembered | undefined {
  try {
    const text = sessionStorage.getItem(keyOf(path));
    const value: unknown = text === null ? undefined : JSON.parse(text);
    return isRemembered(value) ? value : undefined;
  } catch {
    return undefined; // no storage, or not what this wrote
  }
}
