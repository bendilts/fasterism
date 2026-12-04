// The graph half of a workflow: the steps and the lines between their ports. This is all the executor reads.
//
// A step names the tool that executes it, and its `params` are that tool's settings, so StepNode is a union
// with one member per kind of tool (tool/registry.ts: the steps that are Siril commands, and the app's own), told apart by `tool`. A composite step's params
// are a whole sub-workflow (always its own copy, never a reference to a shared definition), which makes these types recursive: they are written out here rather than derived
// from the validators, and each validator is annotated with its type so the two cannot drift apart.
import { isFilterPart } from "../filters.ts";
import { defaultParams, paramsValidator, type FieldToolDefinition, type ParamsOf } from "../tool/definition.ts";
import { COMPOSITE } from "../tool/custom.ts";
import type { DeepReadonly } from "../tool/field.ts";
import { findTool, toolById, type FieldTool } from "../tool/registry.ts";
import {
  isArray,
  isEqual,
  isKeyedRecord,
  isLazy,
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
import { compositeErrors } from "./consistency.ts";
import { isEdgeId, isInputPortId, isNodeId, isOutputPortId, type EdgeId, type NodeId } from "./ids.ts";
import { isImportedStep, type ImportedStep } from "./imported.ts";
import { isLayout, type Layout } from "./layout.ts";

/** The start of an edge: an output port of a node. Port ids are names from the tool, never indices. */
export const isOutputRef = isObject({
  node: isNodeId,
  port: isOutputPortId,
});
export type OutputRef = ValidatedType<typeof isOutputRef>;

/** The end of an edge: an input port of a node. */
export const isInputRef = isObject({
  node: isNodeId,
  port: isInputPortId,
});
export type InputRef = ValidatedType<typeof isInputRef>;

/** A line from an output port (`from`) to an input port (`to`). Its id is its key in `graph.edges`. */
export const isEdge = isObject({
  from: isOutputRef,
  to: isInputRef,
});
export type Edge = ValidatedType<typeof isEdge>;

type StepOf<T> = T extends FieldToolDefinition ? { tool: T["id"]; params: ParamsOf<T>; label?: string; imported?: ImportedStep } : never;

/**
 * A step executed by a Siril or custom tool: the tool's id and a value for each of its fields. `imported`: the
 * step came with a shared workflow and is not run here; it says what its run gave where the workflow came from
 * (imported.ts; docs/sharing.md).
 */
export type ToolStep = StepOf<FieldTool>;

/**
 * One interior setting: a field of the tool of an interior step. With `of`, it is one of the settings a filter
 * choice sets (promoted.ts): it takes that part of the filter chosen, or, being itself the filter choice of a
 * composite inside ("filter"), the filter whole.
 */
export const isPromotedTarget = isObject({
  node: isNodeId,
  field: isNonEmptyString,
  of: isOption(isSome(isFilterPart, isEqual("filter"))),
  /**
   * The setting is one parameter of a Pixel math step (`field` is then "parameters", and this the parameter's
   * name), one whose value is a number: all of the parameters that the composite shows and changes.
   */
  parameter: isOption(isNonEmptyString),
});
export type PromotedTarget = ValidatedType<typeof isPromotedTarget>;

/**
 * A setting the composite shows as its own, so the block can be adjusted without opening it. It stands for one
 * interior setting, or for several that are to hold the same value (the filter of the lights and of the flats)
 * and are then shown, and changed, as one. The value stays where it is, in the interior steps' params; the
 * control's type, range and options come from those steps' tools. See promoted.ts.
 */
export const isPromotedField = isObject({
  /** Shown instead of the label of the first target's field. */
  label: isOption(isNonEmptyString),
  targets: isArray(isPromotedTarget),
  /**
   * For a number: the ends of the slider the composite shows it as. A matter of the view, as a field's own
   * `slider` is: the box beside it takes whatever the interior settings do.
   */
  range: isOption(isObject({ min: isNumber, max: isNumber })),
});
export type PromotedField = ValidatedType<typeof isPromotedField>;

/**
 * What a composite step holds: a sub-workflow (graph and layout, like the document itself). Everything else
 * about it is read from that sub-workflow: its ports are the Input and Output steps inside (ports.ts).
 */
export interface CompositeParams {
  graph: Graph;
  layout: Layout;
  /** The interior settings shown on the composite itself, in display order. */
  promoted: PromotedField[];
}

export interface CompositeStep {
  tool: typeof COMPOSITE.id;
  params: CompositeParams;
  label?: string;
}

/** A step: one rectangle on the canvas. Its id is its key in `graph.nodes`; `label` is the name the user gave it, if any. */
export type StepNode = ToolStep | CompositeStep;

export interface Graph {
  nodes: Record<NodeId, StepNode>;
  edges: Record<EdgeId, Edge>;
}

/** A graph and a step that may be read but not changed: what the editor holds (edit.ts makes changed copies). */
export type ReadonlyGraph = DeepReadonly<Graph>;
export type ReadonlyStepNode = DeepReadonly<StepNode>;

const isStepShape = isObject({
  tool: isString,
  params: isRecord(isUnknown),
  label: isOption(isString),
  imported: isOption(isImportedStep),
});

/** The validator of each tool's settings, made when first wanted: by the tool itself, so a replaced tool gets its own. */
const paramsValidators = new WeakMap<FieldToolDefinition, Validator<unknown>>();
const isComposite = isLazy(() => isCompositeParams);

function paramsValidatorOf(toolId: string): Validator<unknown> | undefined {
  if (toolId === COMPOSITE.id) return isComposite;
  const tool = findTool(toolId);
  if (!tool || tool.kind === "composite") return undefined;
  let validator = paramsValidators.get(tool);
  if (!validator) paramsValidators.set(tool, (validator = paramsValidator(tool)));
  return validator;
}

function stepErrors(value: unknown, path: string): string[] {
  if (!isStepShape(value)) return isStepShape.getErrors(value, path);
  const params = paramsValidatorOf(value.tool);
  if (!params) return [`${path}.tool is not a tool there is (got ${JSON.stringify(value.tool)})`];
  return params.getErrors(value.params, `${path}.params`);
}

/** A step whose tool exists and whose params are valid settings for that tool. */
export const isStepNode: Validator<StepNode> = Object.assign(
  (value: unknown): value is StepNode => stepErrors(value, "value").length === 0,
  { getErrors: (value: unknown, path = "value"): string[] => stepErrors(value, path) },
);

export const isGraph: Validator<Graph> = isObject({
  nodes: isKeyedRecord(isNodeId, isStepNode),
  edges: isKeyedRecord(isEdgeId, isEdge),
});

/** A composite step's params: the right shape, and consistent the way a workflow document is (see consistency.ts). */
export const isCompositeParams: Validator<CompositeParams> = refine(
  isObject({
    graph: isGraph,
    layout: isLayout,
    promoted: isArray(isPromotedField),
  }),
  compositeErrors,
);

/** What a step is called: the name the user gave it, or else its tool's name (a name of nothing but spaces is no name). */
export function nameOf(step: ReadonlyStepNode): string {
  return step.label?.trim() || toolById(step.tool).name;
}

/** A new step for a tool, with every setting at its default (an empty sub-workflow for a composite). */
export function newStep(tool: StepNode["tool"]): StepNode {
  if (tool === COMPOSITE.id) {
    return { tool, params: { graph: { nodes: {}, edges: {} }, layout: { columns: [], rows: [], cells: {} }, promoted: [] } };
  }
  // Sound: the params are the defaults of the very tool named by `tool`; the compiler cannot follow that
  // pairing through the union.
  return { tool, params: defaultParams(toolById(tool)) } as ToolStep;
}
