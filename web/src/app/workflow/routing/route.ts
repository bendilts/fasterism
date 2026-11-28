// Where the lines run: the routing of a workflow's edges through the gaps of its grid.
//
// This is the two-stage scheme of VLSI routing (global routing, then channel routing), which is also how
// layered graph drawing (Sugiyama / ELK) routes orthogonal edges between its layers. It fits because the steps
// already sit in a grid, so the free space is a regular set of channels: a vertical one between every two
// columns (V[c] is left of column c) and a horizontal one between every two rows (H[r] is above row r).
//
//   1. Global routing decides which channels each line uses. A line leaves its output to the right and enters
//      its input from the left. It may run straight through empty cells of its own row, and of its target's
//      row; if that takes it to a vertical channel from which its target can be reached the same way, it turns
//      once there. Otherwise it goes down (or up) the channel after its step, along a horizontal channel, and
//      into the channel before its target: the horizontal channel that makes the way shortest among those no
//      step lies across between the two (a step that spans several rows lies across the channels between
//      them), and of those the one nearest the line's start.
//
// A step spans one or more rows, and a port is in the row its dot is drawn in, which for a step with many
// ports is not its first (PortAt.row).
//   2. Channel routing gives every piece of line in a channel a track. Pieces that would lie on top of each
//      other get different tracks, and the order of the tracks is the one with the fewest crossings (exact for
//      up to 12 pieces that overlap, greedy beyond). A channel is as wide as its number of tracks, which is
//      what makes the grid spread.
//
// All lines from one output port are one net: they share their common run and fork, as wires do. Lines of
// different nets never lie on top of each other, with one exception that cannot be avoided: several lines into
// the same fileset input meet on the last stretch into that port.
//
// A port's row on its step is at the same height for inputs and outputs, so a line out of one step and a line
// into its neighbour can be at the same height in the channel between them, each stopping at its own track:
// the first must then stop left of the second (channel routing's constraint graph). When such constraints
// contradict each other (two lines that swap heights), one of the pieces is split in two with a jog between
// them (a dogleg), as channel routers do.
//
// Nothing here knows about pixels: a route is a list of corners given as references (this port, track 2 of
// channel 3), which draw.ts turns into coordinates once the page has been laid out.
import type { ReadonlyWorkflow } from '@fasterism/shared/workflow/workflow';
import { placed } from '@fasterism/shared/workflow/layout';
import type { StepPorts } from '@fasterism/shared/workflow/ports';
import { ROW_HEIGHT, ROW_PADDING } from '@fasterism/shared/workflow/span';

/**
 * Which row of the grid the dot of a step's port is in, counted from the step's first row, by its row in the
 * step's list of ports: the ports are under the title bar, 20 pixels apart (node-ports.scss), and the rows of
 * the grid are of one height. (Where more lines pass between two rows than the gap holds, a row is a little
 * taller, and a port near the edge may be drawn in the row before: the lines are then ordered as if it were not.)
 */
export function portRow(line: number): number {
  const PORTS_TOP = 48;
  const PORT_PITCH = 20;
  return Math.floor((ROW_PADDING + PORTS_TOP + line * PORT_PITCH) / ROW_HEIGHT);
}

/** An x position: where a port is, or a track of a vertical channel. */
export type XRef = { readonly port: string } | { readonly channel: number; readonly track: number };
/** A y position: a port's height (shifted by a fraction of the distance between two ports), or a track of a horizontal channel. */
export type YRef = { readonly port: string; readonly shift: number } | { readonly channel: number; readonly track: number };
export interface Vertex {
  readonly x: XRef;
  readonly y: YRef;
}

/**
 * One end of a line: the port (by a key unique in the workflow), its step, which row of the step's port list
 * it is, and which row of the grid its dot is in, counted from the step's first (0 unless the step spans more).
 */
export interface PortAt {
  readonly key: string;
  readonly node: string;
  readonly line: number;
  readonly row?: number;
}
export interface RouteEdge {
  readonly id: string;
  readonly from: PortAt;
  readonly to: PortAt;
}
export interface RoutingInput {
  /** How many columns the layout has. */
  readonly columns: number;
  /** The cell of every step, and how many rows it spans from there (one, if it does not say). */
  readonly cells: ReadonlyMap<string, { readonly column: number; readonly row: number; readonly span?: number }>;
  readonly edges: readonly RouteEdge[];
}
export interface Routing {
  /** Tracks in each vertical channel: [c] is the channel left of column c. */
  readonly vertical: readonly number[];
  /** Tracks in each horizontal channel: [r] is the channel above row r. */
  readonly horizontal: readonly number[];
  /** The corners of each line, by edge id, from its output port to its input port. */
  readonly routes: ReadonlyMap<string, readonly Vertex[]>;
}

export function portKey(node: string, port: string): string {
  return `${node} ${port}`;
}

// Positions along a vertical channel, as numbers that sort top to bottom: the rows and the horizontal channels
// alternate, a row has its port lines, a horizontal channel its tracks. A jog sits between two port lines.
const BAND = 1_000_000;
const LINE = 100;
const JOG_OFFSETS = [50, 25, 75];
const lineY = (row: number, line: number): number => (2 * row + 1) * BAND + line * LINE;
const trackY = (channel: number, track: number): number => 2 * channel * BAND + track;

/** Where a piece of line in a channel is joined from the side: by a port's stub, or by its continuation in a crossing channel. */
interface Conn {
  readonly at: number;
  /** Which side it comes from: -1 left (or above, in a horizontal channel), 1 right (below). */
  readonly side: -1 | 1;
  /** The port, if this is a port's stub. */
  readonly pin?: string;
}

/** A piece of one net running along a channel, from `min` to `max`. */
interface Segment {
  readonly net: string;
  readonly min: number;
  readonly max: number;
  readonly conns: readonly Conn[];
  track: number;
}

const overlap = (a: Segment, b: Segment): boolean => a.min <= b.max && b.min <= a.max;

/** How many times the two cross if `a` is on the lower track (left of, or above, `b`). */
function crossings(a: Segment, b: Segment): number {
  let count = 0;
  for (const conn of a.conns) if (conn.side === 1 && conn.at > b.min && conn.at < b.max) count++;
  for (const conn of b.conns) if (conn.side === -1 && conn.at > a.min && conn.at < a.max) count++;
  return count;
}

/** The segments of each net that touch, joined into one: a net needs one track where its lines run together. */
function merged(segments: readonly Segment[]): Segment[] {
  const result: Segment[] = [];
  const sorted = [...segments].sort((a, b) => (a.net < b.net ? -1 : a.net > b.net ? 1 : a.min - b.min || a.max - b.max));
  for (const segment of sorted) {
    const last = result.at(-1);
    if (last && last.net === segment.net && segment.min <= last.max) {
      const conns = [...last.conns];
      for (const conn of segment.conns) {
        if (!conns.some((c) => c.at === conn.at && c.side === conn.side)) conns.push(conn);
      }
      result[result.length - 1] = {
        net: last.net,
        min: last.min,
        max: Math.max(last.max, segment.max),
        conns,
        track: 0,
      };
    } else {
      result.push(segment);
    }
  }
  return result;
}

type Before = ReadonlyMap<Segment, ReadonlySet<Segment>>;

/** The order with the fewest crossings in which every segment comes after those that must be before it; undefined if there is none. */
function exactOrder(segments: readonly Segment[], before: Before): Segment[] | undefined {
  const n = segments.length;
  const cost = segments.map((a) => segments.map((b) => crossings(a, b)));
  const needs = segments.map((segment) => {
    let mask = 0;
    segments.forEach((other, index) => {
      if (before.get(segment)?.has(other)) mask |= 1 << index;
    });
    return mask;
  });
  const size = 1 << n;
  const best = new Float64Array(size).fill(Infinity);
  const last = new Int8Array(size).fill(-1);
  best[0] = 0;
  for (let mask = 0; mask < size; mask++) {
    const base = best[mask] ?? Infinity;
    if (base === Infinity) continue;
    for (let s = 0; s < n; s++) {
      const need = needs[s] ?? 0;
      if (mask & (1 << s) || (need & mask) !== need) continue;
      let total = base;
      for (let p = 0; p < n; p++) if (mask & (1 << p)) total += cost[p]?.[s] ?? 0;
      const next = mask | (1 << s);
      if (total < (best[next] ?? Infinity)) {
        best[next] = total;
        last[next] = s;
      }
    }
  }
  const order: Segment[] = [];
  for (let mask = size - 1; mask > 0;) {
    const s = last[mask] ?? -1;
    const segment = segments[s];
    if (!segment) return undefined;
    order.unshift(segment);
    mask &= ~(1 << s);
  }
  return order;
}

/** For more segments than the exact search can take: always next the one that costs least to put before the rest. */
function greedyOrder(segments: readonly Segment[], before: Before): Segment[] {
  const rest = [...segments];
  const order: Segment[] = [];
  while (rest.length > 0) {
    const free = rest.filter((segment) => ![...(before.get(segment) ?? [])].some((other) => rest.includes(other)));
    const score = (segment: Segment): number =>
      rest.reduce((sum, other) => (other === segment ? sum : sum + crossings(segment, other) - crossings(other, segment)), 0);
    let pick = (free.length > 0 ? free : rest)[0];
    for (const segment of free.length > 0 ? free : rest) if (pick && score(segment) < score(pick)) pick = segment;
    if (!pick) break;
    order.push(pick);
    rest.splice(rest.indexOf(pick), 1);
  }
  return order;
}

const EXACT_LIMIT = 12;

/**
 * Gives every segment of a channel a track and returns how many tracks that takes. Segments that overlap get
 * different tracks, in the order with the fewest crossings that respects `before`; segments that do not
 * overlap share tracks.
 */
function assignTracks(segments: readonly Segment[], before: Before = new Map()): number {
  // Only segments that overlap, directly or through others, affect each other: order each such group on its own.
  const sorted = [...segments].sort((a, b) => a.min - b.min || a.max - b.max || (a.net < b.net ? -1 : 1));
  const groups: Segment[][] = [];
  let reach = -Infinity;
  for (const segment of sorted) {
    const group = groups.at(-1);
    if (group && segment.min <= reach) group.push(segment);
    else groups.push([segment]);
    reach = Math.max(reach, segment.max);
  }
  let count = 0;
  for (const group of groups) {
    const order =
      group.length <= EXACT_LIMIT ? (exactOrder(group, before) ?? exactOrder(group, new Map()) ?? group) : greedyOrder(group, before);
    const placed: Segment[] = [];
    for (const segment of order) {
      let track = 0;
      for (const earlier of placed) if (overlap(earlier, segment)) track = Math.max(track, earlier.track + 1);
      segment.track = track;
      placed.push(segment);
      count = Math.max(count, track + 1);
    }
  }
  return count;
}

interface Constraint {
  readonly from: Segment;
  readonly to: Segment;
  readonly at: number;
}

/** Where a stub from the left and a stub from the right are at the same height: the first's segment must be left of the second's. */
function constraintsOf(segments: readonly Segment[]): Constraint[] {
  const pins = new Map<number, { left: Segment[]; right: Segment[] }>();
  for (const segment of segments) {
    for (const conn of segment.conns) {
      if (conn.pin === undefined) continue;
      const at = pins.get(conn.at) ?? { left: [], right: [] };
      pins.set(conn.at, at);
      (conn.side === -1 ? at.left : at.right).push(segment);
    }
  }
  const constraints: Constraint[] = [];
  for (const [at, { left, right }] of pins) {
    for (const from of left) for (const to of right) if (from !== to) constraints.push({ from, to, at });
  }
  return constraints;
}

/** Constraints that form a circle, each ending where the next starts; undefined if there is no circle. */
function findCycle(constraints: readonly Constraint[]): Constraint[] | undefined {
  const done = new Set<Segment>();
  const path: Constraint[] = [];
  const onPath = new Set<Segment>();
  const visit = (segment: Segment): Constraint[] | undefined => {
    onPath.add(segment);
    for (const constraint of constraints) {
      if (constraint.from !== segment || done.has(constraint.to)) continue;
      path.push(constraint);
      if (onPath.has(constraint.to)) return path.slice(path.findIndex((c) => c.from === constraint.to));
      const found = visit(constraint.to);
      if (found) return found;
      path.pop();
    }
    onPath.delete(segment);
    done.add(segment);
    return undefined;
  };
  for (const { from } of constraints) {
    if (done.has(from)) continue;
    const found = visit(from);
    if (found) return found;
  }
  return undefined;
}

/** The pieces of a vertical channel, and the jogs made in it (by position). */
interface VerticalChannel {
  segments: Segment[];
  readonly jogs: Map<number, YRef>;
}

/**
 * Splits segments until no constraints contradict each other. A segment in a circle of constraints must be
 * right of one segment at one height and left of another at another height; cut between the two heights, its
 * halves can each be where they must, joined by a jog just past the first height.
 */
function breakCycles(channel: VerticalChannel): Before {
  for (let round = 0; round < 100; round++) {
    const constraints = constraintsOf(channel.segments);
    const cycle = findCycle(constraints);
    const into = cycle?.[0];
    const out = cycle?.[1 % (cycle?.length ?? 1)];
    if (!into || !out) return beforeOf(constraints);
    const piece = into.to;
    const direction = out.at > into.at ? 1 : -1;
    const offset = JOG_OFFSETS.find((o) => !channel.jogs.has(into.at + direction * o));
    const pin = piece.conns.find((conn) => conn.at === into.at && conn.side === 1)?.pin;
    if (offset === undefined || pin === undefined) break;
    const at = into.at + direction * offset;
    channel.jogs.set(at, { port: pin, shift: (direction * offset) / LINE });
    const half = (min: number, max: number): Segment => ({
      net: piece.net,
      min,
      max,
      conns: piece.conns.filter((conn) => conn.at >= min && conn.at <= max),
      track: 0,
    });
    channel.segments = [...channel.segments.filter((s) => s !== piece), half(piece.min, at), half(at, piece.max)];
  }
  return new Map(); // no room for another jog: order by crossings alone
}

function beforeOf(constraints: readonly Constraint[]): Before {
  const before = new Map<Segment, Set<Segment>>();
  for (const { from, to } of constraints) {
    const set = before.get(to) ?? new Set<Segment>();
    before.set(to, set);
    set.add(from);
  }
  return before;
}

/** A line's way through the channels: one vertical channel, or two with a horizontal one between them. */
interface Plan {
  readonly edge: RouteEdge;
  readonly net: string;
  readonly fromY: number;
  readonly toY: number;
  readonly first: number;
  readonly across?: { readonly channel: number; readonly last: number; segment: Segment };
}

/** One line's stretch along a vertical channel. */
interface Run {
  readonly channel: number;
  readonly from: number;
  readonly to: number;
  readonly fromRef: YRef;
  readonly toRef: YRef;
}

export function route(input: RoutingInput): Routing {
  const occupied = new Set<string>();
  /** The horizontal channels a step lies across, as `column:channel`. */
  const straddled = new Set<string>();
  let rows = 0;
  for (const { column, row, span = 1 } of input.cells.values()) {
    for (let covered = row; covered < row + span; covered++) {
      occupied.add(`${column}:${covered}`);
      if (covered > row) straddled.add(`${column}:${covered}`);
    }
    rows = Math.max(rows, row + span);
  }
  /** The row of the grid a port's dot is in. */
  const rowOf = (cell: { readonly row: number; readonly span?: number }, port: PortAt): number =>
    cell.row + Math.min((cell.span ?? 1) - 1, Math.max(0, port.row ?? 0));
  /** How far it is from a row to a horizontal channel, in rows. */
  const away = (row: number, channel: number): number => (channel > row ? channel - row - 0.5 : row - channel + 0.5);

  // 1. Global routing.
  const plans: Plan[] = [];
  // The empty cells lines run straight through, by row, port line and column: by a line on its way out of its
  // step, or on its way into one. Two on their way out at the same height are the same output's, two on their
  // way in the same input's; one of each would lie on top of each other.
  const claims = new Map<string, 'out' | 'in'>();
  const through = (row: number, line: number, from: number, to: number): string[] =>
    Array.from({ length: Math.max(0, to - from) }, (_, index) => `${row}:${line}:${from + index}`);
  for (const edge of input.edges) {
    const sourceCell = input.cells.get(edge.from.node);
    const targetCell = input.cells.get(edge.to.node);
    if (!sourceCell || !targetCell) continue;
    const source = { column: sourceCell.column, row: rowOf(sourceCell, edge.from) };
    const target = { column: targetCell.column, row: rowOf(targetCell, edge.to) };
    let reach = source.column + 1; // the furthest channel the output reaches through empty cells
    while (reach < input.columns && !occupied.has(`${reach}:${source.row}`)) reach++;
    let back = target.column; // the first channel from which the input can be reached through empty cells
    while (back > 0 && !occupied.has(`${back - 1}:${target.row}`)) back--;
    const common = {
      fromY: lineY(source.row, edge.from.line),
      toY: lineY(target.row, edge.to.line),
      edge,
      net: edge.from.key,
    };
    // Turn as late as possible: lines into the same input then run together only at its very end. Not where
    // the line's way through the empty cells is, at the same height, another line's way in the other direction.
    let turn: number | undefined;
    for (let channel = Math.min(reach, target.column); channel >= Math.max(source.column + 1, back) && turn === undefined; channel--) {
      const leaving = through(source.row, edge.from.line, source.column + 1, channel);
      const arriving = through(target.row, edge.to.line, channel, target.column);
      if (leaving.some((cell) => claims.get(cell) === 'in') || arriving.some((cell) => claims.get(cell) === 'out')) continue;
      for (const cell of leaving) claims.set(cell, 'out');
      for (const cell of arriving) claims.set(cell, 'in');
      turn = channel;
    }
    if (turn !== undefined) {
      plans.push({ ...common, first: turn });
    } else {
      const first = source.column + 1;
      const last = target.column;
      // the channel next to the line's row on the target's side, unless a step lies across it on the way or another is nearer both ends
      let channel = target.row >= source.row ? source.row + 1 : source.row;
      let best = Infinity;
      for (let candidate = 0; candidate <= rows; candidate++) {
        let clear = true;
        for (let column = Math.min(first, last); column < Math.max(first, last) && clear; column++)
          clear = !straddled.has(`${column}:${candidate}`);
        if (!clear) continue;
        const cost = away(source.row, candidate) + away(target.row, candidate) + away(source.row, candidate) / 1000;
        const preferred = candidate === (target.row >= source.row ? source.row + 1 : source.row) ? -1e-6 : 0;
        if (cost + preferred < best) [best, channel] = [cost + preferred, candidate];
      }
      const segment: Segment = {
        net: common.net,
        min: Math.min(first, last),
        max: Math.max(first, last),
        conns: [
          { at: first, side: source.row < channel ? -1 : 1 },
          { at: last, side: target.row < channel ? -1 : 1 },
        ],
        track: 0,
      };
      plans.push({ ...common, first, across: { channel, last, segment } });
    }
  }

  // 2a. The horizontal channels first: where a line crosses over decides how far its vertical pieces go.
  const horizontal: number[] = Array.from({ length: rows + 1 }, () => 0);
  horizontal.forEach((_, channel) => {
    const mine = plans.filter((plan) => plan.across?.channel === channel);
    const segments = merged(mine.flatMap((plan) => (plan.across ? [plan.across.segment] : [])));
    horizontal[channel] = assignTracks(segments);
    for (const plan of mine) {
      const found = segments.find((s) => s.net === plan.net && plan.across && overlap(s, plan.across.segment));
      if (plan.across && found) plan.across.segment = found;
    }
  });

  // 2b. The vertical channels.
  const channels: VerticalChannel[] = Array.from({ length: input.columns + 1 }, () => ({
    segments: [],
    jogs: new Map(),
  }));
  const runs = new Map<Plan, Run[]>();
  const add = (plan: Plan, channel: number, ends: readonly [Conn & { ref: YRef }, Conn & { ref: YRef }][]): void => {
    for (const [a, b] of ends) {
      channels[channel]?.segments.push({
        net: plan.net,
        min: Math.min(a.at, b.at),
        max: Math.max(a.at, b.at),
        conns: [a, b].map(({ at, side, pin }) => (pin === undefined ? { at, side } : { at, side, pin })),
        track: 0,
      });
    }
    const [a, b] = [ends[0]?.[0], ends[0]?.[1]];
    if (a && b) runs.set(plan, [...(runs.get(plan) ?? []), { channel, from: a.at, to: b.at, fromRef: a.ref, toRef: b.ref }]);
  };
  for (const plan of plans) {
    const { edge, across } = plan;
    const out = {
      at: plan.fromY,
      side: -1,
      pin: edge.from.key,
      ref: { port: edge.from.key, shift: 0 },
    } as const;
    const into = {
      at: plan.toY,
      side: 1,
      pin: edge.to.key,
      ref: { port: edge.to.key, shift: 0 },
    } as const;
    if (!across) {
      add(plan, plan.first, [[out, into]]);
      continue;
    }
    const { segment } = across;
    const at = trackY(across.channel, segment.track);
    const ref: YRef = { channel: across.channel, track: segment.track };
    // The line along the horizontal channel leaves a vertical one to the left, to the right, or (a fork) both.
    const turns = (channel: number): (Conn & { ref: YRef })[] => [
      ...(segment.min < channel ? [{ at, side: -1, ref } as const] : []),
      ...(segment.max > channel ? [{ at, side: 1, ref } as const] : []),
    ];
    add(
      plan,
      plan.first,
      turns(plan.first).map((turn) => [out, turn]),
    );
    add(
      plan,
      across.last,
      turns(across.last).map((turn) => [turn, into]),
    );
  }
  const vertical = channels.map((channel) => {
    // a line that crosses the channel at one height (straight from port to port) needs no track
    channel.segments = merged(channel.segments).filter((segment) => segment.max > segment.min);
    const before = breakCycles(channel); // may replace segments by their halves
    return assignTracks(channel.segments, before);
  });

  // The corners of each line.
  const routes = new Map<string, Vertex[]>();
  for (const plan of plans) {
    const { edge } = plan;
    const vertices: Vertex[] = [{ x: { port: edge.from.key }, y: { port: edge.from.key, shift: 0 } }];
    for (const run of runs.get(plan) ?? []) {
      if (run.from === run.to) continue;
      const channel = channels[run.channel];
      const pieces = (channel?.segments ?? []).filter((s) => s.net === plan.net).sort((a, b) => a.min - b.min);
      let index = pieces.findIndex((piece) => piece.min <= run.from && run.from <= piece.max);
      let piece = pieces[index];
      if (!channel || !piece) continue;
      const step = run.to > run.from ? 1 : -1;
      vertices.push({ x: { channel: run.channel, track: piece.track }, y: run.fromRef });
      while (run.to < piece.min || run.to > piece.max) {
        const jog = channel.jogs.get(step > 0 ? piece.max : piece.min);
        const next = pieces[(index += step)];
        if (!jog || !next) break;
        vertices.push({ x: { channel: run.channel, track: piece.track }, y: jog });
        vertices.push({ x: { channel: run.channel, track: next.track }, y: jog });
        piece = next;
      }
      vertices.push({ x: { channel: run.channel, track: piece.track }, y: run.toRef });
    }
    vertices.push({ x: { port: edge.to.key }, y: { port: edge.to.key, shift: 0 } });
    routes.set(edge.id, vertices);
  }
  return { vertical, horizontal, routes };
}

/**
 * What `route` needs to know about a workflow: where its steps are and which port rows its lines join.
 * `ports` are the ports of every step, by step id.
 */
export function routingInput(
  layout: ReadonlyWorkflow['layout'],
  graphEdges: ReadonlyWorkflow['graph']['edges'],
  ports: ReadonlyMap<string, StepPorts>,
): RoutingInput {
  const cells = new Map<string, { column: number; row: number; span: number }>();
  for (const { id, column, row, span } of placed(layout)) cells.set(id, { column, row, span });
  const lines = new Map<string, number>();
  for (const [id, { inputs, outputs }] of ports) {
    inputs.forEach((port, line) => lines.set(portKey(id, port.id), line));
    outputs.forEach((port, line) => lines.set(portKey(id, port.id), line));
  }
  const edges: RouteEdge[] = [];
  for (const [id, edge] of Object.entries(graphEdges)) {
    const from = portKey(edge.from.node, edge.from.port);
    const to = portKey(edge.to.node, edge.to.port);
    const fromLine = lines.get(from);
    const toLine = lines.get(to);
    if (fromLine === undefined || toLine === undefined) continue;
    edges.push({
      id,
      from: { key: from, node: edge.from.node, line: fromLine, row: portRow(fromLine) },
      to: { key: to, node: edge.to.node, line: toLine, row: portRow(toLine) },
    });
  }
  return { columns: layout.columns.length, cells, edges };
}
