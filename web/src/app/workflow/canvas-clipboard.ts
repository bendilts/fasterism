import { afterNextRender, inject, Injectable, Injector } from '@angular/core';
import { copiedFromText, copiedText, copySteps } from '@fasterism/shared/workflow/clipboard';
import { pasteSteps, removeItems, type WorkflowEdit } from '@fasterism/shared/workflow/edit';
import { isEdgeId, isNodeId, type NodeId } from '@fasterism/shared/workflow/ids';
import { carriedFrames, framesOf, movedSteps, placed } from '@fasterism/shared/workflow/layout';
import { editsText } from './canvas-keys';
import { Selection } from './selection';
import { WorkflowStore } from './workflow-store';

/** What copying and pasting need of the page. The editor is this. */
export interface ClipboardSurface {
  /** The cell of the grid the pointer is over, counted from 0; undefined while it is not over the grid. */
  pointerCell(): { readonly column: number; readonly row: number } | undefined;
  /** Puts the keyboard focus on a step of the page. */
  focusStep(id: NodeId): void;
}

/** `edit`, called a cut: "Remove Files" reads "Cut Files". */
function asCut(edit: WorkflowEdit): WorkflowEdit {
  return (workflow) => {
    const result = edit(workflow);
    return { workflow: result.workflow, label: result.label.replace(/^Remove/, 'Cut') };
  };
}

/**
 * Copy, cut and paste of steps on the canvas. The editor hands it the browser's own copy, cut and paste events
 * (Ctrl/Cmd+C, X and V, or the browser's Edit menu), from anywhere on the page.
 *
 * Copying puts the selected steps on the clipboard, with their settings and the lines between them
 * (`copySteps`), as text: so they can be pasted into this workflow, into the inside of a composite, into
 * another workflow, or into another window. Cutting copies them and removes them, as one edit. A selection of
 * lines alone is nothing to copy: a line is copied with the steps at both its ends.
 *
 * Pasting puts them down as one edit (`pasteSteps`): at the cell the pointer is over, or below everything
 * while the pointer is not over the canvas. What was pasted is then what is selected, and the focus is on the
 * first of it, which also brings it into view.
 *
 * None of this is for a box to type in, or for text that is highlighted on the page (the log of a step, a
 * write-up): there the clipboard is the text's.
 */
@Injectable()
export class CanvasClipboard {
  private readonly store = inject(WorkflowStore);
  private readonly selection = inject(Selection);
  private readonly injector = inject(Injector);
  private surface: ClipboardSurface | undefined;

  attach(surface: ClipboardSurface): void {
    this.surface = surface;
  }

  /** Whether a copy or cut is of the selected steps: not in a box to type in, and with no text highlighted. */
  private ofSteps(event: ClipboardEvent): boolean {
    if (editsText(event.target)) return false;
    // optional call: not every DOM has it
    const highlighted = document.getSelection?.();
    return !highlighted || highlighted.isCollapsed || highlighted.toString() === '';
  }

  /** A copy anywhere on the page: the selected steps and frames go on the clipboard (a frame with what is in it). Says whether they did. */
  copy(event: ClipboardEvent): boolean {
    if (!this.ofSteps(event) || !event.clipboardData) return false;
    const copied = copySteps(this.store.workflow(), this.selection.nodes(), this.selection.frames());
    if (!copied) return false;
    event.clipboardData.setData('text/plain', copiedText(copied));
    event.preventDefault();
    return true;
  }

  /**
   * A cut: a copy, and then what was copied is removed: the steps, with the lines on them, and the frames that
   * went with them. Of a version that is only looked at, nothing is cut.
   */
  cut(event: ClipboardEvent): void {
    if (this.store.readOnly()) return;
    const { layout } = this.store.workflow();
    const nodes = movedSteps(layout, this.selection.nodes(), this.selection.frames());
    const frames = carriedFrames(layout, nodes, this.selection.frames()).keys();
    if (this.copy(event)) this.store.apply(asCut(removeItems({ nodes, edges: [], frames })));
  }

  /**
   * A paste, not into a box to type in. If what is on the clipboard is copied steps they are put on the
   * canvas; says whether it was.
   */
  paste(event: ClipboardEvent): boolean {
    const copied = copiedFromText(event.clipboardData?.getData('text/plain') ?? '');
    if (!copied) return false;
    event.preventDefault();
    const before = this.store.workflow().graph;
    const framesBefore = this.store.workflow().layout.frames ?? {};
    this.store.apply(pasteSteps(copied, { at: this.surface?.pointerCell(), inside: this.store.path().length > 0 }));
    const { graph, layout } = this.store.workflow();
    const nodes = placed(layout)
      .map((step) => step.id)
      .filter((id) => !Object.hasOwn(before.nodes, id));
    const frames = framesOf(layout)
      .map(([id]) => id)
      .filter((id) => !Object.hasOwn(framesBefore, id));
    const [first] = nodes;
    if (first === undefined && frames.length === 0) return true; // nothing of it can be here (Input and Output steps, outside a composite)
    const edges = Object.keys(graph.edges)
      .filter(isEdgeId)
      .filter((id) => !Object.hasOwn(before.edges, id));
    this.selection.set(nodes.filter(isNodeId), edges, frames);
    if (first !== undefined) afterNextRender(() => this.surface?.focusStep(first), { injector: this.injector });
    return true;
  }
}
