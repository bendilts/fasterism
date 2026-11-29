import { Injectable, signal } from '@angular/core';

/** A step to be shown: the workflow it is in, by its library path, and its place in it (GenerationStep.id). */
export interface StepToShow {
  readonly file: string;
  /** Its node id, after those of the composite steps it is inside of, joined with "/". */
  readonly id: string;
}

/**
 * A step asked to be shown from outside the editor (the dot of a step in the execution history), until the
 * editor has the step's workflow on its canvas and shows it: inside the composites it is in, at actual size,
 * in the middle of the window (or its top just below the window's, if it is taller than that), selected
 * (docs/generating.md, "Going to a step").
 */
@Injectable({ providedIn: 'root' })
export class GoToStep {
  readonly #wanted = signal<StepToShow | undefined>(undefined);
  /** The step to be shown, until the editor has shown it (`take`). */
  readonly wanted = this.#wanted.asReadonly();

  ask(step: StepToShow): void {
    // a new object each time: the same step asked for again is shown again
    this.#wanted.set({ ...step });
  }

  /** The step to be shown, if it is of the workflow at `file`: from then on nothing is wanted. */
  take(file: string | undefined): StepToShow | undefined {
    const wanted = this.#wanted();
    if (!wanted || wanted.file !== file) return undefined;
    this.#wanted.set(undefined);
    return wanted;
  }
}
