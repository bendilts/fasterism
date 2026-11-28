// The ports of a step. For most steps they are the ports of its tool. A composite step's ports are read from
// the sub-workflow inside it: one input port per Input step there, one output port per Output step, in the
// order those steps are laid out, each taking its kind from what it is connected to. (Which of its ports a
// step shows is another matter: shown.ts.)
//
// So the kind of a composite's port is not written down anywhere: it follows from the lines inside. An Input
// step stands for a single file as soon as one of the ports it feeds needs one, and for a set of files while
// all of them take sets; an Output step passes on a single file while one line carrying one ends on it, and a
// set once several lines do or one of them carries a set. Drawing or removing a line inside can therefore turn
// a port of the composite from one kind into the other (connect.ts allows such a line; `insideComposite` in
// edit.ts then takes away the lines outside that no longer fit).
import { takes, type InputPort, type OutputPort, type PortKind } from "../tool/definition.ts";
import { COMPOSITE, DISPLAY_IMAGE, DISPLAY_STATUS, INPUT, OUTPUT } from "../tool/custom.ts";
import { toolById } from "../tool/registry.ts";
import type { DeepReadonly } from "../tool/field.ts";
import type { CompositeParams, OutputRef, ReadonlyGraph as Graph, ReadonlyStepNode as StepNode } from "./graph.ts";
import type { InputPortId, OutputPortId } from "./ids.ts";
import { placed, type ReadonlyLayout as Layout } from "./layout.ts";

// Everything here only reads, so it takes the read-only forms of the document types (a mutable one fits too).

export interface StepPorts {
  inputs: readonly InputPort[];
  outputs: readonly OutputPort[];
}

/** Whether a step is an Input or Output step: a port of the composite it is in. */
export function isBoundary(node: { readonly tool: string }): boolean {
  return node.tool === INPUT.id || node.tool === OUTPUT.id;
}

/** Whether a step says what the composite it is in shows of its run: an "Image to display" or "Status to display" step. */
export function isDisplay(node: { readonly tool: string }): boolean {
  return node.tool === DISPLAY_IMAGE.id || node.tool === DISPLAY_STATUS.id;
}

/** Whether a step only means something inside a composite: its ports, and what it shows. */
export function isCompositeOnly(node: { readonly tool: string }): boolean {
  return isBoundary(node) || isDisplay(node);
}

/** The step with this id, if there is one. Looked up by plain string: an id from an edge, a layout or a path may name a step that is not there. */
export function nodeAt(graph: Graph, id: string): StepNode | undefined {
  const nodes: Readonly<Record<string, StepNode>> = graph.nodes;
  return Object.hasOwn(nodes, id) ? nodes[id] : undefined;
}

/** The interior input ports fed by the Input step `id`. Other boundary steps are skipped: they have no kind of their own. */
function fedBy(graph: Graph, id: string): InputPort[] {
  const ports: InputPort[] = [];
  for (const edge of Object.values(graph.edges)) {
    if (edge.from.node !== id) continue;
    const target = nodeAt(graph, edge.to.node);
    if (!target || isBoundary(target)) continue;
    const port = portsOf(target).inputs.find((candidate) => candidate.id === edge.to.port);
    if (port) ports.push(port);
  }
  return ports;
}

/**
 * The output ports connected to the Output step `id`, one per line. A line straight from an Input step counts
 * too, as what that Input step stands for (which never depends on an Output step, so this ends); `named` says
 * whether the port has a name worth showing, which the one port of an Input step ("Value") has not.
 */
function arrivingAt(graph: Graph, id: string): { port: OutputPort; named: boolean }[] {
  const ports: { port: OutputPort; named: boolean }[] = [];
  for (const edge of Object.values(graph.edges)) {
    if (edge.to.node !== id) continue;
    const source = nodeAt(graph, edge.from.node);
    if (!source) continue;
    const port = portsOf(source, { graph, id: edge.from.node }).outputs.find((candidate) => candidate.id === edge.from.port);
    if (port) ports.push({ port, named: !isBoundary(source) });
  }
  return ports;
}

/**
 * What an Input step stands for. It is a single file if any port it feeds needs one (a file can go everywhere,
 * a set cannot), otherwise a set; connected to nothing, a file. It is optional only if every port it feeds is.
 * A single file that may be a set too (`mappable`, tool/definition.ts) where every port it feeds takes a set,
 * one of them by being run over it: then a set that arrives is mapped over inside (workflow/kinds.ts).
 */
function inputFacts(graph: Graph, id: string): { kind: PortKind; optional: boolean; mappable: boolean; label: string | undefined } {
  const fed = fedBy(graph, id);
  const kind = fed.length > 0 && fed.every((port) => port.kind === "fileset") ? "fileset" : "file";
  return {
    kind,
    optional: fed.length > 0 && fed.every((port) => port.optional === true),
    mappable: kind === "file" && fed.length > 0 && fed.every((port) => takes(port, "fileset")),
    label: fed[0]?.label,
  };
}

/**
 * What an Output step passes on: the one file connected to it, or the set made of everything connected to it
 * (any number of lines, of files and of sets). Connected to nothing, a file.
 */
function outputFacts(graph: Graph, id: string): { kind: PortKind; label: string | undefined } {
  const arriving = arrivingAt(graph, id);
  return {
    kind: arriving.length > 1 || arriving[0]?.port.kind === "fileset" ? "fileset" : "file",
    label: arriving.find((end) => end.named)?.port.label,
  };
}

/** Node ids in reading order of the layout (see `placed`); nodes the layout does not place come last. */
function layoutOrder(graph: Graph, layout: Layout): string[] {
  const order = new Set<string>(placed(layout).map((step) => step.id));
  return [...order, ...Object.keys(graph.nodes).filter((id) => !order.has(id))];
}

/** The id of the composite port that an interior boundary step defines: `node_x` is `in_x` or `out_x`. */
export function boundaryInputPort(nodeId: string): InputPortId {
  return `in_${nodeId.replace(/^node_/, "")}`;
}
export function boundaryOutputPort(nodeId: string): OutputPortId {
  return `out_${nodeId.replace(/^node_/, "")}`;
}

function givenLabel(node: StepNode): string | undefined {
  const label = node.tool === INPUT.id || node.tool === OUTPUT.id ? node.params.label : "";
  return label !== "" ? label : undefined;
}

function compositePorts({ graph, layout }: DeepReadonly<CompositeParams>): StepPorts {
  const inputs: InputPort[] = [];
  const outputs: OutputPort[] = [];
  for (const id of layoutOrder(graph, layout)) {
    const node = nodeAt(graph, id);
    if (node?.tool === INPUT.id) {
      const { kind, optional, mappable, label } = inputFacts(graph, id);
      inputs.push({
        id: boundaryInputPort(id),
        label: givenLabel(node) ?? label ?? INPUT.name,
        kind,
        ...(optional ? { optional } : {}),
        ...(mappable ? { mappable } : {}),
        // (shown once the port before it is in use: shown.ts)
        ...(node.params.progressive ? { progressive: true } : {}),
      });
    } else if (node?.tool === OUTPUT.id) {
      const { kind, label } = outputFacts(graph, id);
      outputs.push({ id: boundaryOutputPort(id), label: givenLabel(node) ?? label ?? OUTPUT.name, kind });
    }
  }
  return { inputs, outputs };
}

/**
 * The ports of a step. `within` says where the step is (the graph that holds it, and its id there); it is
 * needed only for an Input or Output step, whose one port takes its kind from what it is connected to.
 */
export function portsOf(node: StepNode, within?: { graph: Graph; id: string }): StepPorts {
  if (node.tool === COMPOSITE.id) return compositePorts(node.params);
  const { inputs, outputs } = toolById(node.tool);
  if (within && node.tool === INPUT.id) {
    return { inputs, outputs: outputs.map((port) => ({ ...port, kind: inputFacts(within.graph, within.id).kind })) };
  }
  if (within && node.tool === OUTPUT.id) {
    return { inputs: inputs.map((port) => ({ ...port, kind: outputFacts(within.graph, within.id).kind })), outputs };
  }
  return { inputs, outputs };
}

/** What a composite step shows of its run, as the interior outputs it is taken from. */
export interface CompositeDisplay {
  /** The image to show on the step once it has run. */
  readonly image: OutputRef | undefined;
  /**
   * The image is that of an "Image to display" step that says `live`: while a setting the composite shows is
   * being changed, the picture beside the composite is of this image, where it can be worked out in the browser.
   */
  readonly live: boolean;
  /** The interior steps whose status lines to show, in order; each is named by the output that was connected. */
  readonly status: readonly OutputRef[];
}

/**
 * What a composite step shows on itself, read from the display steps inside it: the image connected to the
 * first "Image to display" step (in layout order) that has one, and everything connected to a "Status to
 * display" step. Without an image on display, a composite whose only port out is an image shows that image:
 * the picture is what the step makes, so it needs no display step to say so.
 */
export function compositeDisplay({ graph, layout }: DeepReadonly<CompositeParams>): CompositeDisplay {
  let image: OutputRef | undefined;
  let live = false;
  const status: OutputRef[] = [];
  for (const id of layoutOrder(graph, layout)) {
    const node = nodeAt(graph, id);
    const tool = node?.tool;
    if (tool !== DISPLAY_IMAGE.id && tool !== DISPLAY_STATUS.id) continue;
    for (const edge of Object.values(graph.edges)) {
      if (edge.to.node !== id) continue;
      if (tool !== DISPLAY_IMAGE.id) status.push({ ...edge.from });
      else if (!image) {
        image = { ...edge.from };
        live = node?.tool === DISPLAY_IMAGE.id && node.params.live === true;
      }
    }
  }
  return { image: image ?? onlyImageOut(graph), live, status };
}

/**
 * The image that leaves a composite, when it has a single Output step and one line ends on it carrying what
 * may be an image: not a set gathered from several lines, and not a port that says it is no image. Lines from
 * an Input step or another composite are taken as they come; what they carry is told where it is shown.
 */
function onlyImageOut(graph: Graph): OutputRef | undefined {
  const outputs = Object.entries(graph.nodes).filter(([, node]) => node.tool === OUTPUT.id);
  const output = outputs.length === 1 ? outputs[0] : undefined;
  if (!output) return undefined;
  const arriving = Object.values(graph.edges).filter((edge) => edge.to.node === output[0]);
  const from = arriving.length === 1 ? arriving[0]?.from : undefined;
  if (!from) return undefined;
  const source = nodeAt(graph, from.node);
  if (!source) return undefined;
  if (source.tool !== COMPOSITE.id && source.tool !== INPUT.id) {
    const port = portsOf(source).outputs.find((candidate) => candidate.id === from.port);
    if (!port || port.notImage === true) return undefined;
  }
  return { ...from };
}
