// A workflow, and the tools, as text for an assistant to read: everything it needs to say what to change
// (ids, ports, where the steps sit, the settings that are not at their default), and little else.
import type { UserFilter } from "@fasterism/shared/filters";
import { canonicalJson } from "@fasterism/shared/delta";
import type { Generation, GenerationStep, StepRecord } from "@fasterism/shared/generation";
import { linearities, linearityIssues, linearityWarnings, settingNotes } from "@fasterism/shared/execution/linearity";
import { starWarnings } from "@fasterism/shared/execution/stars";
import { compressedWarnings } from "@fasterism/shared/execution/compressed";
import { flatten } from "@fasterism/shared/execution/plan";
import type { AttemptWarning } from "@fasterism/shared/execution/warnings";
import { COMPOSITE } from "@fasterism/shared/tool/custom";
import type { FieldDefinition } from "@fasterism/shared/tool/field";
import { defaultParams, type ToolDefinition } from "@fasterism/shared/tool/definition";
import { arrangementOf, describeCondition, HIDDEN_REASONS, type ArrangedField } from "@fasterism/shared/tool/layout";
import { allTools, findTool } from "@fasterism/shared/tool/registry";
import { extraOutputs } from "@fasterism/shared/tool/outputs";
import { interior } from "@fasterism/shared/workflow/edit";
import { nameOf, type ReadonlyStepNode } from "@fasterism/shared/workflow/graph";
import type { FrameId } from "@fasterism/shared/workflow/ids";
import { frameBoxes, framedSteps, frameMembers, placed } from "@fasterism/shared/workflow/layout";
import { effectivePorts, flatKindIssues, graphKinds } from "@fasterism/shared/workflow/kinds";
import { portsOf } from "@fasterism/shared/workflow/ports";
import { promotedSettings } from "@fasterism/shared/workflow/promoted";
import { standardWorkflows, unavailableStandardWorkflows } from "@fasterism/shared/workflow/standard";
import { expectedSpan } from "@fasterism/shared/workflow/span";
import { emptyWorkflow, type ReadonlyWorkflow } from "@fasterism/shared/workflow/workflow";
import { SAVED_COMPOSITE_PREFIX } from "./operations.ts";

/** How much of one value is shown in an outline. (`show --json` has all of it.) */
const VALUE_LENGTH = 100;

function shown(value: unknown): string {
  const text = JSON.stringify(value) ?? "undefined";
  return text.length > VALUE_LENGTH ? `${text.slice(0, VALUE_LENGTH)}… (${text.length} characters)` : text;
}

/** The settings of a step that are not at their tool's default: what was chosen. */
function chosen(step: ReadonlyStepNode, filters: readonly UserFilter[]): [string, string][] {
  if (step.tool === COMPOSITE.id) {
    return promotedSettings(step.params, filters).map((setting) => {
      if (!setting.filter || setting.field.type !== "enum") {
        const { field } = setting;
        const range = step.params.promoted[setting.index]?.range && field.type === "number" ? field.slider : undefined;
        return [field.label, range ? `${shown(setting.value)} (a slider from ${range.min} to ${range.max})` : shown(setting.value)];
      }
      // a filter choice: which of the user's filters the steps inside are set for, and which it can be set to
      const offered = setting.field.options.map((option) => JSON.stringify(option.value)).join(", ") || "none";
      const held = setting.value === undefined ? "set for none of the filters in the app's settings" : shown(setting.value);
      return [setting.field.label, `${held} (a filter choice; the filters it can be set to: ${offered})`];
    });
  }
  const tool = findTool(step.tool);
  if (!tool || tool.kind === "composite") return [];
  const defaults: Readonly<Record<string, unknown>> = defaultParams(tool);
  const params: Readonly<Record<string, unknown>> = step.params;
  return Object.entries(params)
    .filter(([field, value]) => canonicalJson(value) !== canonicalJson(defaults[field]))
    .map(([field, value]) => [field, shown(value)]);
}

/**
 * The kind of a port as an outline says it: `file`, `fileset`, or for a mappable input (one that takes a set
 * too, the step then being run on each of its files) `file|fileset mappable`.
 */
function kindOf(port: { readonly kind: string; readonly mappable?: boolean | undefined }): string {
  return port.mappable === true ? "file|fileset mappable" : port.kind;
}

/**
 * A workflow (or the inside of a composite) as an outline: its steps in reading order, each with its id, its
 * cell (and the rows it spans from there, if more than one) and the frame it is in, its tool, the settings that are not at their default, its ports and what they are connected to. A port
 * is of the kind of what it carries as the workflow is (workflow/kinds.ts), and a step run over a set says so.
 */
export function outline(workflow: ReadonlyWorkflow, filters: readonly UserFilter[] = []): string {
  const { graph, layout } = workflow;
  const kinds = graphKinds(graph);
  const lines: string[] = [`${layout.columns.length} columns x ${layout.rows.length} rows, ${Object.keys(graph.nodes).length} steps`];
  // The frames: rectangles of cells with a title, which say what the steps in them are there for. A step is
  // in a frame by being in its cells, and its own line says so too.
  const boxes = frameBoxes(layout);
  const members = frameMembers(layout);
  const framed = framedSteps(layout);
  const titled = (frame: FrameId): string => `${frame} ${JSON.stringify(layout.frames?.[frame]?.title ?? "")}`;
  if (boxes.size > 0) lines.push("", "frames (a step is in the frame whose cells it is in):");
  for (const [frame, box] of boxes) {
    const inside = members.get(frame) ?? [];
    lines.push(
      `  ${titled(frame)} (${layout.frames?.[frame]?.colour ?? ""}): columns ${box.left}-${box.right}, rows ${box.top}-${box.bottom}: ${inside.length > 0 ? inside.join(", ") : "nothing in it"}`,
    );
  }
  for (const { id, column, row, span } of placed(layout)) {
    const step = graph.nodes[id];
    if (!step) continue;
    const composite = step.tool === COMPOSITE.id ? ` (${Object.keys(step.params.graph.nodes).length} steps inside)` : "";
    // (a step that spans several rows is in all of them: no other step can be added in the cells it covers)
    // (and where it is not tall enough for all of it to be seen, how tall it would have to be)
    const needed = expectedSpan(step, { graph, id });
    const short = span < needed ? ` (all of it shows in ${needed} rows)` : "";
    const rows = (span > 1 ? `, rows ${row}-${row + span - 1}` : `, row ${row}`) + short;
    const frame = framed.get(id);
    const inFrame = frame === undefined ? "" : `, in ${titled(frame)}`;
    lines.push("", `${id} at column ${column}${rows}${inFrame}: ${nameOf(step)} [${step.tool}]${composite}`);
    const settings = chosen(step, filters);
    if (settings.length > 0) {
      lines.push(`  ${step.tool === COMPOSITE.id ? "shown settings" : "settings not at default"}:`);
      for (const [field, value] of settings) lines.push(`    ${JSON.stringify(field)}: ${value}`);
    }
    const own = portsOf(step, { graph, id });
    const ports = effectivePorts(own, id, kinds);
    const mapped = kinds.mapped(id);
    if (mapped !== undefined) lines.push(`  run over the set on ${mapped}: once for each file of it, and every output gives a set`);
    for (const [index, input] of ports.inputs.entries()) {
      const from = Object.values(graph.edges)
        .filter((line) => line.to.node === id && line.to.port === input.id)
        .map((line) => `${line.from.node}.${line.from.port}`);
      const state = from.length > 0 ? `<- ${from.join(", ")}` : input.optional ? "(not connected; optional)" : "(NOT CONNECTED)";
      const kind =
        own.inputs[index]?.kind === input.kind ? kindOf(input) : `${input.kind} (mappable: takes a file or a set, on any number of lines)`;
      lines.push(`  ${input.id} "${input.label}" ${kind} ${state}`);
    }
    for (const output of ports.outputs) {
      const to = Object.values(graph.edges)
        .filter((line) => line.from.node === id && line.from.port === output.id)
        .map((line) => `${line.to.node}.${line.to.port}`);
      lines.push(`  ${output.id} "${output.label}" ${output.kind}${to.length > 0 ? ` -> ${to.join(", ")}` : ""}`);
    }
  }
  return lines.join("\n");
}

/** One thing the workflow says of the kind of image a step is brought (execution/linearity.ts), as a line of text. */
export interface KindLine {
  /** What it is about, to tell it from the others: the step, and its input or setting. */
  readonly key: string;
  readonly text: string;
}

/**
 * What the workflow says of the kinds of image on its lines, over the whole document (composites taken apart,
 * a step inside one named by its path, node_4/node_2): the inputs brought the kind their tool is not made for,
 * which cannot be generated; the ones brought the kind it is not meant for by convention, a warning that is in
 * the way of nothing; and the settings that say the other kind arrives, with the value they are to have.
 */
export function kindLines(workflow: ReadonlyWorkflow): KindLine[] {
  const steps = flatten(workflow);
  const kinds = linearities(steps);
  return [
    ...flatKindIssues(steps).map((issue) => ({
      key: `refused ${issue.step} ${issue.port}`,
      text: `REFUSED ${issue.step}.${issue.port}: ${issue.message} (the step cannot be generated like this)`,
    })),
    ...linearityIssues(steps, kinds).map((issue) => ({
      key: `refused ${issue.step} ${issue.port}`,
      text: `REFUSED ${issue.step}.${issue.port}: ${issue.message} (the step cannot be generated like this)`,
    })),
    ...[...linearityWarnings(steps, kinds), ...starWarnings(steps), ...compressedWarnings(steps)].map((issue) => ({
      key: `warning ${issue.step} ${issue.port}`,
      text: `WARNING ${issue.step}.${issue.port}: ${issue.message} (allowed; it is not what the tool is meant for)`,
    })),
    ...settingNotes(steps, kinds).map((note) => ({
      key: `setting ${note.step} ${note.field}`,
      text: `SETTING ${note.step} ${JSON.stringify(note.field)}: ${note.message} (set it to ${JSON.stringify(note.value)})`,
    })),
  ];
}

/** The same as a block of an outline, or nothing if there is nothing to say. */
export function kindReport(lines: readonly KindLine[], heading = "Linear and stretched images:"): string[] {
  return lines.length > 0 ? [heading, ...lines.map((line) => `  ${line.text}`)] : [];
}

function fieldType(field: FieldDefinition): string {
  switch (field.type) {
    case "number": {
      const range = field.min !== undefined || field.max !== undefined ? ` ${field.min ?? ""}..${field.max ?? ""}` : "";
      return `${field.integer ? "integer" : "number"}${range}`;
    }
    case "enum":
      return `one of ${field.options.map((option) => JSON.stringify(option.value)).join(" | ")}`;
    case "table":
      return `table, rows of { ${Object.entries(field.columns)
        .map(([id, column]) => `${id}: ${column.type}`)
        .join(", ")} }`;
    case "numbers":
      return "list of numbers";
    default:
      return field.type;
  }
}

const portList = (
  ports: readonly { id: string; label: string; kind: string; optional?: boolean | undefined; mappable?: boolean | undefined }[],
): string =>
  ports.map((port) => `${port.id} "${port.label}" ${kindOf(port)}${port.optional ? " (optional)" : ""}`).join("\n  ") || "(none)";

/**
 * One tool: its ports, and every setting with its type, range or options, and default. `filter` keeps the
 * settings that mention it. The settings of a tool with a layout (shared/src/tool/layouts.ts) come as the step
 * shows them: the ones that decide the result first, the rest under the layout's headings, each with what it
 * depends on, and last the ones the step does not show, with the reason.
 */
export function describeTool(tool: ToolDefinition, filter = ""): string {
  const lines = [`${tool.id}: ${tool.name} (${tool.kind}; ${tool.categories.join(", ") || "no category"})`];
  if (tool.kind === "composite") {
    return [
      ...lines,
      "A step that holds a sub-workflow. Its ports are the Input and Output steps inside it; its settings are the ones promoted inside.",
    ].join("\n");
  }
  lines.push(`inputs:\n  ${portList(tool.inputs)}`, `outputs:\n  ${portList(tool.outputs)}`);
  // how tall a step of it is on the canvas (shared/src/workflow/span.ts): what "add" gives it, and "resize" changes
  const rows = expectedSpan({ tool: tool.id, params: defaultParams(tool) } as ReadonlyStepNode);
  lines.push(
    `on the canvas: ${rows} rows tall shows all of a new step (what "add" gives it; { "op": "resize", "step": …, "rows": n } changes it)`,
  );
  const mappable = tool.inputs.find((port) => port.mappable === true);
  if (mappable)
    lines.push(
      `${mappable.id} is mappable: a line carrying one file runs the step once; a line carrying a set runs it on each file of the set, ` +
        "with the same settings and the same of every other input, and then every output gives a set (one file for each). " +
        "It takes any number of lines, of files and of sets: more than one line is a set too, of all that arrives. " +
        "A set of one is still a set. The other inputs take one file each, shared by every file of the set.",
    );
  // what else the tool makes (shared/src/tool/outputs.ts), and when
  const extras = extraOutputs(tool.id);
  if (extras.length > 0)
    lines.push(
      `extra outputs (${extras
        .map((extra) => `${extra.port} ${extra.made === "always" ? "made on every run" : "made only while a line leaves it"}`)
        .join("; ")})`,
    );
  const wanted = filter.toLowerCase();
  // by the name its definition has: its control may be called something shorter (layout.ts, `names`)
  const definitions: Readonly<Record<string, FieldDefinition>> = tool.fields;
  const nameOf = (entry: { id: string; field: FieldDefinition }): string =>
    (Object.hasOwn(definitions, entry.id) ? definitions[entry.id]?.label : undefined) ?? entry.field.label;
  const matches = (entry: { id: string; field: FieldDefinition }): boolean => `${entry.id} ${nameOf(entry)}`.toLowerCase().includes(wanted);
  const arrangement = arrangementOf(tool);
  const reasons = new Map(arrangement.hidden.map((entry) => [entry.id, HIDDEN_REASONS[entry.reason]]));
  const setting = (entry: { id: string; field: FieldDefinition }, more = ""): string =>
    `${entry.id} "${nameOf(entry)}": ${fieldType(entry.field)}; default ${shown(entry.field.default)}${more}`;
  const count = Object.entries(tool.fields).filter(([id, field]) => matches({ id, field })).length;
  const heading = `settings (${count}${wanted ? ` of ${Object.keys(tool.fields).length}, matching "${filter}"` : ""}`;
  // "Invert mask" (tool/mask.ts), shown by the step beside its mask
  const mask = arrangement.mask;
  const beside = mask && `; shown beside the mask, while ${mask.when.map(describeCondition).join(" and ")}`;
  if (!arrangement.arranged) {
    // in the tool's own order; a step shows the first few, and all on request
    lines.push(`${heading}):`);
    for (const [id, field] of Object.entries(tool.fields)) {
      if (id === mask?.id) continue;
      const reason = reasons.get(id);
      if (matches({ id, field }))
        lines.push(`  ${setting({ id, field }, reason === undefined ? "" : `; not shown on the step (${reason})`)}`);
    }
    if (mask && matches(mask)) lines.push(`  ${setting(mask, beside)}`);
    return lines.join("\n");
  }
  lines.push(`${heading}; as the step shows them: a setting with "while" is shown only then, and keeps its value otherwise):`);
  const part = (title: string, entries: readonly ArrangedField[], more: (entry: ArrangedField) => string = () => ""): void => {
    const wantedEntries = entries.filter(matches);
    if (wantedEntries.length === 0) return;
    lines.push(`  ${title}:`);
    for (const entry of wantedEntries) {
      const when = entry.when.length > 0 ? `; while ${entry.when.map(describeCondition).join(" and ")}` : "";
      lines.push(`    ${setting(entry, `${when}${more(entry)}`)}`);
    }
  };
  part("shown first", arrangement.essentials);
  if (mask && matches(mask)) lines.push(`  with the mask:`, `    ${setting(mask, beside)}`);
  for (const group of arrangement.groups) part(group.title, group.fields);
  part(
    "not shown on the step (they keep their values and are sent to the process)",
    arrangement.hidden,
    (entry) => `; ${reasons.get(entry.id) ?? ""}`,
  );
  return lines.join("\n");
}

/** One of the user's saved composites: its path in their library, and the step that using it puts into a workflow. */
export interface SavedCompositeStep {
  readonly name: string;
  readonly path: string;
  readonly step: ReadonlyStepNode;
  /** When to use it, as its file says (the user's own words, or its author's); undefined if it says nothing. */
  readonly guidance?: string | undefined;
}

/** What a saved composite says of when to use it, set in under what it is said of: every line of it, as it was written. */
function guidanceLines(guidance: string | undefined, indent: string): string[] {
  const said = guidance?.trim() ?? "";
  return said === "" ? [] : [`${indent}when to use it:`, ...said.split("\n").map((line) => `${indent}  ${line}`)];
}

/** The ports of a ready-made composite and the settings it shows, in a line: what tells whether it fits. */
function compositeSummary(step: ReadonlyStepNode): string {
  const ports = portsOf(step);
  const side = (list: readonly { label: string; kind: string; mappable?: boolean | undefined }[]): string =>
    list.map((port) => `${port.label} (${kindOf(port)})`).join(", ") || "nothing";
  const settings = step.tool === COMPOSITE.id ? promotedSettings(step.params).map((setting) => setting.field.label) : [];
  return `in: ${side(ports.inputs)}; out: ${side(ports.outputs)}${settings.length > 0 ? `; settings: ${settings.join(", ")}` : ""}`;
}

/**
 * A ready-made composite (a standard workflow, or one the user saved) in full: what `add` is given to put it
 * in, its ports and shown settings as they will be on the step, and the outline of what is inside.
 */
export function describeComposite(
  id: string,
  name: string,
  description: string | undefined,
  step: ReadonlyStepNode,
  filters: readonly UserFilter[] = [],
  guidance?: string,
): string {
  // (the composite as the one step of a workflow, so that its ports are outlined like those of any step)
  const holder: ReadonlyWorkflow = {
    ...emptyWorkflow(),
    graph: { nodes: { node_1: step }, edges: {} },
    layout: { columns: ["col_1"], rows: ["row_1"], cells: { col_1: { row_1: "node_1" } } },
  };
  const inside = interior(holder, "node_1");
  const own = outline(holder, filters).split("\n").slice(3);
  return [
    `${id}: ${name} (a ready-made composite; { "op": "add", "tool": ${JSON.stringify(id)} } puts a copy into a workflow)`,
    ...(description ? [description] : []),
    ...guidanceLines(guidance, ""),
    `As a step it is ${expectedSpan(step)} rows tall on the canvas, with all of it shown, and has:`,
    ...own,
    "",
    "Inside (its own ids; once added, show --in <the step> gives the same):",
    inside ? outline(inside, filters) : "(nothing)",
  ].join("\n");
}

/** Every tool there is, every standard workflow and every composite the user saved, one line each; with `query`, those that mention it. */
export function toolList(query = "", composites: readonly SavedCompositeStep[] = []): string {
  const wanted = query.toLowerCase();
  const matches = (text: string): boolean => text.toLowerCase().includes(wanted);
  const ports = (list: readonly { kind: string; mappable?: boolean | undefined }[]): string =>
    list.map((port) => (port.mappable === true ? "file|fileset" : port.kind)).join("+") || "nothing";
  const tools = allTools()
    .filter((tool) => matches(`${tool.id} ${tool.name} ${tool.categories.join(" ")}`))
    .map((tool) =>
      tool.kind === "composite"
        ? `${tool.id}: ${tool.name} (an empty composite)`
        : `${tool.id}: ${tool.name} [${tool.categories.join(", ")}] ${ports(tool.inputs)} -> ${ports(tool.outputs)}`,
    );
  const saved = composites
    .map((composite) => ({ ...composite, summary: compositeSummary(composite.step) }))
    .filter((composite) => matches(`${composite.path} ${composite.summary} ${composite.guidance ?? ""}`))
    .flatMap((composite) => [
      `${SAVED_COMPOSITE_PREFIX}${composite.path}: ${composite.name}. ${composite.summary}`,
      ...guidanceLines(composite.guidance, "  "),
    ]);
  const standard = standardWorkflows()
    .filter((workflow) => matches(`${workflow.id} ${workflow.name} ${workflow.description}`))
    .map((workflow) => `${workflow.id}: ${workflow.name}. ${workflow.description} (${compositeSummary(workflow.step)})`);
  const missing = unavailableStandardWorkflows()
    .filter((workflow) => matches(`${workflow.id} ${workflow.name}`))
    .map((workflow) => `${workflow.id}: ${workflow.name} (NOT AVAILABLE: ${workflow.errors[0] ?? "it cannot be built here"})`);
  return [
    `the user's saved composites, added like a tool (${saved.length}):`,
    ...saved.map((line) => `  ${line}`),
    `standard workflows, added like a tool (${standard.length}):`,
    ...[...standard, ...missing].map((line) => `  ${line}`),
    `tools (${tools.length}):`,
    ...tools.map((line) => `  ${line}`),
  ].join("\n");
}

const seconds = (from: number | null, to: number | null, now: number): string =>
  from === null ? "" : ` (${(((to ?? now) - from) / 1000).toFixed(1)} s)`;

/**
 * What a step gave: how many files on each output, and the ids of the pictures and of the files themselves; and
 * what its run measured, as JSON (shared/src/execution/results.ts), for the tools that report any. That
 * last line is long (every frame of a registration or a selection): `brief` leaves it out.
 */
function gave(step: Pick<GenerationStep, "counts" | "images" | "outputs" | "results">, brief = false): string[] {
  const lines: string[] = [];
  const counts = Object.entries(step.counts ?? {});
  if (counts.length > 0) lines.push(`gave: ${counts.map(([port, count]) => `${port} ${count} file${count === 1 ? "" : "s"}`).join(", ")}`);
  for (const [port, picture] of Object.entries(step.images ?? {})) lines.push(`picture of ${port}: ${picture}`);
  if (step.outputs !== undefined) lines.push(`outputs id: ${step.outputs}`);
  if (step.results !== undefined && !brief) lines.push(`measured: ${JSON.stringify(step.results)}`);
  return lines;
}

/**
 * A generation as text: how it ended (or how far it is), and each of its steps in the order they are done,
 * with its status, its status line or error, what it gave, and the ids to ask for more with (`picture`, `log`,
 * `output`). `brief` is for a long chain of which only what was done matters: a step that was not run (cached,
 * skipped, never started) is its one line, and no step says what it measured.
 */
export function generationReport(generation: Generation, now: number, brief = false, warnings: readonly AttemptWarning[] = []): string {
  const lines = [
    `generation ${generation.id}: "${generation.label}" of "${generation.workflow}" is ${generation.status}${seconds(generation.startedAt, generation.finishedAt, now)}`,
  ];
  if (generation.error !== null) lines.push(`  error: ${generation.error}`);
  for (const step of generation.steps) {
    lines.push(
      `  ${step.id} ${step.label} [${step.tool}]: ${step.status}${seconds(step.startedAt, step.finishedAt, now)}${step.message ? `: ${step.message}` : ""}`,
    );
    for (const warning of warnings) if (warning.step === step.id) lines.push(`      WARNING: ${warning.message}`);
    if (brief && step.status !== "completed" && step.status !== "error" && step.status !== "working") continue;
    for (const line of gave(step, brief)) lines.push(`      ${line}`);
    if (step.log !== undefined) lines.push(`      log: ${step.log}`);
  }
  return lines.join("\n");
}

/**
 * How the last attempt at each step of a workflow ended, for the steps as they are now: `records` by step id,
 * with the id of its log (for `log <id>`) and the warnings that the attempts read together give
 * (execution/warnings.ts). `brief` leaves out what the runs measured.
 */
export function statusReport(
  steps: readonly { readonly id: string; readonly label: string }[],
  records: ReadonlyMap<string, StepRecord>,
  brief = false,
  warnings: readonly AttemptWarning[] = [],
): string {
  return steps
    .flatMap((step) => {
      const record = records.get(step.id);
      if (!record) return [`${step.id} ${step.label}: not generated as it is now`];
      const when = new Date(record.at).toISOString().slice(0, 16).replace("T", " ");
      return [
        `${step.id} ${step.label}: ${record.status} (${when} UTC)${record.message ? `: ${record.message}` : ""}`,
        ...warnings.filter((warning) => warning.step === step.id).map((warning) => `    WARNING: ${warning.message}`),
        ...gave(record, brief).map((line) => `    ${line}`),
        ...(record.log === undefined ? [] : [`    log: ${record.log}`]),
      ];
    })
    .join("\n");
}
