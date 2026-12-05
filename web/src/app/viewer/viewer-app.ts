import { Component, DestroyRef, computed, effect, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { WorkflowFile } from '../files/workflow-file';
import { EditorPage } from '../workflow/editor';
import { WorkflowStore } from '../workflow/workflow-store';
import { backPath, insidePath, stepPath, VIEWED_PATH } from './stand-in';

/** What the viewer of one step says to the page that frames it (`postMessage`, to its own site only). */
export const STEP_SIZE = 'fasterism-viewer-step-size';
export const STEP_OPENED = 'fasterism-viewer-step-opened';

/**
 * The viewer of a shared workflow (docs/sharing.md, "The viewer"): the editor and little around it, its
 * document locked. It scrolls and zooms, composites open, the pictures enlarge; nothing is changed, generated
 * or saved. In a frame of a page that says what it is, it is the editor alone; shown on its own, it has a bar
 * that says so itself: the app's name, the workflow's title, how much there is of it, and the way back. With
 * `?inside=` it shows one composite of the workflow and nothing around it (`WorkflowStore.confine`).
 */
@Component({
  selector: 'app-viewer',
  imports: [EditorPage],
  template: `
    @if (alone) {
      <header>
        <span class="brand"
          ><img src="icon.svg" alt="" width="22" height="22" /><span class="wordmark"><span class="aperture">f/</span>asterism</span></span
        >
        <h1 [title]="title()">{{ title() || 'Workflow' }}</h1>
        @if (inside || step) {
          <span class="about">read-only</span>
        } @else {
          <span
            class="about"
            title="This is how the image was made, step by step. Nothing here can be changed: import the workflow into Fasterism for that."
          >
            {{ steps() }} steps · read-only
          </span>
        }
        @if (back) {
          <a [href]="back">← Back</a>
        }
      </header>
    }
    @if (lost()) {
      <p class="lost" role="alert">This composite is not in the workflow it was published from.</p>
    } @else {
      <app-editor [path]="path" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100vh;
    }
    app-editor {
      flex: 1 1 0;
      min-height: 0;
    }
    .lost {
      margin: auto;
      padding: 2rem;
      opacity: 0.7;
    }
    header {
      display: flex;
      flex: none;
      align-items: center;
      gap: 1rem;
      padding: 0.6rem 1rem;
      border-bottom: 1px solid var(--border);
    }
    .brand {
      display: flex;
      flex: none;
      align-items: center;
      gap: 0.5rem;
      font-size: 1.1rem;
    }
    .wordmark {
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .aperture {
      color: var(--brand-gold);
      font-weight: 300;
    }
    h1 {
      flex: 1 1 0;
      min-width: 0;
      margin: 0;
      overflow: hidden;
      font-size: 1.1rem;
      text-align: center;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .about {
      flex: none;
      opacity: 0.6;
      font-size: 0.85rem;
      cursor: help;
    }
    a {
      flex: none;
      color: inherit;
      font-size: 0.9rem;
    }
  `,
})
export class ViewerApp {
  private readonly store = inject(WorkflowStore);
  private readonly file = inject(WorkflowFile);
  protected readonly path = VIEWED_PATH;
  /** Whether the viewer is the whole of its window, and not in a frame of a page that says what it shows. */
  protected readonly alone = globalThis.self === globalThis.top;
  protected readonly back = backPath(globalThis.location);
  /** The composite the viewer is confined to (`?inside=`): one the site published on its own, shown as its workflow used it. */
  protected readonly inside = insidePath(globalThis.location);
  protected readonly title = () => (this.inside ? this.store.path()[this.inside.length - 1]?.name : this.store.document().title);
  /** The workflow is there, and has no such composite: rather nothing than the rest of the workflow in its place. */
  protected readonly lost = computed(
    () =>
      this.inside !== undefined &&
      !this.file.loading() &&
      this.file.path() !== undefined &&
      this.file.loadError() === undefined &&
      this.store.path().length < this.inside.length,
  );
  /**
   * The one composite step the viewer shows from outside (`?step=`): what the stand-in made the workflow of. In a
   * frame, the page around it is told how large the step is (`STEP_SIZE`), to make the frame that large, and
   * told when whoever looks asks for the step's inside (`STEP_OPENED`), which the page shows elsewhere: the
   * step itself stays what is shown here.
   */
  protected readonly step = stepPath(globalThis.location);
  /** How many steps are on the canvas of the workflow itself, a composite counted as one. */
  protected readonly steps = () => Object.keys(this.store.document().graph.nodes).length;

  constructor() {
    this.store.locked.set(true);
    if (this.inside) this.store.confine(this.inside);
    const document = inject(DOCUMENT);
    if (this.step) this.showStepAlone(document);
    // (the tab is called what the workflow is)
    effect(() => {
      const title = this.title();
      document.title = title ? `${title} · Fasterism` : 'Fasterism workflow';
    });
  }

  /** The viewer of one step alone: nothing but the step in its frame, whose page is told how large it is. */
  private showStepAlone(document: Document): void {
    const framed = !this.alone;
    this.store.single.set(true);
    // (the zoom is of no use around one step in a frame made to fit it: styles.scss)
    if (framed) document.documentElement.classList.add('viewer-step');
    const tell = (message: object): void => {
      if (framed) globalThis.parent.postMessage(message, globalThis.location.origin);
    };
    // the step's inside is not shown here: asked for, the page is told, and the step stays
    effect(() => {
      if (this.store.path().length === 0) return;
      this.store.leaveTo(0);
      tell({ type: STEP_OPENED });
    });
    if (!framed || typeof ResizeObserver === 'undefined') return;
    // The step's place and size, once it is drawn and whenever it changes (a picture arriving, a font): the
    // frame's size with as much room right of the step and under it as the canvas leaves left of it and above,
    // and how much that is (`left`, `top`), for a page that wants the step at an edge of its own.
    let watched: Element | undefined;
    const sizes = new ResizeObserver(() => {
      const box = watched?.getBoundingClientRect();
      if (box && box.width > 0)
        tell({
          type: STEP_SIZE,
          left: Math.floor(box.left),
          top: Math.floor(box.top),
          width: Math.ceil(box.right + box.left),
          height: Math.ceil(box.bottom + box.top),
        });
    });
    const drawn = new MutationObserver(() => {
      const node = document.querySelector('app-node');
      if (!node || node === watched) return;
      watched = node;
      sizes.disconnect();
      sizes.observe(node);
    });
    drawn.observe(document.body, { childList: true, subtree: true });
    inject(DestroyRef).onDestroy(() => {
      drawn.disconnect();
      sizes.disconnect();
    });
  }
}
