import { computed, inject, Injectable } from '@angular/core';
import { findTool } from '@fasterism/shared/tool/registry';
import { boxes } from '@fasterism/shared/workflow/edit';
import type { ReadonlyStepNode } from '@fasterism/shared/workflow/graph';
import { isNodeId, type FrameId, type NodeId } from '@fasterism/shared/workflow/ids';
import { frameBoxes, type FrameBox, type FrameColour } from '@fasterism/shared/workflow/layout';
import { INPUT, OUTPUT } from '@fasterism/shared/tool/custom';
import type { PortKind } from '@fasterism/shared/tool/definition';
import { effectivePorts, graphKinds, kindMisfits, kindsAt, type GraphKinds } from '@fasterism/shared/workflow/kinds';
import { carried, carriedAt } from '@fasterism/shared/workflow/carried';
import { isBoundary, portsOf, type StepPorts } from '@fasterism/shared/workflow/ports';
import { shownPorts } from '@fasterism/shared/workflow/shown';
import { StepStatuses, type CanvasStatus, type StepDisplay } from '../execution/step-statuses';
import { route, routingInput, type RoutingInput } from './routing/route';
import { reusingMap, sameJson } from './stable';
import { UserFilters } from './user-filters';
import { WorkflowStore } from './workflow-store';

/** What a step shows of how it was generated: the dot in its title bar, and what its last run gave. */
/** Which filters' images each port of a step carries, by port id: only the ports of which that is known. */
export interface StepCarried {
  readonly inputs: Readonly<Record<string, readonly string[]>>;
  readonly outputs: Readonly<Record<string, readonly string[]>>;
}

/** A frame as it is drawn: what it is called, its colour, and the cells it is around. */
export interface DrawnFrame extends FrameBox {
  readonly id: FrameId;
  readonly title: string;
  readonly colour: FrameColour;
}

export interface StepRun {
  readonly status: CanvasStatus;
  readonly shown: StepDisplay;
}

function sameRoutingInput(a: RoutingInput, b: RoutingInput): boolean {
  return a === b || (a.columns === b.columns && sameJson([...a.cells], [...b.cells]) && sameJson(a.edges, b.edges));
}

/**
 * What is on the canvas, taken apart once for everything that draws it.
 *
 * The store's `workflow` is a new object after every edit, whatever the edit changed, but the parts an edit
 * left alone are the very objects they were: changing a setting keeps the layout and the lines, and every
 * step but the one. So nothing that draws the canvas reads `workflow` itself. It reads the part it is about
 * here, and is done again only when that part is another one: after a change to a setting, no line is routed
 * and no other step is looked at.
 *
 * What is worked out for every step (its ports, its name, what it shows of its run) is worked out here for
 * all of them together, as a map, in which the entry of a step that came out as before is the object it was.
 */
@Injectable({ providedIn: 'root' })
export class Canvas {
  private readonly store = inject(WorkflowStore);
  private readonly statuses = inject(StepStatuses);
  private readonly userFilters = inject(UserFilters);

  /** Where the steps are. The same object for as long as no step is added, removed or moved. */
  readonly layout = computed(() => this.store.workflow().layout);
  /** The lines. The same object for as long as none is drawn, moved or removed. */
  readonly edges = computed(() => this.store.workflow().graph.edges);
  /** The steps, by id. Another object after any change to a step, but each step in it that did not change is the one it was. */
  readonly nodes = computed(() => this.store.workflow().graph.nodes);

  /** The cell of every step that is in the layout, and how many rows it spans from there. */
  readonly places = computed(() => boxes(this.layout()));

  /** The frames (docs/canvas.md, "Frames"), each the object it was for as long as it says the same. */
  readonly frames = reusingMap<FrameId, DrawnFrame>(() => {
    const layout = this.layout();
    return [...frameBoxes(layout)].flatMap(([id, box]) => {
      const frame = layout.frames?.[id];
      return frame ? [[id, { id, title: frame.title, colour: frame.colour, ...box }] as const] : [];
    });
  }, sameJson);

  /**
   * What the ports of the steps on the canvas carry, one file or a set, as the whole document makes it
   * (shared/src/workflow/kinds.ts): inside a composite, what arrives on its ports outside counts too.
   */
  readonly kinds = computed((): GraphKinds => {
    const graph = { nodes: this.nodes(), edges: this.edges() };
    const path = this.store.path().map((level) => level.id);
    return (path.length > 0 ? kindsAt(graphKinds(this.store.shown().graph), path) : undefined) ?? graphKinds(graph);
  });
  /** What arrives from outside on each Input step of the canvas, for the rules of drawing a line (connect.ts). */
  readonly outer = computed((): ((inputStep: string) => PortKind | undefined) => {
    const kinds = this.kinds();
    return (id) => kinds.output(id, INPUT.outputs[0].id);
  });
  /** The steps of the canvas that are run over a set: each gives a set on every output. */
  readonly mapped = computed(
    (): ReadonlySet<NodeId> => {
      const kinds = this.kinds();
      return new Set(Object.keys(this.nodes()).filter((id): id is NodeId => isNodeId(id) && kinds.mapped(id) !== undefined));
    },
    { equal: (a, b) => a.size === b.size && [...a].every((id) => b.has(id)) },
  );
  /** The lines of the canvas that carry a set into an input that takes one file, each with what is wrong with it. */
  readonly misfits = computed(() => kindMisfits({ nodes: this.nodes(), edges: this.edges() }, this.kinds()));

  /**
   * What each step's ports were found to be: they follow from the step alone, so they are found once for each
   * step as it is. Not so for an Input or Output step of a composite, whose port takes its kind from what its
   * lines lead to: those are looked at every time.
   */
  readonly #portsOf = new WeakMap<ReadonlyStepNode, StepPorts>();
  /**
   * The ports every step shows, each of the kind of what it carries as the workflow is (`kinds`): a set where its
   * step is run over one. Of a run of ports that come into use one by one, the ones in use and one more
   * (shared/src/workflow/shown.ts): a port with a line is always among them, so every line has its two ends here.
   */
  readonly ports = reusingMap<NodeId, StepPorts>(() => {
    const nodes = this.nodes();
    const graph = { nodes, edges: this.edges() };
    const kinds = this.kinds();
    const connected = new Map<string, Set<string>>();
    const none: ReadonlySet<string> = new Set();
    const join = (node: string, port: string) => connected.set(node, (connected.get(node) ?? new Set<string>()).add(port));
    for (const edge of Object.values(graph.edges)) {
      join(edge.from.node, edge.from.port);
      join(edge.to.node, edge.to.port);
    }
    return Object.entries(nodes).flatMap(([id, node]) => {
      if (!isNodeId(id)) return [];
      if (isBoundary(node)) return [[id, effectivePorts(portsOf(node, { graph, id }), id, kinds, node.tool === OUTPUT.id)] as const];
      let ports = this.#portsOf.get(node);
      if (!ports) this.#portsOf.set(node, (ports = portsOf(node)));
      return [[id, shownPorts(effectivePorts(ports, id, kinds), node, connected.get(id) ?? none)] as const];
    });
  }, sameJson);

  /**
   * Which of the user's filters what each port carries was taken through (shared/src/workflow/carried.ts), as
   * the whole document makes it: inside a composite, what arrives on its ports outside counts too. Only the
   * steps with a port of which it is known are in it.
   */
  readonly carried = reusingMap<NodeId, StepCarried>(() => {
    const filters = this.userFilters.filters();
    const ports = this.ports();
    if (filters.length === 0) return [];
    const path = this.store.path().map((level) => level.id);
    const names =
      (path.length > 0 ? carriedAt(this.store.shown().graph, path, filters) : undefined) ??
      carried({ nodes: this.nodes(), edges: this.edges() }, filters);
    const named = (id: NodeId, side: readonly { readonly id: string }[], of: (node: string, port: string) => readonly string[]) => {
      const found: Record<string, readonly string[]> = {};
      for (const port of side) {
        const names = of(id, port.id);
        if (names.length > 0) found[port.id] = names;
      }
      return found;
    };
    return [...ports].flatMap(([id, { inputs, outputs }]) => {
      const step = { inputs: named(id, inputs, names.input), outputs: named(id, outputs, names.output) };
      return Object.keys(step.inputs).length + Object.keys(step.outputs).length > 0 ? [[id, step] as const] : [];
    });
  }, sameJson);

  /** What every step is called: its name, or else its tool's. */
  readonly names = reusingMap<NodeId, string>(
    () =>
      Object.entries(this.nodes()).flatMap(([id, node]) =>
        isNodeId(id) ? [[id, node.label ?? findTool(node.tool)?.name ?? id] as const] : [],
      ),
    Object.is,
  );

  /** What the lines' router is given: where the steps are, and which port rows the lines join. */
  private readonly routingInput = computed(() => routingInput(this.layout(), this.edges(), this.ports()), { equal: sameRoutingInput });
  /** Where the lines run (routing/route.ts): depends on the layout, the lines and the ports alone, not on anything measured. */
  readonly routing = computed(() => route(this.routingInput()));

  /** What every step shows of how it was generated (StepStatuses), by step. */
  readonly runs = reusingMap<NodeId, StepRun>(
    () =>
      Object.keys(this.nodes()).flatMap((id) => {
        if (!isNodeId(id)) return [];
        const path = this.store.pathTo(id);
        return [[id, { status: this.statuses.of(path), shown: this.statuses.shown(path) }] as const];
      }),
    sameJson,
  );

  /** A port by name, for where it is not seen next to its step: "Select by header › Files". */
  portName(ref: { readonly node: NodeId; readonly port: string }): string {
    const ports = this.ports().get(ref.node);
    const port = [...(ports?.inputs ?? []), ...(ports?.outputs ?? [])].find((candidate) => candidate.id === ref.port);
    return `${this.nameOf(ref.node)} › ${port?.label ?? ref.port}`;
  }

  /** What a step is called, also one that is not there (any more): then its id. */
  nameOf(id: NodeId): string {
    return this.names().get(id) ?? id;
  }
}
