import { Injectable, signal } from '@angular/core';
import { isCompositeSteps, type CompositeSteps } from '@fasterism/shared/workflow/composites';
import { apiGet } from '../api';

/**
 * The composites kept for re-use (the `.composite` files of the home directory's Composites folder), as the
 * tool search offers them: each with the step that picking it puts into the workflow, as a copy.
 */
@Injectable({ providedIn: 'root' })
export class SavedComposites {
  /** The ones that can be used, as the server last said: none until it has. */
  readonly steps = signal<CompositeSteps['composites']>([]);
  /** Counts the times they were asked for, so that a late answer to an earlier one does not count. */
  #asked = 0;

  /** Asks the server for them again. A courtesy: without an answer the ones there were stay. */
  async refresh(): Promise<void> {
    const asked = ++this.#asked;
    try {
      const { composites } = await apiGet(isCompositeSteps, '/api/composites/steps');
      if (asked === this.#asked) this.steps.set(composites);
    } catch {
      // (no home directory yet, or no backend: the workflow says so itself)
    }
  }
}
