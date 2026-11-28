// The rule everything else leans on, tried on edits nobody thought of: whatever edits are applied, in whatever
// order, the document stays a valid workflow, what it was made from is not touched, and the delta between the
// two (what the save history keeps) leads from one to the other.
//
// The edits are picked at random, always the same way (the seeds are fixed, so a failure can be run again),
// among every kind there is, inside composites and inside composites in those, with standard workflows among
// the steps added. An edit that does not apply (EditError) is part of the rule: it changes nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyPatch, canonicalJson, diff } from "../src/delta.ts";
import { flatten, planFor, shownOn } from "../src/execution/plan.ts";
import type { FieldDefinition } from "../src/tool/field.ts";
import { toolById, type ToolId } from "../src/tool/registry.ts";
import { eligibleInputs } from "../src/workflow/connect.ts";
import {
  addStep as addStepOfSpan,
  addStepConnected,
  connect,
  EditError,
  insertStepInNewRow as insertStepInNewRowOfSpan,
  insertStepInRow as insertStepInRowOfSpan,
  insideComposite,
  interior,
  moveSteps,
  reconnect,
  removeItems,
  removeStep,
  renameStep,
  renameWorkflow,
  setParam,
  setParams,
  setPromoted,
  withoutEdge,
  type NewStep,
  type WorkflowEdit,
} from "../src/workflow/edit.ts";
import type { OutputRef } from "../src/workflow/graph.ts";
import type { EdgeId, NodeId } from "../src/workflow/ids.ts";
import { portsOf } from "../src/workflow/ports.ts";
import { promotedSettings } from "../src/workflow/promoted.ts";
import { standardWorkflows } from "../src/workflow/standard.ts";
import { tidyLayout } from "../src/workflow/tidy.ts";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow } from "../src/workflow/workflow.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);
const insertStepInRow = (step: NewStep, at: OneRow) => insertStepInRowOfSpan(step, at, 1);
const insertStepInNewRow = (step: NewStep, at: OneRow) => insertStepInNewRowOfSpan(step, at, 1);

/** Numbers from 0 up to 1, the same ones for the same seed. */
function generator(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

const TOP: readonly ToolId[] = [
  "tool_app_files",
  "tool_app_select",
  "tool_app_jpeg",
  "tool_app_blend",
  "tool_app_pick",
  "tool_siril_mtf",
  "tool_app_autocrop",
  "tool_app_composite",
  "tool_app_coalescefileset",
  // a set of frames made one image, with maps beside it; Siril commands on an image, with a mask, with two
  // outputs, and on three images at once
  "tool_app_stack",
  "tool_siril_ght",
  "tool_siril_starnet",
  "tool_siril_rgbcomp",
];
const INSIDE: readonly ToolId[] = [
  ...TOP,
  "tool_app_input",
  "tool_app_input",
  "tool_app_output",
  "tool_app_output",
  "tool_app_displayimage",
  "tool_app_displaystatus",
];

/** A named edit, picked at random for the workflow as it is. The name is for the message when the rule is broken. */
type Picked = readonly [name: string, edit: WorkflowEdit];

class Chooser {
  private readonly random: () => number;
  constructor(seed: number) {
    this.random = generator(seed);
  }

  chance(odds: number): boolean {
    return this.random() < odds;
  }

  below(limit: number): number {
    return Math.floor(this.random() * limit);
  }

  of<T>(items: readonly T[]): T | undefined {
    return items[this.below(items.length)];
  }

  /** Another valid value for a setting, or undefined for the kinds of setting this does not make values for. */
  value(field: FieldDefinition): unknown {
    switch (field.type) {
      case "boolean":
        return this.chance(0.5);
      case "number": {
        const low = field.min ?? -10;
        const high = field.max ?? low + 20;
        const value = low + this.random() * (high - low);
        return field.integer ? Math.min(high, Math.ceil(value)) : value;
      }
      case "string":
        return this.of(["", "a", "M 31", "calibration/darks"]);
      case "enum":
        return this.of(field.options)?.value;
      case "numbers":
        return [this.below(5), this.below(5)];
      default:
        return undefined;
    }
  }

  private newStep(tools: readonly ToolId[]): NewStep {
    const standard = this.chance(0.15) ? this.of(standardWorkflows())?.step : undefined;
    return standard ?? this.of(tools) ?? "tool_app_files";
  }

  private output(workflow: ReadonlyWorkflow, nodes: readonly NodeId[]): OutputRef | undefined {
    const node = this.of(nodes);
    const step = node && workflow.graph.nodes[node];
    const port = step && this.of(portsOf(step, { graph: workflow.graph, id: node }).outputs);
    return node && port ? { node, port: port.id } : undefined;
  }

  edit(workflow: ReadonlyWorkflow, tools: readonly ToolId[], depth: number): Picked {
    // Sound: the keys of nodes and edges are their ids; Object.keys widens them to string.
    const nodes = Object.keys(workflow.graph.nodes) as NodeId[];
    const edges = Object.keys(workflow.graph.edges) as EdgeId[];
    const at = () => ({ column: this.below(5), row: this.below(5) });
    const node = this.of(nodes);
    const step = node && workflow.graph.nodes[node];
    const kind = this.random();
    if (!node || !step || kind < 0.14) return ["addStep", addStep(this.newStep(tools), at())];
    if (kind < 0.2) return ["insertStepInRow", insertStepInRow(this.newStep(tools), at())];
    if (kind < 0.26) return ["insertStepInNewRow", insertStepInNewRow(this.newStep(tools), at())];
    if (kind < 0.3) return ["removeStep", removeStep(node)];
    if (kind < 0.36)
      return ["removeItems", removeItems({ nodes: nodes.filter(() => this.chance(0.15)), edges: edges.filter(() => this.chance(0.3)) })];
    if (kind < 0.56) {
      const from = this.output(workflow, nodes);
      if (!from) return ["tidyLayout", tidyLayout()];
      const to = this.of(eligibleInputs(workflow.graph, from));
      if (to && this.chance(0.8)) return ["connect", connect(from, to)];
      return ["addStepConnected", addStepConnected(from, (this.chance(0.5) ? insertStepInRow : addStep)(this.newStep(tools), at()))];
    }
    if (kind < 0.66) {
      const target = { kind: this.chance(0.5) ? "cell" : "rows", ...at() } as const;
      return [
        "moveSteps",
        moveSteps(
          nodes.filter(() => this.chance(0.3)),
          node,
          target,
        ),
      ];
    }
    if (kind < 0.72) {
      const id = this.of(edges);
      const from = this.output(workflow, nodes);
      const to = id && from && this.of(eligibleInputs(withoutEdge(workflow.graph, id), from));
      if (id && from && to) return ["reconnect", reconnect(id, this.chance(0.3) ? { to } : { from, to })];
    }
    if (kind < 0.78) return ["tidyLayout", tidyLayout()];
    if (kind < 0.8) return ["renameWorkflow", renameWorkflow(this.of(["", "Wizard", " SHO "]) ?? "")];
    if (kind < 0.84) return ["renameStep", renameStep(node, this.of(["", "x", " y ", "Lights"]) ?? "")];
    if (step.tool === "tool_app_composite") {
      const settings = promotedSettings(step.params);
      const index = this.below(settings.length);
      const setting = settings[index];
      if (setting && this.chance(0.3)) return ["setPromoted", setPromoted(node, index, this.value(setting.field))];
      const inside = interior(workflow, node);
      if (inside && depth < 3) {
        const [name, edit] = this.edit(inside, INSIDE, depth + 1);
        return [`inside > ${name}`, insideComposite(node, edit)];
      }
      return ["removeStep", removeStep(node)];
    }
    const fields: Readonly<Record<string, FieldDefinition>> = toolById(step.tool).fields;
    const name = this.of(Object.keys(fields));
    const value = name === undefined ? undefined : this.value(fields[name] ?? { type: "json", label: "none", default: null });
    if (name === undefined || value === undefined) return ["renameStep", renameStep(node, "z")];
    if (this.chance(0.5)) return ["setParam", setParam(node, name, value)];
    return ["setParams", setParams(node, { ...step.params, [name]: value }, "Paste settings")];
  }
}

/** Makes a document and all that is in it unchangeable, so an edit that writes to what it was given throws. */
function frozen<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const item of Object.values(value)) frozen(item);
  return value;
}

test("random edits of every kind always leave a valid workflow, never touch the one they were given, and their delta leads from one to the other", () => {
  const applied = new Map<string, number>();
  const refused = new Map<string, number>();
  for (let trial = 0; trial < 80; trial++) {
    const choose = new Chooser(1000 + trial);
    let workflow: ReadonlyWorkflow = frozen(emptyWorkflow());
    for (let step = 0; step < 60; step++) {
      const [name, edit] = choose.edit(workflow, TOP, 0);
      const where = `trial ${trial}, step ${step}: ${name}`;
      const kind = name.replace(/^(inside > )+/, "");
      let next: ReadonlyWorkflow;
      try {
        const result = edit(workflow);
        assert.notEqual(result.label.trim(), "", where);
        next = result.workflow;
      } catch (error) {
        // an edit that does not apply says so and changes nothing; anything else thrown is a fault
        assert.ok(error instanceof EditError, `${where} threw ${String(error)}`);
        refused.set(kind, (refused.get(kind) ?? 0) + 1);
        continue;
      }
      applied.set(kind, (applied.get(kind) ?? 0) + 1);
      assert.deepEqual(isWorkflow.getErrors(next), [], where);
      // what the history stores for this save brings the save before to this one
      const patch = diff(workflow, next);
      assert.equal(canonicalJson(applyPatch(workflow, patch)), canonicalJson(next), `${where}: delta`);
      if (next === workflow) assert.deepEqual(patch, [], where);
      // cleaned up, it is valid and has nothing left to clean up, here and inside every composite on the way
      if (kind === "tidyLayout" || step % 10 === 9) {
        const tidy = tidyLayout()(next).workflow;
        assert.deepEqual(isWorkflow.getErrors(tidy), [], `${where}: cleaned up`);
        assert.equal(tidy.graph, next.graph, where);
        assert.equal(tidyLayout()(tidy).workflow, tidy, `${where}: cleaning up twice`);
      }
      // and it can be planned: every step that does something has one name, and every step on the canvas a plan
      if (step % 10 === 9) {
        const flat = flatten(next);
        // Sound: the keys of nodes are node ids.
        for (const id of Object.keys(next.graph.nodes) as NodeId[]) {
          planFor(next, [id], flat);
          shownOn(next, [id]);
        }
      }
      workflow = frozen(next);
    }
  }
  // every kind of edit was really made, many times, and some were refused
  const kinds = [
    "addStep",
    "insertStepInRow",
    "insertStepInNewRow",
    "removeStep",
    "removeItems",
    "connect",
    "addStepConnected",
    "moveSteps",
    "reconnect",
    "tidyLayout",
    "renameWorkflow",
    "renameStep",
    "setPromoted",
    "setParam",
    "setParams",
  ];
  for (const kind of kinds) assert.ok((applied.get(kind) ?? 0) >= 20, `${kind} was applied ${applied.get(kind) ?? 0} times`);
  assert.deepEqual(
    [...applied.keys()].filter((kind) => !kinds.includes(kind)),
    [],
  );
  assert.ok([...refused.values()].reduce((sum, count) => sum + count, 0) > 0);
});

test("a line drawn or moved inside a composite never leaves a line outside that does not fit", () => {
  // The edits that change what a composite's ports are, a great many of them: a composite with Input and Output
  // steps, wired up at random inside and outside in turns.
  for (let trial = 0; trial < 60; trial++) {
    const choose = new Chooser(5000 + trial);
    const inside = (edit: WorkflowEdit): WorkflowEdit => insideComposite("node_1", edit);
    let workflow: ReadonlyWorkflow = frozen(emptyWorkflow());
    const setUp: WorkflowEdit[] = [
      addStep("tool_app_composite", { column: 1, row: 0 }),
      ...(["tool_app_files", "tool_app_pick", "tool_app_select", "tool_app_jpeg", "tool_siril_mtf"] as const).map((tool, row) =>
        addStep(tool, { column: row % 2 === 0 ? 0 : 2, row }),
      ),
      ...(
        [
          "tool_app_input",
          "tool_app_input",
          "tool_app_output",
          "tool_app_output",
          "tool_app_select",
          "tool_app_pick",
          "tool_app_jpeg",
          "tool_app_files",
        ] as const
      ).map((tool, row) => inside(addStep(tool, { column: row % 3, row }))),
    ];
    for (const edit of setUp) workflow = frozen(edit(workflow).workflow);
    for (let step = 0; step < 80; step++) {
      const level = choose.chance(0.6) ? interior(workflow, "node_1") : workflow;
      assert.ok(level);
      const within = level === workflow ? (edit: WorkflowEdit) => edit : inside;
      // Sound: the keys of nodes and edges are their ids.
      const nodes = Object.keys(level.graph.nodes) as NodeId[];
      const edges = Object.keys(level.graph.edges) as EdgeId[];
      const node = choose.of(nodes);
      const source = node && level.graph.nodes[node];
      const port = source && choose.of(portsOf(source, { graph: level.graph, id: node }).outputs);
      const from = node && port ? { node, port: port.id } : undefined;
      const line = choose.of(edges);
      let edit: WorkflowEdit | undefined;
      if (line && choose.chance(0.25)) edit = removeItems({ nodes: [], edges: [line] });
      // (each `chance` is a new draw: the second branch is not the first again)
      // eslint-disable-next-line no-dupe-else-if
      else if (line && from && choose.chance(0.25)) {
        const to = choose.of(eligibleInputs(withoutEdge(level.graph, line), from));
        if (to) edit = reconnect(line, { from, to });
      } else if (from) {
        const to = choose.of(eligibleInputs(level.graph, from));
        if (to) edit = connect(from, to);
      }
      if (!edit) continue;
      // everything eligibleInputs offers can be drawn: no EditError here
      const result = within(edit)(workflow);
      assert.deepEqual(isWorkflow.getErrors(result.workflow), [], `trial ${trial}, step ${step}: ${result.label}`);
      const lost = Object.keys(workflow.graph.edges).filter((id) => !Object.hasOwn(result.workflow.graph.edges, id)).length;
      if (level !== workflow)
        assert.equal(/\((\d+) lines? outside removed\)$/.exec(result.label)?.[1], lost > 0 ? String(lost) : undefined, result.label);
      workflow = frozen(result.workflow);
    }
  }
});
