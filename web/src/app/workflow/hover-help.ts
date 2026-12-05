import { Injectable, computed, inject, signal } from '@angular/core';
import { hideHelp } from '../help-panel';
import { WorkflowStore } from './workflow-store';

/** Where the choice is kept in the browser: one for every workflow, and across reloads. */
const STORAGE_KEY = 'fasterism.hover-help';

function read(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true; // no storage: on, as it is for anyone new
  }
}

/**
 * Whether a setting's help comes up as soon as the pointer is on its label (label-help.ts): on unless turned
 * off with the action bar's Help button, which is the user's to choose and so is remembered in this browser,
 * for every workflow and across reloads. Off, a label cut short still shows its whole text in a tip: that is
 * not help, only the label.
 */
@Injectable({ providedIn: 'root' })
export class HoverHelp {
  readonly #on = signal(read());
  /**
   * (always on where the document is only looked at for good, the viewer of a shared workflow: reading what a
   * setting does is what it is there for, and it has no button to say otherwise; never where one step is shown
   * alone, `WorkflowStore.single`, which is a picture of the step and no place to read in)
   */
  private readonly store = inject(WorkflowStore);
  readonly on = computed(() => !this.store.single() && (this.#on() || this.store.locked()));

  toggle(): void {
    this.set(!this.#on());
  }

  set(on: boolean): void {
    this.#on.set(on);
    if (!on) hideHelp();
    try {
      localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
    } catch {
      // no storage, or no room in it: remembered until the page goes
    }
  }
}
