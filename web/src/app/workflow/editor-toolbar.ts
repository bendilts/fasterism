import { Component, computed, inject, input, output } from '@angular/core';
import { ImageChecks } from '../checks/image-checks';
import { ClaudePanel } from '../claude/claude-panel';
import { Generations } from '../execution/generations';
import { WorkflowFile } from '../files/workflow-file';
import { HoverHelp } from './hover-help';
import {
  addFrame,
  frameAround,
  groupProblem,
  groupSteps,
  ungroupProblem,
  ungroupStep,
  type WorkflowEdit,
} from '@fasterism/shared/workflow/edit';
import { isFrameId, type NodeId } from '@fasterism/shared/workflow/ids';
import { frameProblem, placed } from '@fasterism/shared/workflow/layout';
import { tidyLayout } from '@fasterism/shared/workflow/tidy';
import { MAX_ZOOM } from './canvas-view';
import { Selection } from './selection';
import { UserFilters } from './user-filters';
import { WorkflowStore } from './workflow-store';

/**
 * The bar above the canvas. At its two ends are the buttons of the panels, each at the side of the window its
 * panel is: Claude's mark first (the Claude panel, at the left: claude-panel.ts), and last the workflow history and
 * the execution history (the one panel on the right: opening one closes the other), the latter with the number
 * of generations queued or running. Between them: undo and redo, "Clean up", "Make composite", "Frame" (a frame around the steps
 * selected: docs/editor.md, "Frames"), "Help" (whether a setting's help comes
 * up when the pointer is on its name: hover-help.ts), and the zoom. Its buttons are always
 * there, and disabled while there is nothing for them to do: none comes and goes. "Make composite" is "Expand
 * composite", its opposite, while one composite step is all that is selected. The history is the store's;
 * the zoom is the editor's, which is only asked to change it.
 */
@Component({
  selector: 'app-editor-toolbar',
  styleUrl: './editor-toolbar.scss',
  templateUrl: './editor-toolbar.html',
  host: { class: 'toolbar', '[class.afloat]': 'store.locked()' },
})
export class EditorToolbar {
  /** How large the canvas is drawn: 1 is actual size. */
  readonly zoom = input.required<number>();
  /** The furthest out it zooms. */
  readonly minZoom = input.required<number>();
  /** One stop out (-1) or in (+1). */
  readonly zoomStep = output<-1 | 1>();
  /** Back to actual size. */
  readonly zoomReset = output<void>();

  protected readonly store = inject(WorkflowStore);
  protected readonly hoverHelp = inject(HoverHelp);
  protected readonly claude = inject(ClaudePanel);
  protected readonly generations = inject(Generations);
  protected readonly file = inject(WorkflowFile);
  protected readonly checks = inject(ImageChecks);
  private readonly selection = inject(Selection);
  private readonly userFilters = inject(UserFilters);
  protected readonly maxZoom = MAX_ZOOM;
  protected readonly zoomPercent = computed(() => `${Math.round(this.zoom() * 100)}%`);
  /** Whether there is anything on the canvas to lay out, and it may be changed. */
  protected readonly canTidy = computed(() => !this.store.readOnly() && Object.keys(this.store.workflow().graph.nodes).length > 0);
  /**
   * Why the steps selected cannot be made into one composite step, or undefined if they can: it takes two or
   * more, with no other step between them (groupProblem), in a workflow that may be changed.
   */
  protected readonly groupProblem = computed(() =>
    this.store.readOnly() ? 'this version is only being looked at' : groupProblem(this.store.workflow(), this.selection.nodes()),
  );

  /** The composite step that is all that is selected, if the steps inside it can be put in its place (ungroupProblem). */
  protected readonly expandable = computed((): NodeId | undefined => {
    const nodes = this.selection.nodes();
    const [id] = nodes;
    if (this.store.readOnly() || nodes.size !== 1 || id === undefined) return undefined;
    return ungroupProblem(this.store.workflow(), id) === undefined ? id : undefined;
  });

  /**
   * Why there cannot be a frame around the steps selected, or undefined if there can: it takes a step or more,
   * and the rectangle around them may not share a cell with another frame nor cut a step in two (frameProblem).
   */
  protected readonly frameProblem = computed(() => {
    if (this.store.readOnly()) return 'this version is only being looked at';
    const { layout } = this.store.workflow();
    const box = frameAround(layout, this.selection.nodes());
    return box ? frameProblem(layout, box) : 'select the steps to put a frame around first';
  });

  /**
   * Puts a frame around the steps selected, where they are, as one edit: the rectangle of cells around them,
   * so whatever else is in it is in the frame too. The frame is then what is selected, with its title to be typed.
   */
  protected frame(): void {
    const before = this.store.workflow().layout;
    const box = frameAround(before, this.selection.nodes());
    if (!box) return;
    this.store.apply(addFrame(box));
    const made = Object.keys(this.store.workflow().layout.frames ?? {}).find((id) => !Object.hasOwn(before.frames ?? {}, id));
    if (!isFrameId(made)) return;
    this.selection.set([], [], [made]);
    this.selection.renaming.set(made);
  }

  /** Shows or hides the workflow history (which takes the place of the execution history: WorkflowFile.openHistory). */
  protected toggleSaves(): void {
    if (this.file.historyOpen()) this.file.closeHistory();
    else {
      this.checks.open.set(false);
      this.file.openHistory();
    }
  }

  /** Shows or hides the execution history, in the place of the workflow history if that is showing. */
  protected toggleRuns(): void {
    const open = !this.generations.open();
    if (open && this.file.historyOpen()) this.file.closeHistory();
    if (open) this.checks.open.set(false);
    this.generations.open.set(open);
  }

  /** Shows or hides the checks (docs/checks.md), in the place of either history. */
  protected toggleChecks(): void {
    const open = !this.checks.open();
    if (open) {
      if (this.file.historyOpen()) this.file.closeHistory();
      this.generations.open.set(false);
    }
    this.checks.open.set(open);
  }

  /** Lays out anew what is on the canvas (the workflow, or the inside of the composite that is open), as one edit. */
  protected tidy(): void {
    this.store.apply(tidyLayout(this.userFilters.filters()));
  }

  /**
   * Makes one composite step of the steps selected, as one edit. The canvas stays where it is, with the new
   * step selected in their place: it is opened like any other composite.
   */
  protected group(): void {
    this.applySelecting(groupSteps(this.selection.nodes()));
  }

  /** Puts the steps inside a composite step in its place, as one edit, and selects them. */
  protected ungroup(id: NodeId): void {
    this.applySelecting(ungroupStep(id));
  }

  /** Makes an edit and selects the steps it put on the canvas. */
  private applySelecting(edit: WorkflowEdit): void {
    const before = this.store.workflow().graph.nodes;
    this.store.apply(edit);
    const added = placed(this.store.workflow().layout).filter((step) => !Object.hasOwn(before, step.id));
    if (added.length > 0) {
      const ids = added.map((step) => step.id);
      this.selection.set(ids, []);
    }
  }
}
