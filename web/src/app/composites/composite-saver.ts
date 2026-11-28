import { computed, inject, Injectable, signal } from '@angular/core';
import { COMPOSITE } from '@fasterism/shared/tool/custom';
import type { DeepReadonly } from '@fasterism/shared/tool/field';
import { compositeFile, isCompositeLibrary } from '@fasterism/shared/workflow/composites';
import { renameStep } from '@fasterism/shared/workflow/edit';
import type { CompositeStep } from '@fasterism/shared/workflow/graph';
import type { NodeId } from '@fasterism/shared/workflow/ids';
import { libraryNameError } from '@fasterism/shared/workflow/library';
import { apiGet, ApiRequestError, apiPost, errorMessage } from '../api';
import { Selection } from '../workflow/selection';
import { WorkflowStore } from '../workflow/workflow-store';
import { SavedComposites } from './saved-composites';

const takenMessage = (name: string): string =>
  `You already have a saved composite called “${name}”. Replace it with this one, or type another name to keep both.`;

/** A composite step of the canvas that can be saved for re-use. */
interface Candidate {
  readonly id: NodeId;
  /** Where on the canvas it is (the store's `level`): its id means something only there. */
  readonly level: string;
  readonly step: DeepReadonly<CompositeStep>;
}

/** The name to save a composite under is being asked for. */
export interface Asking extends Candidate {
  /** What the box starts with. */
  readonly name: string;
  /** Why it was not saved under the name tried last. */
  readonly problem?: string;
  /** The name there already is a saved composite of, which saving under it again replaces. */
  readonly taken?: string;
}

/**
 * "Save composite for re-use" of the ☰ menu: writes the one composite step that is selected to a `.composite`
 * file of the Composites folder, called what the step is called. A step with no name of its own (or one that
 * no file can have) is given one first, in a dialog, and so is one whose name is taken, unless it is to
 * replace the composite of that name. The dialog is `SaveCompositeDialog`, which shows what this holds.
 */
@Injectable({ providedIn: 'root' })
export class CompositeSaver {
  private readonly store = inject(WorkflowStore);
  private readonly selection = inject(Selection);
  private readonly saved = inject(SavedComposites);

  /** The composite step that is all that is selected, if one is. */
  readonly candidate = computed((): Candidate | undefined => {
    const [id, ...others] = this.selection.nodes();
    if (id === undefined || others.length > 0) return undefined;
    const step = this.store.workflow().graph.nodes[id];
    return step?.tool === COMPOSITE.id ? { id, level: this.store.level(), step } : undefined;
  });

  /** A name is being asked for. */
  readonly asking = signal<Asking | undefined>(undefined);
  /** The name the composite was just saved under, until that has been read. */
  readonly done = signal<string | undefined>(undefined);
  /** A save is with the server. */
  readonly busy = signal(false);

  /** The menu item: saves the selected composite under its name, or asks for one. */
  async save(): Promise<void> {
    const candidate = this.candidate();
    if (!candidate || this.busy()) return;
    this.done.set(undefined);
    const name = candidate.step.label?.trim() ?? '';
    const problem = name === '' ? undefined : libraryNameError(name);
    if (name === '' || problem !== undefined) {
      this.asking.set({ ...candidate, name, problem: problem === undefined ? undefined : `${problem}.` });
    } else if (await this.exists(name)) this.asking.set({ ...candidate, name, taken: name, problem: takenMessage(name) });
    else await this.write(candidate, name, false);
  }

  /**
   * Whether there is a saved composite of this name already, as far as the server's list says. Asked before
   * saving, so that a name that is taken is a question and not a request that fails (which the server would
   * refuse all the same, as it does if this cannot be answered or the composite got there since).
   */
  private async exists(name: string): Promise<boolean> {
    try {
      const { root } = await apiGet(isCompositeLibrary, '/api/composites');
      return root.composites.some((composite) => composite.name === name);
    } catch {
      return false;
    }
  }

  /** The name typed in the dialog is to be used. Typed a second time, a name that is taken replaces the composite that has it. */
  async confirm(typed: string): Promise<void> {
    const asking = this.asking();
    if (!asking || this.busy()) return;
    const name = typed.trim();
    const problem = libraryNameError(name);
    if (problem !== undefined) this.asking.set({ ...asking, name, taken: undefined, problem: `${problem}.` });
    else if (asking.taken === name) await this.write(asking, name, true);
    else if (await this.exists(name)) this.asking.set({ ...asking, name, taken: name, problem: takenMessage(name) });
    else await this.write(asking, name, false);
  }

  cancel(): void {
    if (!this.busy()) this.asking.set(undefined);
  }

  private async write(candidate: Candidate, name: string, replace: boolean): Promise<void> {
    this.busy.set(true);
    try {
      await apiPost(isCompositeLibrary, '/api/composites/save', { path: name, composite: compositeFile(candidate.step, name), replace });
    } catch (err) {
      const taken = err instanceof ApiRequestError && err.status === 409;
      this.asking.set({
        ...candidate,
        name,
        taken: taken ? name : undefined,
        problem: taken ? takenMessage(name) : errorMessage(err),
      });
      return;
    } finally {
      this.busy.set(false);
    }
    this.asking.set(undefined);
    this.done.set(name);
    void this.saved.refresh();
    // a step that had no name has the one it was just given (an edit like any other; none of a version only looked at)
    if ((candidate.step.label?.trim() ?? '') === '' && this.store.level() === candidate.level) {
      try {
        this.store.apply(renameStep(candidate.id, name));
      } catch {
        // the step is gone since: the file is saved all the same
      }
    }
  }
}
