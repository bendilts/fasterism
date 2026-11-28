// How a step lays out its settings. A tool with many of them (Deconvolution, Spectrophotometric colour
// calibration) shows the few that decide the result first, the rest under headings, a setting that applies only
// with another one's value only while it does, and nothing at all of what means nothing in a step (what the app
// sets itself when it runs the step, threads and buffers). That is data per tool (layouts.ts, by the Siril
// command the tool is for, or by the id of one of the app's own tools), read here.
//
// It is a matter of the view alone. A setting that is not shown keeps its value and is a setting of the step
// like any other: fingerprints, validators and saved workflows know nothing of this file. And nothing is out of
// reach: `everything` lists what is not applicable and what is hidden too, for the view that shows all.
import { canonicalJson } from "../delta.ts";
import type { FieldToolDefinition } from "./definition.ts";
import { isFieldDefinition, type FieldDefinition, type NumberField } from "./field.ts";
import { PROCESS_CONTROLS, PROCESS_LAYOUTS, TOOL_LAYOUTS } from "./layouts.ts";
import { INVERT_MASK, MASK_PORT } from "./mask.ts";

/** A value a setting can be compared with: what a choice, a switch or a number holds. */
export type SettingValue = string | number | boolean;

/**
 * Something that must be so for a setting to apply: another setting of the step holds one of these values, or
 * none of them; or a line ends on one of the step's inputs, or none does (the weight of a channel of an LRGB
 * combination means nothing without an image on its port); or a line leaves one of its outputs, or none does (a
 * star remover's `unscreen` says how the stars are made, which they are only for a line from `out_stars`).
 */
export type Condition =
  | { readonly field: string; readonly is: readonly SettingValue[] }
  | { readonly field: string; readonly not: readonly SettingValue[] }
  | PortCondition;

/**
 * A condition on what is connected: `connected` true while a line ends on the input port `port`, or leaves the
 * output port `port` (at least one), false while none does.
 */
export interface PortCondition {
  readonly port: string;
  readonly connected: boolean;
}

/** Whether a condition is on what is connected rather than on a setting. */
export const isPortCondition = (condition: Condition): condition is PortCondition => "port" in condition;

/** Whether a port id is an output's (`out_…`) rather than an input's (`in_…`). */
const isOutputPort = (port: string): boolean => port.startsWith("out_");

/** A line of a graph, as far as `connectedPorts` needs it. */
interface PortLine {
  readonly from: { readonly node: string; readonly port: string };
  readonly to: { readonly node: string; readonly port: string };
}

/**
 * The ports of the step `node` that a line ends on (its inputs) or leaves (its outputs), in a graph with these
 * lines: what a condition on a port is judged by (`holds`, `layoutOf`). An output a line leaves is there whatever
 * the line leads to: a step, an Output of a composite, a display step.
 */
export function connectedPorts(lines: Readonly<Record<string, PortLine>> | undefined, node: string): Set<string> {
  const ports = new Set<string>();
  for (const line of Object.values(lines ?? {})) {
    if (line.to.node === node) ports.add(line.to.port);
    if (line.from.node === node) ports.add(line.from.port);
  }
  return ports;
}

const isConditionList = (when: Condition | readonly Condition[]): when is readonly Condition[] => Array.isArray(when);
/** One condition or several, as a layout's `when` gives them. */
const listed = (when: Condition | readonly Condition[]): readonly Condition[] => (isConditionList(when) ? when : [when]);

/**
 * Why a setting is not shown:
 *   app     — the app sets it when it runs the step, or relies on the value it has;
 *   dialog  — it serves a person at the program's own window (what is shown there, and how), not a step;
 *   machine — threads, memory and caches: how fast the step runs, not what it gives;
 *   unused  — nothing in a workflow can use it: it makes something no port carries.
 */
export type HiddenReason = "app" | "dialog" | "machine" | "unused";

export const HIDDEN_REASONS: Readonly<Record<HiddenReason, string>> = {
  app: "set by the app when the step runs, or relied on by it",
  dialog: "for a person at the program's own window, not for a step",
  machine: "threads, memory and caches: how fast, not what",
  unused: "makes something no port carries",
};

/**
 * What is said of single controls of a tool, by setting id: all a matter of the view. A layout says it of its
 * tool; a tool that has no layout, and shows its settings in the order it has them, can say this much alone
 * (layouts.ts, `PROCESS_CONTROLS`).
 */
export interface ProcessControls {
  /**
   * Setting id → the slider its control is (field.ts, `slider`), for a number whose definition has none: a value
   * set by feel, a logarithmic one for a value that spans orders of magnitude. The value and what it may be are
   * not changed by it.
   */
  readonly sliders?: Readonly<Record<string, NonNullable<NumberField["slider"]>>>;
  /**
   * Setting id → what its control is called, where the name the tool's definition gives the setting is longer
   * than its row leaves room for ("Black point (sigma from the sky)" → "Black point σ"). Only the control's
   * label: the definition keeps the name it has, which is what the help of the setting is headed by and what the
   * assistant is told.
   */
  readonly names?: Readonly<Record<string, string>>;
}

/** The layout of one tool's settings, by setting id. An id the tool does not have is ignored. */
export interface ProcessLayout extends ProcessControls {
  /** The settings that decide the result, in the order they are shown, before everything else. */
  readonly essential: readonly string[];
  /**
   * The rest under headings, in order: title → setting ids. A section may list a setting that is also
   * essential or hidden (so that the section reads whole): it is then shown there, not here.
   * A setting no section lists comes last, under "Other settings".
   */
  readonly groups: Readonly<Record<string, readonly string[]>>;
  /** The settings that are never shown, by the reason. */
  readonly hidden?: Readonly<Partial<Record<HiddenReason, readonly string[]>>>;
  /** Setting id → what must be so for it to apply (all of them, where there are several). */
  readonly when?: Readonly<Record<string, Condition | readonly Condition[]>>;
  /**
   * Setting id → value → label, for the values of an enumeration. Checked (`layoutProblems`) and read by nothing
   * else: every tool's definition names its own options (siril.ts).
   */
  readonly labels?: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/**
 * Settings that are hidden in every Siril tool that has them: what the app would set itself when it runs the
 * step, what is for a person at a window, and how a program uses the machine. No tool of siril.ts has one of
 * these ids now (how many threads Siril takes is the worker's business: server/worker/sirilcli.py, `setcpu`),
 * so the list hides nothing; it is what a tool that gains such a setting is caught by.
 */
export const COMMON_HIDDEN: Readonly<Record<string, HiddenReason>> = {
  noGUIMessages: "app",
  showImages: "dialog",
  useFileThreads: "machine",
  fileThreadOverload: "machine",
  maxFileReadThreads: "machine",
  maxFileWriteThreads: "machine",
  useBufferThreads: "machine",
  maxBufferThreads: "machine",
  memoryLoadControl: "machine",
  memoryLoadLimit: "machine",
  bufferSizeMB: "machine",
  stackSizeMB: "machine",
  autoMemorySize: "machine",
  autoMemoryLimit: "machine",
  useLowLevelAcceleration: "machine",
};

/** How many settings a step with no layout of its own shows first: the first of the tool's own order. */
export const UNARRANGED_SHOWN = 8;
/** The heading of the settings a layout does not place. */
export const OTHER_SETTINGS = "Other settings";
/** The headings of the two parts of `everything` that the ordinary view leaves out. */
export const NOT_APPLICABLE = "Not applicable now";
export const NOT_SHOWN = "Not used in a step";

/** One setting of a tool: its id and its definition. */
export interface LaidOutField {
  readonly id: string;
  readonly field: FieldDefinition;
}

/** A setting in its place, with what must be so for it to apply (nothing: it always does). */
export interface ArrangedField extends LaidOutField {
  readonly when: readonly Condition[];
}

/** Where every setting of a tool goes, whatever a step's values are: each setting is in exactly one place. */
export interface Arrangement {
  /** Whether the tool has a layout of its own; without one, its first settings are the essential ones and the rest is one untitled group. */
  readonly arranged: boolean;
  readonly essentials: readonly ArrangedField[];
  readonly groups: readonly { readonly title: string; readonly fields: readonly ArrangedField[] }[];
  readonly hidden: readonly (ArrangedField & { readonly reason: HiddenReason })[];
  /**
   * "Invert mask", which every tool with a mask port has (mask.ts), while a line ends on that port: it is in
   * none of the places above, because the step's frame shows it, beside the mask, whatever body the step has
   * (NodeFrame in the editor). Undefined for a tool without it.
   */
  readonly mask?: ArrangedField;
}

/** A list of settings under a heading; an empty title is no heading (the rest of a tool that has no layout). */
export interface LaidOutGroup {
  readonly title: string;
  readonly fields: readonly LaidOutField[];
  /** Said under the heading, where the group needs explaining. */
  readonly note?: string;
}

/** The settings of one step as it shows them, for the values it holds now. */
export interface StepLayout {
  /** Shown first, always. */
  readonly essentials: readonly LaidOutField[];
  /** The rest, folded away under their headings. A group with nothing applicable in it is left out. */
  readonly groups: readonly LaidOutGroup[];
  /** Everything the step shows in its ordinary view: the essentials, then the groups' settings. */
  readonly visible: readonly LaidOutField[];
  /** Settings that do not apply with the values the step holds (they keep their own). */
  readonly inapplicable: readonly ArrangedField[];
  /** Settings that are never shown in the ordinary view (they keep their values, and are sent). */
  readonly hidden: readonly (LaidOutField & { readonly reason: HiddenReason })[];
  /** How many settings the step lists in all ("Invert mask" not among them: Arrangement.mask). */
  readonly total: number;
}

/**
 * A setting's definition as its control shows it: under the name its tool's controls give it, and with the
 * slider they give it if the setting is a number.
 */
function shownAs(controls: ProcessControls | undefined, id: string, field: FieldDefinition): FieldDefinition {
  const slider = controls?.sliders && Object.hasOwn(controls.sliders, id) ? controls.sliders[id] : undefined;
  const name = controls?.names && Object.hasOwn(controls.names, id) ? controls.names[id] : undefined;
  const named = name !== undefined ? { ...field, label: name } : field;
  return slider !== undefined && named.type === "number" ? { ...named, slider } : named;
}

/**
 * The definition of one setting of `tool` as a control is to show it (with what is said of the view:
 * `sliders`, `names`), for a place that shows a setting by itself rather than through `layoutOf`.
 */
export function shownField(tool: FieldToolDefinition, id: string): FieldDefinition | undefined {
  const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
  const field = Object.hasOwn(fields, id) ? fields[id] : undefined;
  return field && shownAs(processControls(tool), id, field);
}

/** Every setting of `tool` as its control is to show it (`shownField`), for a body that lists them itself. */
export function shownFields(tool: FieldToolDefinition): Readonly<Record<string, FieldDefinition>> {
  const controls = processControls(tool);
  const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
  return Object.fromEntries(Object.entries(fields).map(([id, field]) => [id, shownAs(controls, id, field)]));
}

function conditionsOf(layout: ProcessLayout | undefined, id: string, fields: Readonly<Record<string, FieldDefinition>>): Condition[] {
  const when = layout?.when && Object.hasOwn(layout.when, id) ? layout.when[id] : undefined;
  if (when === undefined) return [];
  // a condition on a setting the tool does not have cannot be judged: the setting is then always shown
  return listed(when).filter((condition) => isPortCondition(condition) || Object.hasOwn(fields, condition.field));
}

/** The layout a tool's settings are arranged by, if it has one of its own. */
export function processLayout(tool: FieldToolDefinition): ProcessLayout | undefined {
  if (tool.kind !== "siril") return Object.hasOwn(TOOL_LAYOUTS, tool.id) ? TOOL_LAYOUTS[tool.id] : undefined;
  return Object.hasOwn(PROCESS_LAYOUTS, tool.command) ? PROCESS_LAYOUTS[tool.command] : undefined;
}

/**
 * What is said of single controls of a tool (`ProcessControls`): by its layout if it has one, and otherwise by
 * what it has for itself.
 */
export function processControls(tool: FieldToolDefinition): ProcessControls | undefined {
  if (tool.kind !== "siril") return processLayout(tool);
  return processLayout(tool) ?? (Object.hasOwn(PROCESS_CONTROLS, tool.command) ? PROCESS_CONTROLS[tool.command] : undefined);
}

/**
 * The arrangement of `fields` by `layout`; with `common`, the settings hidden in every Siril tool
 * (`COMMON_HIDDEN`) are hidden too. `controls` is what is said of single controls (the layout's own, unless a
 * tool without a layout has some).
 */
export function arrange(
  fields: Readonly<Record<string, FieldDefinition>>,
  layout: ProcessLayout | undefined,
  common = false,
  controls: ProcessControls | undefined = layout,
): Arrangement {
  const reasons = new Map<string, HiddenReason>(common ? Object.entries(COMMON_HIDDEN) : []);
  for (const [reason, ids] of Object.entries(layout?.hidden ?? {})) {
    // (the keys of `hidden` are reasons by its type)
    for (const id of ids) reasons.set(id, reason as HiddenReason);
  }
  const placed = new Set<string>();
  const inversion = Object.hasOwn(fields, INVERT_MASK) ? fields[INVERT_MASK] : undefined;
  if (inversion !== undefined) placed.add(INVERT_MASK);
  const mask = inversion && { mask: { id: INVERT_MASK, field: inversion, when: [{ port: MASK_PORT, connected: true }] } };
  const take = (ids: readonly string[]): ArrangedField[] => {
    const taken: ArrangedField[] = [];
    for (const id of ids) {
      const field = Object.hasOwn(fields, id) ? fields[id] : undefined;
      if (field === undefined || placed.has(id)) continue;
      placed.add(id);
      taken.push({ id, field: shownAs(controls, id, field), when: conditionsOf(layout, id, fields) });
    }
    return taken;
  };

  const hidden = take(Object.keys(fields).filter((id) => reasons.has(id))).map((entry) => ({
    ...entry,
    reason: reasons.get(entry.id) ?? "unused",
  }));
  const rest = (): string[] => Object.keys(fields).filter((id) => !placed.has(id));
  if (!layout) {
    const essentials = take(rest().slice(0, UNARRANGED_SHOWN));
    const more = take(rest());
    return { arranged: false, essentials, groups: more.length > 0 ? [{ title: "", fields: more }] : [], hidden, ...mask };
  }
  const essentials = take(layout.essential);
  const groups = Object.entries(layout.groups).map(([title, ids]) => ({ title, fields: take(ids) }));
  groups.push({ title: OTHER_SETTINGS, fields: take(rest()) });
  return { arranged: true, essentials, groups: groups.filter((group) => group.fields.length > 0), hidden, ...mask };
}

/** Where every setting of `tool` goes. */
export function arrangementOf(tool: FieldToolDefinition): Arrangement {
  return arrange(tool.fields, processLayout(tool), tool.kind === "siril", processControls(tool));
}

/**
 * Whether a condition is so of a step's settings and of its lines (`connected`: the input ports a line ends on
 * and the output ports a line leaves, as `connectedPorts` gives them). A setting the step holds no
 * value for counts at its default. Where it is not known what is connected (`connected` undefined: a tool
 * described for itself, not a step on a canvas), a condition on a port is taken to hold, so nothing is hidden
 * for a reason nobody can see.
 */
export function holds(
  condition: Condition,
  params: Readonly<Record<string, unknown>>,
  fields: Readonly<Record<string, FieldDefinition>>,
  connected?: ReadonlySet<string>,
): boolean {
  if (isPortCondition(condition)) return connected === undefined || connected.has(condition.port) === condition.connected;
  const field = Object.hasOwn(fields, condition.field) ? fields[condition.field] : undefined;
  if (field === undefined) return true;
  const value: unknown = Object.hasOwn(params, condition.field) ? params[condition.field] : field.default;
  const among = (values: readonly SettingValue[]): boolean => values.some((candidate) => candidate === value);
  return "is" in condition ? among(condition.is) : !among(condition.not);
}

/** An arrangement as a step with these settings, and lines to or from these of its ports, shows it. */
export function layOut(
  arrangement: Arrangement,
  params: Readonly<Record<string, unknown>>,
  fields: Readonly<Record<string, FieldDefinition>>,
  connected?: ReadonlySet<string>,
): StepLayout {
  const inapplicable: ArrangedField[] = [];
  const applicable = (entries: readonly ArrangedField[]): LaidOutField[] => {
    const shown: LaidOutField[] = [];
    for (const entry of entries) {
      if (entry.when.every((condition) => holds(condition, params, fields, connected))) shown.push({ id: entry.id, field: entry.field });
      else inapplicable.push(entry);
    }
    return shown;
  };
  const essentials = applicable(arrangement.essentials);
  const groups = arrangement.groups
    .map((group): LaidOutGroup => ({ title: group.title, fields: applicable(group.fields) }))
    .filter((group) => group.fields.length > 0);
  return {
    essentials,
    groups,
    visible: [...essentials, ...groups.flatMap((group) => group.fields)],
    inapplicable,
    hidden: arrangement.hidden.map(({ id, field, reason }) => ({ id, field, reason })),
    total: Object.keys(fields).length - (arrangement.mask ? 1 : 0),
  };
}

/**
 * The settings of a step of `tool` as it shows them, for the values it holds and, where that is known, the
 * input ports a line ends on and the output ports a line leaves (`connected`, as `connectedPorts` gives them):
 * the essential ones, the groups for the rest, and what is left
 * out and why. For a step body of its own that shows some settings itself and wants the rest laid out like any
 * step's: take what it needs from here (`groups`, or `everything`).
 */
export function layoutOf(
  tool: FieldToolDefinition,
  params: Readonly<Record<string, unknown>>,
  connected?: ReadonlySet<string>,
): StepLayout {
  return layOut(arrangementOf(tool), params, tool.fields, connected);
}

/**
 * Every setting but the essential ones, as groups: the layout's own, then the settings that do not apply now,
 * then the hidden ones, each of the two with a note that says what it is. This is the view that shows all.
 */
export function everything(layout: StepLayout): LaidOutGroup[] {
  const groups: LaidOutGroup[] = [...layout.groups];
  if (layout.inapplicable.length > 0) {
    groups.push({
      title: NOT_APPLICABLE,
      fields: layout.inapplicable.map(({ id, field }) => ({ id, field })),
      note: "These do nothing with the step's other settings as they are. They keep their values.",
    });
  }
  if (layout.hidden.length > 0) {
    groups.push({
      title: NOT_SHOWN,
      fields: layout.hidden.map(({ id, field }) => ({ id, field })),
      note: "Nothing to set in a step: the app sets these itself when it runs the step, or they are a matter of this machine's threads and memory. They keep their values like any setting.",
    });
  }
  return groups;
}

/** How many of these settings a step holds at another value than the default. */
export function changedCount(fields: readonly LaidOutField[], params: Readonly<Record<string, unknown>>): number {
  return fields.filter(({ id, field }) => Object.hasOwn(params, id) && canonicalJson(params[id]) !== canonicalJson(field.default)).length;
}

/**
 * A condition in words: `rejection is "SigmaClip" or "WinsorizedSigmaClip"`, `targetCorrection is not "None"`,
 * `in_masterDark is connected`, `a line leaves out_stars`.
 */
export function describeCondition(condition: Condition): string {
  if (isPortCondition(condition) && isOutputPort(condition.port))
    return `${condition.connected ? "a" : "no"} line leaves ${condition.port}`;
  if (isPortCondition(condition)) return `${condition.port} is ${condition.connected ? "" : "not "}connected`;
  const values = "is" in condition ? condition.is : condition.not;
  const list = values.map((value) => JSON.stringify(value)).join("is" in condition ? " or " : " nor ");
  return `${condition.field} is ${"is" in condition ? "" : "not "}${list}`;
}

/**
 * What is wrong with what is said of single controls, as data for a tool with these settings, one line each:
 * a slider for what is no number, or one its range does not allow, a name that is empty. Ids the tool does
 * not have are a problem only with `strict`, as for `layoutProblems`.
 */
export function controlProblems(controls: ProcessControls, fields: Readonly<Record<string, FieldDefinition>>, strict = false): string[] {
  const problems: string[] = [];
  const known = (id: string): boolean => Object.hasOwn(fields, id);
  const missing = (id: string, where: string): void => {
    if (strict && !known(id)) problems.push(`${where} names \`${id}\`, which the process does not have`);
  };
  for (const [id, slider] of Object.entries(controls.sliders ?? {})) {
    missing(id, "sliders");
    const field = known(id) ? fields[id] : undefined;
    if (field === undefined) continue;
    if (field.type !== "number") problems.push(`sliders names \`${id}\`, which is not a number`);
    else problems.push(...isFieldDefinition.getErrors({ ...field, slider }, `sliders.${id}`));
  }
  for (const [id, name] of Object.entries(controls.names ?? {})) {
    missing(id, "names");
    if (name.trim() === "") problems.push(`names gives \`${id}\` an empty name`);
  }
  return problems;
}

/**
 * What is wrong with a layout as data for a tool with these settings, one line each: a setting named twice
 * where once is meant, a condition on something that is no choice, switch or number, a value no such setting
 * can hold, a label for a value the enumeration does not have. Ids the tool does not have are not a problem
 * unless `strict` says so: the tools are compiled in, so the tests ask for it (shared/test/layout-conditions.test.ts).
 * With `ports` (the ids of the tool's ports, inputs and outputs), a condition on a port it does not have is one.
 */
export function layoutProblems(
  layout: ProcessLayout,
  fields: Readonly<Record<string, FieldDefinition>>,
  strict = false,
  ports?: readonly string[],
): string[] {
  const problems: string[] = [];
  const known = (id: string): boolean => Object.hasOwn(fields, id);
  const missing = (id: string, where: string): void => {
    if (strict && !known(id)) problems.push(`${where} names \`${id}\`, which the process does not have`);
  };
  const repeated = (ids: readonly string[], where: string): void => {
    for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index)))
      problems.push(`${where} lists \`${id}\` more than once`);
  };
  repeated(layout.essential, "essential");
  layout.essential.forEach((id) => missing(id, "essential"));
  const grouped = Object.entries(layout.groups).flatMap(([title, ids]) => {
    ids.forEach((id) => missing(id, `the group "${title}"`));
    return ids;
  });
  repeated(grouped, "the groups");
  const hidden = Object.entries(layout.hidden ?? {}).flatMap(([reason, ids]) => {
    ids.forEach((id) => missing(id, `hidden.${reason}`));
    return ids;
  });
  repeated(hidden, "hidden");
  for (const id of layout.essential) if (hidden.includes(id)) problems.push(`\`${id}\` is both essential and hidden`);

  for (const [id, when] of Object.entries(layout.when ?? {})) {
    missing(id, "when");
    for (const condition of listed(when)) {
      if (isPortCondition(condition)) {
        if (ports !== undefined && !ports.includes(condition.port))
          problems.push(`the condition of \`${id}\` names the port \`${condition.port}\`, which the tool does not have`);
        continue;
      }
      const field = known(condition.field) ? fields[condition.field] : undefined;
      if (field === undefined) {
        missing(condition.field, `the condition of \`${id}\``);
        continue;
      }
      if (condition.field === id) problems.push(`\`${id}\` is conditional on itself`);
      const values = "is" in condition ? condition.is : condition.not;
      for (const value of values) {
        const fits =
          field.type === "boolean"
            ? typeof value === "boolean"
            : field.type === "number"
              ? typeof value === "number"
              : field.type === "enum"
                ? field.options.some((option) => option.value === value)
                : field.type === "string" && typeof value === "string";
        // (a value the enumeration does not list is a mistake only with `strict`)
        if (!fits && (strict || field.type !== "enum"))
          problems.push(`the condition of \`${id}\`: \`${condition.field}\` cannot be ${JSON.stringify(value)}`);
      }
    }
  }
  problems.push(...controlProblems(layout, fields, strict));
  for (const [id, labels] of Object.entries(layout.labels ?? {})) {
    missing(id, "labels");
    const field = known(id) ? fields[id] : undefined;
    if (field === undefined) continue;
    if (field.type !== "enum") {
      problems.push(`labels names \`${id}\`, which is not an enumeration`);
      continue;
    }
    for (const value of Object.keys(labels)) {
      if (strict && !field.options.some((option) => option.value === value))
        problems.push(`labels.${id} names ${JSON.stringify(value)}, which is no value of it`);
    }
  }
  return problems;
}
