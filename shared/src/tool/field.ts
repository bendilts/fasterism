// The settings of a tool, one field at a time. A field definition is plain data that says three things at
// once: what the editor shows by default (label, kind of control, range, options), what value a node must
// hold for it (fieldValidator), and what its static type is (FieldValue). The steps that are Siril commands
// (siril.ts) and the app's own tools (custom.ts) are described the same way.
import {
  defineValidator,
  duplicates,
  isArray,
  isBoolean,
  isEqual,
  isInteger,
  isNonEmptyString,
  isNumber,
  isObject,
  isOption,
  isRecord,
  isSome,
  isString,
  isUnknown,
  refine,
  type ValidatedType,
  type Validator,
} from "../validator.ts";

/** T with every array and object in it read-only: the type of a definition written as a literal. */
export type DeepReadonly<T> = T extends (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

const isBooleanFieldShape = isObject({
  type: isEqual("boolean"),
  label: isNonEmptyString,
  default: isBoolean,
});

const isNumberFieldShape = isObject({
  type: isEqual("number"),
  label: isNonEmptyString,
  /** Whole numbers only. */
  integer: isBoolean,
  /** The inclusive range the tool accepts; absent = unbounded on that side. */
  min: isOption(isNumber),
  max: isOption(isNumber),
  /** How many decimals the tool itself shows for this value: a hint for formatting and step size. */
  decimals: isOption(isInteger),
  /**
   * The value is set by feel more than by number: its control is a slider, with a box beside it that shows the
   * exact value and takes one, wherever the field is shown. `detent` is a value the slider marks and stops at
   * when it comes near.
   *
   * The slider runs over the field's range, or over `min` to `max` where they are given: its own ends, for a
   * field that has no range of its own or a wider one than is set by feel (a weight that may be any number, on a
   * slider from 0 to 4). The box takes whatever the field does, and a value beyond the slider's ends leaves the
   * thumb at the end. One way or the other it needs both ends (`sliderEnds`).
   *
   * `scale: "log"` is a slider whose every tenfold is as long as any other, for a value that spans orders of
   * magnitude (a strength from 10⁻⁸ to 1000, say; its lower end must then be above 0): its box shows the value
   * as a coefficient from 1 to 9.99 and a power of ten (logscale.ts). All of it is a matter of the view: the
   * value and what it may be are the same as without it.
   */
  slider: isOption(
    isObject({ detent: isOption(isNumber), scale: isOption(isEqual("log")), min: isOption(isNumber), max: isOption(isNumber) }),
  ),
  default: isNumber,
});

const isStringFieldShape = isObject({
  type: isEqual("string"),
  label: isNonEmptyString,
  /**
   * What the text names, when the editor can offer a chooser for it: "directory" is a folder on the server's
   * machine, and its control gets a Browse button wherever the field is shown (in its step, promoted to a
   * composite, in a table). The value is still any text.
   */
  chooser: isOption(isEqual("directory")),
  default: isString,
});

const isEnumFieldShape = isObject({
  type: isEqual("enum"),
  label: isNonEmptyString,
  /** The allowed values, in display order. A node stores the `value`. */
  options: isArray(isObject({ value: isNonEmptyString, label: isNonEmptyString })),
  default: isNonEmptyString,
});

/** A list of numbers (the coefficients of a filter kernel, say). */
const isNumbersFieldShape = isObject({
  type: isEqual("numbers"),
  label: isNonEmptyString,
  default: isArray(isNumber),
});

const isColumnShape = isSome(isBooleanFieldShape, isNumberFieldShape, isStringFieldShape);

/** A list of rows; each row is an object with one value per column. A column's `default` is its value in a new row. */
const isTableFieldShape = isObject({
  type: isEqual("table"),
  label: isNonEmptyString,
  /** Keyed by column id, in column order. */
  columns: isRecord(isColumnShape),
  default: isArray(isRecord(isUnknown)),
});

/** A value the importer could not type: any JSON. The default editor for it is a raw JSON box. */
const isJsonFieldShape = isObject({
  type: isEqual("json"),
  label: isNonEmptyString,
  default: isUnknown,
});

const isFieldShape = isSome(
  isBooleanFieldShape,
  isNumberFieldShape,
  isStringFieldShape,
  isEnumFieldShape,
  isNumbersFieldShape,
  isTableFieldShape,
  isJsonFieldShape,
);

export type FieldDefinition = DeepReadonly<ValidatedType<typeof isFieldShape>>;
export type FieldType = FieldDefinition["type"];
export type StringField = Extract<FieldDefinition, { type: "string" }>;
export type NumberField = Extract<FieldDefinition, { type: "number" }>;
export type EnumField = Extract<FieldDefinition, { type: "enum" }>;
export type TableField = Extract<FieldDefinition, { type: "table" }>;
export type ColumnDefinition = TableField["columns"][string];

/**
 * The ends of a number's slider: its own (`slider.min`, `slider.max`) where it has them, the field's otherwise.
 * Undefined for a number that is no slider, or whose slider has no two ends to run between (which
 * `isFieldDefinition` refuses).
 */
export function sliderEnds(field: NumberField): { readonly min: number; readonly max: number } | undefined {
  if (!field.slider) return undefined;
  const min = field.slider.min ?? field.min;
  const max = field.slider.max ?? field.max;
  return min === undefined || max === undefined || !(min < max) ? undefined : { min, max };
}

/** The value a node holds for a field with definition F. */
export type FieldValue<F> = F extends { type: "boolean" }
  ? boolean
  : F extends { type: "number" }
    ? number
    : F extends { type: "string" }
      ? string
      : F extends { type: "enum"; options: readonly { value: infer V }[] }
        ? V
        : F extends { type: "numbers" }
          ? number[]
          : F extends { type: "table"; columns: infer C }
            ? { -readonly [K in keyof C]: FieldValue<C[K]> }[]
            : unknown;

/** The settings object for a set of fields: one value per field, all present. */
export type FieldValues<Fields> = { -readonly [K in keyof Fields]: FieldValue<Fields[K]> };

function numberValidator(field: NumberField): Validator<number> {
  const problem = (value: unknown): string | undefined => {
    if (typeof value !== "number") return `is not a number (got ${value === null ? "null" : typeof value})`;
    if (!Number.isFinite(value)) return `is not a finite number (got ${value})`;
    if (field.integer && !Number.isInteger(value)) return `is not an integer (got ${value})`;
    if (field.min !== undefined && value < field.min) return `is below the minimum ${field.min} (got ${value})`;
    if (field.max !== undefined && value > field.max) return `is above the maximum ${field.max} (got ${value})`;
    return undefined;
  };
  return defineValidator(
    (value): value is number => problem(value) === undefined,
    (value, path) => `${path} ${problem(value)}`,
  );
}

function enumValidator(field: EnumField): Validator<string> {
  const values = new Set(field.options.map((option) => option.value));
  return defineValidator(
    (value): value is string => typeof value === "string" && values.has(value),
    (value, path) => `${path} is not one of ${[...values].map((v) => JSON.stringify(v)).join(", ")} (got ${JSON.stringify(value)})`,
  );
}

/** The validator for the value of one field. */
export function fieldValidator(field: FieldDefinition): Validator<unknown> {
  switch (field.type) {
    case "boolean":
      return isBoolean;
    case "number":
      return numberValidator(field);
    case "string":
      return isString;
    case "enum":
      return enumValidator(field);
    case "numbers":
      return isArray(isNumber);
    case "table":
      return isArray(fieldsValidator(field.columns));
    case "json":
      return isUnknown;
  }
}

/** The validator for an object with one valid value per field (other keys are ignored). */
export function fieldsValidator(fields: Readonly<Record<string, FieldDefinition>>): Validator<unknown> {
  const entries: Record<string, Validator<unknown>> = {};
  for (const [id, field] of Object.entries(fields)) entries[id] = fieldValidator(field);
  return isObject(entries);
}

/**
 * A well-formed field definition: the right shape, enum options that are not repeated, and a default that
 * is itself a valid value (so a node created from the defaults is always valid).
 */
export const isFieldDefinition: Validator<ValidatedType<typeof isFieldShape>> = refine(isFieldShape, (field, path) => {
  const errors: string[] = [];
  if (field.type === "enum") {
    for (const value of duplicates(field.options.map((option) => option.value))) {
      errors.push(`${path}.options lists ${JSON.stringify(value)} more than once`);
    }
  }
  if (field.type === "number" && field.slider) {
    const { slider } = field;
    const min = slider.min ?? field.min;
    const max = slider.max ?? field.max;
    if (min === undefined || max === undefined || !(min < max)) errors.push(`${path}.slider needs a min and a max to run between`);
    else if ((field.min !== undefined && min < field.min) || (field.max !== undefined && max > field.max)) {
      errors.push(`${path}.slider runs from ${min} to ${max}, beyond what the field takes`);
    } else if (slider.scale === "log" && !(min > 0)) errors.push(`${path}.slider is logarithmic and needs a min above 0 (got ${min})`);
    else if (slider.detent !== undefined && (slider.detent < min || slider.detent > max)) {
      errors.push(`${path}.slider.detent is outside the range ${min} to ${max} (got ${slider.detent})`);
    }
  }
  if (field.type === "table") {
    for (const [id, column] of Object.entries(field.columns)) {
      errors.push(...fieldValidator(column).getErrors(column.default, `${path}.columns.${id}.default`));
    }
  }
  errors.push(...fieldValidator(field).getErrors(field.default, `${path}.default`));
  return errors;
});

/** A copy of a JSON value that shares nothing with it: a default handed out this way cannot be changed through the step that got it. */
export function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)]));
  }
  return value;
}

/** A fresh settings object holding every field's default. */
export function defaultValues<Fields extends Readonly<Record<string, FieldDefinition>>>(fields: Fields): FieldValues<Fields> {
  const values: Record<string, unknown> = {};
  for (const [id, field] of Object.entries(fields)) values[id] = cloneValue(field.default);
  // Sound as long as each definition's default is a valid value, which isFieldDefinition checks.
  return values as FieldValues<Fields>;
}
