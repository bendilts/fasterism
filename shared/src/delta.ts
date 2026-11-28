// Deltas between two JSON documents: what a save history stores instead of a whole copy of every version.
//
// A patch is a list of operations, each on one place in the document (a path of object keys from the top).
// Only objects are looked into: two values at the same place that are not both objects are either equal or
// replaced whole, arrays included. A workflow keeps its steps, lines and cells in objects keyed by id, so the
// patch for one edit is about as small as the edit.
import { isArray, isEqual, isObject, isOption, isString, isUnknown, type ValidatedType } from "./validator.ts";

/** One change: `value` put at `path` (replacing what was there, or added), or with `remove`, the key at `path` taken out. */
export const isPatchOperation = isObject({
  path: isArray(isString),
  remove: isOption(isEqual(true)),
  value: isUnknown,
});
export type PatchOperation = ValidatedType<typeof isPatchOperation>;

export const isPatch = isArray(isPatchOperation);
export type Patch = ValidatedType<typeof isPatch>;

/** A patch that does not fit the document it is applied to. */
export class PatchError extends Error {
  override readonly name = "PatchError";
}

type JsonObject = Readonly<Record<string, unknown>>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The JSON text of a value with the keys of every object in sorted order: the same text for the same content,
 * however it was put together. What two documents are compared by, and what a content hash is taken of.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item: unknown) => canonicalJson(item)).join(",")}]`;
  if (isJsonObject(value)) {
    const members = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${members.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Whether two values are the same as JSON: an object's properties in any order, one that is undefined as good
 * as absent. Parts that are one and the same object are not looked into, so two documents that share most of
 * what they hold (as the editor's do) are compared in about the time their difference takes.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item: unknown, index) => sameJson(item, b[index]));
  }
  const left = Object.entries(a).filter(([, value]) => value !== undefined);
  const right = new Map(Object.entries(b).filter(([, value]) => value !== undefined));
  return left.length === right.size && left.every(([key, value]) => right.has(key) && sameJson(value, right.get(key)));
}

/** The patch that turns `before` into `after`. Empty when they have the same content. */
export function diff(before: unknown, after: unknown): Patch {
  const patch: Patch = [];
  collect(before, after, [], patch);
  return patch;
}

function collect(before: unknown, after: unknown, path: readonly string[], patch: Patch): void {
  if (isJsonObject(before) && isJsonObject(after)) {
    for (const key of Object.keys(before)) {
      if (before[key] === undefined) continue; // as good as absent, and absent once it has been through JSON: nothing to remove
      if (!Object.hasOwn(after, key) || after[key] === undefined) patch.push({ path: [...path, key], remove: true, value: undefined });
    }
    for (const key of Object.keys(after)) {
      if (after[key] === undefined) continue;
      if (Object.hasOwn(before, key) && before[key] !== undefined) collect(before[key], after[key], [...path, key], patch);
      else patch.push({ path: [...path, key], remove: undefined, value: after[key] });
    }
  } else if (canonicalJson(before) !== canonicalJson(after)) {
    patch.push({ path: [...path], remove: undefined, value: after });
  }
}

/** `document` with `patch` applied. Nothing given is modified: the result shares what did not change. Throws PatchError if the patch does not fit. */
export function applyPatch(document: unknown, patch: Patch): unknown {
  return patch.reduce((result, operation) => applyAt(result, operation, 0), document);
}

function applyAt(target: unknown, operation: PatchOperation, depth: number): unknown {
  const { path } = operation;
  const key = path[depth];
  if (key === undefined) {
    if (operation.remove) throw new PatchError("a patch cannot remove the whole document");
    return operation.value;
  }
  const where = path.slice(0, depth).join(".") || "the document";
  if (!isJsonObject(target)) throw new PatchError(`${where} is not an object, so it has no "${key}"`);
  const present = Object.hasOwn(target, key);
  const last = depth === path.length - 1;
  if (last && operation.remove) {
    if (!present) throw new PatchError(`${where} has no "${key}" to remove`);
    return Object.fromEntries(Object.entries(target).filter(([name]) => name !== key));
  }
  if (!present && !last) throw new PatchError(`${where} has no "${key}"`);
  const value = applyAt(target[key], operation, depth + 1);
  // built from entries, in the old order: an assignment would not survive a key such as "__proto__"
  const entries = Object.entries(target).map(([name, old]): [string, unknown] => [name, name === key ? value : old]);
  if (!present) entries.push([key, value]);
  return Object.fromEntries(entries);
}
