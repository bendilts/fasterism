// Changes to a workflow as an assistant asks for them: a list of small operations in JSON ("add this step",
// "connect these ports"), each done with the editor's own edits (shared/src/workflow/edit.ts). So whatever an
// assistant does is something the editor could have done: ids are given out, cells are kept one step each,
// a line that cannot be drawn is refused with the reason, and settings are checked against their tool.
//
// A step is named by its id (`node_3`), or by a name of the assistant's own that an earlier `add` of the same
// list gave it (`"ref": "lights"`, then `$lights`; `group` gives one to the composite it makes too). A port is a step and a port id joined by a dot:
// `node_3.out_image`, `$lights.out_files`. Every operation may say `in`: the composite steps it happens inside
// of, outermost first.
import { isFilterPart, type UserFilter } from "@fasterism/shared/filters";
import {
  isArray,
  isEqual,
  isInteger,
  isNumber,
  isObject,
  isOption,
  isRecord,
  isSome,
  isString,
  isUnknown,
  type ValidatedType,
  type Validator,
} from "@fasterism/shared/validator";
import { withFollowingSettings } from "@fasterism/shared/execution/following";
import { linearityIssues } from "@fasterism/shared/execution/linearity";
import { flatten } from "@fasterism/shared/execution/plan";
import { COMPOSITE } from "@fasterism/shared/tool/custom";
import { findTool } from "@fasterism/shared/tool/registry";
import {
  addFrame,
  addStep,
  connect,
  EditError,
  frameAround,
  groupSteps,
  insertStepInNewRow,
  insideComposite,
  interior,
  moveFrame,
  moveSteps,
  removeFrame,
  resizeFrame,
  setFrame,
  promoteSetting,
  setPromotedRange,
  removeItems,
  renameStep,
  setParams,
  setPromoted,
  ungroupStep,
  type WorkflowEdit,
  resizeStep,
} from "@fasterism/shared/workflow/edit";
import { newStep, type ReadonlyStepNode } from "@fasterism/shared/workflow/graph";
import type { NewStep } from "@fasterism/shared/workflow/edit";
import { newStepUnder, type Settings } from "@fasterism/shared/settings";
import {
  isEdgeId,
  isFrameId,
  isInputPortId,
  isNodeId,
  isOutputPortId,
  type EdgeId,
  type FrameId,
  type NodeId,
} from "@fasterism/shared/workflow/ids";
import { frameBoxes, isFrameColour, type FrameBox } from "@fasterism/shared/workflow/layout";
import { promotedSettings } from "@fasterism/shared/workflow/promoted";
import { standardWorkflows } from "@fasterism/shared/workflow/standard";
import { tidyLayout } from "@fasterism/shared/workflow/tidy";
import { isWorkflow, type ReadonlyWorkflow } from "@fasterism/shared/workflow/workflow";
import { flatKindIssues, type KindIssue } from "@fasterism/shared/workflow/kinds";

const isAt = isObject({ column: isInteger, row: isInteger });
/** A rectangle of cells: its first cell, counted from 0, and how many columns and rows it is. */
const isArea = isObject({ column: isInteger, row: isInteger, columns: isInteger, rows: isInteger });
const issueKey = (issue: KindIssue): string => `${issue.step} ${issue.port}`;
/** What the editor refuses a line for: a set into an input that takes one file (workflow/kinds.ts), or the kind of image a tool is not made for. */
const refusals = (workflow: ReadonlyWorkflow): KindIssue[] => {
  const steps = flatten(workflow);
  return [...flatKindIssues(steps), ...linearityIssues(steps)];
};
const inside = { in: isOption(isArray(isString)) };

const OPERATIONS = {
  /**
   * A new step: of a tool (`tool_siril_…`, `tool_app_…`), or a copy of a standard workflow (`standard_…`) or of
   * one of the user's saved composites (`composite:<its path>`). `at` is
   * an empty cell, counted from 0; without it the step goes into a new row at the bottom (`tidy` then finds
   * it a place). `params` are the settings that are not to be at their default. `rows` is how many rows of
   * the canvas the step is to be tall; without it, as many as show all of it (what `tool <id>` says).
   * `frame` puts it in that frame without saying where: in a new row of the frame, under its last (`tidy` then
   * finds it its place in the frame). A step added `at` a cell of a frame is in that frame anyway.
   */
  add: isObject({
    op: isEqual("add"),
    tool: isString,
    ref: isOption(isString),
    label: isOption(isString),
    params: isOption(isRecord(isUnknown)),
    at: isOption(isAt),
    rows: isOption(isInteger),
    frame: isOption(isString),
    ...inside,
  }),
  /** A line from an output port to an input port. */
  connect: isObject({ op: isEqual("connect"), from: isString, to: isString, ...inside }),
  /** Takes lines away: the one named, or those into an input port (`to`), from an output port (`from`), or between the two. */
  disconnect: isObject({
    op: isEqual("disconnect"),
    edge: isOption(isString),
    from: isOption(isString),
    to: isOption(isString),
    ...inside,
  }),
  /** Changes settings of a step: the ones named, by field id. Of a composite step: its promoted settings, by the name they show. */
  set: isObject({ op: isEqual("set"), step: isString, params: isRecord(isUnknown), ...inside }),
  /** Gives a step a name of its own; an empty one takes it away. */
  rename: isObject({ op: isEqual("rename"), step: isString, label: isString, ...inside }),
  /** Removes steps, with their lines. */
  remove: isObject({ op: isEqual("remove"), steps: isArray(isString), ...inside }),
  /**
   * Makes a step so many rows of the canvas tall, from its own cell down (what does not fit in them is not seen
   * on the step until it is asked for; `show` says how many rows show all of it). Where it grows onto another
   * step, rows are put in there and what is from there on moves down.
   */
  resize: isObject({ op: isEqual("resize"), step: isString, rows: isInteger, ...inside }),
  /**
   * Moves a step to a cell; what is in the way there moves right. The step is in the frame that cell is in, or
   * in none (but the only step of a frame takes its frame with it). With `frame` in the place of `step`: moves that frame, with every step in it, so that its first
   * cell is the one `at`.
   */
  move: isObject({ op: isEqual("move"), step: isOption(isString), frame: isOption(isString), at: isAt, ...inside }),
  /**
   * Puts a frame on the canvas: a rectangle of cells with a title and a colour, which says what the steps in it
   * are there for. It is around the `steps` named (the smallest rectangle that holds them, and whatever else
   * is in it), or `at` a rectangle of cells. Every step in those cells is in the frame; no step moves. Frames
   * share no cell. `colour` is one of red, orange, yellow, green, teal, blue, purple, grey (without it: one
   * the other frames do not have); `ref` names the frame for later operations.
   */
  frame: isObject({
    op: isEqual("frame"),
    steps: isOption(isArray(isString)),
    at: isOption(isArea),
    title: isOption(isString),
    colour: isOption(isFrameColour),
    ref: isOption(isString),
    ...inside,
  }),
  /** Changes a frame: its `title`, its `colour`, or the cells it is around (`steps` or `at`, as for `frame`). */
  reframe: isObject({
    op: isEqual("reframe"),
    frame: isString,
    steps: isOption(isArray(isString)),
    at: isOption(isArea),
    title: isOption(isString),
    colour: isOption(isFrameColour),
    ...inside,
  }),
  /** Removes a frame. The steps in it stay where they are. */
  unframe: isObject({ op: isEqual("unframe"), frame: isString, ...inside }),
  /**
   * Makes one composite step of several steps: they and the lines between them move inside it, and what joined
   * them to the rest becomes its ports. `label` is the composite's name; `ref` names it for later operations.
   */
  group: isObject({ op: isEqual("group"), steps: isArray(isString), ref: isOption(isString), label: isOption(isString), ...inside }),
  /** Takes a composite step apart: the steps inside it take its place, joined to what its ports were joined to. */
  ungroup: isObject({ op: isEqual("ungroup"), step: isString, ...inside }),
  /**
   * Shows a setting of a step inside a composite on the composite itself: `setting` is the step inside and its
   * field (`node_2.glob`), `name` what it is called outside (without one: as it is called in its step).
   * Settings given the same name become one, where one control can stand for them all. With `of`, the setting
   * is one that a filter choice sets: it takes that part of the filter chosen there (or, being the filter choice
   * of a composite inside, the filter whole: "filter"), and the settings of one name are one filter choice.
   * Without `of`, a setting known to depend on the filter (the filter of Select by header) takes its part by itself, under the name
   * "Filter" if none is given; "none" says that it is to be a setting like any other.
   *
   * `parameter` names one parameter of a Pixel math step (`setting` is then that step's `parameters`): the
   * composite shows and sets that number, the rest of the line staying as it is. `min` and `max` (both) are the
   * ends of the slider a number is shown as on the composite; they can be given for a setting already shown.
   */
  promote: isObject({
    op: isEqual("promote"),
    step: isString,
    setting: isString,
    name: isOption(isString),
    of: isOption(isSome(isFilterPart, isEqual("filter"), isEqual("none"))),
    parameter: isOption(isString),
    min: isOption(isNumber),
    max: isOption(isNumber),
    ...inside,
  }),
  /** Stops showing a setting of a step inside a composite on the composite. Its value stays. */
  unpromote: isObject({ op: isEqual("unpromote"), step: isString, setting: isString, parameter: isOption(isString), ...inside }),
  /** Lays the workflow (or the inside of the composite `in`) out anew, as "Clean up" in the editor does. */
  tidy: isObject({ op: isEqual("tidy"), ...inside }),
} as const;

type OperationName = keyof typeof OPERATIONS;
type Operations = { [Name in OperationName]: ValidatedType<(typeof OPERATIONS)[Name]> };
export type Operation = Operations[OperationName];

const isNamed = isObject({ op: isString });

/** A list of operations that cannot be done as asked: which one, and why. Nothing of the list was done. */
export class OperationError extends Error {
  override readonly name = "OperationError";
}

/** What is wrong with something given as a list of operations; none if it is one. */
export function operationErrors(value: unknown): string[] {
  if (!Array.isArray(value)) return ["the operations are not a JSON array"];
  return value.flatMap((item: unknown, index): string[] => {
    const where = `operation ${index + 1}`;
    if (!isNamed(item)) return [`${where} has no "op"`];
    const known: Readonly<Record<string, Validator<unknown> & { validatedKeys: string[] }>> = OPERATIONS;
    const validator = Object.hasOwn(known, item.op) ? known[item.op] : undefined;
    if (!validator) return [`${where}: there is no operation "${item.op}" (there are: ${Object.keys(OPERATIONS).join(", ")})`];
    const unknown = Object.keys(item).filter((key) => !validator.validatedKeys.includes(key));
    return [
      ...validator.getErrors(item, where),
      ...unknown.map((key) => `${where} (${item.op}) has no "${key}" (it has: ${validator.validatedKeys.join(", ")})`),
    ];
  });
}

/** Checks that something is a list of operations. Throws OperationError if not. */
export function parseOperations(value: unknown): Operation[] {
  const errors = operationErrors(value);
  if (errors.length > 0) throw new OperationError(errors.join("\n"));
  return value as Operation[]; // sound: operationErrors found each item to be the operation its `op` names
}

/** How an `add` names one of the user's saved composites: this, then its path in the library of composites. */
export const SAVED_COMPOSITE_PREFIX = "composite:";

/** What the operations are done with besides the workflow. */
export interface OperationContext {
  /** The user's saved composites, by path: what `add` can put in under `composite:<path>`. */
  readonly composites?: ReadonlyMap<string, ReadonlyStepNode>;
  /** The user's filters, from the app's settings: what a filter choice of a composite can be set to. */
  readonly filters?: readonly UserFilter[];
  /**
   * The app's settings, if known: a step is added as the editor adds it under them (settings.ts newStepUnder: the
   * sensor in a new spectrophotometric calibration, and in those inside a standard block or saved composite).
   */
  readonly settings?: Settings;
}

export interface Applied {
  readonly workflow: ReadonlyWorkflow;
  /** What each operation did, as the editor would call it ("Add Files"). */
  readonly labels: readonly string[];
  /** The steps that were added, and the composites that were made by grouping, in order: the id each got, and the name the list gave it, if any. */
  readonly added: readonly { readonly id: NodeId; readonly ref: string | undefined; readonly inside: readonly NodeId[] }[];
  /** The frames that were added, in order: the id each got, and the name the list gave it, if any. */
  readonly framed: readonly { readonly id: FrameId; readonly ref: string | undefined; readonly inside: readonly NodeId[] }[];
}

/**
 * Does a list of operations to a workflow, in order, each to what the one before left. All or nothing: if one
 * cannot be done, OperationError says which and why, and the workflow given is as it was (it is never modified).
 */
export function applyOperations(start: ReadonlyWorkflow, operations: readonly Operation[], context: OperationContext = {}): Applied {
  const refs = new Map<string, NodeId>();
  const frameRefs = new Map<string, FrameId>();
  const labels: string[] = [];
  const added: { id: NodeId; ref: string | undefined; inside: readonly NodeId[] }[] = [];
  const framed: { id: FrameId; ref: string | undefined; inside: readonly NodeId[] }[] = [];
  let workflow = start;

  const frame = (name: string): FrameId => {
    if (name.startsWith("$")) {
      const id = frameRefs.get(name.slice(1));
      if (id === undefined) throw new EditError(`no frame was added as "${name.slice(1)}" before this`);
      return id;
    }
    if (!isFrameId(name)) throw new EditError(`"${name}" is not a frame: a frame is an id (frame_2) or a $ref`);
    return name;
  };

  const step = (name: string): NodeId => {
    if (name.startsWith("$")) {
      const id = refs.get(name.slice(1));
      if (id === undefined) throw new EditError(`no step was added as "${name.slice(1)}" before this`);
      return id;
    }
    if (!isNodeId(name)) throw new EditError(`"${name}" is not a step: a step is an id (node_3) or a $ref`);
    return name;
  };
  const port = (name: string): { node: NodeId; port: string } => {
    const dot = name.lastIndexOf(".");
    if (dot < 0) throw new EditError(`"${name}" is not a port: a port is a step and a port id, as in node_3.out_image`);
    return { node: step(name.slice(0, dot)), port: name.slice(dot + 1) };
  };
  const output = (name: string) => {
    const { node, port: id } = port(name);
    if (!isOutputPortId(id)) throw new EditError(`"${id}" is not an output port (their ids start with out_)`);
    return { node, port: id };
  };
  const input = (name: string) => {
    const { node, port: id } = port(name);
    if (!isInputPortId(id)) throw new EditError(`"${id}" is not an input port (their ids start with in_)`);
    return { node, port: id };
  };
  /** The part of the workflow an operation happens in. */
  const level = (path: readonly NodeId[]): ReadonlyWorkflow => {
    let at = workflow;
    for (const id of path) {
      const inner = interior(at, id);
      if (!inner) throw new EditError(`${id} is not a composite step there: nothing can be done inside it`);
      at = inner;
    }
    return at;
  };
  const stepAt = (at: ReadonlyWorkflow, id: NodeId): ReadonlyStepNode => {
    const found = Object.hasOwn(at.graph.nodes, id) ? at.graph.nodes[id] : undefined;
    if (!found) throw new EditError(`there is no step ${id} there`);
    return found;
  };

  /** The cells a `frame` or `reframe` names: around steps, or a rectangle; undefined if it names neither. */
  const area = (operation: { steps?: string[] | undefined; at?: ValidatedType<typeof isArea> | undefined }, at: ReadonlyWorkflow) => {
    if (operation.steps !== undefined && operation.at !== undefined) throw new EditError(`give "steps" or "at", not both`);
    if (operation.at !== undefined) {
      const { column, row, columns, rows } = operation.at;
      if (columns < 1 || rows < 1) throw new EditError("a frame is at least one column and one row");
      return { left: column, right: column + columns - 1, top: row, bottom: row + rows - 1 } satisfies FrameBox;
    }
    if (operation.steps === undefined) return undefined;
    const nodes = operation.steps.map(step);
    for (const id of nodes) stepAt(at, id);
    const box = frameAround(at.layout, nodes);
    if (!box) throw new EditError("a frame around steps needs at least one step");
    return box;
  };

  const edits = (operation: Operation, at: ReadonlyWorkflow): WorkflowEdit[] => {
    switch (operation.op) {
      case "add": {
        const standard = standardWorkflows().find((candidate) => candidate.id === operation.tool);
        const saved = operation.tool.startsWith(SAVED_COMPOSITE_PREFIX)
          ? context.composites?.get(operation.tool.slice(SAVED_COMPOSITE_PREFIX.length))
          : undefined;
        const tool = findTool(operation.tool);
        if (operation.tool.startsWith(SAVED_COMPOSITE_PREFIX) && !saved) {
          throw new EditError(`there is no saved composite "${operation.tool.slice(SAVED_COMPOSITE_PREFIX.length)}" that can be used here`);
        }
        if (!standard && !saved && !tool) throw new EditError(`there is no tool "${operation.tool}"`);
        const readyMade = standard?.step ?? saved;
        const plain = newStep((tool ?? COMPOSITE).id);
        // (under the app's settings, as the editor adds a step: a tool by its id, a ready-made step as it is)
        const under = (step: NewStep): ReadonlyStepNode => {
          if (context.settings === undefined) return typeof step === "string" ? plain : step;
          const made = newStepUnder(context.settings, step);
          return typeof made === "string" ? plain : made;
        };
        const fresh = readyMade !== undefined ? under(readyMade) : under(plain.tool);
        if (operation.frame !== undefined && operation.at === undefined) {
          const into = frame(operation.frame);
          const box = frameBoxes(at.layout).get(into);
          if (!box) throw new EditError(`there is no frame ${into} there`);
          return [insertStepInNewRow(fresh, { column: box.left, row: box.bottom + 1 }, operation.rows, into)];
        }
        const cell = operation.at ?? { column: 0, row: at.layout.rows.length };
        if (operation.frame !== undefined) {
          const into = frame(operation.frame);
          const box = frameBoxes(at.layout).get(into);
          if (!box) throw new EditError(`there is no frame ${into} there`);
          if (cell.column < box.left || cell.column > box.right || cell.row < box.top || cell.row > box.bottom)
            throw new EditError(
              `the cell at column ${cell.column}, row ${cell.row} is not in ${into} (columns ${box.left}-${box.right}, rows ${box.top}-${box.bottom}); leave out "at" to have the step put into the frame`,
            );
        }
        return [addStep(fresh, cell, operation.rows)];
      }
      case "connect":
        return [connect(output(operation.from), input(operation.to))];
      case "disconnect": {
        const from = operation.from === undefined ? undefined : output(operation.from);
        const to = operation.to === undefined ? undefined : input(operation.to);
        if (operation.edge !== undefined && !isEdgeId(operation.edge)) throw new EditError(`"${operation.edge}" is not a line id`);
        if (operation.edge === undefined && !from && !to) throw new EditError(`which line? (give "edge", "from", "to", or both ends)`);
        const edges = Object.entries(at.graph.edges)
          .filter(
            ([id, line]) =>
              (operation.edge === undefined || id === operation.edge) &&
              (!from || (line.from.node === from.node && line.from.port === from.port)) &&
              (!to || (line.to.node === to.node && line.to.port === to.port)),
          )
          .map(([id]) => id as EdgeId); // sound: a key of `edges`
        if (edges.length === 0) throw new EditError("there is no such line");
        return [removeItems({ nodes: [], edges })];
      }
      case "set": {
        const id = step(operation.step);
        const target = stepAt(at, id);
        if (target.tool !== COMPOSITE.id) {
          const names = Object.keys(operation.params);
          const tool = findTool(target.tool);
          const fields = tool && tool.kind !== "composite" ? Object.keys(tool.fields) : [];
          const unknown = names.filter((name) => !fields.includes(name));
          if (unknown.length > 0)
            throw new EditError(`${id} (${target.tool}) has no setting ${unknown.map((name) => `"${name}"`).join(", ")}`);
          const label = names.length === 1 ? `Change ${names[0]}` : `Change ${names.length} settings`;
          return [setParams(id, { ...target.params, ...operation.params }, label)];
        }
        const promoted = promotedSettings(target.params, context.filters);
        return Object.entries(operation.params).map(([name, value]) => {
          const setting = promoted.find((candidate) => candidate.field.label === name);
          if (!setting) {
            const have = promoted.map((candidate) => `"${candidate.field.label}"`).join(", ") || "none";
            throw new EditError(
              `the composite ${id} shows no setting called "${name}" (it shows: ${have}); others are set inside it, with "in"`,
            );
          }
          return setPromoted(id, setting.index, value, context.filters);
        });
      }
      case "rename":
        return [renameStep(step(operation.step), operation.label)];
      case "remove": {
        const nodes = operation.steps.map(step);
        for (const id of nodes) stepAt(at, id);
        return [removeItems({ nodes, edges: [] })];
      }
      case "resize":
        return [resizeStep(step(operation.step), operation.rows)];
      case "move": {
        if ((operation.step === undefined) === (operation.frame === undefined)) throw new EditError(`give "step" or "frame", one of them`);
        if (operation.frame !== undefined) return [moveFrame(frame(operation.frame), operation.at)];
        const id = step(operation.step ?? "");
        return [moveSteps([id], id, { kind: "cell", ...operation.at })];
      }
      case "frame": {
        const box = area(operation, at);
        if (!box) throw new EditError(`around what? (give "steps" or "at")`);
        return [
          addFrame(box, {
            ...(operation.title === undefined ? {} : { title: operation.title }),
            ...(operation.colour === undefined ? {} : { colour: operation.colour }),
          }),
        ];
      }
      case "reframe": {
        const id = frame(operation.frame);
        const box = area(operation, at);
        if (!box && operation.title === undefined && operation.colour === undefined)
          throw new EditError(`what is to change? (give "title", "colour", "steps" or "at")`);
        return [
          ...(box ? [resizeFrame(id, box)] : []),
          ...(operation.title !== undefined || operation.colour !== undefined
            ? [
                setFrame(id, {
                  ...(operation.title === undefined ? {} : { title: operation.title }),
                  ...(operation.colour === undefined ? {} : { colour: operation.colour }),
                }),
              ]
            : []),
        ];
      }
      case "unframe":
        return [removeFrame(frame(operation.frame))];
      case "group":
        return [groupSteps(operation.steps.map(step))];
      case "ungroup":
        return [ungroupStep(step(operation.step))];
      case "promote":
      case "unpromote": {
        const id = step(operation.step);
        const dot = operation.setting.lastIndexOf(".");
        const node = operation.setting.slice(0, Math.max(dot, 0));
        if (dot < 0 || !isNodeId(node)) {
          throw new EditError(
            `"${operation.setting}" is not a setting: it is a step inside the composite and a field id, as in node_2.glob`,
          );
        }
        const of = operation.op === "promote" ? operation.of : undefined;
        const target = {
          node,
          field: operation.setting.slice(dot + 1),
          ...(operation.parameter === undefined ? {} : { parameter: operation.parameter }),
        };
        const shown = promoteSetting(
          id,
          target,
          operation.op === "promote" ? (operation.name ?? "") : undefined,
          of === "none" ? null : of,
        );
        if (operation.op !== "promote" || (operation.min === undefined && operation.max === undefined)) return [shown];
        if (operation.min === undefined || operation.max === undefined)
          throw new EditError("a slider needs both of its ends: give min and max together");
        return [shown, setPromotedRange(id, target, { min: operation.min, max: operation.max })];
      }
      case "tidy":
        return [tidyLayout(context.filters)];
    }
  };

  operations.forEach((operation, index) => {
    try {
      const path = (operation.in ?? []).map(step);
      const run = (edit: WorkflowEdit): void => {
        const whole = path.reduceRight((inner, id) => insideComposite(id, inner), edit);
        // (a line sets what the step it leads into says of the kind of image arriving, as in the editor)
        const result = (operation.op === "connect" ? withFollowingSettings(whole) : whole)(workflow);
        workflow = result.workflow;
        labels.push(result.label);
      };
      const before = new Set(Object.keys(level(path).graph.nodes));
      const framesBefore = new Set(Object.keys(level(path).layout.frames ?? {}));
      // a line is refused, as the editor refuses it, if it brings a tool the kind of image it is not made for
      // (execution/linearity.ts), or a set where it takes one file (workflow/kinds.ts: a set from outside the
      // composite it is drawn in counts too); one only warned of is drawn, and `apply` says so
      const wrongBefore = operation.op === "connect" ? new Set(refusals(workflow).map(issueKey)) : undefined;
      for (const edit of edits(operation, level(path))) run(edit);
      const made = wrongBefore && refusals(workflow).find((issue) => !wrongBefore.has(issueKey(issue)));
      if (made) throw new EditError(`the line cannot be drawn: ${made.message}`);
      if (operation.op === "frame") {
        const id = Object.keys(level(path).layout.frames ?? {}).find((candidate) => !framesBefore.has(candidate));
        if (id === undefined || !isFrameId(id)) throw new EditError("the frame was not added");
        if (operation.ref !== undefined) frameRefs.set(operation.ref, id);
        framed.push({ id, ref: operation.ref, inside: path });
        return;
      }
      if (operation.op !== "add" && operation.op !== "group") return;
      // (grouping takes steps away and puts one in their place: the composite is the one that is new)
      const id = Object.keys(level(path).graph.nodes).find((candidate) => !before.has(candidate));
      if (id === undefined || !isNodeId(id)) throw new EditError("the step was not added");
      if (operation.ref !== undefined) refs.set(operation.ref, id);
      added.push({ id, ref: operation.ref, inside: path });
      if (operation.op === "group") {
        if (operation.label !== undefined) run(renameStep(id, operation.label));
        return;
      }
      // (as the changes they are, so that each is checked like one made to a step that was there before)
      if (operation.label !== undefined) run(renameStep(id, operation.label));
      if (operation.params !== undefined)
        for (const edit of edits({ op: "set", step: id, params: operation.params, in: undefined }, level(path))) run(edit);
    } catch (err) {
      if (!(err instanceof Error)) throw err;
      throw new OperationError(`operation ${index + 1} (${operation.op}) cannot be done: ${err.message}\nNothing was changed.`, {
        cause: err,
      });
    }
  });

  const errors = isWorkflow.getErrors(workflow, "workflow");
  if (errors.length > 0)
    throw new OperationError(`the result is not a workflow:\n${errors.map((error) => `  ${error}`).join("\n")}\nNothing was changed.`);
  return { workflow, labels, added, framed };
}
