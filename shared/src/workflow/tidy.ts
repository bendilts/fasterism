// "Clean up": a new layout for a workflow, computed from its graph alone. Only the layout changes.
//
// This is layered graph drawing (Sugiyama's method, as in dot and ELK), fitted to a grid that holds one step
// per cell and whose lines leave a step to the right and enter one from the left:
//
//   1. Columns. A step goes one column past the last step it reads (longest path), so no line runs back to
//      the left. Steps with room to spare (a source that is read late) are then moved towards what they are
//      connected to, as long as that makes the lines shorter in total (the lines of one output counted as
//      the one line they are drawn as, up to the furthest step it reaches).
//   2. Order within a column. A line that passes columns gets a placeholder in each of them, so that every
//      line joins neighbouring columns; all lines from one output share theirs, as they share their trunk
//      when drawn. Sweeps over the columns then sort each by the average position of what its steps are
//      connected to in the column before (the barycenter heuristic), and swap neighbours where that removes
//      crossings, keeping the order with the fewest crossings seen.
//   3. Rows. Lines are picked to be straight: between every two columns as many as can be without two of
//      them crossing, each step being on at most one such line to its left and one to its right (the
//      alignment of Brandes and Köpf), a line between neighbours rather than a long one, and one into a
//      step's first input rather than one into a later input. What they join
//      is a chain, which gets one row: the topmost that the order of the columns allows, so parallel chains
//      end up on rows of their own, packed. Chains are then moved towards what their other lines join, as
//      far as there is room. A placeholder is an empty cell in the result, which the line runs straight
//      through; rows that hold nothing else are left out. A step is as many rows tall as it spans (the layout
//      says; Clean up does not change it), so a chain goes under the whole of each step above it, and what is
//      under a short step moves up beside a tall one in the next column.
//
// What is to be on one row above all is a lane: the steps that pass the same image (or set) on, each reading
// on its main input what the one before gives (`lanesOf`). A line along a lane counts for several others where
// the straight lines are picked, so the work on one channel stays on its row from its frames to where it is
// combined; a line from one lane to another is never made straight; and the lanes are under each other as
// wholes (`laneOrder`): each has rows of its own, under everything the lanes above it have in the columns it
// runs through (not under what they have elsewhere: a lane that ends early is not pushed down by a tall step
// far to its right), and starts lower than the lane above it starts, so that the channels never overlap and
// are never one after the other along a row. They are in the order of the user's filters (the app's settings, where `tidyLayout` is given them): a
// lane with a step that says its filter (a composite that shows a filter choice, a step with a setting
// `filter`), or that carries on the image of one, is above every lane whose filter comes later in that list.
//
// A frame (docs/canvas.md, "Frames") keeps what is in it: its steps are a block of rows of their own, as the
// lanes of a filter are, that nothing else is in from the frame's first column to its last, and the frame is
// then the rectangle around them. A lane is cut where it crosses a frame's edge, and goes on in the row it was
// in where it can. Parts that have steps of one frame are laid out together, a step of a frame that no line
// joins to anything stays in it, and a frame with nothing in it goes under everything, as large as it was.
// A frame whose work is on one of the user's filters (what it passes on carries that filter and no other: `sole`)
// is a lane of that filter: such frames are in the order of the filters, and each is under all that those of
// another filter have, wherever they are, so that the channels are under each other and never side by side.
//
// Parts of the workflow that no line joins are laid out one by one and put under each other, in the order
// they were in; steps with no line at all go into rows at the bottom.
//
// Inside a composite, the Input steps are all put in the first column and the Output and display steps in the
// last (where the standard workflows have them), one column for the whole canvas, and within such a column
// they keep the order they had (the layout's reading order): that order is the order of the composite's
// ports (ports.ts), which Clean up must not change. It holds across the parts too, and for an Input or
// Output step with no line: parts whose Input or Output steps come between those of another cannot be put
// under each other, so they are laid out together as one part, and the steps with no line along with them.
import type { UserFilter } from "../filters.ts";
import { DISPLAY_IMAGE, DISPLAY_STATUS, INPUT, OUTPUT } from "../tool/custom.ts";
import { carried, filterOf } from "./carried.ts";
import { consistencyErrors } from "./consistency.ts";
import { extended, positions, type WorkflowEdit } from "./edit.ts";
import type { Graph } from "./graph.ts";
import type { ColumnId, FrameId, NodeId, RowId } from "./ids.ts";
import { frameBoxes, framedSteps, framesOf, keptSpans, spanOf, type Frame, type Layout, type ReadonlyLayout } from "./layout.ts";
import type { DeepReadonly } from "../tool/field.ts";
import { isDisplay, portsOf } from "./ports.ts";
import type { ReadonlyWorkflow } from "./workflow.ts";

/** A line, as far as the layout cares: which steps it joins, and how far down each of them its port is (0 to 1). */
interface Wire {
  readonly from: Step;
  readonly to: Step;
  /** The output it starts on: lines from one output are drawn as one, with forks. */
  readonly net: string;
  readonly fromAt: number;
  readonly toAt: number;
  /** Which of its step's inputs it ends on, counted from 0. */
  readonly toIndex: number;
  /** Which of its step's outputs it starts on, counted from 0. */
  readonly fromIndex: number;
}

interface Step {
  readonly id: NodeId;
  /** Where it is now, and how many rows it spans. */
  readonly column: number;
  readonly row: number;
  readonly span: number;
  /** Its place in the layout's reading order (column by column), which is the order of a composite's ports. */
  readonly rank: number;
  /** Whether it is a display step: its lines say what the composite shows, and are not where the images go. */
  readonly display: boolean;
  /** 1 for an Input step, 2 for an Output or display step: those keep their column and their order (see PINNED); 0 for any other step. */
  readonly kind: number;
  ins: Wire[];
  outs: Wire[];
  /** The steps it reads and the steps that read it, each once. */
  before: Step[];
  after: Step[];
  /** For each of its outputs that has lines, the steps they go to. */
  nets: Step[][];
  /** Kept in its column: an Input step in the first, an Output or display step in the last. */
  fixed: boolean;
  layer: number;
  /**
   * The lane it is in (`lanesOf`): the same number for the steps that pass the same image on, as far as they
   * are in one frame (or in none): a lane ends at a frame's edge, and another goes on from there.
   */
  lane: number;
  /** The lane it is in whatever the frames: what `lane` would be without them. */
  course: number;
  /** The frame it is in, if it is in one. */
  readonly frame: FrameId | undefined;
  /**
   * The one filter its frame is for (`soleFilters`), as the place of that filter in the user's list; undefined
   * for a step in no frame, or in one that passes on the images of several filters or of none.
   */
  readonly sole: number | undefined;
  /**
   * Which of the user's filters its image was taken through, as the place of that filter in their list: what
   * the step says itself (`filterOf`), or else that of what it reads on its main input (`lanesOf`). Undefined where nothing says.
   */
  band: number | undefined;
  /** How many inputs and outputs it has. */
  ports: { inputs: number; outputs: number };
}

/**
 * Puts every step in its lane. A step carries on what it reads on its main input (the first of its inputs that
 * has a line), and of the steps that carry on what one step gives, one is in the lane of that step: the one
 * from which it is carried on furthest (so the step that makes something else of an image, its statistics,
 * a mask, does not take the image's lane), or of several such one of the same filter as that step before one
 * of another, and then the first by its id: not by where it is, so
 * that cleaning up what was cleaned up changes nothing. The
 * others start lanes of their own, as every step does that reads nothing. So a chain of steps on one image is a lane, three channels read from one set of frames are
 * three, and what combines them goes on in the lane of its first.
 */
function lanesOf(steps: readonly Step[]): void {
  steps.forEach((step, index) => (step.lane = index));
  const mainIn = (step: Step): Wire | undefined => [...step.ins].sort((a, b) => a.toIndex - b.toIndex)[0];
  /** How many steps carry on what a step gives, one after the other. */
  const reach = new Map<Step, number>();
  const reachOf = (step: Step): number => {
    const known = reach.get(step);
    if (known !== undefined) return known;
    reach.set(step, 0); // (there are no loops; were there one, it ends here)
    const far = Math.max(0, ...step.outs.filter((wire) => mainIn(wire.to) === wire).map((wire) => 1 + reachOf(wire.to)));
    reach.set(step, far);
    return far;
  };
  /** Which of the user's filters what an output gives was taken through, by output (the `net` of its lines). */
  const given = new Map<string, number | undefined>();
  // in an order in which a step comes after what it reads, so that a lane is handed on from its start
  const waiting = new Map(steps.map((step) => [step, step.before.length]));
  const ready = steps.filter((step) => step.before.length === 0);
  for (const step of ready) {
    const main = mainIn(step);
    // The filter of what it gives on each output: its own, if it says one; of a step that passes several images
    // through side by side (as many outputs as inputs: a common crop), what arrives on the input of that place;
    // or else what arrives on its main input, which is then the step's too.
    const own = step.band;
    step.band ??= main && given.get(main.net);
    const through = step.ports.inputs > 1 && step.ports.inputs === step.ports.outputs;
    for (const wire of step.outs) {
      const beside = through ? step.ins.find((arriving) => arriving.toIndex === wire.fromIndex) : undefined;
      given.set(wire.net, own ?? (through ? beside && given.get(beside.net) : step.band));
    }
    if (main) {
      // (of those from which it is carried on equally far, one of the filter of the step they read before one
      // of another: the red that a common crop gives does not take the hydrogen's lane from the hydrogen)
      const other = (wire: Wire): number => {
        const [from, to] = [wire.from.band, wire.to.band ?? given.get(wire.net)];
        return Number(from !== undefined && to !== undefined && from !== to);
      };
      const first = main.from.outs
        .filter((wire) => mainIn(wire.to) === wire)
        .sort(
          (a, b) =>
            reachOf(b.to) - reachOf(a.to) ||
            Number(a.to.display) - Number(b.to.display) ||
            other(a) - other(b) ||
            (a.to.id < b.to.id ? -1 : 1),
        )[0];
      if (first === main) step.lane = main.from.lane;
    }
    for (const next of step.after) {
      const left = (waiting.get(next) ?? 0) - 1;
      waiting.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
}

const PINNED = new Map<string, number>([
  [INPUT.id, 1],
  [OUTPUT.id, 2],
  [DISPLAY_IMAGE.id, 2],
  [DISPLAY_STATUS.id, 2],
]);

/** The lines of each output among `wires`. */
function byNet(wires: readonly Wire[]): Wire[][] {
  const nets = new Map<string, Wire[]>();
  for (const wire of wires) nets.set(wire.net, [...(nets.get(wire.net) ?? []), wire]);
  return [...nets.values()];
}

/**
 * The one filter each frame is for, as its place among `filters`: the frames whose steps pass on to the steps
 * outside what was taken through one filter and no other (what the lines that leave the frame carry, as the
 * ports' dots say: `carried`; of a frame that no line leaves, what its steps give). So a frame with the work on
 * one channel is of that channel, also where a step in it works on another channel's image for it (a mask made
 * of the hydrogen for the sulphur); the frame the channels are made in, or combined in, is of no one filter.
 */
function soleFilters(graph: Laid["graph"], framed: ReadonlyMap<NodeId, FrameId>, filters: readonly UserFilter[]): Map<FrameId, number> {
  const sole = new Map<FrameId, number>();
  if (framed.size === 0 || filters.length === 0) return sole;
  const carries = carried(graph, filters);
  const leaving = new Map<FrameId, Set<string>>();
  const given = new Map<FrameId, Set<string>>();
  const add = (to: Map<FrameId, Set<string>>, frame: FrameId, names: readonly string[]): void => {
    const set = to.get(frame) ?? new Set<string>();
    to.set(frame, set);
    for (const name of names) set.add(name);
  };
  for (const edge of Object.values(graph.edges)) {
    const frame = framed.get(edge.from.node);
    if (frame !== undefined && framed.get(edge.to.node) !== frame) add(leaving, frame, carries.output(edge.from.node, edge.from.port));
  }
  for (const [id, frame] of framed) {
    const node = graph.nodes[id];
    if (!node || leaving.has(frame)) continue;
    for (const port of portsOf(node, { graph, id }).outputs) add(given, frame, carries.output(id, port.id));
  }
  for (const frame of new Set(framed.values())) {
    const names = [...(leaving.get(frame) ?? given.get(frame) ?? [])];
    const place = filters.findIndex((filter) => filter.name === names[0]);
    if (names.length === 1 && place >= 0) sole.set(frame, place);
  }
  return sole;
}

/** The steps of a workflow with the lines between them. Lines that close a loop are left out (there should be none). */
function stepsOf({ graph, layout }: Laid, filters: readonly UserFilter[]): Step[] {
  const steps = new Map<string, Step>();
  const fraction = new Map<string, number>();
  const inputIndex = new Map<string, number>();
  const outputIndex = new Map<string, number>();
  const framed = framedSteps(layout);
  const sole = soleFilters(graph, framed, filters);
  for (const [id, at] of positions(layout)) {
    const node = graph.nodes[id];
    if (!node) continue;
    steps.set(id, {
      id,
      ...at,
      span: spanOf(layout, id),
      rank: steps.size,
      kind: PINNED.get(node.tool) ?? 0,
      display: isDisplay(node),
      ins: [],
      outs: [],
      before: [],
      after: [],
      nets: [],
      fixed: false,
      layer: 0,
      lane: 0,
      course: 0,
      frame: framed.get(id),
      sole: sole.get(framed.get(id) ?? "frame_"),
      ports: { inputs: 0, outputs: 0 },
      // (not an Input, Output or display step: those have an order of their own to keep)
      band: PINNED.has(node.tool) ? undefined : filterOf(node, filters),
    });
    const { inputs, outputs } = portsOf(node, { graph, id });
    inputs.forEach((port, index) => {
      fraction.set(`${id} ${port.id}`, (index + 1) / (inputs.length + 1));
      inputIndex.set(`${id} ${port.id}`, index);
    });
    outputs.forEach((port, index) => {
      fraction.set(`${id} ${port.id}`, (index + 1) / (outputs.length + 1));
      outputIndex.set(`${id} ${port.id}`, index);
    });
    const made = steps.get(id);
    if (made) made.ports = { inputs: inputs.length, outputs: outputs.length };
  }
  const reads = new Map<Step, Wire[]>();
  for (const edge of Object.values(graph.edges)) {
    const from = steps.get(edge.from.node);
    const to = steps.get(edge.to.node);
    if (!from || !to || from === to) continue;
    const net = `${edge.from.node} ${edge.from.port}`;
    const end = `${edge.to.node} ${edge.to.port}`;
    const wire: Wire = {
      from,
      to,
      net,
      fromAt: fraction.get(net) ?? 0.5,
      toAt: fraction.get(end) ?? 0.5,
      toIndex: inputIndex.get(end) ?? 0,
      fromIndex: outputIndex.get(net) ?? 0,
    };
    reads.set(from, [...(reads.get(from) ?? []), wire]);
  }
  // depth first: a line to a step that is still being visited closes a loop
  const state = new Map<Step, "open" | "done">();
  const visit = (step: Step): void => {
    state.set(step, "open");
    for (const wire of reads.get(step) ?? []) {
      const seen = state.get(wire.to);
      if (seen === "open") continue;
      step.outs.push(wire);
      wire.to.ins.push(wire);
      if (seen === undefined) visit(wire.to);
    }
    state.set(step, "done");
  };
  for (const step of steps.values()) if (!state.has(step)) visit(step);
  for (const step of steps.values()) {
    step.before = [...new Set(step.ins.map((wire) => wire.from))];
    step.after = [...new Set(step.outs.map((wire) => wire.to))];
    step.nets = byNet(step.outs).map((wires) => wires.map((wire) => wire.to));
  }
  const all = [...steps.values()];
  lanesOf(all);
  for (const step of all) step.course = step.lane;
  // A lane is of one frame: where it goes into one or out of one, the rest of it is a lane of its own.
  if (framed.size > 0) {
    const cut = new Map<string, number>();
    let next = all.length;
    for (const step of all) {
      if (step.frame === undefined) continue;
      const key = `${step.course} ${step.frame}`;
      const lane = cut.get(key) ?? next++;
      cut.set(key, lane);
      step.lane = lane;
    }
  }
  return all;
}

/** The steps joined by lines, directly or through others, as one group each, in the layout's reading order; steps with no line are not in any. */
function components(steps: readonly Step[]): Step[][] {
  const groups: Step[][] = [];
  const seen = new Set<Step>();
  for (const start of steps) {
    if (seen.has(start) || start.before.length + start.after.length === 0) continue;
    const group = [start];
    seen.add(start);
    for (const step of group) {
      for (const next of [...step.before, ...step.after]) {
        if (seen.has(next)) continue;
        seen.add(next);
        group.push(next);
      }
    }
    groups.push(group);
  }
  return groups;
}

/** The first and the second of two steps or parts in reading order: by row, then by place in the layout. */
function topmost(steps: readonly Step[]): [number, number] {
  return [Math.min(...steps.map((step) => step.row)), Math.min(...steps.map((step) => step.rank))];
}

/** A part of the workflow that is laid out by itself. `anchored`: it has Input, Output or display steps, which have their columns, so it is not moved as a whole. */
interface Part {
  readonly steps: Step[];
  readonly anchored: boolean;
}

/**
 * The parts to lay out, in the order they go under each other: the components, in the order they were in,
 * except where that would change the order of the Input steps in their column, or of the Output and display
 * steps in theirs. A part goes above another if its Input (or Output) steps come before the other's; parts
 * that would each have to be above the other (their steps alternate, or the Input steps say one thing and the
 * Output steps another) are made one part, in which `keepPinnedOrder` keeps every such step in its place. The
 * Input, Output and display steps that have no line are a part too (one for all of them, so they share rows).
 */
function partsOf(steps: readonly Step[]): Part[] {
  const units = components(steps);
  const unjoined = steps.filter((step) => step.kind > 0 && step.before.length + step.after.length === 0);
  if (unjoined.length > 0) units.push(unjoined);
  // The steps of a frame that no line joins to anything stay with it: a unit of their own, which is laid out
  // with whatever else is in the frame (below).
  const loose = new Map<FrameId, Step[]>();
  for (const step of steps) {
    if (step.frame === undefined || step.kind > 0 || step.before.length + step.after.length > 0) continue;
    loose.set(step.frame, [...(loose.get(step.frame) ?? []), step]);
  }
  units.push(...loose.values());
  const unitOf = new Map<Step, number>();
  units.forEach((unit, index) => unit.forEach((step) => unitOf.set(step, index)));

  // below[a] has b: a has an Input (or Output) step that comes right before one of b, so a goes above b
  const below = units.map(() => new Set<number>());
  // (and units with steps of one frame are each below the other, which makes them one part)
  const framing = new Map<FrameId, number>();
  for (const step of steps) {
    const unit = unitOf.get(step);
    if (step.frame === undefined || unit === undefined) continue;
    const other = framing.get(step.frame);
    if (other === undefined) framing.set(step.frame, unit);
    else if (other !== unit) {
      below[other]?.add(unit);
      below[unit]?.add(other);
    }
  }
  for (const kind of [1, 2]) {
    const pinned = steps.filter((step) => step.kind === kind).sort((a, b) => a.rank - b.rank);
    pinned.forEach((step, index) => {
      const next = pinned[index + 1];
      const from = unitOf.get(step);
      const to = next && unitOf.get(next);
      if (from !== undefined && to !== undefined && from !== to) below[from]?.add(to);
    });
  }
  // Units that are below each other, directly or through others, become one part: named by the first of them.
  const reach = units.map((_, start) => {
    const seen = new Set([start]);
    for (const unit of seen) for (const next of below[unit] ?? []) seen.add(next);
    return seen;
  });
  const partOf = units.map((_, index) => index);
  units.forEach((_, index) => {
    for (let earlier = 0; earlier < index; earlier++) {
      if (reach[index]?.has(earlier) && reach[earlier]?.has(index)) {
        partOf[index] = partOf[earlier] ?? earlier;
        break;
      }
    }
  });
  const parts = new Map<number, Step[]>();
  units.forEach((unit, index) => {
    const part = partOf[index] ?? index;
    parts.set(part, [...(parts.get(part) ?? []), ...unit]);
  });
  const above = new Map<number, Set<number>>([...parts.keys()].map((part) => [part, new Set<number>()]));
  below.forEach((others, index) => {
    for (const other of others) if (partOf[index] !== partOf[other]) above.get(partOf[other] ?? other)?.add(partOf[index] ?? index);
  });

  // The parts in the order they were in, each after those that go above it. There is always one with none
  // left above it: no two are below each other any more.
  const ordered: Part[] = [];
  while (parts.size > 0) {
    let first: number | undefined;
    let best: [number, number] | undefined;
    for (const [part, members] of parts) {
      if ([...(above.get(part) ?? [])].some((other) => parts.has(other))) continue;
      const at = topmost(members);
      if (best === undefined || at[0] < best[0] || (at[0] === best[0] && at[1] < best[1])) [first, best] = [part, at];
    }
    if (first === undefined) break;
    const members = parts.get(first) ?? [];
    ordered.push({ steps: members, anchored: members.some((step) => step.kind > 0) });
    parts.delete(first);
  }
  return ordered;
}

/** Everything that has to move along when `start` moves one way: the steps right next to it on that side, and so on. */
function movedWith(start: Step, direction: 1 | -1): Set<Step> {
  const set = new Set([start]);
  for (const step of set) {
    for (const next of direction === 1 ? step.after : step.before) {
      if ((next.layer - step.layer) * direction === 1) set.add(next);
    }
  }
  return set;
}

/** Stage 1, first half: every step of a part one column past the last step it reads (`layer`, counted from 0), and which of them have a column of their own. */
function longestPath(group: readonly Step[]): void {
  // the steps are taken in an order in which each comes after everything it reads
  const waiting = new Map(group.map((step) => [step, step.before.length]));
  const ready = group.filter((step) => step.before.length === 0);
  for (const step of ready) {
    for (const next of step.after) {
      next.layer = Math.max(next.layer, step.layer + 1);
      const left = (waiting.get(next) ?? 0) - 1;
      waiting.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
  for (const step of group) step.fixed = (step.kind === 1 && step.before.length === 0) || (step.kind > 1 && step.after.length === 0);
}

/** Whether a step is kept in the last column: an Output or display step. */
const isEnd = (step: Step): boolean => step.fixed && step.kind > 1;

/**
 * Stage 1, second half: the Output and display steps go to the column `last` (the same for the whole canvas,
 * see tidiedOnce), and steps with room to spare move towards what they are connected to, though never past
 * that column. A part that is not `anchored` then starts in the first column.
 */
function assignColumns({ steps: group, anchored }: Part, last: number): void {
  for (const step of group) if (isEnd(step)) step.layer = last;

  // Shorter lines: a set of steps moves one column over whenever that makes the lines shorter in total.
  // The total only ever goes down, so this ends.
  const length = (): number =>
    group.reduce((sum, step) => sum + step.nets.reduce((part, net) => part + Math.max(...net.map((to) => to.layer)) - step.layer, 0), 0);
  for (let moved = true; moved;) {
    moved = false;
    for (const start of group) {
      for (const direction of [1, -1] as const) {
        const set = movedWith(start, direction);
        if (
          [...set].some((step) => step.fixed || (direction === -1 && step.before.length === 0) || (direction === 1 && step.layer >= last))
        )
          continue;
        const was = length();
        for (const step of set) step.layer += direction;
        if (length() < was) moved = true;
        else for (const step of set) step.layer -= direction;
      }
    }
  }
  if (anchored) return;
  const first = Math.min(...group.map((step) => step.layer));
  for (const step of group) step.layer -= first;
}

/**
 * The columns of the steps of a frame that no line joins to anything: in the frame's columns as the steps that
 * are joined have them, from its first on, side by side as they were (and those of a frame that has no other
 * steps from the first column on).
 */
function placeLoose(group: readonly Step[]): void {
  const isLoose = (step: Step): boolean => step.kind === 0 && step.before.length + step.after.length === 0;
  const frames = new Set(group.flatMap((step) => (step.frame !== undefined && isLoose(step) ? [step.frame] : [])));
  for (const frame of frames) {
    const members = group.filter((step) => step.frame === frame);
    const joined = members.filter((step) => !isLoose(step)).map((step) => step.layer);
    const [from, to] = joined.length > 0 ? [Math.min(...joined), Math.max(...joined)] : [0, Infinity];
    const loose = members.filter(isLoose);
    const columns = [...new Set(loose.map((step) => step.column))].sort((a, b) => a - b);
    for (const step of loose) step.layer = Math.min(to, from + columns.indexOf(step.column));
  }
}

/** What stages 2 and 3 place: a step, or the placeholder of a line where it passes a column. */
interface Vertex {
  readonly step: Step | undefined;
  /** What the first order goes by: the row the step is in now. */
  readonly key: number;
  /** Its column. */
  readonly layer: number;
  ins: Link[];
  outs: Link[];
  /** Its place in its column, counted from the top. */
  pos: number;
  /** The lane it is of: its step's, or for a placeholder that of the step whose line it is. */
  readonly lane: number;
}

/** A line, or a piece of one, from one column to the next. */
interface Link {
  readonly from: Vertex;
  readonly to: Vertex;
  readonly fromAt: number;
  readonly toAt: number;
  /** How much it matters that this piece is short. */
  readonly weight: number;
  /** Which input the line ends on, counted from 0 (the first of them, for a trunk). */
  readonly main: number;
  /** What it counts for where it crosses another line. A line to a display step counts half: better it crosses than a line the images take. */
  readonly crossing: number;
  /** It runs along a lane: from a step to the one that carries on what it gives (or a piece of that line). */
  readonly lane: boolean;
}

function layersOf(group: readonly Step[]): Vertex[][] {
  const layers: Vertex[][] = [];
  const vertex = (step: Step | undefined, layer: number, key: number, lane: number): Vertex => {
    const made: Vertex = { step, key, layer, ins: [], outs: [], pos: 0, lane };
    (layers[layer] ??= []).push(made);
    return made;
  };
  const link = (from: Vertex, to: Vertex, fromAt: number, toAt: number, weight: number, main: number, lane: boolean): void => {
    const made: Link = { from, to, fromAt, toAt, weight, main, crossing: to.step?.display ? 0.5 : 1, lane };
    from.outs.push(made);
    to.ins.push(made);
  };
  const of = new Map(group.map((step) => [step, vertex(step, step.layer, step.row, step.lane)]));
  for (const step of group) {
    const source = of.get(step);
    for (const wires of byNet(step.outs)) {
      const fromAt = wires[0]?.fromAt ?? 0.5;
      const far = Math.max(...wires.map((wire) => wire.to.layer));
      const main = Math.min(...wires.map((wire) => wire.toIndex));
      // the trunk: one placeholder in every column the net passes
      const trunk = new Map<number, Vertex | undefined>([[step.layer, source]]);
      for (let layer = step.layer + 1; layer < far; layer++) {
        const previous = trunk.get(layer - 1);
        const placeholder = vertex(undefined, layer, step.row, step.lane);
        // (the trunk is of the lane as far as the step that carries the lane on is still ahead)
        const ahead = wires.some((wire) => wire.to.lane === step.lane && wire.to.layer > layer);
        if (previous) link(previous, placeholder, previous === source ? fromAt : 0.5, 0.5, previous === source ? 2 : 8, main, ahead);
        trunk.set(layer, placeholder);
      }
      for (const wire of wires) {
        const from = trunk.get(wire.to.layer - 1);
        const to = of.get(wire.to);
        if (from && to)
          link(from, to, from === source ? fromAt : 0.5, wire.toAt, from === source ? 1 : 2, wire.toIndex, wire.to.lane === step.lane);
      }
    }
  }
  for (let index = 0; index < layers.length; index++) {
    const layer = (layers[index] ??= []);
    layer.sort((a, b) => a.key - b.key || Number(!a.step) - Number(!b.step) || (a.step?.rank ?? 0) - (b.step?.rank ?? 0));
    keepPinnedOrder(layer);
    number(layer);
  }
  return layers;
}

function number(layer: readonly Vertex[]): void {
  layer.forEach((vertex, pos) => (vertex.pos = pos));
}

/**
 * Puts the Input steps of a column back in the order they had, in the places they hold now; the same for its
 * Output and display steps; and the steps that are for one of the user's filters in the order of those filters
 * (those of one filter as they are).
 */
function keepPinnedOrder(layer: Vertex[]): void {
  const slots = layer.flatMap((vertex, index) => (vertex.step?.band !== undefined ? [index] : []));
  const banded = slots.flatMap((slot) => layer[slot] ?? []);
  const sorted = banded
    .map((vertex, index) => ({ vertex, index }))
    .sort((a, b) => (a.vertex.step?.band ?? 0) - (b.vertex.step?.band ?? 0) || a.index - b.index);
  slots.forEach((slot, index) => {
    const member = sorted[index]?.vertex;
    if (member) layer[slot] = member;
  });
  for (const kind of [1, 2]) {
    const slots = layer.flatMap((vertex, index) => (vertex.step?.kind === kind ? [index] : []));
    const members = slots.flatMap((slot) => layer[slot] ?? []).sort((a, b) => (a.step?.rank ?? 0) - (b.step?.rank ?? 0));
    slots.forEach((slot, index) => {
      const member = members[index];
      if (member) layer[slot] = member;
    });
  }
}

/** What two lines between the same two columns count for if they cross, and 0 if they do not. */
function crossed(a: Link, b: Link): number {
  const left = a.from.pos + a.fromAt - (b.from.pos + b.fromAt);
  const right = a.to.pos + a.toAt - (b.to.pos + b.toAt);
  return left * right < 0 ? a.crossing * b.crossing : 0;
}

/** How many of the lines from this column to the next cross each other. */
function crossings(layer: readonly Vertex[]): number {
  const links = layer.flatMap((vertex) => vertex.outs);
  let count = 0;
  for (let first = 0; first < links.length; first++) {
    const a = links[first];
    if (!a) continue;
    for (let second = first + 1; second < links.length; second++) {
      const b = links[second];
      if (b) count += crossed(a, b);
    }
  }
  return count;
}

/** How many lines of one step cross lines of another in the same column, on both sides of the column. */
function crossingsBetween(a: Vertex, b: Vertex): number {
  let count = 0;
  for (const mine of a.ins) for (const other of b.ins) count += crossed(mine, other);
  for (const mine of a.outs) for (const other of b.outs) count += crossed(mine, other);
  return count;
}

/** How many other orders stage 2 starts from as well, at most. */
const RESTARTS = 48;

/**
 * How much stage 2 may spend on those other orders. Trying one costs about the square of what is in a column
 * (steps, placeholders and lines), summed over the columns, so a big workflow gets fewer of them: Clean up
 * runs where the user is waiting for it. That is counted from the workflow and not timed, so the same
 * workflow is always laid out the same way. Up to some forty steps there is enough for all of RESTARTS.
 */
const BUDGET = 240_000;

function restartsFor(layers: readonly (readonly Vertex[])[]): number {
  const cost = layers.reduce((sum, layer) => sum + (layer.length + layer.reduce((links, vertex) => links + vertex.outs.length, 0)) ** 2, 0);
  return Math.min(RESTARTS, Math.floor(BUDGET / Math.max(1, cost)));
}

/** Stage 2: orders every column so that few lines cross. */
function orderColumns(layers: Vertex[][]): void {
  const total = (): number => layers.reduce((sum, layer) => sum + crossings(layer), 0);
  let best = layers.map((layer) => [...layer]);
  let fewest = total();
  const keep = (): void => {
    const count = total();
    if (count >= fewest) return;
    fewest = count;
    best = layers.map((layer) => [...layer]);
  };
  /** Sorts a column by where its steps' lines come from (or go to) in the column next to it. */
  const sort = (layer: Vertex[], side: "ins" | "outs"): void => {
    const value = new Map(
      layer.map((vertex) => {
        const ends = vertex[side].map((link) => (side === "ins" ? link.from.pos + link.fromAt : link.to.pos + link.toAt));
        return [vertex, ends.length > 0 ? ends.reduce((sum, end) => sum + end, 0) / ends.length : vertex.pos];
      }),
    );
    layer.sort((a, b) => (value.get(a) ?? 0) - (value.get(b) ?? 0) || a.pos - b.pos);
    keepPinnedOrder(layer);
    number(layer);
  };
  /** Swaps two neighbours of a column wherever that leaves fewer crossings. */
  const transpose = (): void => {
    for (let round = 0, improved = true; improved && round < 20; round++) {
      improved = false;
      for (const layer of layers) {
        for (let pos = 0; pos + 1 < layer.length; pos++) {
          const a = layer[pos];
          const b = layer[pos + 1];
          if (!a || !b || (a.step && b.step && a.step.kind > 0 && a.step.kind === b.step.kind)) continue;
          // (nor two steps of different filters: they are in the order of the filters)
          if (a.step?.band !== undefined && b.step?.band !== undefined && a.step.band !== b.step.band) continue;
          const swap = (upper: Vertex, lower: Vertex): void => {
            layer[pos] = upper;
            layer[pos + 1] = lower;
            upper.pos = pos;
            lower.pos = pos + 1;
          };
          // Only the crossings of these two steps' lines with each other can change: every other line still
          // has both of them on the side it had them on, and a step's own lines move together.
          const was = crossingsBetween(a, b);
          swap(b, a);
          if (crossingsBetween(a, b) < was) improved = true;
          else swap(a, b);
        }
      }
    }
  };
  const sweeps = (): void => {
    for (let round = 0; round < 12 && fewest > 0; round++) {
      for (const layer of layers.slice(1)) sort(layer, "ins");
      transpose();
      keep();
      for (const layer of layers.slice(0, -1).reverse()) sort(layer, "outs");
      transpose();
      keep();
    }
  };
  sweeps();
  // The sweeps only ever find an order near the one they start from. So they are run again from other
  // orders, shuffled (always the same way: the result must not differ from one time to the next), and those
  // win only where they leave fewer crossings than the order that started from where the steps were.
  let seed = 1;
  const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const restarts = restartsFor(layers);
  for (let restart = 0; restart < restarts && fewest > 0; restart++) {
    for (const layer of layers) {
      for (let index = layer.length - 1; index > 0; index--) {
        const other = Math.floor(random() * (index + 1));
        const [a, b] = [layer[index], layer[other]];
        if (a && b) [layer[index], layer[other]] = [b, a];
      }
      keepPinnedOrder(layer);
      number(layer);
    }
    sweeps();
  }
  best.forEach((layer, index) => {
    layers[index] = layer;
    number(layer);
  });
}

/** How many times a line along a lane counts for what another line of its kind does, where the straight lines are picked. */
const LANE_WORTH = 4;

/**
 * The lanes of a part from the top down, and its columns put in that order (the steps of one lane as they
 * were): where the lanes are found in the columns as stage 2 left them, on average, but those that are for one
 * of the user's filters among themselves in the order of the filters, and the lane of an Input step before
 * that of the next Input step (the same for the Output and display steps), which is the order of a
 * composite's ports. The lanes of one filter are one group, in the same rows; a frame that is for one filter
 * (`Step.sole`) has its place among them as that filter's. Undefined, and nothing changed,
 * where the steps are of fewer than two filters (there are no channels to keep apart then), or the Input steps
 * say one order and the Output steps another: the lanes are then not under each other as wholes.
 */
function laneOrder(layers: Vertex[][]): number[][] | undefined {
  const found = new Map<
    number,
    { sum: number; count: number; band: number | undefined; frame: FrameId | undefined; sole: number | undefined }
  >();
  for (const layer of layers) {
    for (const vertex of layer) {
      if (!vertex.step) continue;
      const lane = found.get(vertex.lane) ?? { sum: 0, count: 0, band: undefined, frame: vertex.step.frame, sole: vertex.step.sole };
      found.set(vertex.lane, lane);
      lane.sum += (vertex.pos + 0.5) / layer.length;
      lane.count++;
      // (a lane in a frame that is for one filter is of that filter, whatever its own steps are of)
      lane.band ??= vertex.step.sole ?? vertex.step.band;
    }
  }
  // (with fewer than two filters among them there are no channels to keep apart: the lanes are then packed, as `assignRows` does without this)
  // (but for frames: what is in one is kept apart from everything else, which only the lanes under each other do)
  const framed = [...found.values()].some((lane) => lane.frame !== undefined);
  if (!framed && new Set([...found.values()].flatMap((lane) => lane.band ?? [])).size < 2) return undefined;
  const byPlace = [...found]
    .map(([lane, at]) => ({ lane, at: at.sum / at.count, band: at.band, frame: at.frame, sole: at.sole }))
    .sort((a, b) => a.at - b.at || a.lane - b.lane);
  const slots = byPlace.flatMap((lane, index) => (lane.band !== undefined ? [index] : []));
  const banded = slots
    .flatMap((slot) => byPlace[slot] ?? [])
    .map((lane, index) => ({ lane, index }))
    .sort((a, b) => (a.lane.band ?? 0) - (b.lane.band ?? 0) || a.index - b.index);
  slots.forEach((slot, index) => {
    const lane = banded[index]?.lane;
    if (lane) byPlace[slot] = lane;
  });
  // The lanes of one filter are one group, where the first of them is: a channel is along its rows from its
  // frames on, also where another step took its lane over in between. Any other lane is a group by itself.
  const groups: { key: string; lanes: number[]; sole: number | undefined }[] = [];
  for (const lane of byPlace) {
    // (the lanes of a frame are one group before anything else: its rows are its own)
    const key = lane.frame !== undefined ? `frame ${lane.frame}` : lane.band !== undefined ? `band ${lane.band}` : `lane ${lane.lane}`;
    const group = groups.find((candidate) => candidate.key === key);
    if (group) group.lanes.push(lane.lane);
    else groups.push({ key, lanes: [lane.lane], sole: lane.sole });
  }
  const groupOf = new Map(groups.flatMap((group, index) => group.lanes.map((lane) => [lane, index] as const)));
  // before[b] has a: group a has an Input (or Output) step that comes right before one of group b
  const before = new Map<number, Set<number>>();
  const steps = layers.flat().flatMap((vertex) => vertex.step ?? []);
  for (const kind of [1, 2]) {
    const pinned = steps.filter((step) => step.kind === kind).sort((a, b) => a.rank - b.rank);
    pinned.forEach((step, index) => {
      const next = pinned[index + 1];
      const [from, to] = [groupOf.get(step.lane), next && groupOf.get(next.lane)];
      if (from !== undefined && to !== undefined && from !== to) before.set(to, (before.get(to) ?? new Set<number>()).add(from));
    });
  }
  // A lane that goes on from one a frame cut it from comes after that one, where it can: it is then put in
  // the row it comes from (`assignRows`).
  const after = new Map<number, Set<number>>();
  if (framed) {
    for (const step of steps) {
      for (const wire of step.ins) {
        const [from, to] = [groupOf.get(wire.from.lane), groupOf.get(step.lane)];
        if (wire.from.course !== step.course || from === undefined || to === undefined || from === to) continue;
        after.set(to, (after.get(to) ?? new Set<number>()).add(from));
      }
    }
  }
  // The frames that are each for one filter are in the order of the filters, whatever else is between them.
  const earlier = new Map<number, Set<number>>();
  groups.forEach((group, index) => {
    const { sole } = group;
    if (sole === undefined) return;
    earlier.set(index, new Set(groups.flatMap((other, at) => (other.sole !== undefined && other.sole < sole ? [at] : []))));
  });
  const order: number[] = [];
  const waiting = groups.map((_, index) => index);
  const held = (group: number, by: ReadonlyMap<number, Set<number>>): boolean =>
    [...(by.get(group) ?? [])].some((other) => waiting.includes(other));
  while (waiting.length > 0) {
    let next = waiting.findIndex((group) => !held(group, before) && !held(group, after) && !held(group, earlier));
    // (where a lane goes into a frame and on out of it, each would come after the other: then not in the row it comes from)
    if (next < 0) next = waiting.findIndex((group) => !held(group, before) && !held(group, earlier));
    if (next < 0) next = waiting.findIndex((group) => !held(group, before));
    // (with frames the lanes are under each other whatever the order: what is in a frame is kept there)
    if (next < 0 && framed) next = 0;
    if (next < 0) return undefined;
    order.push(...waiting.splice(next, 1));
  }
  const place = new Map(order.map((group, index) => [group, index]));
  const placeOf = (vertex: Vertex): number => place.get(groupOf.get(vertex.lane) ?? -1) ?? 0;
  for (const layer of layers) {
    const sorted = layer
      .map((vertex, index) => ({ vertex, index }))
      .sort((a, b) => placeOf(a.vertex) - placeOf(b.vertex) || a.index - b.index);
    sorted.forEach(({ vertex }, index) => (layer[index] = vertex));
    keepPinnedOrder(layer);
    number(layer);
  }
  return order.map((group) => groups[group]?.lanes ?? []);
}

/** A chain: steps (and placeholders) joined by lines that are to be straight, so all in one row. */
interface Chain {
  members: Vertex[];
  y: number;
}

/** The middle of `ends` by weight; where that is anywhere between two of them, as near to `current` as that allows. */
function middle(ends: readonly { readonly y: number; readonly weight: number }[], current: number): number {
  const sorted = [...ends].sort((a, b) => a.y - b.y);
  const half = sorted.reduce((sum, end) => sum + end.weight, 0) / 2;
  let lower: number | undefined;
  let upper: number | undefined;
  let reached = 0;
  for (const end of sorted) {
    reached += end.weight;
    if (reached >= half) lower ??= end.y;
    if (reached > half) upper ??= end.y;
  }
  const low = lower ?? current;
  return Math.min(upper ?? low, Math.max(low, current));
}

/** Stage 3: the row of every vertex, keeping the order of every column. */
function assignRows(layers: readonly Vertex[][], lanes: readonly (readonly number[])[] | undefined): Map<Vertex, number> {
  const all = layers.flat();
  const chainOf = new Map<Vertex, Chain>(all.map((vertex) => [vertex, { members: [vertex], y: 0 }]));

  /** The lane of the steps of a chain; undefined for one of placeholders only. */
  const stepLane = (chain: Chain): number | undefined => chain.members.find((vertex) => vertex.step)?.step?.lane;

  // Which lines are to be straight: between every two columns, the lines that count for most together among
  // those that do not cross and share no end (the heaviest increasing run of them, found as such runs are).
  // Lines from a step to its neighbour come first, however many others that costs (they are what puts a chain
  // of steps on one row, and not the long line past it), then the middle parts of long lines, then their
  // ends; among equals, a line into a first input counts for more than one into a later input, and the top
  // one wins a draw.
  // A line to a display step comes last of all: it is not where the images go. And a line along a lane counts
  // for more than any few others of its kind together, long or short: a lane is what a row is for.
  // (every piece of it, where it is long: it is the lane that is to be straight, not only its short lines)
  const worth = (link: Link): number =>
    link.to.step?.display
      ? 0.01
      : link.lane
        ? 10_000 * LANE_WORTH * (link.main === 0 ? 1.4 : 1)
        : (link.from.step && link.to.step ? 10_000 : link.from.step || link.to.step ? 1 : 100) * (link.main === 0 ? 1.4 : 1);
  for (const layer of layers) {
    // (a line from a step of one lane to a step of another is never straight, so it is not in the way of one that may be)
    const links = layer
      .flatMap((vertex) => vertex.outs)
      .filter((link) => link.lane || !link.from.step || !link.to.step || link.from.lane === link.to.lane)
      .sort((a, b) => a.from.pos - b.from.pos || a.to.pos - b.to.pos);
    const best: { total: number; previous: number | undefined }[] = [];
    let last: number | undefined;
    links.forEach((link, index) => {
      let total = 0;
      let previous: number | undefined;
      links.slice(0, index).forEach((earlier, at) => {
        const reached = best[at]?.total ?? 0;
        if (earlier.from.pos < link.from.pos && earlier.to.pos < link.to.pos && reached > total) [total, previous] = [reached, at];
      });
      best.push({ total: total + worth(link), previous });
      if (last === undefined || total + worth(link) > (best[last]?.total ?? 0)) last = index;
    });
    for (let at = last; at !== undefined; at = best[at]?.previous) {
      const link = links[at];
      const chain = link && chainOf.get(link.from);
      const joined = link && chainOf.get(link.to);
      if (!chain || !joined || chain === joined) continue;
      // (never the steps of two lanes in one chain: a line from one lane to another is not made straight)
      const [here, there] = [stepLane(chain), stepLane(joined)];
      if (here !== undefined && there !== undefined && here !== there) continue;
      chain.members.push(...joined.members);
      for (const member of joined.members) chainOf.set(member, chain);
    }
  }

  // The lanes under each other, in their order (`laneOrder`, which the columns are in already): each lane in
  // rows of its own, under what the lanes before it have in the columns it runs through. In it, a chain is as far up as it
  // can be: under what is above its steps in their columns. (Placeholders take no room: they are lines.)
  if (lanes) {
    // (every step above it in its column, not the nearest alone: where the order of a column is not that of
    // the lanes, the nearest may be of a lane that is done while one further up is of this one)
    const stepsAbove = (vertex: Vertex): Vertex[] => (layers[vertex.layer] ?? []).slice(0, vertex.pos).filter((other) => other.step);
    const settled = new Map<Chain, number | undefined>();
    let top = 0;
    const vertexOf = new Map(layers.flat().flatMap((vertex) => (vertex.step ? [[vertex.step, vertex] as const] : [])));
    /** The rows of the lanes that a chain goes on from, where a frame's edge cut them and they have their rows: where it is to be, if it can. */
    const comesFrom = (chain: Chain): number[] =>
      chain.members.flatMap((member) =>
        (member.step?.ins ?? []).flatMap((wire) => {
          const from = vertexOf.get(wire.from);
          const joined = from && chainOf.get(from);
          if (wire.from.course !== member.step?.course || !joined || joined === chain || group(joined) === group(chain)) return [];
          const y = settled.get(joined);
          return y === undefined ? [] : [y];
        }),
      );
    const settleIn = (chain: Chain): number => {
      if (settled.has(chain)) return settled.get(chain) ?? top;
      settled.set(chain, undefined);
      chain.y = Math.max(
        top,
        ...comesFrom(chain),
        ...chain.members.flatMap((member) =>
          (member.step ? stepsAbove(member) : []).flatMap((above) => {
            const joined = chainOf.get(above);
            // (of this lane, or of one that is done; one of a lane yet to come is under this one in the end)
            if (!joined || joined === chain || (!settled.has(joined) && group(joined) !== group(chain))) return [];
            return [settleIn(joined) + (above.step?.span ?? 1)];
          }),
        ),
      );
      settled.set(chain, chain.y);
      return chain.y;
    };
    const all = [...new Set(chainOf.values())];
    const groupOf = new Map(lanes.flatMap((group, index) => group.map((lane) => [lane, index] as const)));
    const group = (chain: Chain): number | undefined => {
      const lane = stepLane(chain);
      return lane === undefined ? undefined : groupOf.get(lane);
    };
    /** The steps that have their rows: the column of each, and the row under its last. */
    const placed: { layer: number; end: number }[] = [];
    /** The frames that are for one filter and have their rows: the filter of each, and the row under its last. */
    const channels: { sole: number; end: number }[] = [];
    let start = -1;
    for (const [index] of lanes.entries()) {
      const mine = all.filter((chain) => group(chain) === index);
      const steps = mine.flatMap((chain) => chain.members.filter((member) => member.step));
      if (steps.length === 0) continue;
      // Under what the lanes above have in the columns this one runs through, from its first to its last, and
      // no further down for what they have elsewhere: a lane that ends early is not kept away by a tall step
      // far to the right of it. And lower than where the lane above starts, so that no two start on one row.
      const [from, to] = [Math.min(...steps.map((member) => member.layer)), Math.max(...steps.map((member) => member.layer))];
      // (a frame may start on the row another starts on, beside it; and so may a lane that goes on from one a frame cut)
      const frame = steps.some((member) => member.step?.frame !== undefined);
      const free = frame || mine.some((chain) => comesFrom(chain).length > 0);
      // A frame for one filter is under all of the frames for another that came before it, whatever their
      // columns: the channels are under each other, also where one is worked on after the other.
      const sole = frame ? steps.find((member) => member.step?.sole !== undefined)?.step?.sole : undefined;
      top = Math.max(
        free ? 0 : start + 1,
        ...placed.filter((step) => step.layer >= from && step.layer <= to).map((step) => step.end),
        ...channels.filter((channel) => sole !== undefined && channel.sole !== sole).map((channel) => channel.end),
      );
      // (and a frame no higher than the first row a lane comes into it on: the rest of it is not above what it is given)
      const into = mine.flatMap((chain) => comesFrom(chain));
      if (frame && into.length > 0) top = Math.max(top, Math.min(...into));
      mine.forEach(settleIn);
      start = Math.min(...mine.map((chain) => chain.y));
      for (const chain of mine)
        for (const member of chain.members) if (member.step) placed.push({ layer: member.layer, end: chain.y + member.step.span });
      // A frame is the rectangle around its steps: nothing that comes later is in it, in any of its columns.
      if (frame) {
        const end = Math.max(
          ...mine.flatMap((chain) => chain.members.flatMap((member) => (member.step ? [chain.y + member.step.span] : []))),
        );
        for (let layer = from; layer <= to; layer++) placed.push({ layer, end });
        if (sole !== undefined) channels.push({ sole, end });
      }
    }
    return new Map(layers.flat().map((vertex) => [vertex, chainOf.get(vertex)?.y ?? 0]));
  }

  // Without an order of the lanes (see `laneOrder`): each chain as far up as it can be, right under the chains that are above it in some column.
  // (a step takes the rows it spans, a placeholder one)
  const tall = (vertex: Vertex): number => vertex.step?.span ?? 1;
  /** For each member of a chain that has something above it (or below it) in its column: the member, and that. */
  const beside = (chain: Chain, offset: -1 | 1): { member: Vertex; other: Vertex; chain: Chain }[] =>
    chain.members.flatMap((member) => {
      const other = layers[member.layer]?.[member.pos + offset];
      const joined = other && chainOf.get(other);
      return other && joined ? [{ member, other, chain: joined }] : [];
    });
  const depth = new Map<Chain, number | undefined>();
  const settle = (chain: Chain): number => {
    if (depth.has(chain)) return depth.get(chain) ?? 0; // met again while being settled, which the alignment rules out
    depth.set(chain, undefined);
    chain.y = Math.max(0, ...beside(chain, -1).map((above) => settle(above.chain) + tall(above.other)));
    depth.set(chain, chain.y);
    return chain.y;
  };
  const chains = [...new Set(chainOf.values())];
  chains.forEach(settle);

  // Then towards what its other lines join, between the chains above and below it.
  for (let round = 0, moved = true; moved && round < 8; round++) {
    moved = false;
    for (const chain of [...chains].sort((a, b) => b.y - a.y)) {
      const ends = chain.members
        .flatMap((vertex) => [
          ...vertex.ins.map((link) => ({ other: link.from, weight: link.weight })),
          ...vertex.outs.map((link) => ({ other: link.to, weight: link.weight })),
        ])
        .flatMap(({ other, weight }) => {
          const joined = chainOf.get(other);
          return joined && joined !== chain ? [{ y: joined.y, weight }] : [];
        });
      if (ends.length === 0) continue;
      const low = Math.max(-Infinity, ...beside(chain, -1).map((above) => above.chain.y + tall(above.other)));
      const high = Math.min(Infinity, ...beside(chain, 1).map((below) => below.chain.y - tall(below.member)));
      const y = Math.min(high, Math.max(low, middle(ends, chain.y)));
      if (y === chain.y) continue;
      chain.y = y;
      moved = true;
    }
  }

  // No row for two lanes: from the top, a chain whose row another lane has goes down to the next row that is
  // free of others (a chain of placeholders is no lane's: it is a line, and the gap between two rows in the end).
  // (nor is a step that no line joins to anything: it only has a place to keep)
  const laneOf = (chain: Chain): number | undefined =>
    chain.members.find((vertex) => vertex.step && vertex.step.before.length + vertex.step.after.length > 0)?.step?.lane;
  const first = (chain: Chain): number => Math.min(...chain.members.map((vertex) => vertex.layer));
  const owner = new Map<number, number>();
  for (const chain of [...chains].sort((a, b) => a.y - b.y || first(a) - first(b))) {
    const lane = laneOf(chain);
    let y = Math.max(chain.y, ...beside(chain, -1).map((above) => above.chain.y + tall(above.other)));
    if (lane !== undefined) {
      while (owner.has(y) && owner.get(y) !== lane) y++;
      owner.set(y, lane);
    }
    chain.y = y;
  }
  return new Map(all.map((vertex) => [vertex, chainOf.get(vertex)?.y ?? 0]));
}

type Laid = Pick<ReadonlyWorkflow, "graph" | "layout">;

function sameCells(a: ReadonlyLayout, b: ReadonlyLayout): boolean {
  const before = positions(a);
  const after = positions(b);
  return (
    a.columns.length === b.columns.length &&
    a.rows.length === b.rows.length &&
    before.size === after.size &&
    [...before].every(
      ([id, cell]) => after.get(id)?.column === cell.column && after.get(id)?.row === cell.row && spanOf(a, id) === spanOf(b, id),
    ) &&
    JSON.stringify([...frameBoxes(a)]) === JSON.stringify([...frameBoxes(b)])
  );
}

/**
 * The layout `tidyLayout` gives a workflow (or the inside of a composite, which has a graph and a layout too).
 * Where the steps are now is where the search for a good order starts, so a layout that has been cleaned up
 * can sometimes be cleaned up a little more: this goes on until nothing moves (or it has been at it a while),
 * so that cleaning up twice is the same as cleaning up once.
 */
export function tidied(workflow: Laid, filters: readonly UserFilter[] = []): ReadonlyLayout {
  let layout = workflow.layout;
  for (let pass = 0; pass < 24; pass++) {
    const next = tidiedOnce({ graph: workflow.graph, layout }, filters);
    if (sameCells(next, layout)) break;
    layout = next;
  }
  // What is in a frame stays in it, and nothing else comes into it: if that did not come out (it should), the
  // layout is left as it was rather than the frames being wrong.
  if (layout.frames !== undefined) {
    const before = framedSteps(workflow.layout);
    const after = framedSteps(layout);
    // sound: a read-only graph and layout are only read
    const level = { graph: workflow.graph, layout } as { graph: Graph; layout: Layout };
    const kept = before.size === after.size && [...before].every(([id, frame]) => after.get(id) === frame);
    if (!kept || consistencyErrors(level, "workflow").some((error) => error.includes(".layout."))) return workflow.layout;
  }
  return layout;
}

function tidiedOnce(workflow: Laid, filters: readonly UserFilter[]): ReadonlyLayout {
  const steps = stepsOf(workflow, filters);
  const at = new Map<NodeId, { column: number; row: number }>();
  let rowCount = 0;
  const parts = partsOf(steps);
  for (const part of parts) longestPath(part.steps);
  // One last column for all the Output and display steps: one past every other step, whatever part it is in.
  const joined = parts.flatMap((part) => part.steps);
  const last = Math.max(-1, ...joined.filter((step) => !isEnd(step)).map((step) => step.layer)) + 1;
  for (const part of parts) {
    assignColumns(part, last);
    placeLoose(part.steps);
    const layers = layersOf(part.steps);
    orderColumns(layers);
    const rowOf = assignRows(layers, laneOrder(layers));
    // rows a step is in; one that only lines pass through is left to the gap between the rows
    const placed = [...rowOf].flatMap(([vertex, y]) => (vertex.step ? [{ step: vertex.step, y }] : []));
    const used = [...new Set(placed.flatMap(({ step, y }) => Array.from({ length: step.span }, (_, covered) => y + covered)))].sort(
      (a, b) => a - b,
    );
    for (const { step, y } of placed) at.set(step.id, { column: step.layer, row: rowCount + used.indexOf(y) });
    rowCount += used.length;
  }
  // no empty columns: one that only lines pass through is left to the gap between the columns
  const usedColumns = [...new Set([...at.values()].map((cell) => cell.column))].sort((a, b) => a - b);
  for (const cell of at.values()) cell.column = usedColumns.indexOf(cell.column);
  // steps with no line: in rows at the bottom, as wide as the rest, in reading order
  const loose = steps.filter((step) => !at.has(step.id)).sort((a, b) => a.row - b.row || a.column - b.column);
  const width = Math.max(0, ...[...at.values()].map((cell) => cell.column + 1)) || Math.ceil(Math.sqrt(loose.length));
  // (each of those rows as many rows as its tallest step spans)
  for (let index = 0; index < loose.length; index += width) {
    const inRow = loose.slice(index, index + width);
    inRow.forEach((step, column) => at.set(step.id, { column, row: rowCount }));
    rowCount += Math.max(...inRow.map((step) => step.span));
  }

  const all = [...at.values()];
  const { layout } = workflow;
  const spanned = new Map(steps.map((step) => [step.id, step.span]));
  rowCount = Math.max(0, ...[...at].map(([id, cell]) => cell.row + (spanned.get(id) ?? 1)));
  // The frames: each the rectangle around what is in it; one with nothing in it under everything, as it was.
  const was = frameBoxes(layout);
  const around = new Map<FrameId, { left: number; right: number; top: number; bottom: number }>();
  for (const step of steps) {
    const cell = at.get(step.id);
    if (step.frame === undefined || !cell) continue;
    const box = around.get(step.frame) ?? { left: cell.column, right: cell.column, top: cell.row, bottom: cell.row };
    around.set(step.frame, {
      left: Math.min(box.left, cell.column),
      right: Math.max(box.right, cell.column),
      top: Math.min(box.top, cell.row),
      bottom: Math.max(box.bottom, cell.row + step.span - 1),
    });
  }
  for (const [id, box] of was) {
    if (around.has(id)) continue;
    const height = box.bottom - box.top + 1;
    around.set(id, { left: 0, right: box.right - box.left, top: rowCount, bottom: rowCount + height - 1 });
    rowCount += height;
  }
  const columnCount = Math.max(0, ...all.map((cell) => cell.column + 1), ...[...around.values()].map((box) => box.right + 1));
  const columns: readonly ColumnId[] = extended<"col_">(layout.columns.slice(0, columnCount), columnCount - 1, "col_");
  const rows: readonly RowId[] = extended<"row_">(layout.rows.slice(0, rowCount), rowCount - 1, "row_");
  const cells: Record<ColumnId, Record<RowId, NodeId>> = {};
  for (const [id, cell] of at) {
    const column = columns[cell.column];
    const row = rows[cell.row];
    if (column !== undefined && row !== undefined) (cells[column] ??= {})[row] = id;
  }
  const frames: Record<FrameId, DeepReadonly<Frame>> = {};
  for (const [id, frame] of framesOf(layout)) {
    const box = around.get(id);
    const [first, lastColumn, top, bottom] = box ? [columns[box.left], columns[box.right], rows[box.top], rows[box.bottom]] : [];
    if (first === undefined || lastColumn === undefined || top === undefined || bottom === undefined) continue;
    frames[id] = { ...frame, columns: { first, last: lastColumn }, rows: { first: top, last: bottom } };
  }
  return {
    columns,
    rows,
    cells,
    ...keptSpans([...at.keys()].map((id) => [id, spanned.get(id) ?? 1])),
    ...(Object.keys(frames).length > 0 ? { frames } : {}),
  };
}

/**
 * Lays the whole workflow out anew (see the top of this file): no line back to the left, chains of steps along
 * rows, parallel chains on rows of their own, few crossings, short lines, no empty rows or columns. Only the
 * layout changes; a workflow that is laid out like that already is returned as it is. `filters` are the user's
 * filters, from the app's settings: the lanes of a column are in their order.
 */
export function tidyLayout(filters: readonly UserFilter[] = []): WorkflowEdit {
  return (workflow) => {
    const label = "Clean up layout";
    const layout = tidied(workflow, filters);
    return sameCells(layout, workflow.layout) ? { workflow, label } : { workflow: { ...workflow, layout }, label };
  };
}
