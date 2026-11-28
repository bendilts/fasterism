// Which lines carry one file and which a set, as the workflow is: the effective kinds of the ports.
//
// The kind a port has in its tool (tool/definition.ts) is what it is by itself. A mappable input, one that takes
// a single file or a set, makes what a step gives depend on what arrives there: given a set, the step is run
// over it, on each of its files in turn, and every one of its outputs gives a set. It takes any number of lines,
// and anything more than one line that carries one file is a set: of everything that arrives, as on a fileset
// input (two files, a file and a set, sets). So the kind of what leaves a
// step follows from the lines into it, all the way up the graph, and through composites too: an output of a
// composite gives a set when what is connected to its Output step inside does, and an Input step inside carries
// what arrives on the composite's port outside. This is known from the workflow alone and never from how many
// files arrive: a set of one is a set, and a step run over it gives sets of one.
//
// A line that carries a set into an input that takes a single file and is not mappable does not fit. A line is
// not drawn like that (connect.ts), but one that fitted when it was drawn stops fitting when a line upstream is
// then drawn to a set. It is not taken away: it is a mistake, said on the line (`kindMisfits`), and the step it
// ends on is not run (`flatKindIssues`, which the engine goes by).
import type { FlatStep } from "../execution/plan.ts";
import { COMPOSITE, INPUT, OUTPUT } from "../tool/custom.ts";
import { takes, type InputPort, type OutputPort, type PortKind } from "../tool/definition.ts";
import { nameOf, type Edge, type ReadonlyGraph as Graph } from "./graph.ts";
import type { EdgeId, InputPortId } from "./ids.ts";
import { boundaryInputPort, isBoundary, isDisplay, nodeAt, portsOf, type StepPorts } from "./ports.ts";

/** The effective kinds of the ports of one graph (the document's, or the one inside a composite step). */
export interface GraphKinds {
  /** What a line from this output carries; undefined if there is no such port. */
  output(node: string, port: string): PortKind | undefined;
  /** What arrives on this input, by the lines into it: one file from one line that carries one, a set from anything more (with none, the port's own kind); undefined if there is no such port. */
  arriving(node: string, port: string): PortKind | undefined;
  /** The input a step is run over (a set arrives on a mappable input of it), if it is. Never a composite step: that is a way of drawing, and the steps inside are run over what they are given. */
  mapped(node: string): InputPortId | undefined;
  /** The kinds inside a composite step of this graph, as what arrives on its ports makes them. */
  inside(node: string): GraphKinds | undefined;
}

/**
 * The effective kinds of the ports of `graph`. `outer` says what arrives from outside on an Input step (by its
 * id) when the graph is the inside of a composite; without it, or where it says nothing, an Input step carries
 * what its port is by itself. Worked out as asked for, and each once.
 */
export function graphKinds(graph: Graph, outer?: (inputStep: string) => PortKind | undefined): GraphKinds {
  const into = new Map<string, Edge[]>();
  for (const edge of Object.values(graph.edges)) {
    const key = `${edge.to.node} ${edge.to.port}`;
    const lines = into.get(key);
    if (lines) lines.push(edge);
    else into.set(key, [edge]);
  }
  const ports = new Map<string, StepPorts | undefined>();
  const portsAt = (id: string): StepPorts | undefined => {
    if (!ports.has(id)) {
      const node = nodeAt(graph, id);
      ports.set(id, node && portsOf(node, { graph, id }));
    }
    return ports.get(id);
  };
  const outputs = new Map<string, PortKind | undefined>();
  const arrivals = new Map<string, PortKind | undefined>();
  const maps = new Map<string, InputPortId | undefined>();
  const insides = new Map<string, GraphKinds | undefined>();
  // (a valid graph has no loops; this only keeps a broken one from going round for ever)
  const visiting = new Set<string>();

  const kinds: GraphKinds = {
    output(node, port) {
      const key = `${node} ${port}`;
      if (outputs.has(key)) return outputs.get(key);
      const own = portsAt(node)?.outputs.find((candidate) => candidate.id === port);
      const step = nodeAt(graph, node);
      if (!own || !step || visiting.has(key)) return own?.kind;
      visiting.add(key);
      let kind: PortKind;
      if (own.kind === "fileset") kind = "fileset";
      else if (step.tool === INPUT.id) kind = outer?.(node) ?? own.kind;
      else if (step.tool === COMPOSITE.id) {
        // what arrives on the Output step behind the port, inside
        kind = kinds.inside(node)?.arriving(`node_${port.replace(/^out_/, "")}`, OUTPUT.inputs[0].id) ?? own.kind;
      } else kind = kinds.mapped(node) !== undefined ? "fileset" : own.kind;
      visiting.delete(key);
      outputs.set(key, kind);
      return kind;
    },

    arriving(node, port) {
      const key = `${node} ${port}`;
      if (arrivals.has(key)) return arrivals.get(key);
      const own = portsAt(node)?.inputs.find((candidate) => candidate.id === port);
      if (!own) return undefined;
      const lines = into.get(key) ?? [];
      const kind: PortKind =
        own.kind === "fileset" || lines.length > 1 || lines.some((edge) => kinds.output(edge.from.node, edge.from.port) === "fileset")
          ? "fileset"
          : "file";
      arrivals.set(key, kind);
      return kind;
    },

    mapped(node) {
      if (maps.has(node)) return maps.get(node);
      const step = nodeAt(graph, node);
      const port =
        !step || step.tool === COMPOSITE.id || isBoundary(step) || isDisplay(step)
          ? undefined
          : portsAt(node)?.inputs.find((input) => input.mappable === true && kinds.arriving(node, input.id) === "fileset")?.id;
      maps.set(node, port);
      return port;
    },

    inside(node) {
      if (insides.has(node)) return insides.get(node);
      const step = nodeAt(graph, node);
      const inner =
        step?.tool === COMPOSITE.id ? graphKinds(step.params.graph, (input) => kinds.arriving(node, boundaryInputPort(input))) : undefined;
      insides.set(node, inner);
      return inner;
    },
  };
  return kinds;
}

/** The kinds inside the composite steps on `path` (their ids, outermost first), from the kinds of the graph they are in. */
export function kindsAt(kinds: GraphKinds, path: readonly string[]): GraphKinds | undefined {
  let at: GraphKinds | undefined = kinds;
  for (const id of path) at = at?.inside(id);
  return at;
}

/**
 * The ports of a step as they are in the graph: each of the kind of what arrives on it or leaves it
 * (`graphKinds`). A mappable input on which a set arrives is a set, and so is the port of an Output step
 * (`passing`: it passes on whatever arrives); the outputs of a step run over a set are.
 */
export function effectivePorts(ports: StepPorts, node: string, kinds: GraphKinds, passing = false): StepPorts {
  const input = (port: InputPort): InputPort => {
    const kind = port.mappable === true || passing ? kinds.arriving(node, port.id) : port.kind;
    return kind === undefined || kind === port.kind ? port : { ...port, kind };
  };
  const output = (port: OutputPort): OutputPort => {
    const kind = kinds.output(node, port.id);
    return kind === undefined || kind === port.kind ? port : { ...port, kind };
  };
  const inputs = ports.inputs.map(input);
  const outputs = ports.outputs.map(output);
  const same = inputs.every((port, index) => port === ports.inputs[index]) && outputs.every((port, index) => port === ports.outputs[index]);
  return same ? ports : { inputs, outputs };
}

/** Why a line that carries a set ends on an input that takes one file, said for the user. */
function misfitMessage(input: InputPort, output: OutputPort, source: string, mapped: boolean): string {
  const why = mapped ? ` (it is run over the set that arrives on it, so each of its outputs is a set)` : "";
  return `“${input.label}” takes a single file, and “${output.label}” of ${source} gives a set of files${why}`;
}

/**
 * The lines of `graph` that carry a set of files into an input that takes a single file and is not mappable,
 * each with what is wrong with it. (A line into an Output step fits whatever it carries: the composite's port
 * becomes a set.)
 */
export function kindMisfits(graph: Graph, kinds: GraphKinds = graphKinds(graph)): Map<EdgeId, string> {
  const misfits = new Map<EdgeId, string>();
  for (const [id, edge] of Object.entries(graph.edges)) {
    const target = nodeAt(graph, edge.to.node);
    const source = nodeAt(graph, edge.from.node);
    if (!target || !source || target.tool === OUTPUT.id || kinds.output(edge.from.node, edge.from.port) !== "fileset") continue;
    const input = portsOf(target, { graph, id: edge.to.node }).inputs.find((port) => port.id === edge.to.port);
    const output = portsOf(source, { graph, id: edge.from.node }).outputs.find((port) => port.id === edge.from.port);
    if (!input || !output || takes(input, "fileset")) continue;
    const name = source.tool === INPUT.id ? "the composite’s input" : `“${nameOf(source)}”`;
    // Sound: `id` is a key of graph.edges, whose keys are edge ids; Object.entries widens them to string.
    misfits.set(id as EdgeId, misfitMessage(input, output, name, kinds.mapped(edge.from.node) !== undefined));
  }
  return misfits;
}

/** An input of a flat step that a set of files arrives on, where it takes a single file and is not mappable. */
export interface KindIssue {
  readonly step: string;
  readonly port: string;
  readonly message: string;
}

/**
 * The kind of what leaves an output of a flat step: a set where the port is one, or where the step is run over
 * a set (FlatStep.mapped). Undefined if there is no such step or port.
 */
export function flatOutputKind(steps: ReadonlyMap<string, FlatStep>, step: string, port: string): PortKind | undefined {
  const flat = steps.get(step);
  const own = flat?.tool.outputs.find((candidate) => candidate.id === port);
  if (!flat || !own) return undefined;
  return own.kind === "fileset" || flat.mapped !== undefined ? "fileset" : "file";
}

/**
 * Every input in `steps` (what `flatten` gives, or a plan's steps with all they read) that a set of files
 * arrives on, by the workflow, where it takes a single file and is not mappable: `kindMisfits` for the steps
 * that are run, lines through composites followed. Such a step is not run.
 */
export function flatKindIssues(steps: ReadonlyMap<string, FlatStep>): KindIssue[] {
  const issues: KindIssue[] = [];
  for (const step of steps.values()) {
    for (const port of step.tool.inputs) {
      if (takes(port, "fileset")) continue;
      const sources = step.inputs[port.id] ?? [];
      const sets = sources.filter((source) => flatOutputKind(steps, source.step, source.port) === "fileset");
      if (sources.length < 2 && sets.length === 0) continue;
      const from = sets[0];
      const source = from && steps.get(from.step);
      const output = source?.tool.outputs.find((candidate) => candidate.id === from?.port);
      const message =
        source && output
          ? misfitMessage(port, output, `“${source.label}”`, source.mapped !== undefined)
          : `“${port.label}” takes a single file, and a set of files arrives on it`;
      issues.push({ step: step.id, port: port.id, message });
    }
  }
  return issues;
}
