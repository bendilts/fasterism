// The promoted settings of a composite step: the interior settings it shows as its own, so the block can be
// adjusted without opening it.
//
// A promoted setting names one or more interior settings (its targets) and is shown as ONE control. Several
// targets are for a value that has to be the same in several places: the filter of a Channel block selects
// both its lights and its flats, and is chosen once. Nothing is stored for it but the list of targets: the
// values stay in the interior steps, what is shown is the value of the first target, and a change is written
// to every target. The control is built from the targets' own field definitions, merged (mergeFields) so that
// whatever it lets through is valid for each of them.
//
// A filter choice is a promoted setting of another kind: its targets are settings that depend on which filter
// the frames were taken through, each taking one part of that filter (`of`: its name in the FILTER header, its
// wavelength, its bandwidth…), and its control offers the user's filters (the app's settings: filters.ts).
// Choosing one writes its values into the targets. Here too nothing else is stored: the filter shown is the one
// whose values the targets hold, and none if they hold what no filter of the user's has. So a workflow runs the
// same whatever the settings are, and a filter changed in the settings changes a workflow only when it is
// chosen there again.
//
// In the editor a setting is promoted where it stands, inside the composite, and given the name it has outside
// (promote). Settings given the same name are one promoted setting, if one control can stand for them all; a
// setting that cannot join the one of its name (another type, no value in common) is one of its own, and one
// of the two is called "name (2)".
//
// A composite inside a composite: a target may also be a promoted setting of an interior step that is itself a
// composite, named by what it is called there (its `field` is that name). So a setting can be passed on
// outwards level by level, and a change at the outermost reaches the step it is a setting of.
//
// A parameter of a Pixel math step whose value is a number (`k=0.5`) is a setting too, though the step holds all
// of its parameters as one text: a target that says `parameter` stands for that one number in the text, which is
// read from it and written back into it, the rest of the line staying as it was typed. So the weights of a formula are
// set on the composite without its expressions being shown there.
//
// A promoted number may say the ends of its slider (`range`): the composite then shows it as a slider between
// them, whatever its step shows it as. A constant has no range of its own, so that is what makes it a slider.
import { FILTER_PARTS, type FilterPart, type UserFilter } from "../filters.ts";
import { fieldValidator, type DeepReadonly, type FieldDefinition } from "../tool/field.ts";
import { COMPOSITE } from "../tool/custom.ts";
import { parameterConstants } from "../tool/sirilpm.ts";
import { findTool } from "../tool/registry.ts";
import type { CompositeParams, PromotedField, PromotedTarget, ReadonlyStepNode } from "./graph.ts";
import type { NodeId } from "./ids.ts";
import { placed } from "./layout.ts";
import { isCompositeOnly } from "./ports.ts";

/** A promoted setting, ready to show: the field to build its control from (with the label to show) and its value. */
export interface PromotedSetting {
  /** Its position in `promoted`: how setPromoted (edit.ts) names it. */
  readonly index: number;
  readonly field: FieldDefinition;
  /** The value of the first target. */
  readonly value: unknown;
  /** The targets do not all hold the same value (someone changed one inside). The next change makes them agree. */
  readonly mixed: boolean;
  /**
   * For a filter choice: the settings it sets, in the end (through the composites inside that pass it on), each
   * with the part of the filter it takes and what it holds now. `field` is then a choice among the names of the
   * filters that every one of them can take, and `value` the name of the one whose values they hold: undefined
   * if there is none such.
   */
  readonly filter?: readonly FilterSetting[];
}

/** One setting that a filter choice sets. */
export interface FilterSetting {
  readonly part: FilterPart;
  readonly field: FieldDefinition;
  readonly value: unknown;
}

/** What a filter choice is called when it has no name of its own. */
const FILTER_CHOICE = "Filter";

/** The setting of a Pixel math step that holds its parameters, of which a target can name one (PromotedTarget.parameter). */
export const PARAMETERS_FIELD = "parameters";

/** The ends of the slider a promoted number is shown as. */
export type PromotedRange = NonNullable<PromotedField["range"]>;

/** The types of setting that can take each part of a filter. */
const PART_TYPES: Readonly<Record<FilterPart, readonly FieldDefinition["type"][]>> = {
  name: ["string"],
  wavelength: ["number"],
  bandwidth: ["number"],
  narrowband: ["boolean"],
  spccName: ["string"],
};

/** What a setting can take of the filter chosen: one part of it, or (the filter choice of a composite inside) the filter whole. */
export type FilterTake = NonNullable<PromotedTarget["of"]>;

/**
 * The settings that are known to depend on the filter, and the part of it each holds: tool id, then field id.
 * Shown on a composite, such a setting is part of a filter choice unless it is said not to be (promote).
 */
const FILTER_SETTINGS: Readonly<Record<string, Readonly<Record<string, FilterPart>>>> = {
  tool_app_select: { filter: "name" },
  tool_app_surveygradient: { filterWavelength: "wavelength", filterBandwidth: "bandwidth", filterNarrowband: "narrowband" },
};

/**
 * Whether a setting of a tool is known to depend on the filter (FILTER_SETTINGS): only such a setting is offered
 * a part of the filter to take, shown on a composite.
 */
export function dependsOnFilter(tool: string, field: string): boolean {
  return FILTER_SETTINGS[tool]?.[field] !== undefined;
}

/** The parts of a filter that a setting of this type can hold: what there is to pick from for it. */
export function filterPartsFor(field: FieldDefinition): FilterPart[] {
  return FILTER_PARTS.filter((part) => PART_TYPES[part].includes(field.type));
}

/** Whether a promoted setting is a filter choice: its targets say which part of the filter they take. */
export function isFilterChoice(promoted: DeepReadonly<PromotedField>): boolean {
  return promoted.targets.some((target) => target.of !== undefined);
}

/** Why a setting cannot take what `of` says of a filter; undefined if it can. */
function partProblem(
  of: NonNullable<PromotedTarget["of"]>,
  resolved: { field: FieldDefinition; filter?: readonly FilterSetting[] },
): string | undefined {
  if (of === "filter") return resolved.filter ? undefined : `.of is "filter", and the setting is not a filter choice of a composite`;
  if (resolved.filter) return `.of is "${of}", and the setting is a filter choice: it takes the filter whole ("filter")`;
  return PART_TYPES[of].includes(resolved.field.type)
    ? undefined
    : `.of is "${of}", which a setting of type ${resolved.field.type} cannot hold`;
}

/** The filters whose values every one of the settings can take, in the order given. */
function applicableFilters(settings: readonly FilterSetting[], filters: readonly UserFilter[]): UserFilter[] {
  return filters.filter((filter) =>
    settings.every((setting) => fieldValidator(setting.field).getErrors(filter[setting.part]).length === 0),
  );
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * One field definition that stands for all of `fields`: a value valid for it is valid for each of them. They
 * must be of one type. Numbers get the range they all accept, enums the options they all have, texts a chooser
 * only if they all have it, and the tables' columns must be the same. Label and default are the first field's
 * (the default moved into what all accept).
 * Returns a message instead when there is no such field.
 */
export function mergeFields(fields: readonly FieldDefinition[]): FieldDefinition | string {
  const [first, ...others] = fields;
  if (!first) return "has no targets";
  const odd = others.find((field) => field.type !== first.type);
  if (odd) return `joins settings of different types (${first.type} and ${odd.type})`;
  if (others.length === 0) return first;
  switch (first.type) {
    case "number": {
      let { min, max } = first;
      let integer = first.integer;
      for (const field of others) {
        if (field.type !== "number") continue;
        if (field.min !== undefined) min = min === undefined ? field.min : Math.max(min, field.min);
        if (field.max !== undefined) max = max === undefined ? field.max : Math.min(max, field.max);
        integer ||= field.integer;
      }
      if (min !== undefined && max !== undefined && min > max) return "joins numbers whose ranges have no value in common";
      const fallback = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, first.default));
      const merged: FieldDefinition = {
        type: "number",
        label: first.label,
        integer,
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
        ...(first.decimals !== undefined ? { decimals: first.decimals } : {}),
        default: integer ? Math.round(fallback) : fallback,
      };
      return fieldValidator(merged).getErrors(merged.default).length > 0 ? "joins numbers whose ranges have no value in common" : merged;
    }
    case "enum": {
      const options = first.options.filter((option) =>
        others.every((field) => field.type === "enum" && field.options.some((candidate) => candidate.value === option.value)),
      );
      const fallback = options.find((option) => option.value === first.default) ?? options[0];
      if (!fallback) return "joins choices that have no option in common";
      return { ...first, options, default: fallback.value };
    }
    case "table":
      return others.every((field) => field.type === "table" && same(field.columns, first.columns))
        ? first
        : "joins tables with different columns";
    case "string": {
      // a chooser only when it suits every target: a folder and a free text joined are a free text
      if (first.chooser === undefined || others.every((field) => field.type === "string" && field.chooser === first.chooser)) return first;
      const { chooser: _, ...plain } = first;
      return plain;
    }
    default:
      return first;
  }
}

// Node ids are looked up as plain strings (a target may name a node that does not exist).
function targetOf(
  params: DeepReadonly<CompositeParams>,
  target: { node: string; field: string; parameter?: string | undefined },
  filters: readonly UserFilter[] = [],
): { field: FieldDefinition; value: unknown; filter?: readonly FilterSetting[] } | string {
  const node = new Map(Object.entries(params.graph.nodes)).get(target.node);
  if (!node) return `.node refers to a node that does not exist ("${target.node}")`;
  if (node.tool === COMPOSITE.id) {
    if (target.parameter !== undefined) return `.parameter names a parameter of a Pixel math step, and "${target.node}" is a composite`;
    // a setting of a composite is one it shows itself, by the name it has there
    const inner = resolvePromoted(node.params, promotedIndex(node.params, target.field), "promoted", filters);
    if (Array.isArray(inner)) return `.field is not a setting that ${node.label?.trim() || "the composite"} shows ("${target.field}")`;
    return { field: inner.field, value: inner.value, ...(inner.filter ? { filter: inner.filter } : {}) };
  }
  const tool = findTool(node.tool);
  // Input and Output steps have a setting (the port's name), but it is the port, not something to adjust from outside.
  if (!tool || tool.kind === "composite" || isCompositeOnly(node)) {
    return `.node is not a step with settings to show ("${target.node}")`;
  }
  const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
  const field = Object.hasOwn(fields, target.field) ? fields[target.field] : undefined;
  if (!field) return `.field is not a field of ${tool.name} ("${target.field}")`;
  const values: Readonly<Record<string, unknown>> = node.params;
  if (target.parameter === undefined) return { field, value: values[target.field] };
  // one parameter of the step: a number, with no range but what the composite gives its slider
  const text = values[target.field];
  if (target.field !== PARAMETERS_FIELD || field.type !== "string" || typeof text !== "string")
    return `.parameter names one of a Pixel math step's parameters, and "${target.field}" of ${tool.name} is not its parameters`;
  const constant = parameterConstants(text).find((candidate) => candidate.name === target.parameter);
  if (!constant) return `.parameter is not a parameter with a number of ${node.label?.trim() || tool.name} ("${target.parameter}")`;
  return { field: { type: "number", label: target.parameter, integer: false, default: constant.value }, value: constant.value };
}

/**
 * The field a promoted number is shown as, with the slider its `range` says: within what the field takes, where
 * that has ends of its own. A message instead if the setting is no number, or nothing is left of the range.
 */
function ranged(field: FieldDefinition, range: DeepReadonly<PromotedRange> | undefined): FieldDefinition | string {
  if (!range) return field;
  if (field.type !== "number") return `has a range, and is not a number (${field.type})`;
  const min = Math.max(range.min, field.min ?? -Infinity);
  const max = Math.min(range.max, field.max ?? Infinity);
  if (!(min < max)) return `has a range with nothing in it (${range.min} to ${range.max})`;
  const { slider: own, ...plain } = field;
  // (a logarithmic slider keeps its scale only where the new ends allow one)
  const scale = own?.scale === "log" && min > 0 ? { scale: own.scale } : {};
  return { ...plain, slider: { ...scale, min, max } };
}

/**
 * One promoted setting, ready to show; or what is wrong with it, one message per problem, each starting with
 * `path`. `filters` are the user's, for a filter choice to offer: without them it is as valid, and offers none.
 */
export function resolvePromoted(
  params: DeepReadonly<CompositeParams>,
  index: number,
  path: string,
  filters: readonly UserFilter[] = [],
): PromotedSetting | string[] {
  const promoted: DeepReadonly<PromotedField> | undefined = params.promoted[index];
  if (!promoted) return [`${path} does not exist`];
  const resolved = resolveField(params, promoted, path, filters);
  return Array.isArray(resolved) ? resolved : { index, ...resolved };
}

function resolveField(
  params: DeepReadonly<CompositeParams>,
  promoted: DeepReadonly<PromotedField>,
  path: string,
  filters: readonly UserFilter[],
): Omit<PromotedSetting, "index"> | string[] {
  const errors: string[] = [];
  const found: { field: FieldDefinition; value: unknown; filter?: readonly FilterSetting[] }[] = [];
  const choice = isFilterChoice(promoted);
  const settings: FilterSetting[] = [];
  promoted.targets.forEach((target, at) => {
    const resolved = targetOf(params, target, filters);
    if (typeof resolved === "string") return void errors.push(`${path}.targets[${at}]${resolved}`);
    found.push(resolved);
    if (!choice) {
      if (resolved.filter) errors.push(`${path}.targets[${at}] is a filter choice, and is not shown as one (of: "filter")`);
      return;
    }
    if (target.of === undefined)
      return void errors.push(`${path}.targets[${at}] does not say which part of the filter it takes, as the others do`);
    const problem = partProblem(target.of, resolved);
    if (problem !== undefined) errors.push(`${path}.targets[${at}]${problem}`);
    else if (target.of === "filter") settings.push(...(resolved.filter ?? []));
    else settings.push({ part: target.of, field: resolved.field, value: resolved.value });
  });
  if (errors.length > 0) return errors;
  if (choice && promoted.range) return [`${path} has a range, and is a filter choice`];
  if (choice) {
    const offered = applicableFilters(settings, filters);
    const held = offered.find((filter) => settings.every((setting) => same(setting.value, filter[setting.part])));
    return {
      field: {
        type: "enum",
        label: promoted.label ?? FILTER_CHOICE,
        options: offered.map((filter) => ({ value: filter.name, label: filter.name })),
        default: offered[0]?.name ?? FILTER_CHOICE,
      },
      value: held?.name,
      mixed: false,
      filter: settings,
    };
  }
  const joined = mergeFields(found.map((target) => target.field));
  if (typeof joined === "string") return [`${path} ${joined}`];
  const merged = ranged(joined, promoted.range);
  if (typeof merged === "string") return [`${path} ${merged}`];
  const value = found[0]?.value;
  return {
    field: promoted.label !== undefined ? { ...merged, label: promoted.label } : merged,
    value,
    mixed: found.some((target) => !same(target.value, value)),
  };
}

/** The promoted settings of a composite step, in display order. (In a valid step every one resolves.) */
export function promotedSettings(params: DeepReadonly<CompositeParams>, filters: readonly UserFilter[] = []): PromotedSetting[] {
  return params.promoted.flatMap((_, index) => {
    const setting = resolvePromoted(params, index, "promoted", filters);
    return Array.isArray(setting) ? [] : [setting];
  });
}

/**
 * The rules for `promoted`: every target is a setting of an interior step, the targets of one promoted setting
 * can share a control (mergeFields) or are each a setting that can take its part of a filter, and no interior
 * setting is promoted twice.
 */
export function promotedErrors(params: DeepReadonly<CompositeParams>, path: string): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  params.promoted.forEach((promoted, index) => {
    const promotedPath = `${path}.promoted[${index}]`;
    const resolved = resolvePromoted(params, index, promotedPath);
    if (Array.isArray(resolved)) errors.push(...resolved);
    promoted.targets.forEach((target, at) => {
      const key = targetKey(target);
      if (seen.has(key))
        errors.push(
          `${promotedPath}.targets[${at}] is promoted more than once (${target.node} "${target.field}"${target.parameter === undefined ? "" : `, ${target.parameter}`})`,
        );
      seen.add(key);
    });
  });
  return errors;
}

const targetKey = (target: DeepReadonly<PromotedTarget>): string => promotedKey(target.node, target.field, target.parameter);

/**
 * What every interior setting that is promoted is called outside, by `node field` (see promotedKey), how many
 * settings share that control, and what the setting takes of the filter, if the control is a filter choice.
 */
export function promotedNames(
  params: DeepReadonly<CompositeParams>,
): Map<string, { readonly name: string; readonly linked: number; readonly of?: FilterTake; readonly range?: PromotedRange }> {
  const names = new Map<string, { name: string; linked: number; of?: FilterTake; range?: PromotedRange }>();
  params.promoted.forEach((promoted, index) => {
    const name = nameOfPromoted(params, index);
    if (name === undefined) return;
    for (const target of promoted.targets)
      names.set(targetKey(target), {
        name,
        linked: promoted.targets.length,
        ...(target.of === undefined ? {} : { of: target.of }),
        ...(promoted.range ? { range: { ...promoted.range } } : {}),
      });
  });
  return names;
}

/** The key of an interior setting in promotedNames: `parameter` for one parameter of a Pixel math step. */
export function promotedKey(node: string, field: string, parameter?: string): string {
  return parameter === undefined ? `${node} ${field}` : `${node} ${field} ${parameter}`;
}

/** The step a promoted setting is, in the end, a setting of. */
export interface PromotedOrigin {
  /** The composites it is inside of, from the one that shows the setting inwards: none if it is a step of that composite itself. */
  readonly within: readonly NodeId[];
  readonly node: NodeId;
  readonly field: string;
  /** The setting is this parameter of a Pixel math step, which `field` holds with the others as one text. */
  readonly parameter?: string;
  readonly step: ReadonlyStepNode;
}

/**
 * Where the first target of a promoted setting leads: through the composites inside that pass the setting on,
 * to the step whose setting it is. The first target is the one whose value is shown. Undefined if it leads nowhere.
 */
export function promotedOrigin(params: DeepReadonly<CompositeParams>, index: number): PromotedOrigin | undefined {
  const target = params.promoted[index]?.targets[0];
  const node = target && Object.hasOwn(params.graph.nodes, target.node) ? params.graph.nodes[target.node] : undefined;
  if (!target || !node) return undefined;
  if (node.tool !== COMPOSITE.id)
    return {
      within: [],
      node: target.node,
      field: target.field,
      ...(target.parameter === undefined ? {} : { parameter: target.parameter }),
      step: node,
    };
  const inner = promotedOrigin(node.params, promotedIndex(node.params, target.field));
  return inner && { ...inner, within: [target.node, ...inner.within] };
}

/** Which promoted setting of a composite is called `name` (the first, should there be several); -1 if none is. */
export function promotedIndex(params: DeepReadonly<CompositeParams>, name: string): number {
  return params.promoted.findIndex((_, index) => nameOfPromoted(params, index) === name);
}

/**
 * The promoted settings that still stand for something after the inside of the composite changed: a target
 * goes when its step is gone, or (a setting of a composite inside) is no longer shown by that composite or
 * has another name there; a promoted setting goes when no target is left, or those left cannot share a control
 * any more. `params.promoted` itself if all of it stands.
 */
export function standingPromoted(params: DeepReadonly<CompositeParams>): readonly DeepReadonly<PromotedField>[] {
  let changed = false;
  const kept = params.promoted.flatMap((promoted) => {
    const targets = promoted.targets.filter((target) => typeof targetOf(params, target) !== "string");
    const stands = targets.length > 0 && !Array.isArray(resolveField(params, { ...promoted, targets }, "promoted", []));
    if (stands && targets.length === promoted.targets.length) return [promoted];
    changed = true;
    return stands ? [{ ...promoted, targets }] : [];
  });
  return changed ? kept : params.promoted;
}

/** What a promoted setting is called: its label, or else the label of its first target's field. */
function nameOfPromoted(params: DeepReadonly<CompositeParams>, index: number): string | undefined {
  const promoted = params.promoted[index];
  if (promoted?.label !== undefined) return promoted.label;
  const resolved = resolvePromoted(params, index, "promoted");
  return Array.isArray(resolved) ? undefined : resolved.field.label;
}

/**
 * Where an interior setting comes in the composite: its step's place in the layout's reading order, then its
 * field's place among the tool's. Decides which of two settings of one name that cannot share a control keeps
 * the name as it is.
 */
function canonicalOrder(params: DeepReadonly<CompositeParams>, target: DeepReadonly<PromotedTarget>): [number, number] {
  const step = placed(params.layout).findIndex((at) => at.id === target.node);
  const node = new Map(Object.entries(params.graph.nodes)).get(target.node);
  const tool = node && findTool(node.tool);
  const field =
    node?.tool === COMPOSITE.id
      ? promotedIndex(node.params, target.field)
      : tool && tool.kind !== "composite"
        ? Object.keys(tool.fields).indexOf(target.field)
        : -1;
  return [step, field];
}

/**
 * The promoted settings of a composite after one interior setting was given the name `name` outside, or, with
 * no name, is no longer shown there. Returns `params.promoted` itself if that changes nothing, and a message
 * if `target` is not a setting that can be promoted.
 *
 * Settings of one name are one promoted setting: the setting joins the one called `name` if one control can
 * stand for both (mergeFields), or else the first of "name (2)", "name (3)"… that it can join. If there is
 * none, it is a promoted setting of its own, the last in display order; and if the name is taken by one it
 * cannot join, the one of the two that comes first in the composite (canonicalOrder) is called `name` and the
 * other "name (2)", or the first such name that is free. An empty name is the name of the setting's field.
 * A setting that had another name leaves the promoted setting of that name, which keeps its other targets.
 *
 * A setting that takes a part of the filter (`of`, or `target.of`) is one that a filter choice sets: it joins
 * the filter choice called `name`, or is the first of a new one; with no name given it is called "Filter", so
 * that the settings of one filter come together by themselves. When nothing is said (`of` undefined): a
 * setting that is shown already keeps what it takes (it is only renamed); the filter choice of a composite
 * inside is shown as one, taking the filter whole; and a setting known to depend on the filter
 * (FILTER_SETTINGS) takes its part of it. `of` null says that the setting is not part of a filter choice.
 */
export function promote(
  params: DeepReadonly<CompositeParams>,
  target: DeepReadonly<PromotedTarget>,
  name: string | undefined,
  of?: FilterTake | null,
): readonly DeepReadonly<PromotedField>[] | string {
  const wanted = targetOf(params, target);
  if (typeof wanted === "string") return `the setting to show${wanted}`;
  const key = targetKey(target);
  const at = params.promoted.findIndex((promoted) => promoted.targets.some((other) => targetKey(other) === key));
  if (at < 0 && name === undefined) return params.promoted;
  const had = params.promoted[at]?.targets.find((other) => targetKey(other) === key)?.of;
  const said = of !== undefined ? of : target.of;
  const tool = new Map(Object.entries(params.graph.nodes)).get(target.node)?.tool ?? "";
  const known = at < 0 && target.parameter === undefined ? FILTER_SETTINGS[tool]?.[target.field] : undefined;
  const takes: FilterTake | undefined = said === null ? undefined : (said ?? had ?? (wanted.filter ? "filter" : known));
  const label =
    name === undefined ? undefined : name.trim() || (takes !== undefined && !wanted.filter ? FILTER_CHOICE : wanted.field.label);
  if (label !== undefined && takes !== undefined) {
    const problem = partProblem(takes, wanted);
    if (problem !== undefined) return `the setting to show${problem}`;
  }
  if (label !== undefined && !takes && wanted.filter) return "the setting to show is a filter choice, and can only be shown as one";
  if (at >= 0 && label !== undefined && nameOfPromoted(params, at) === label && had === takes) return params.promoted;
  const placed: DeepReadonly<PromotedTarget> = {
    node: target.node,
    field: target.field,
    ...(takes === undefined ? {} : { of: takes }),
    ...(target.parameter === undefined ? {} : { parameter: target.parameter }),
  };
  // settings share a control if they are all parts of a filter, or none is and one field can stand for them all
  const shares = (targets: readonly DeepReadonly<PromotedTarget>[], fields: readonly FieldDefinition[]): boolean =>
    takes === undefined
      ? targets.every((other) => other.of === undefined) && typeof mergeFields([...fields, wanted.field]) !== "string"
      : targets.every((other) => other.of !== undefined);

  // without the setting where it was: what it shared a control with keeps the name it had
  // (the ends of its slider stay with a control as long as it stands for something; a setting that leaves one for
  // another name takes its own along, where it was the only one there)
  const groups: {
    label: string | undefined;
    targets: readonly DeepReadonly<PromotedTarget>[];
    range?: DeepReadonly<PromotedRange> | undefined;
    kept?: DeepReadonly<PromotedField>;
  }[] = [];
  params.promoted.forEach((promoted, index) => {
    if (index !== at) groups.push({ label: promoted.label, targets: promoted.targets, range: promoted.range, kept: promoted });
    else if (promoted.targets.length > 1)
      groups.push({
        label: nameOfPromoted(params, index),
        targets: promoted.targets.filter((other) => targetKey(other) !== key),
        range: promoted.range,
      });
  });
  const own = params.promoted[at]?.range;
  const named = groups.map((group, index) => ({
    group,
    name: group.kept ? nameOfPromoted(params, params.promoted.indexOf(group.kept)) : group.label,
    index,
  }));

  if (label !== undefined) {
    const fieldsOf = (targets: readonly DeepReadonly<PromotedTarget>[]): FieldDefinition[] =>
      targets.flatMap((other) => {
        const resolved = targetOf(params, other);
        return typeof resolved === "string" ? [] : [resolved.field];
      });
    const numbered = (n: number): string => (n === 1 ? label : `${label} (${n})`);
    const called = (n: number) => named.find((entry) => entry.name === numbered(n))?.group;
    let joined = false;
    let free = 0;
    for (let n = 1; !joined; n++) {
      const group = called(n);
      if (!group) {
        free = n;
        break;
      }
      if (!shares(group.targets, fieldsOf(group.targets))) continue;
      group.label = numbered(n);
      group.targets = [...group.targets, placed];
      group.kept = undefined;
      joined = true;
    }
    if (!joined) {
      const holder = called(1);
      const before = (a: [number, number], b: [number, number]): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
      const first = holder?.targets.map((other) => canonicalOrder(params, other)).reduce((a, b) => (before(b, a) ? b : a));
      if (holder && first && before(canonicalOrder(params, target), first)) {
        holder.label = numbered(free);
        holder.kept = undefined;
        groups.push({ label, targets: [placed], range: own });
      } else groups.push({ label: numbered(free), targets: [placed], range: own });
    }
  }
  return groups.map(
    (group) =>
      group.kept ?? {
        ...(group.label === undefined ? {} : { label: group.label }),
        targets: group.targets,
        ...(group.range ? { range: group.range } : {}),
      },
  );
}

/**
 * The promoted settings of a composite after the control that stands for one interior setting was given the
 * ends of its slider, or (no range) lost them. `params.promoted` itself if that changes nothing, and a message
 * if the setting is not shown, is no number, or the range has nothing in it.
 */
export function withRange(
  params: DeepReadonly<CompositeParams>,
  target: DeepReadonly<PromotedTarget>,
  range: PromotedRange | undefined,
): readonly DeepReadonly<PromotedField>[] | string {
  const key = targetKey(target);
  const at = params.promoted.findIndex((promoted) => promoted.targets.some((other) => targetKey(other) === key));
  const had = params.promoted[at];
  if (!had) return "the setting is not shown on the composite";
  if (same(had.range, range)) return params.promoted;
  const { range: _, ...plain } = had;
  const changed: DeepReadonly<PromotedField> = range ? { ...plain, range: { min: range.min, max: range.max } } : plain;
  const resolved = resolveField(params, changed, "the setting", []);
  if (Array.isArray(resolved)) return resolved.join("; ");
  return params.promoted.map((promoted, index) => (index === at ? changed : promoted));
}
