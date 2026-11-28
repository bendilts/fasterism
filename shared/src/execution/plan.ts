// From a workflow to what has to be done: the plan for generating one step.
//
// Execution knows nothing of composites. A composite step is only a way of drawing: `flatten` takes every
// composite apart, recursively, so that what is left are the steps that do something, each reading straight
// from the steps that produce what it needs. The Input and Output steps of a composite are its ports and do
// nothing themselves, so they vanish too: a line that crosses one is followed through to whatever is on the
// other side. The display steps of a composite ("Image to display", "Status to display") do nothing either: they
// only say what the composite step shows of its run (`shownOn`), so they are not steps of any plan. A flat step is named by its path, the ids of the composites it is inside of and then its own,
// joined with "/": unique in the workflow, and the same for as long as the step stays where it is.
//
// `planFor` is then the list of flat steps to do for one target, every step after the steps it reads.
import { COMPOSITE, DISPLAY_IMAGE, INPUT, OUTPUT } from "../tool/custom.ts";
import type { FieldToolDefinition } from "../tool/definition.ts";
import type { DeepReadonly } from "../tool/field.ts";
import { toolById } from "../tool/registry.ts";
import {
  nameOf,
  type CompositeParams,
  type OutputRef,
  type ReadonlyGraph,
  type ReadonlyStepNode,
  type ToolStep,
} from "../workflow/graph.ts";
import type { InputPortId, NodeId, OutputPortId } from "../workflow/ids.ts";
import { graphKinds, type GraphKinds } from "../workflow/kinds.ts";
import { placed, type ReadonlyLayout } from "../workflow/layout.ts";
import { boundaryInputPort, compositeDisplay, isDisplay, nodeAt } from "../workflow/ports.ts";
import type { ReadonlyWorkflow } from "../workflow/workflow.ts";

/** An output of a flat step. */
export interface FlatSource {
  readonly step: string;
  readonly port: OutputPortId;
}

/** A step that does something, with what feeds each of its inputs. */
export interface FlatStep {
  /** Its path, joined with "/". */
  readonly id: string;
  readonly path: readonly NodeId[];
  /** Its name, after the names of the composites it is inside of. */
  readonly label: string;
  readonly node: DeepReadonly<ToolStep>;
  readonly tool: FieldToolDefinition;
  /** By input port id: every output connected to that port, lines through composite ports followed to their ends. A port nothing is connected to has no entry. */
  readonly inputs: Readonly<Record<string, readonly FlatSource[]>>;
  /**
   * The output ports a line leaves, whatever it leads to (a step, a composite's port, a display step): what the
   * step is asked to give. A process makes some of its extra outputs only for a line (tool/outputs.ts). Absent:
   * none (a step made by hand in a test).
   */
  readonly read?: readonly OutputPortId[];
  /**
   * The mappable input that a set arrives on, by the workflow (workflow/kinds.ts): the step is run on each of
   * its files in turn, and every output gives a set. Absent for a step that is run once.
   */
  readonly mapped?: InputPortId;
}

export interface Plan {
  /** The requested step's name. */
  readonly label: string;
  /** The title of the workflow it is a plan for. */
  readonly title: string;
  /** What to do, in order: every step comes after the steps it reads. */
  readonly steps: readonly FlatStep[];
}

/**
 * What a step on the canvas shows of its run, as the flat steps (and the output of one) it is taken from; what
 * those gave is known only to whoever knows how their last attempts ended.
 */
export interface Shown {
  /** The flat steps whose status lines to show, in order. */
  readonly status: readonly string[];
  /** The output whose image to show. `port` undefined: the step's first output that is an image. */
  readonly image: { readonly step: string; readonly port: OutputPortId | undefined } | undefined;
}

/** The target of a plan is not a step of the workflow. */
export class PlanError extends Error {
  override readonly name = "PlanError";
}

const SEPARATOR = " › ";

/** One level of the workflow: the document itself, or the inside of a composite step. */
interface Scope {
  readonly graph: ReadonlyGraph;
  readonly layout: ReadonlyLayout;
  /** The composites this is inside of. */
  readonly path: readonly NodeId[];
  readonly names: readonly string[];
  /** The level around this one, and this composite's id there. */
  readonly outer: { readonly scope: Scope; readonly id: NodeId } | undefined;
  /** What the ports of this level carry, as the levels around it make it. */
  readonly kinds: GraphKinds;
}

function inside(scope: Scope, id: NodeId, params: DeepReadonly<CompositeParams>, name: string): Scope {
  return {
    graph: params.graph,
    layout: params.layout,
    path: [...scope.path, id],
    names: [...scope.names, name],
    outer: { scope, id },
    kinds: scope.kinds.inside(id) ?? graphKinds(params.graph),
  };
}

/** The flat outputs that an output port of a node of `scope` stands for: itself, or what a composite port leads to. */
function sourcesOf(scope: Scope, ref: DeepReadonly<OutputRef>): FlatSource[] {
  const node = nodeAt(scope.graph, ref.node);
  if (!node) return [];
  if (node.tool === INPUT.id) {
    // what arrives on the composite's port, in the level around it
    const { outer } = scope;
    if (!outer) return [];
    const port = boundaryInputPort(ref.node);
    return Object.values(outer.scope.graph.edges)
      .filter((edge) => edge.to.node === outer.id && edge.to.port === port)
      .flatMap((edge) => sourcesOf(outer.scope, edge.from));
  }
  if (node.tool === COMPOSITE.id) {
    // what is connected to the Output step behind this port, inside
    const inner = inside(scope, ref.node, node.params, nameOf(node));
    const output = `node_${ref.port.replace(/^out_/, "")}`;
    return Object.values(inner.graph.edges)
      .filter((edge) => edge.to.node === output && edge.to.port === OUTPUT.inputs[0].id)
      .flatMap((edge) => sourcesOf(inner, edge.from));
  }
  if (node.tool === OUTPUT.id || isDisplay(node)) return [];
  return [{ step: [...scope.path, ref.node].join("/"), port: ref.port }];
}

function collect(scope: Scope, into: Map<string, FlatStep>): void {
  // in reading order, so that lists come out in an order the user recognizes
  for (const { id } of placed(scope.layout)) {
    const node = nodeAt(scope.graph, id);
    if (!node || node.tool === INPUT.id || node.tool === OUTPUT.id || isDisplay(node)) continue;
    if (node.tool === COMPOSITE.id) {
      collect(inside(scope, id, node.params, nameOf(node)), into);
      continue;
    }
    const inputs: Record<string, FlatSource[]> = {};
    for (const edge of Object.values(scope.graph.edges)) {
      if (edge.to.node !== id) continue;
      const sources = sourcesOf(scope, edge.from);
      if (sources.length > 0) (inputs[edge.to.port] ??= []).push(...sources);
    }
    const read = [...new Set(Object.values(scope.graph.edges).flatMap((edge) => (edge.from.node === id ? [edge.from.port] : [])))].sort();
    const path = [...scope.path, id];
    const mapped = scope.kinds.mapped(id);
    into.set(path.join("/"), {
      id: path.join("/"),
      path,
      label: [...scope.names, nameOf(node)].join(SEPARATOR),
      node,
      tool: toolById(node.tool),
      inputs,
      read,
      ...(mapped === undefined ? {} : { mapped }),
    });
  }
}

function rootOf(workflow: ReadonlyWorkflow): Scope {
  return { graph: workflow.graph, layout: workflow.layout, path: [], names: [], outer: undefined, kinds: graphKinds(workflow.graph) };
}

/** Every step of the workflow that does something, by path, composites taken apart. In reading order. */
export function flatten(workflow: ReadonlyWorkflow): Map<string, FlatStep> {
  const steps = new Map<string, FlatStep>();
  collect(rootOf(workflow), steps);
  return steps;
}

/** The step named by a path, and the level it is on. Throws PlanError if there is no such step. */
function find(workflow: ReadonlyWorkflow, target: readonly NodeId[]): { scope: Scope; id: NodeId; node: ReadonlyStepNode } {
  let scope = rootOf(workflow);
  const last = target.at(-1);
  if (last === undefined) throw new PlanError("no step was named");
  for (const id of target.slice(0, -1)) {
    const node = nodeAt(scope.graph, id);
    if (node?.tool !== COMPOSITE.id) throw new PlanError(`there is no composite step ${id} to look inside of`);
    scope = inside(scope, id, node.params, nameOf(node));
  }
  const node = nodeAt(scope.graph, last);
  if (!node) throw new PlanError(`there is no step ${target.join("/")} in this workflow (any more)`);
  return { scope, id: last, node };
}

/**
 * The steps that a step of the workflow, named by its path (the composites it is inside of, then the step),
 * stands for: what generating it asks for, and what its status on the canvas is the status of.
 *  - A composite step: everything inside it.
 *  - An Output step of a composite: what is connected to it. An Input step: what arrives there from outside.
 *  - A display step of a composite: what is connected to it, as for an Output step.
 *  - Any other step: itself.
 * `steps` is `flatten(workflow)`, for a caller that has it already. Throws PlanError if there is no such step.
 */
export function stepsBehind(
  workflow: ReadonlyWorkflow,
  target: readonly NodeId[],
  steps: ReadonlyMap<string, FlatStep> = flatten(workflow),
): { readonly label: string; readonly wanted: readonly string[] } {
  const { scope, id: last, node } = find(workflow, target);
  const own = [...scope.path, last].join("/");
  let wanted: string[];
  if (node.tool === COMPOSITE.id) {
    wanted = [...steps.keys()].filter((id) => id.startsWith(`${own}/`));
  } else if (node.tool === OUTPUT.id || isDisplay(node)) {
    const ends = Object.values(scope.graph.edges).filter((edge) => edge.to.node === last);
    wanted = ends.flatMap((edge) => sourcesOf(scope, edge.from)).map((source) => source.step);
  } else if (node.tool === INPUT.id) {
    wanted = sourcesOf(scope, { node: last, port: INPUT.outputs[0].id }).map((source) => source.step);
  } else {
    wanted = [own];
  }
  return { label: [...scope.names, nameOf(node)].join(SEPARATOR), wanted: [...new Set(wanted)] };
}

/**
 * The flat outputs behind an output port of a step of the workflow, named by its path: the port itself, or for a
 * port of a composite step, or the Input step of one, the outputs of the steps that do something that it leads
 * to. What a line from that port carries is what those give. Throws PlanError if there is no such step.
 */
export function sourcesBehind(workflow: ReadonlyWorkflow, path: readonly NodeId[], port: OutputPortId): FlatSource[] {
  const { scope, id } = find(workflow, path);
  return sourcesOf(scope, { node: id, port });
}

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

/**
 * What a step of the workflow, named by its path, shows of its run under its ports: status lines and an image.
 *  - A composite step: what the display steps inside it say (`compositeDisplay`): the status line of every step
 *    connected to a "Status to display" step, and the image connected to the first "Image to display" step
 *    (or, without one, the image leaving through its only Output step).
 *  - A display step itself: the same, of what is connected to it, so that it shows what it stands for.
 *  - An Input or Output step of a composite: the image that passes through it, if it is one.
 *  - Any other step: its own status line, and its first output that is an image.
 * Lines through composite ports are followed to the steps that do something, as everywhere here. Throws
 * PlanError if there is no such step.
 */
export function shownOn(workflow: ReadonlyWorkflow, target: readonly NodeId[]): Shown {
  const { scope, id, node } = find(workflow, target);
  const arriving = (): FlatSource[] =>
    Object.values(scope.graph.edges)
      .filter((edge) => edge.to.node === id)
      .flatMap((edge) => sourcesOf(scope, edge.from));
  const one = (sources: readonly FlatSource[]): Shown["image"] => (sources.length === 1 ? sources[0] : undefined);

  if (node.tool === COMPOSITE.id) {
    const inner = inside(scope, id, node.params, nameOf(node));
    const display = compositeDisplay(node.params);
    return {
      status: unique(display.status.flatMap((ref) => sourcesOf(inner, ref)).map((source) => source.step)),
      image: display.image ? one(sourcesOf(inner, display.image)) : undefined,
    };
  }
  if (node.tool === INPUT.id) return { status: [], image: one(sourcesOf(scope, { node: id, port: INPUT.outputs[0].id })) };
  if (node.tool === OUTPUT.id || node.tool === DISPLAY_IMAGE.id) return { status: [], image: one(arriving()) };
  if (isDisplay(node)) return { status: unique(arriving().map((source) => source.step)), image: undefined };
  const own = [...scope.path, id].join("/");
  return { status: [own], image: { step: own, port: undefined } };
}

/**
 * What arrives on each input of a step named by its path that has a line, by port: the outputs of the steps
 * that do something, lines through composite ports followed to their ends. Of a composite too, which no FlatStep
 * stands for: what arrives on its own ports, from outside it. Throws PlanError if there is no such step.
 */
export function arrivingAt(workflow: ReadonlyWorkflow, target: readonly NodeId[]): Map<string, FlatSource[]> {
  const { scope, id } = find(workflow, target);
  const arriving = new Map<string, FlatSource[]>();
  for (const edge of Object.values(scope.graph.edges)) {
    if (edge.to.node !== id) continue;
    arriving.set(edge.to.port, [...(arriving.get(edge.to.port) ?? []), ...sourcesOf(scope, edge.from)]);
  }
  return arriving;
}

/**
 * The plan for generating one step, named by its path: the steps it stands for (`stepsBehind`) and everything
 * they need. Throws PlanError if there is no such step.
 */
export function planFor(
  workflow: ReadonlyWorkflow,
  target: readonly NodeId[],
  steps: ReadonlyMap<string, FlatStep> = flatten(workflow),
): Plan {
  const { label, wanted } = stepsBehind(workflow, target, steps);

  // producers first: a step is listed once everything it reads has been
  const order: FlatStep[] = [];
  const done = new Set<string>();
  const visit = (id: string): void => {
    if (done.has(id)) return;
    done.add(id);
    const step = steps.get(id);
    if (!step) return;
    for (const port of step.tool.inputs) {
      for (const source of step.inputs[port.id] ?? []) visit(source.step);
    }
    order.push(step);
  };
  for (const id of wanted) visit(id);
  return { label, title: workflow.title, steps: order };
}

/**
 * The fewest of `targets` (paths, as for `planFor`) whose plans between them hold every step that any of them
 * stands for: what to queue so that all of them are generated. A target is left out when the plans of the ones
 * kept do all of it already: a step that a later one reads, with the one that reads it; a composite step only
 * when everything inside it leads to the others. The ones kept stay in the order given. A target that stands
 * for no step (an Output step nothing is connected to) is kept as it is. Throws PlanError if one of them is no
 * step of the workflow.
 */
export function coveringTargets<Target extends readonly NodeId[]>(
  workflow: ReadonlyWorkflow,
  targets: readonly Target[],
  steps: ReadonlyMap<string, FlatStep> = flatten(workflow),
): Target[] {
  const all = targets.map((target, at) => ({
    target,
    at,
    wanted: stepsBehind(workflow, target, steps).wanted,
    plan: new Set(planFor(workflow, target, steps).steps.map((step) => step.id)),
  }));
  const kept = new Set(all);
  // the smallest plans first: of two that hold each other's steps the later goes, and a step goes before what reads it is looked at
  for (const entry of [...all].sort((a, b) => a.plan.size - b.plan.size || b.at - a.at)) {
    if (entry.wanted.length === 0) continue;
    const others = [...kept].filter((other) => other !== entry);
    if (entry.wanted.every((id) => others.some((other) => other.plan.has(id)))) kept.delete(entry);
  }
  return all.filter((entry) => kept.has(entry)).map((entry) => entry.target);
}
