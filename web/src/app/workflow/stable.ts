// Keeping what is derived from the workflow the same object while it says the same thing.
//
// Every edit makes a new document, so anything computed from the document as a whole is computed again after
// every edit, and whatever is drawn from the result is drawn again: the whole canvas, for one changed setting.
// What is here stops that where it starts: a result that says what the last one said is the last one.
import { linkedSignal, type Signal } from '@angular/core';

/** Whether two sets have the same members. */
export function sameMembers<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const member of a) if (!b.has(member)) return false;
  return true;
}

/** Whether two maps hold the same values under the same keys (the very same values, unless `equal` says otherwise). */
export function sameEntries<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>, equal: (a: V, b: V) => boolean = Object.is): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    const other = b.get(key);
    if (other === undefined ? value !== undefined || !b.has(key) : !equal(value, other)) return false;
  }
  return true;
}

/** Whether two values are the same as JSON: for small plain things (a step's ports, a status) that are cheaper to compare than to draw again. */
export function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A computed value that is given its own last result, to hand out again whatever of it still holds. `compute`
 * reads signals as the function of a `computed` does.
 */
export function reusing<T>(compute: (previous: T | undefined) => T): Signal<T> {
  return linkedSignal<undefined, T>({ source: () => undefined, computation: (_, previous) => compute(previous?.value) }).asReadonly();
}

/**
 * A map computed entry by entry, in which an entry that is `equal` to the one the last result had under its
 * key is that one, and which is the last result itself if every entry is. So whoever reads one entry sees a
 * change only when that entry changed, and whoever reads the map only when any did.
 */
export function reusingMap<K, V>(entries: () => Iterable<readonly [K, V]>, equal: (a: V, b: V) => boolean): Signal<ReadonlyMap<K, V>> {
  return reusing<ReadonlyMap<K, V>>((previous) => {
    const next = new Map<K, V>();
    let same = previous !== undefined;
    for (const [key, value] of entries()) {
      const before = previous?.get(key);
      const kept = before !== undefined && equal(before, value) ? before : value;
      if (kept !== before || !previous?.has(key)) same = false;
      next.set(key, kept);
    }
    return previous !== undefined && same && previous.size === next.size ? previous : next;
  });
}
