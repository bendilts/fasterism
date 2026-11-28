// Runtime type checks that also narrow the static type. Ported from the mypeople project's
// shared/src/validator.ts (minus the enum / instanceof / void validators, plus isInteger, isPrefixedString, isKeyedRecord, refine,
// ValidationError and assertValid).
//
// The rule in this project: never `any`. Untrusted data (JSON.parse results, request bodies, file contents,
// fetch responses) is typed `unknown` and passed through a validator before its members are touched.
// Declare the validator first and derive the type from it, so the two can never drift apart:
//
//   export const isPoint = isObject({ x: isNumber, y: isNumber });
//   export type Point = ValidatedType<typeof isPoint>;

// A Validator<T> is a type-guard function that returns true if the input is T,
// false otherwise. It also exposes getErrors(), which returns a list of
// human-readable, path-qualified messages describing why a value is not a T
// (an empty list means the value is valid). The optional `path` names the
// value being checked in those messages and defaults to "value".
export type Validator<T> = ((value: unknown) => value is T) & {
  getErrors(value: unknown, path?: string): string[];
};

/**
 * Extracts the 'guarded' type of a Validator.
 * E.g. If we have Validator<number>, ValidatedType returns "number".
 */
export type ValidatedType<V> = V extends Validator<infer R> ? R : never;

/** A utility to force TS to expand a type into an object type in the editor. */
export type Expand<T> = T extends infer O ? { [K in keyof O]: O[K] } : never;

//
// For any record of validators, produce a resulting object type
//    where properties that allow `undefined` become optional.
//
type OptionalKeys<T extends Record<string, Validator<unknown>>> = {
  // If the validated type includes `undefined`, we treat that key as optional
  [K in keyof T]-?: undefined extends ValidatedType<T[K]> ? K : never;
}[keyof T];

type RequiredKeys<T extends Record<string, Validator<unknown>>> = Exclude<keyof T, OptionalKeys<T>>;

/**
 * We build an intersection:
 *  - required props
 *  - optional props
 */
type ObjectFromValidators<T extends Record<string, Validator<unknown>>> = Expand<
  {
    // Required properties
    [K in RequiredKeys<T>]: ValidatedType<T[K]>;
  } & {
    // Optional properties — remove `undefined` from the property type
    [K in OptionalKeys<T>]?: Exclude<ValidatedType<T[K]>, undefined>;
  }
>;

type IntersectTuple<T extends unknown[]> = T extends [infer Head, ...infer Rest] ? Head & IntersectTuple<Rest> : unknown;

// Produces a short, human-readable name for a value's runtime type, used to
// make validation error messages more actionable (e.g. "got number").
function typeName(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return typeof value;
}

// The one place a non-null object becomes indexable. Sound: any object can be read by string key, and
// every value read this way is `unknown` until a validator narrows it.
function isIndexable(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Builds a leaf Validator from a type-guard predicate plus a `describe`
 * function that explains why a value failed. `describe` is only ever invoked
 * for values the predicate rejects, so it may assume the value is invalid.
 * `path` names the value being validated and defaults to "value".
 */
export function defineValidator<T>(
  predicate: (value: unknown) => value is T,
  describe: (value: unknown, path: string) => string,
): Validator<T> {
  // The cast is sound: Validator<T> is the predicate's call signature
  // intersected with getErrors, which we attach immediately below.
  const fn = ((value: unknown): value is T => predicate(value)) as Validator<T>;
  fn.getErrors = (value: unknown, path = "value"): string[] => (predicate(value) ? [] : [describe(value, path)]);
  return fn;
}

export const isString = defineValidator(
  (value): value is string => typeof value === "string",
  (value, path) => `${path} is not a string (got ${typeName(value)})`,
);

export const isNonEmptyString = defineValidator(
  (value): value is Exclude<string, ""> => typeof value === "string" && value.length > 0,
  (value, path) => (typeof value === "string" ? `${path} is an empty string` : `${path} is not a string (got ${typeName(value)})`),
);

/**
 * A string that starts with `prefix` and has something after it, typed as the template literal
 * `${prefix}${string}`. Use one prefix per kind of id (`node_...`, `edge_...`) and the compiler rejects
 * an id of one kind where another is expected, as well as any string that has not been checked.
 */
export function isPrefixedString<const P extends string>(prefix: P): Validator<`${P}${string}`> {
  return defineValidator(
    (value): value is `${P}${string}` => typeof value === "string" && value.length > prefix.length && value.startsWith(prefix),
    (value, path) => {
      if (typeof value !== "string") return `${path} is not a string (got ${typeName(value)})`;
      return value === prefix
        ? `${path} has nothing after "${prefix}"`
        : `${path} does not start with "${prefix}" (got ${JSON.stringify(value)})`;
    },
  );
}

export const isNumber = defineValidator(
  // finite: what is validated is JSON, or on its way there, and NaN and the infinities come back from JSON as null
  (value): value is number => typeof value === "number" && Number.isFinite(value),
  (value, path) => `${path} is not a number (got ${typeof value === "number" ? String(value) : typeName(value)})`,
);

export const isInteger = defineValidator(
  (value): value is number => Number.isInteger(value),
  (value, path) =>
    typeof value === "number" ? `${path} is not an integer (got ${value})` : `${path} is not a number (got ${typeName(value)})`,
);

export const isBoolean = defineValidator(
  (value): value is boolean => typeof value === "boolean",
  (value, path) => `${path} is not a boolean (got ${typeName(value)})`,
);

export const isUnknown = defineValidator(
  (_value): _value is unknown => true,
  // Never invoked: isUnknown accepts everything.
  () => "",
);

export const isUndefined = defineValidator(
  (value): value is undefined => value === undefined,
  (value, path) => `${path} is not undefined (got ${typeName(value)})`,
);

export const isNull = defineValidator(
  (value): value is null => value === null,
  (value, path) => `${path} is not null (got ${typeName(value)})`,
);

export function isOption<T>(validator: Validator<T>): Validator<T | undefined> {
  const fn = ((value: unknown): value is T | undefined => value === undefined || validator(value)) as Validator<T | undefined>;
  fn.getErrors = (value: unknown, path = "value"): string[] => (value === undefined ? [] : validator.getErrors(value, path));
  return fn;
}

export function isNullable<T>(validator: Validator<T>): Validator<T | null> {
  const fn = ((value: unknown): value is T | null => value === null || validator(value)) as Validator<T | null>;
  fn.getErrors = (value: unknown, path = "value"): string[] => (value === null ? [] : validator.getErrors(value, path));
  return fn;
}

export function isNotNullish<T>(value: T): value is NonNullable<T> {
  return value != null;
}

export function isEqual<const T>(expected: T): Validator<T> {
  return defineValidator(
    (value): value is T => value === expected,
    (value, path) => `${path} is not ${JSON.stringify(expected)} (got ${JSON.stringify(value)})`,
  );
}

/**
 * Takes an object whose values are validators, and returns a Validator
 * for an object that has those properties and their corresponding types.
 * (Extra properties are allowed, as they are in TypeScript's structural typing.)
 */
export function isObject<T extends Record<string, Validator<unknown>>>(
  entries: T,
): Validator<ObjectFromValidators<T>> & { validatedKeys: string[] } {
  const fn = ((value: unknown): value is ObjectFromValidators<T> => {
    if (!isIndexable(value)) {
      return false;
    }

    // For each property in "entries", run the validator on the corresponding property in 'value'
    for (const [key, validator] of Object.entries(entries)) {
      if (!validator(value[key])) {
        return false;
      }
    }

    return true;
  }) as Validator<ObjectFromValidators<T>> & { validatedKeys: string[] };

  fn.getErrors = (value: unknown, path = "value"): string[] => {
    if (!isIndexable(value)) {
      return [`${path} is not an object (got ${typeName(value)})`];
    }

    const errors: string[] = [];
    for (const [key, validator] of Object.entries(entries)) {
      const childPath = `${path}.${key}`;
      // An entirely-absent key is reported as "missing" rather than as a type
      // error, unless the validator accepts undefined (e.g. isOption).
      if (!(key in value) && !validator(undefined)) {
        errors.push(`${childPath} is missing`);
        continue;
      }
      errors.push(...validator.getErrors(value[key], childPath));
    }
    return errors;
  };

  fn.validatedKeys = Object.keys(entries);
  return fn;
}

/**
 * Creates a validator for T[] given a validator for T.
 */
export function isArray<T>(itemValidator: Validator<T>): Validator<T[]> {
  const fn = ((value: unknown): value is T[] => Array.isArray(value) && value.every(itemValidator)) as Validator<T[]>;

  fn.getErrors = (value: unknown, path = "value"): string[] => {
    if (!Array.isArray(value)) {
      return [`${path} is not an array (got ${typeName(value)})`];
    }
    return value.flatMap((item: unknown, index) => itemValidator.getErrors(item, `${path}[${index}]`));
  };

  return fn;
}

/** Creates a validator for a plain object used as a string-keyed map of T (arrays are rejected). */
export function isRecord<T>(itemValidator: Validator<T>): Validator<Record<string, T>> {
  const fn = ((value: unknown): value is Record<string, T> => {
    if (!isIndexable(value) || Array.isArray(value)) {
      return false;
    }

    for (const key of Object.keys(value)) {
      if (!itemValidator(value[key])) {
        return false;
      }
    }

    return true;
  }) as Validator<Record<string, T>>;

  fn.getErrors = (value: unknown, path = "value"): string[] => {
    if (!isIndexable(value) || Array.isArray(value)) {
      return [`${path} is not an object (got ${typeName(value)})`];
    }
    const errors: string[] = [];
    for (const key of Object.keys(value)) {
      errors.push(...itemValidator.getErrors(value[key], `${path}.${key}`));
    }
    return errors;
  };

  return fn;
}

/**
 * Like isRecord, but the keys are validated (and typed) too: a map from K to T, e.g. from ids to things.
 */
export function isKeyedRecord<K extends string, T>(keyValidator: Validator<K>, itemValidator: Validator<T>): Validator<Record<K, T>> {
  const fn = ((value: unknown): value is Record<K, T> => {
    if (!isIndexable(value) || Array.isArray(value)) {
      return false;
    }
    return Object.keys(value).every((key) => keyValidator(key) && itemValidator(value[key]));
  }) as Validator<Record<K, T>>;

  fn.getErrors = (value: unknown, path = "value"): string[] => {
    if (!isIndexable(value) || Array.isArray(value)) {
      return [`${path} is not an object (got ${typeName(value)})`];
    }
    const errors: string[] = [];
    for (const key of Object.keys(value)) {
      errors.push(...keyValidator.getErrors(key, `${path} key ${JSON.stringify(key)}`));
      errors.push(...itemValidator.getErrors(value[key], `${path}.${key}`));
    }
    return errors;
  };

  return fn;
}

export function isEvery<T extends Validator<unknown>[]>(
  ...validators: T
): Validator<
  // Map each validator to its guarded type, then intersect them all
  Expand<
    IntersectTuple<{
      [K in keyof T]: T[K] extends Validator<infer U> ? U : never;
    }>
  >
> {
  type Result = Expand<
    IntersectTuple<{
      [K in keyof T]: T[K] extends Validator<infer U> ? U : never;
    }>
  >;
  const fn = ((value: unknown): value is Result => validators.every((validator) => validator(value))) as Validator<Result>;

  // For an intersection, surface the errors from every constituent validator.
  fn.getErrors = (value: unknown, path = "value"): string[] => validators.flatMap((validator) => validator.getErrors(value, path));

  return fn;
}

export function isSome<T extends Validator<unknown>[]>(...validators: T): Validator<T[number] extends Validator<infer U> ? U : never> {
  type Result = T[number] extends Validator<infer U> ? U : never;
  const fn = ((value: unknown): value is Result => validators.some((validator) => validator(value))) as Validator<Result>;

  fn.getErrors = (value: unknown, path = "value"): string[] => {
    // A union is valid as long as one branch matches; only when none do is
    // there an error, and then we explain why each branch was rejected.
    if (validators.some((validator) => validator(value))) {
      return [];
    }
    const branchErrors = validators.flatMap((validator) => validator.getErrors(value, path));
    return [`${path} did not match any of the ${validators.length} allowed types:`, ...branchErrors.map((message) => `  - ${message}`)];
  };

  return fn;
}

/**
 * Wraps a validator that is produced lazily, which enables recursive validators
 * (one that refers to itself) and forward references. The factory is invoked on
 * every call, so it should be cheap — typically just `() => isThing`.
 */
export function isLazy<T>(getValidator: () => Validator<T>): Validator<T> {
  const fn = ((value: unknown): value is T => getValidator()(value)) as Validator<T>;
  fn.getErrors = (value: unknown, path = "value"): string[] => getValidator().getErrors(value, path);
  return fn;
}

/**
 * Adds rules a shape alone cannot express (cross-references, uniqueness, ...) to a validator. `check` only
 * runs on values that already have the right shape, so it gets a typed value; it returns the list of
 * violated rules (empty when the value is fine), each message starting with `path`.
 */
export function refine<T>(validator: Validator<T>, check: (value: T, path: string) => string[]): Validator<T> {
  const fn = ((value: unknown): value is T => validator(value) && check(value, "value").length === 0) as Validator<T>;
  fn.getErrors = (value: unknown, path = "value"): string[] => (validator(value) ? check(value, path) : validator.getErrors(value, path));
  return fn;
}

/** The values that are in a list more than once, each named once: what a rule about uniqueness reports. */
export function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated];
}

/** Thrown by assertValid: the value was not what the validator requires. `errors` has one message per problem. */
export class ValidationError extends Error {
  readonly errors: readonly string[];
  constructor(errors: readonly string[]) {
    super(errors.join("\n"));
    this.name = "ValidationError";
    this.errors = errors;
  }
}

/** Narrows `value` to T, or throws a ValidationError listing everything wrong with it. */
export function assertValid<T>(validator: Validator<T>, value: unknown, path = "value"): asserts value is T {
  const errors = validator.getErrors(value, path);
  if (errors.length > 0) {
    throw new ValidationError(errors);
  }
}
