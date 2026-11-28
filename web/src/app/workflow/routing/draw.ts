// From routes to pixels: the sizes of the channels, and the path of each line once the page has been measured.
import type { Routing, Vertex } from './route';

/** Distance between two tracks of a channel, and between the outermost track and the steps beside the channel. */
export const TRACK_GAP = 12;
const CHANNEL_MARGIN = 12;
/** Distance between two port rows of a step (node-ports.scss makes it so): what a jog's shift is a fraction of. */
export const PORT_PITCH = 20;
const CORNER = 6;

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** What was measured on the page, in the grid's own pixels. */
export interface Geometry {
  /** The middle of each vertical channel ([c] is left of column c) and of each horizontal one ([r] is above row r). */
  readonly vertical: readonly number[];
  readonly horizontal: readonly number[];
  /** The middle of each port's dot, by port key. */
  readonly ports: ReadonlyMap<string, Point>;
}

/** How wide a channel with this many tracks must be. */
export function channelSize(tracks: number): number {
  return tracks > 0 ? (tracks - 1) * TRACK_GAP + 2 * CHANNEL_MARGIN : 0;
}

/**
 * The padding a cell needs on the side of a channel so that the channel's tracks fit. The channel is centred on
 * the line between two cells, so each gives half; the first channel has a cell on one side only (`whole`).
 */
export function gutter(tracks: number, base: number, whole: boolean): number {
  return Math.max(base, whole ? channelSize(tracks) : channelSize(tracks) / 2);
}

const offset = (track: number, tracks: number): number => (track - (tracks - 1) / 2) * TRACK_GAP;

/** The corners of a route in pixels; undefined while one of its ports or channels has not been measured. */
export function resolve(route: readonly Vertex[], routing: Routing, geometry: Geometry): Point[] | undefined {
  const points: Point[] = [];
  for (const { x: xRef, y: yRef } of route) {
    let x: number | undefined;
    let y: number | undefined;
    if ('port' in xRef) x = geometry.ports.get(xRef.port)?.x;
    else {
      const middle = geometry.vertical[xRef.channel];
      if (middle !== undefined) x = middle + offset(xRef.track, routing.vertical[xRef.channel] ?? 1);
    }
    if ('port' in yRef) {
      const port = geometry.ports.get(yRef.port);
      if (port) y = port.y + yRef.shift * PORT_PITCH;
    } else {
      const middle = geometry.horizontal[yRef.channel];
      if (middle !== undefined) y = middle + offset(yRef.track, routing.horizontal[yRef.channel] ?? 1);
    }
    if (x === undefined || y === undefined) return undefined;
    const last = points.at(-1);
    const before = points.at(-2);
    if (last && last.x === x && last.y === y) continue;
    // a corner that turned out to be no turn at all
    if (last && before && ((before.x === last.x && last.x === x) || (before.y === last.y && last.y === y))) points.pop();
    points.push({ x, y });
  }
  return points;
}

const distance = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y);
const towards = (from: Point, to: Point, by: number): Point => {
  const length = distance(from, to) || 1;
  return {
    x: from.x + ((to.x - from.x) * by) / length,
    y: from.y + ((to.y - from.y) * by) / length,
  };
};
const text = ({ x, y }: Point): string => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;

/** An SVG path through the points, with rounded corners. */
export function pathOf(points: readonly Point[]): string {
  const first = points[0];
  if (!first) return '';
  let d = `M${text(first)}`;
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const point = points[i];
    const next = points[i + 1];
    if (!previous || !point) continue;
    if (!next) {
      d += `L${text(point)}`;
      continue;
    }
    const radius = Math.min(CORNER, distance(previous, point) / 2, distance(point, next) / 2);
    d += `L${text(towards(point, previous, radius))}Q${text(point)} ${text(towards(point, next, radius))}`;
  }
  return d;
}

/** How far two paths from the same point run together. */
function sharedLength(a: readonly Point[], b: readonly Point[]): number {
  let length = 0;
  for (let i = 0; i + 1 < Math.min(a.length, b.length); i++) {
    const [from, toA, toB] = [a[i], a[i + 1], b[i + 1]];
    if (!from || !toA || !toB) break;
    if (toA.x === toB.x && toA.y === toB.y) {
      length += distance(from, toA);
      continue;
    }
    const sameWay = Math.sign(toA.x - from.x) === Math.sign(toB.x - from.x) && Math.sign(toA.y - from.y) === Math.sign(toB.y - from.y);
    if (sameWay) length += Math.min(distance(from, toA), distance(from, toB));
    break;
  }
  return length;
}

function pointAt(path: readonly Point[], along: number): Point | undefined {
  let left = along;
  for (let i = 0; i + 1 < path.length; i++) {
    const [from, to] = [path[i], path[i + 1]];
    if (!from || !to) break;
    const length = distance(from, to);
    if (left <= length) return towards(from, to, left);
    left -= length;
  }
  return undefined;
}

/** Where the lines of one net (all from the same output port) fork: the places to draw a dot. */
export function forks(paths: readonly (readonly Point[])[]): Point[] {
  const points = new Map<string, Point>();
  paths.forEach((path, index) => {
    const shared = Math.max(0, ...paths.slice(0, index).map((earlier) => sharedLength(path, earlier)));
    const point = shared > 0 ? pointAt(path, shared) : undefined;
    if (point) points.set(text(point), point);
  });
  return [...points.values()];
}

/** A place on a line for a few characters of text: the middle of a straight piece, and whether that piece runs up and down (the text is then turned to run along it). */
export interface LabelSpot extends Point {
  readonly vertical: boolean;
}

/** The middle of the longest straight piece of a path, not counting its first `after` pixels; and how long the piece is. */
function longestPiece(path: readonly Point[], after: number): (LabelSpot & { readonly length: number }) | undefined {
  let best: (LabelSpot & { readonly length: number }) | undefined;
  let skip = after;
  for (let i = 0; i + 1 < path.length; i++) {
    const [from, to] = [path[i], path[i + 1]];
    if (!from || !to) break;
    const whole = distance(from, to);
    const start = towards(from, to, Math.min(skip, whole));
    skip = Math.max(0, skip - whole);
    const length = distance(start, to);
    if (!best || length > best.length) best = { x: (start.x + to.x) / 2, y: (start.y + to.y) / 2, vertical: start.x === to.x, length };
  }
  return best;
}

/** The least a straight piece measures for text to go on it without running into the corners. */
const LABEL_ROOM = 40;

/**
 * Where the lines of one net say what they carry: on each line, the middle of its longest straight piece. A
 * line that runs with an earlier one at first has it on its own part, after the fork, so that every branch
 * says it once and the common run does not say it again for every line; unless its own part has no room.
 */
export function labelSpots(paths: readonly (readonly Point[])[]): LabelSpot[] {
  const spots = new Map<string, LabelSpot>();
  paths.forEach((path, index) => {
    const shared = Math.max(0, ...paths.slice(0, index).map((earlier) => sharedLength(path, earlier)));
    const own = longestPiece(path, shared);
    const piece = own && (shared === 0 || own.length >= LABEL_ROOM) ? own : longestPiece(path, 0);
    // (a line with no length at all, as before the page is laid out, has it where it is)
    const spot = piece ?? (path[0] && { ...path[0], vertical: false });
    if (spot) spots.set(text(spot), { x: spot.x, y: spot.y, vertical: spot.vertical });
  });
  return [...spots.values()];
}
