import { Injectable, InjectionToken, signal } from '@angular/core';
import { isSettings } from '@fasterism/shared/settings';
import { apiGet } from '../api';

/** As much of a WebSocket as the panel uses. */
export type ClaudeConnection = Pick<WebSocket, 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose' | 'readyState'>;

/**
 * How the panel's connection to the server is opened: with a WebSocket, in the app (app.config.ts). Where
 * nothing says how (the tests), there is none, and the panel says so.
 */
export const CLAUDE_CONNECTION = new InjectionToken<((url: string) => ClaudeConnection) | undefined>('CLAUDE_CONNECTION', {
  providedIn: 'root',
  factory: () => undefined,
});

/** Where the panel's state is kept in the browser: whether it is open, and how wide. */
const OPEN_KEY = 'fasterism.claude-panel';
const WIDTH_KEY = 'fasterism.claude-panel-width';

/** How wide the panel is at first, and the narrowest it is made, in pixels. */
export const DEFAULT_WIDTH = 560;
export const MIN_WIDTH = 320;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // no storage
  }
}

/** A width (in pixels) as the panel is made it: no narrower than MIN_WIDTH, nor wider than most of the window. */
function fitted(width: number): number {
  const widest = typeof window === 'undefined' ? Infinity : Math.max(MIN_WIDTH, window.innerWidth - 240);
  return Math.round(Math.min(widest, Math.max(MIN_WIDTH, width)));
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // no storage, or no room in it: remembered until the page goes
  }
}

/**
 * Whether the Claude panel is open at the left of the page, and how wide it is: the user's to choose (the
 * editor toolbar's Claude button, the main menu's Show Claude, the panel's own edge and close button), and so
 * remembered in this browser, across reloads. The width is the same in every tab of the app at once: made
 * wider or narrower in one, the panel of every other follows as it is dragged (the `storage` event), so that
 * going from one workflow's tab to another's the panel is the same.
 *
 * The panel is not taken away when it is closed once it was opened, only hidden (`shown`): Claude goes on with
 * whatever it was doing, and the terminal is as it was when it is opened again.
 *
 * It can be turned off altogether (Settings › Claude): `enabled` is what the settings say, read when the app
 * starts and told again by the Settings page when they are saved; undefined while that is not known (the
 * service has not answered), when the panel is offered as if on, and the service says so if it is not.
 */
@Injectable({ providedIn: 'root' })
export class ClaudePanel {
  readonly #open = signal(read(OPEN_KEY) === 'open');
  readonly open = this.#open.asReadonly();
  /** Whether it was opened at all, since the page was loaded: from then on it is there, if hidden. */
  readonly #shown = signal(this.#open());
  readonly shown = this.#shown.asReadonly();
  readonly #width = signal(fitted(Number(read(WIDTH_KEY)) || DEFAULT_WIDTH));
  readonly width = this.#width.asReadonly();
  readonly #enabled = signal<boolean | undefined>(undefined);
  readonly enabled = this.#enabled.asReadonly();

  constructor() {
    apiGet(isSettings, '/api/settings').then(
      (settings) => this.setEnabled(settings.claude.enabled),
      () => undefined, // (not known: the panel is offered, and the service refuses it if it is off)
    );
    // another tab's panel made wider or narrower: this one with it (fitted to this window, and not told back)
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event) => {
        if (event.key !== WIDTH_KEY || event.newValue === null) return;
        const width = Number(event.newValue);
        if (width > 0) this.#width.set(fitted(width));
      });
    }
  }

  /** What the settings say now: off closes the panel, which then cannot be opened until it is on again. */
  setEnabled(enabled: boolean): void {
    this.#enabled.set(enabled);
    if (!enabled && this.#open()) this.set(false);
  }

  /** Whether it was opened or closed since the page was loaded: until then it is as the last page left it. */
  #changed = false;
  get changed(): boolean {
    return this.#changed;
  }
  readonly #steady = new Set<(by: number) => void>();

  /**
   * For who shows something that is to stay where it is in the window when the panel takes its room at the
   * left of the page, or gives it back (the canvas, which scrolls by as much): `listener` is told by how many
   * pixels what is beside the panel has just moved to the right (to the left: negative), in the frame it does.
   * Returns what takes the listener off again.
   */
  keepSteady(listener: (by: number) => void): () => void {
    this.#steady.add(listener);
    return () => this.#steady.delete(listener);
  }

  /** The panel's: what is beside it was just laid out this much further right. */
  shifted(by: number): void {
    for (const listener of this.#steady) listener(by);
  }

  toggle(): void {
    this.set(!this.#open());
  }

  set(open: boolean): void {
    if (open && this.#enabled() === false) return;
    if (open !== this.#open()) this.#changed = true;
    this.#open.set(open);
    if (open) this.#shown.set(true);
    write(OPEN_KEY, open ? 'open' : 'closed');
  }

  /**
   * Makes it this wide (in pixels), but no narrower than MIN_WIDTH, nor wider than most of the window, and
   * remembers that at once: every step of a drag, so that the other tabs' panels follow it as it goes.
   */
  resize(width: number): void {
    const next = fitted(width);
    if (next === this.#width()) return;
    this.#width.set(next);
    write(WIDTH_KEY, String(next));
  }
}
