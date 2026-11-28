// What a tool is. Every step of a workflow is executed by exactly one tool, and the tool says what the step
// needs: its ports and its settings. Three kinds:
//   siril      — a step that is Siril commands on an image: it is loaded, the commands are run, the result is
//                saved (siril.ts says which tools there are, sirilscript.ts the commands of each);
//   custom     — anything else this app does (custom.ts): choosing among files, a whole stage of preprocessing,
//                a tool of another maker, arithmetic of the app's own;
//   composite  — a step that holds a whole sub-workflow; its ports and content live on the node, not here.
// A definition is plain data, written with defineTool so the compiler keeps its literal types: the settings
// type of a step (ParamsOf) and its validator (paramsValidator) both come from the definition's `fields`.
import {
  duplicates,
  isArray,
  isBoolean,
  isEqual,
  isInteger,
  isNonEmptyString,
  isObject,
  isOption,
  isRecord,
  isSome,
  refine,
  type ValidatedType,
  type Validator,
} from "../validator.ts";
import { isAppToolId, isInputPortId, isOutputPortId, isSirilToolId } from "../workflow/ids.ts";
import { defaultValues, fieldsValidator, isFieldDefinition, type DeepReadonly, type FieldValues } from "./field.ts";

/**
 * What travels along an edge is always files on disk: one file (an image, or anything else a step writes) or a
 * set of files. A step's outputs are generated once and cached, keyed by its input files and its settings.
 *
 * A fileset has no order. Neither the order of the edges into a port nor the order in which a step listed its
 * files means anything: whoever hashes a set or hands it to a tool first sorts its files by content hash, so
 * the same files always give the same cache key and the same run wherever they are stored. It is a set in the
 * strict sense too: a file that arrives twice (by two edges, or twice in one output) is in it once. A tool that needs one particular file
 * (a reference frame, say) takes it on a `file` input of its own instead of relying on a position in a set.
 */
export const isPortKind = isSome(isEqual("file"), isEqual("fileset"));

/**
 * Whether an edge may run from an output of kind `from` to an input of kind `to`. A file input takes exactly
 * one file. A fileset input takes anything: a file counts as a set of one, and when several edges end on it
 * (files, sets, or both) the step receives them all as one unordered set.
 */
export function accepts(to: PortKind, from: PortKind): boolean {
  return to === "fileset" || from === "file";
}
export type PortKind = ValidatedType<typeof isPortKind>;

export const isInputPort = isObject({
  id: isInputPortId,
  label: isNonEmptyString,
  kind: isPortKind,
  /** The step can run with nothing connected here. */
  optional: isOption(isBoolean),
  /**
   * A `file` input that also takes a set: the step is then run on each of its files in turn, and every output
   * of the step gives a set (one file for each file that arrived). It takes any number of lines, of files and
   * of sets, as a fileset input does: anything more than one line that carries one file is a set, of all that
   * arrives together. Whether a step is run once or over a set is decided from the workflow, by the lines into
   * this port (workflow/kinds.ts), never by how many files arrive: a set of one is still a set. A step has at
   * most one such input; its other inputs (a mask, a reference) are the same for every file of the set.
   */
  mappable: isOption(isBoolean),
  /**
   * One of a run of inputs of which as many are in use as are needed (the third image of a blend, the fourth
   * channel of a common crop): a step does not show it until a line ends on it or on the input before it, so a
   * step shows the inputs in use and one more (workflow/shown.ts). Only what is shown: the port is a port of
   * the step all the same, to every rule and to the engine.
   */
  progressive: isOption(isBoolean),
});
export type InputPort = DeepReadonly<ValidatedType<typeof isInputPort>>;

/**
 * Whether an input takes what a line of kind `from` carries: what `accepts` says of its kind, and a set too
 * where the input is mappable. An input that takes a set takes any number of lines.
 */
export function takes(to: Pick<InputPort, "kind" | "mappable">, from: PortKind): boolean {
  return accepts(to.kind, from) || (to.kind === "file" && to.mappable === true);
}

export const isOutputPort = isObject({
  id: isOutputPortId,
  label: isNonEmptyString,
  kind: isPortKind,
  /** The file that leaves here is not an image (a document the step writes): there is no picture of it to show. */
  notImage: isOption(isBoolean),
});
export type OutputPort = DeepReadonly<ValidatedType<typeof isOutputPort>>;

const described = {
  /** Shown in the toolbox and on the step. */
  name: isNonEmptyString,
  categories: isArray(isNonEmptyString),
};

const configured = {
  ...described,
  inputs: isArray(isInputPort),
  outputs: isArray(isOutputPort),
  /** The step's settings, keyed by field id, in display order. */
  fields: isRecord(isFieldDefinition),
};

function uniquePorts(
  tool: { inputs: { id: string; kind: PortKind; mappable?: boolean | undefined }[]; outputs: { id: string }[] },
  path: string,
): string[] {
  const errors: string[] = [];
  for (const side of ["inputs", "outputs"] as const) {
    for (const id of duplicates(tool[side].map((port) => port.id))) {
      errors.push(`${path}.${side} lists "${id}" more than once`);
    }
  }
  // (only one input can be mapped over: sets have no order, so two of them cannot be paired file by file)
  const mappable = tool.inputs.filter((port) => port.mappable === true);
  if (mappable.length > 1) errors.push(`${path}.inputs has more than one mappable input (${mappable.map((port) => port.id).join(", ")})`);
  for (const port of mappable) if (port.kind !== "file") errors.push(`${path}.inputs.${port.id} is mappable but takes a set already`);
  return errors;
}

export const isSirilTool = refine(
  isObject({
    id: isSirilToolId,
    kind: isEqual("siril"),
    /** The Siril command the step is for (`ght`, `subsky`): what its layout and its help are filed under, and what the step says it runs. */
    command: isNonEmptyString,
    /** Raised whenever the tool would produce different output from the same inputs and settings, so cached outputs are not reused. */
    version: isInteger,
    ...configured,
  }),
  uniquePorts,
);
export type SirilTool = DeepReadonly<ValidatedType<typeof isSirilTool>>;

export const isCustomTool = refine(
  isObject({
    id: isAppToolId,
    kind: isEqual("custom"),
    /** Raised whenever the tool would produce different output from the same inputs and settings, so cached outputs are not reused. */
    version: isInteger,
    ...configured,
  }),
  uniquePorts,
);
export type CustomTool = DeepReadonly<ValidatedType<typeof isCustomTool>>;

export const isCompositeTool = isObject({ id: isAppToolId, kind: isEqual("composite"), ...described });
export type CompositeTool = DeepReadonly<ValidatedType<typeof isCompositeTool>>;

/** A tool whose settings are described by `fields` (every kind but composite). */
export type FieldToolDefinition = SirilTool | CustomTool;
export type ToolDefinition = FieldToolDefinition | CompositeTool;

export const isToolDefinition: Validator<ValidatedType<typeof isSirilTool | typeof isCustomTool | typeof isCompositeTool>> = isSome(
  isSirilTool,
  isCustomTool,
  isCompositeTool,
);

/** Declares a tool. Returns its argument; exists so the definition is checked and keeps its literal types. */
export function defineTool<const T extends ToolDefinition>(tool: T): T {
  return tool;
}

/** The settings (`params`) of a step that uses tool T. */
export type ParamsOf<T> = T extends { fields: infer Fields } ? FieldValues<Fields> : never;

/** The validator for the settings of a step that uses `tool`. */
export function paramsValidator(tool: FieldToolDefinition): Validator<unknown> {
  return fieldsValidator(tool.fields);
}

/** Fresh settings for a new step that uses `tool`: every field at its default. */
export function defaultParams<T extends FieldToolDefinition>(tool: T): FieldValues<T["fields"]> {
  return defaultValues<T["fields"]>(tool.fields);
}
