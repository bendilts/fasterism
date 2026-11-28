// Which lines may be drawn: the rules for connecting an output port to an input port.
//
// A line is allowed when both ports exist on two different steps, the input takes what the output carries (as
// the workflow is: an output gives a set where its step is run over one, kinds.ts; and a mappable input takes a
// set as well as a file), the input is free (one that takes a set always is: a fileset input and a mappable one
// take any number of lines, of files and of sets), the same line is not already there, and the line would not
// close a loop (a workflow runs from its sources to its ends).
//
// The Input and Output steps inside a composite are judged by what they can become, not by what they are at
// the moment. Their one port has no kind of its own: it takes it from the lines on it (ports.ts), so going by
// the kind it has now would make the answer depend on the order the lines were drawn in. An Output step takes
// any number of lines, of files and of sets: one file makes it a file, anything more a set. An Input step may
// feed a single-file port as well as a fileset port, whichever came first: it stands for a file from then on.
// Such a line can change the kind of the composite's own port, seen from outside; the lines out there that no
// longer fit are taken away as part of the same edit (`insideComposite` in edit.ts).
import { INPUT, OUTPUT } from "../tool/custom.ts";
import { takes, type InputPort, type OutputPort, type PortKind } from "../tool/definition.ts";
import type { InputRef, OutputRef, ReadonlyGraph as Graph } from "./graph.ts";
import { graphKinds, type GraphKinds } from "./kinds.ts";
import { nodeAt, portsOf } from "./ports.ts";

type From = Readonly<OutputRef>;
type To = Readonly<InputRef>;

function outputAt(graph: Graph, from: From): OutputPort | undefined {
  const node = nodeAt(graph, from.node);
  return node && portsOf(node, { graph, id: from.node }).outputs.find((port) => port.id === from.port);
}

function inputAt(graph: Graph, to: To): InputPort | undefined {
  const node = nodeAt(graph, to.node);
  return node && portsOf(node, { graph, id: to.node }).inputs.find((port) => port.id === to.port);
}

/** Every step that `node` is fed by, directly or through others: a line from `node` to one of them would close a loop. */
function upstreamOf(graph: Graph, node: string): Set<string> {
  const into = new Map<string, string[]>();
  for (const edge of Object.values(graph.edges)) {
    const sources = into.get(edge.to.node);
    if (sources) sources.push(edge.from.node);
    else into.set(edge.to.node, [edge.from.node]);
  }
  const seen = new Set<string>();
  const queue = [node];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const source of into.get(next) ?? []) {
      if (seen.has(source)) continue;
      seen.add(source);
      queue.push(source);
    }
  }
  return seen;
}

/** Why a line cannot be drawn: which rule is in the way, and that in words. */
export interface ConnectIssue {
  /** `linearity`: the line would bring a tool the kind of image it is not made for (execution/linearity.ts). That takes the whole document to know, so it is whoever has the document that finds it (the editor), not connectIssue. */
  readonly kind: "missing" | "self" | "kind" | "taken" | "duplicate" | "loop" | "linearity";
  readonly message: string;
}

/** connectIssue, with the steps upstream of `from.node` asked for only when every other rule is met, and then perhaps already known. */
function issue(
  graph: Graph,
  from: From,
  to: To,
  output: OutputPort | undefined,
  upstream: () => ReadonlySet<string>,
  kinds: GraphKinds,
): ConnectIssue | undefined {
  if (!output) return { kind: "missing", message: `there is no output ${from.port} on ${from.node}` };
  const input = inputAt(graph, to);
  if (!input) return { kind: "missing", message: `there is no input ${to.port} on ${to.node}` };
  if (from.node === to.node) return { kind: "self", message: "a step cannot feed itself" };
  // What the ends can become (see the top of this file): an Output step takes everything, as a fileset input
  // does, and an Input step can always be the single file a port needs.
  const taking = nodeAt(graph, to.node)?.tool === OUTPUT.id ? { kind: "fileset" as const } : input;
  const carrying = nodeAt(graph, from.node)?.tool === INPUT.id ? "file" : (kinds.output(from.node, from.port) ?? output.kind);
  if (!takes(taking, carrying)) {
    const why = output.kind === "file" ? " here (a step that takes one file is run over a set upstream)" : "";
    return { kind: "kind", message: `"${input.label}" takes a single file, and "${output.label}" is a set of files${why}` };
  }
  for (const edge of Object.values(graph.edges)) {
    if (edge.to.node !== to.node || edge.to.port !== to.port) continue;
    if (!takes(taking, "fileset")) return { kind: "taken", message: `"${input.label}" takes a single file and already has a line` };
    if (edge.from.node === from.node && edge.from.port === from.port) return { kind: "duplicate", message: "that line is already there" };
  }
  if (upstream().has(to.node)) return { kind: "loop", message: "the line would close a loop" };
  return undefined;
}

/**
 * Why a line from `from` to `to` cannot be drawn, or undefined if it can. `outer`: what arrives on the Input
 * steps of `graph` from outside, where it is the inside of a composite (kinds.ts graphKinds).
 */
export function connectIssue(
  graph: Graph,
  from: From,
  to: To,
  outer?: (inputStep: string) => PortKind | undefined,
): ConnectIssue | undefined {
  return issue(graph, from, to, outputAt(graph, from), () => upstreamOf(graph, from.node), graphKinds(graph, outer));
}

/** The same as connectIssue, in words only. */
export function connectProblem(graph: Graph, from: From, to: To): string | undefined {
  return connectIssue(graph, from, to)?.message;
}

export function canConnect(graph: Graph, from: From, to: To): boolean {
  return connectProblem(graph, from, to) === undefined;
}

/** Every input port a line from `from` may end on, step by step in no particular order, ports in display order. */
export function eligibleInputs(graph: Graph, from: From, outer?: (inputStep: string) => PortKind | undefined): InputRef[] {
  const output = outputAt(graph, from);
  if (!output) return [];
  // the same for every port asked about, so found once
  const upstream = upstreamOf(graph, from.node);
  const kinds = graphKinds(graph, outer);
  const eligible: InputRef[] = [];
  for (const [id, node] of Object.entries(graph.nodes)) {
    for (const port of portsOf(node, { graph, id }).inputs) {
      // Sound: `id` is a key of graph.nodes, whose keys are node ids; Object.entries widens them to string.
      const to: InputRef = { node: id as InputRef["node"], port: port.id };
      if (!issue(graph, from, to, output, () => upstream, kinds)) eligible.push(to);
    }
  }
  return eligible;
}

/** Whether any line starts at this output. */
export function isOutputConnected(graph: Graph, from: From): boolean {
  return Object.values(graph.edges).some((edge) => edge.from.node === from.node && edge.from.port === from.port);
}
