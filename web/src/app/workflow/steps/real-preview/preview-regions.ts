import { Injectable, signal } from '@angular/core';
import { isEqual, isInteger, isObject, isOption, isRecord, isSome, isString, type ValidatedType } from '@fasterism/shared/validator';

/**
 * What is remembered of how a step is previewed: the form (a crop, or the whole image reduced), the
 * rectangle of the crop, in pixels of the image arriving, and for a set of frames the content hash of the
 * frame previewed. Any may be missing: the step then starts with what its tool says, in the middle of the
 * image, on the first frame of the set (as it does when the frame remembered no longer arrives).
 */
const isRemembered = isObject({
  form: isOption(isSome(isEqual('crop'), isEqual('reduced'))),
  box: isOption(isObject({ left: isInteger, top: isInteger, right: isInteger, bottom: isInteger })),
  frame: isOption(isString),
});
export type RememberedRegion = ValidatedType<typeof isRemembered>;

const isStored = isRecord(isRemembered);

const STORAGE_KEY = 'fasterism.preview-regions';
/** How many steps' are kept: the ones changed last. */
const KEPT = 300;

/**
 * Where on its image each step is previewed, and on which frame of a set (RealPreviewedStep): kept with the
 * step, for the editor only.
 *
 * It is how a step is looked at and no part of what the step is, so it is kept as the canvas's zoom and scroll
 * position are (CanvasMemory), outside the workflow: by the workflow's library path and the step's path in it,
 * in the browser's local storage. In the document it would be a change like any other: every nudge of the
 * rectangle a save, a line of the workflow's history, a step of undo, and something for a second window to
 * rebase on; and it must never be part of what the engine identifies the step by. The price is that it stays
 * with this browser, and that a step copied elsewhere (or a workflow renamed outside the app) starts in the
 * middle of its image again. Where there is no storage it is remembered for as long as the page is.
 */
@Injectable({ providedIn: 'root' })
export class PreviewRegions {
  readonly #regions = signal<ReadonlyMap<string, RememberedRegion>>(read());

  /** What is remembered for a step: `workflow` is the library path of its workflow, `step` its path in it. */
  of(workflow: string | undefined, step: readonly string[]): RememberedRegion | undefined {
    return this.#regions().get(keyOf(workflow, step));
  }

  /** Remembers something more about a step, keeping the rest. */
  remember(workflow: string | undefined, step: readonly string[], change: RememberedRegion): void {
    const key = keyOf(workflow, step);
    const regions = new Map(this.#regions());
    const merged = { ...regions.get(key), ...change };
    regions.delete(key); // (so that the map stays in the order of the changes)
    regions.set(key, merged);
    for (const old of [...regions.keys()].slice(0, Math.max(0, regions.size - KEPT))) regions.delete(old);
    this.#regions.set(regions);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(regions)));
    } catch {
      // no storage, or no room in it: remembered until the page goes
    }
  }
}

const keyOf = (workflow: string | undefined, step: readonly string[]): string => `${workflow ?? ''}#${step.join('/')}`;

function read(): Map<string, RememberedRegion> {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    const value: unknown = text === null ? undefined : JSON.parse(text);
    return new Map(isStored(value) ? Object.entries(value) : []);
  } catch {
    return new Map(); // no storage, or not what this wrote
  }
}
