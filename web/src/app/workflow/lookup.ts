/**
 * What a record holds under a key, or undefined if it has no such key of its own. Indexing alone would also
 * find what every object inherits (`constructor`), and the type of a record claims a value for any key at all.
 */
export function entry<T>(record: Readonly<Record<string, T>>, key: string | undefined): T | undefined {
  return key !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * What a list holds at an index, for where it is known to hold something there: indexing alone gives
 * `undefined` for a place past the end, and this says so instead of passing it on.
 */
export function at<T>(list: ArrayLike<T>, index: number): T {
  const found = list[index];
  if (found === undefined) throw new Error(`nothing at ${index} of ${list.length}`);
  return found;
}
