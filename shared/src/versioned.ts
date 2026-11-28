// Versioned JSON documents: a document says what it is (`format`) and which revision of its shape it has
// (`version`), so a newer app can read what an older one wrote and bring it up to date.
//
// To change a document's shape: keep the validator for the old shape, write the new one, bump the version,
// and add an upgrade from the old version to the next. Upgrades run one version at a time, so a document
// three versions old passes through three of them.
import { assertValid, isEqual, isInteger, isObject, ValidationError, type Validator } from "./validator.ts";

/** Rewrites a version-N document as version N+1. Throws ValidationError if `data` is not a version-N document. */
export type Upgrade = (data: unknown, path: string) => unknown;

/** An Upgrade that checks the old shape first, so `convert` works on typed data. */
export function upgradeFrom<Old>(isOld: Validator<Old>, convert: (old: Old) => unknown): Upgrade {
  return (data, path) => {
    assertValid(isOld, data, path);
    return convert(data);
  };
}

export interface VersionedFormat<T> {
  /** The document's `format` value. */
  format: string;
  /** The current version: what `isCurrent` accepts. */
  version: number;
  isCurrent: Validator<T>;
  /** `upgrades[n]` turns version n into version n + 1; one entry for every version below the current one. */
  upgrades: Readonly<Record<number, Upgrade>>;
}

/**
 * Brings a document of any known version up to the current one and checks the result. Throws
 * ValidationError when it is not this kind of document, was written by a newer app, or is malformed.
 */
export function upgradeDocument<T>(spec: VersionedFormat<T>, data: unknown, path = "value"): T {
  const isHeader = isObject({ format: isEqual(spec.format), version: isInteger });
  assertValid(isHeader, data, path);
  if (data.version > spec.version) {
    throw new ValidationError([`${path}.version is ${data.version}, newer than this version of the app understands (${spec.version})`]);
  }
  let document: unknown = data;
  for (let version = data.version; version < spec.version; version++) {
    const upgrade = spec.upgrades[version];
    if (!upgrade) throw new ValidationError([`${path}.version is ${data.version}, which is not supported`]);
    document = upgrade(document, path);
  }
  assertValid(spec.isCurrent, document, path);
  return document;
}
