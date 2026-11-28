import { Injectable, signal } from '@angular/core';
import { hideHelp } from '../help-panel';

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
  readonly on = this.#on.asReadonly();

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
