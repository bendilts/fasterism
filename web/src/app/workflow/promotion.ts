import { computed, inject, Injectable, InjectionToken } from '@angular/core';
import { EditError, promoteSetting, setPromotedRange } from '@fasterism/shared/workflow/edit';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { promotedKey, promotedNames, type FilterTake, type PromotedRange } from '@fasterism/shared/workflow/promoted';
import { WorkflowStore } from './workflow-store';

/** The step a setting is shown in: given by the frame of each step of the canvas (NodeFrame) to what is inside it. */
export const STEP_ID = new InjectionToken<() => NodeId>('the step a setting belongs to');

/**
 * Which settings of the steps on the canvas the composite they are inside of shows as its own, and under what
 * names; and the way to change that. Only inside a composite: at the top of a workflow there is nothing to
 * show a setting on. Every change is one edit (`promoteSetting`) to the composite step, in the workflow around it.
 */
@Injectable({ providedIn: 'root' })
export class Promotion {
  private readonly store = inject(WorkflowStore);

  /** Whether the canvas is the inside of a composite. */
  readonly possible = computed(() => this.store.enclosing() !== undefined);
  /** What the composite is called, for saying where a setting is shown. */
  readonly composite = computed(() => this.store.path().at(-1)?.name ?? '');
  private readonly names = computed(() => {
    const enclosing = this.store.enclosing();
    return enclosing ? promotedNames(enclosing.step.params) : undefined;
  });

  /**
   * What a setting of a step of the canvas is called on the composite, how many settings that control stands
   * for, and the ends of its slider there if it was given any; undefined if it is not shown there. `parameter`: the
   * setting is that parameter of a Pixel math step (`field`), not the parameters as a whole.
   */
  of(
    node: NodeId,
    field: string,
    parameter?: string,
  ): { readonly name: string; readonly linked: number; readonly of?: FilterTake; readonly range?: PromotedRange } | undefined {
    return this.names()?.get(promotedKey(node, field, parameter));
  }

  /**
   * Shows a setting on the composite under `name` (empty: the name it has in its step, or "Filter" for one that
   * takes a part of the filter), or with no name stops showing it. `takes` says what it takes of the filter
   * chosen on the composite (null: nothing, it is a setting like any other); left out, a setting known to
   * depend on the filter takes its part, and one that is shown already keeps what it takes.
   */
  set(node: NodeId, field: string, name: string | undefined, takes?: FilterTake | null, parameter?: string): void {
    this.store.applyToEnclosing((id) =>
      promoteSetting(id, { node, field, ...(parameter === undefined ? {} : { parameter }) }, name, takes),
    );
  }

  /**
   * Gives a number shown on the composite the ends of its slider there, or with none takes them away. Says
   * whether that could be done: not for ends with nothing between them that the setting takes.
   */
  range(node: NodeId, field: string, parameter: string | undefined, range: PromotedRange | undefined): boolean {
    try {
      this.store.applyToEnclosing((id) => setPromotedRange(id, { node, field, ...(parameter === undefined ? {} : { parameter }) }, range));
      return true;
    } catch (error) {
      if (error instanceof EditError) return false;
      throw error;
    }
  }
}
