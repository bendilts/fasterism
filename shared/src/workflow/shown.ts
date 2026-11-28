// Which of a step's ports it shows (docs/tools.md, "Ports shown as they come into use").
//
// A few steps have room for more of something than is usually needed: the images of a blend, the choices of a
// Coalesce, the channels of a Common crop. Their ports are all there, always: a tool's are written in its
// definition and a composite's are the Input and Output steps inside it, and every rule about lines, the engine
// and the files on disk go by those. What is decided here is only which of them a step shows, from the lines
// on it:
//
//   an input marked `progressive` (tool/definition.ts; on a composite, the setting of its Input step) is shown
//   once a line ends on it or on the input before it, so a run of them shows the ones in use and one more;
//
//   an output of a composite is not shown while it can give nothing because of an input that is not shown: the
//   steps it comes from need what would arrive there ("Empty inputs": a step whose required input receives
//   nothing gives nothing). So the "Cropped 4" of a Common crop comes with its "Image 4".
//
// A port with a line is always shown, whatever else is so.
import { COMPOSITE, INPUT, OUTPUT } from "../tool/custom.ts";
import type { DeepReadonly } from "../tool/field.ts";
import { findTool } from "../tool/registry.ts";
import type { CompositeParams, ReadonlyStepNode as StepNode } from "./graph.ts";
import { boundaryInputPort, boundaryOutputPort, nodeAt, portsOf, type StepPorts } from "./ports.ts";

/** The lines of a graph, as far as this needs them. */
type Lines = Readonly<
  Record<
    string,
    { readonly from: { readonly node: string; readonly port: string }; readonly to: { readonly node: string; readonly port: string } }
  >
>;

/**
 * The outputs of a composite that can give nothing while nothing arrives on its inputs `absent` (port ids), by
 * port id: those whose Output step is reached by nothing that gives something. A step gives something unless
 * one of its required inputs is reached by nothing that does; an Input step does unless its port is absent; a
 * composite inside is asked the same of what reaches its own inputs. Whether anything is connected to the other
 * inputs is not looked at: this says what follows from the absent ones alone.
 */
export function idleOutputs({ graph }: DeepReadonly<CompositeParams>, absent: ReadonlySet<string>): Set<string> {
  const into = new Map<string, { node: string; port: string }[]>();
  for (const line of Object.values(graph.edges)) {
    const key = `${line.to.node} ${line.to.port}`;
    into.set(key, [...(into.get(key) ?? []), line.from]);
  }
  /** Whether anything that gives something reaches this input. */
  const reached = (node: string, port: string): boolean => (into.get(`${node} ${port}`) ?? []).some((from) => gives(from.node, from.port));
  const idleInside = new Map<string, Set<string>>();
  const known = new Map<string, boolean>();
  const visiting = new Set<string>();
  const gives = (id: string, port: string): boolean => {
    const step = nodeAt(graph, id);
    // (a line from nowhere, or a loop: neither is in a valid workflow, and nothing is hidden for it)
    if (!step || visiting.has(id)) return true;
    if (step.tool === INPUT.id) return !absent.has(boundaryInputPort(id));
    if (step.tool === COMPOSITE.id) {
      let idle = idleInside.get(id);
      if (!idle) {
        visiting.add(id);
        const missing = portsOf(step)
          .inputs.filter((input) => !reached(id, input.id))
          .map((input) => input.id as string);
        visiting.delete(id);
        idleInside.set(id, (idle = idleOutputs(step.params, new Set(missing))));
      }
      return !idle.has(port);
    }
    let given = known.get(id);
    if (given === undefined) {
      visiting.add(id);
      given = (findTool(step.tool) ? portsOf(step).inputs : []).every((input) => input.optional === true || reached(id, input.id));
      visiting.delete(id);
      known.set(id, given);
    }
    return given;
  };
  const idle = new Set<string>();
  for (const [id, step] of Object.entries(graph.nodes)) {
    if (step.tool === OUTPUT.id && !reached(id, OUTPUT.inputs[0].id)) idle.add(boundaryOutputPort(id));
  }
  return idle;
}

/**
 * The ports of a step that it shows, of `ports` (all of them, or as the canvas has them: of the kinds they
 * carry), where lines end on or leave `connected` of them (tool/layout.ts, `connectedPorts`). The same object
 * where it shows them all.
 */
export function shownPorts<Ports extends StepPorts>(ports: Ports, step: StepNode, connected: ReadonlySet<string>): Ports | StepPorts {
  const inputs = ports.inputs.filter((port, index) => {
    if (port.progressive !== true || connected.has(port.id)) return true;
    const before = ports.inputs[index - 1];
    return before === undefined || connected.has(before.id);
  });
  if (inputs.length === ports.inputs.length) return ports;
  if (step.tool !== COMPOSITE.id) return { inputs, outputs: ports.outputs };
  const shown = new Set<string>(inputs.map((port) => port.id));
  const idle = idleOutputs(step.params, new Set(ports.inputs.filter((port) => !shown.has(port.id)).map((port) => port.id as string)));
  // (what could give nothing anyway, with every input there, is no less shown for that)
  const always = idle.size > 0 ? idleOutputs(step.params, new Set()) : idle;
  return { inputs, outputs: ports.outputs.filter((port) => connected.has(port.id) || !idle.has(port.id) || always.has(port.id)) };
}

/** `shownPorts` of a step where it stands: its own ports, and the lines of the graph it is in. */
export function shownPortsAt(step: StepNode, lines: Lines | undefined, id: string): StepPorts {
  const connected = new Set<string>();
  for (const line of Object.values(lines ?? {})) {
    if (line.to.node === id) connected.add(line.to.port);
    if (line.from.node === id) connected.add(line.from.port);
  }
  return shownPorts(portsOf(step), step, connected);
}
