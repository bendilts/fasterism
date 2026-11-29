import { computed, Directive, inject, input, type Signal } from '@angular/core';
import { interior, setParam, type WorkflowEdit } from '@fasterism/shared/workflow/edit';
import type { ReadonlyStepNode } from '@fasterism/shared/workflow/graph';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import type { ToolId } from '@fasterism/shared/tool/registry';
import type { ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';
import { WorkflowStore } from './workflow-store';

/** The step of one particular tool, with that tool's settings as its `params`. */
export type StepFor<Id extends ToolId> = Extract<ReadonlyStepNode, { tool: Id }>;

/**
 * A step body shown on a composite step instead of in its own step's frame: the step is somewhere inside that
 * composite, which shows a setting of it as its own (CompositeStep). The body then stands beside the composite's
 * settings, and everything it changes is changed in the step it is the body of.
 */
export interface HostedStep {
  /** The composites between the canvas and the step: the composite step on the canvas, then any inside it on the way in. */
  readonly within: readonly NodeId[];
  /** Only the body's live preview is wanted (the settings that matter are on the composite); otherwise all of it. */
  readonly previewOnly: boolean;
  /** Settings of the step that are being dragged on the composite just now (a slider), by field: to be sketched, not kept. */
  readonly drafts: Signal<Readonly<Record<string, unknown>>>;
  /** Tells the composite what a drag on the preview has the step's settings at, by field; undefined when it is over. */
  readonly sketch: (values: Readonly<Record<string, unknown>> | undefined) => void;
  /** The preview has done its job (the step has been generated). */
  readonly close: () => void;
  /**
   * Makes a change to the step, given as made where the step is (the workflow it is in): the composite makes it,
   * with every setting it shows that the change touched set alike everywhere it stands for (`insideCompositeTogether`).
   */
  readonly apply: (edit: WorkflowEdit) => void;
}

/**
 * What every component that shows the inside of a step extends: the settings area of a node. The frame around
 * it (title, ports, delete button) is NodeFrame's business; which component shows which tool is decided in
 * step-registry.ts.
 */
@Directive()
export abstract class StepBody<S extends ReadonlyStepNode = ReadonlyStepNode> {
  readonly nodeId = input.required<NodeId>();
  readonly step = input.required<S>();
  /** Set when the body is shown on a composite the step is inside of, not in the step's own frame. */
  readonly hosted = input<HostedStep>();

  protected readonly store = inject(WorkflowStore);

  /** The composites between the canvas and the step: none, unless the body is hosted. */
  protected readonly within = computed((): readonly NodeId[] => this.hosted()?.within ?? []);
  /** The workflow the step is in: what is on the canvas, or for a hosted body the inside of the composite it is in. Undefined if that is gone. */
  protected readonly around = computed((): ReadonlyWorkflow | undefined => {
    let workflow: ReadonlyWorkflow | undefined = this.store.workflow();
    for (const id of this.within()) workflow = workflow && interior(workflow, id);
    return workflow;
  });

  /** Makes a change to the workflow the step is in (an undoable edit). */
  protected apply(edit: WorkflowEdit): void {
    const hosted = this.hosted();
    if (hosted) hosted.apply(edit);
    else this.store.apply(edit);
  }

  /** Changes one setting of this step (an undoable edit). The value must be valid for the field. */
  protected setParam(field: string, value: unknown): void {
    this.apply(setParam(this.nodeId(), field, value));
  }
}
