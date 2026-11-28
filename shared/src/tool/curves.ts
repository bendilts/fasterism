// The Curves step (custom.ts, CURVES) as Siril's Curves dialog has it: one curve, through points dragged on
// it, applied to the channels that are switched on (red, green, blue; the one channel of a greyscale image),
// the others left as they are. How the curve runs between its points is Siril's (src/filters/curve_transform.c
// of Siril 1.4.4, read from the program itself: its cubic_spline_fit, cubic_spline_interpolate and the linear
// branch of apply_curve):
//
//   - "Cubic spline" is the natural cubic spline through the points (second derivative 0 at both ends), its
//     coefficients found by the usual tridiagonal system; "Linear" is straight lines between them.
//   - Below the first point the curve is that point's height, above the last the last one's: nothing is
//     extended.
//   - Between them a spline is cut off at 0 and at 1 (where it overshoots between two points, it is clamped
//     there; there is nothing else to its "clamping"). Lines between points of [0,1] stay in [0,1].
//
// Siril's dialog cannot be run from a script, so the step is Siril's `pm` with the curve written as an
// expression (`curvesPm`): nested `iif`s choose the segment, each segment its polynomial in Horner's form with
// the image repeated in it, as Siril's `iif` takes its first value only where the condition is above 0. The
// live picture works the expression out exactly as pm does (`curveTransfer`: the same operations, in double
// precision, stored as 32-bit floats), and the fixtures of real Siril runs hold the two together
// (web/src/app/workflow/steps/curves/curves.siril.ts).
import { isArray, isEqual, isNumber, isObject, isSome, type ValidatedType } from "../validator.ts";

export const isCurvePoints = isArray(isObject({ x: isNumber, y: isNumber }));
export type CurvePoint = ValidatedType<typeof isCurvePoints>[number];

export const isCurveInterpolation = isSome(isEqual("spline"), isEqual("linear"));
export type CurveInterpolation = ValidatedType<typeof isCurveInterpolation>;

export const CURVE_INTERPOLATIONS: readonly { readonly value: CurveInterpolation; readonly label: string }[] = [
  { value: "spline", label: "Cubic spline" },
  { value: "linear", label: "Linear" },
];

/** The most points a curve has: the room Siril's spline keeps for them. */
export const MAX_CURVE_POINTS = 100;

/** The settings of a Curves step. */
export interface CurvesSettings {
  /** In increasing x, each in [0,1] × [0,1], at least two. */
  readonly points: readonly CurvePoint[];
  readonly interpolation: CurveInterpolation;
  readonly red: boolean;
  readonly green: boolean;
  readonly blue: boolean;
}

/** The points of a curve that changes nothing. */
export function identityPoints(): CurvePoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** The points in increasing x, one per x, each within [0,1]; the straight line where fewer than two are left. */
export function knotsOf(points: readonly CurvePoint[]): CurvePoint[] {
  const sorted = points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point) => ({ x: clamp01(point.x), y: clamp01(point.y) }))
    .sort((p, q) => p.x - q.x);
  const out: CurvePoint[] = [];
  for (const point of sorted) if (out.length === 0 || point.x > (out.at(-1)?.x ?? 0)) out.push(point);
  return out.length >= 2 ? out.slice(0, MAX_CURVE_POINTS) : identityPoints();
}

/** The settings from a step's `params`: what is missing or of another kind is the default. */
export function curvesSettingsOf(params: Readonly<Record<string, unknown>>): CurvesSettings {
  const points = params["points"];
  const interpolation = params["interpolation"];
  const flag = (id: string): boolean => params[id] !== false;
  return {
    points: isCurvePoints(points) ? knotsOf(points) : identityPoints(),
    interpolation: isCurveInterpolation(interpolation) ? interpolation : "spline",
    red: flag("red"),
    green: flag("green"),
    blue: flag("blue"),
  };
}

/** The curve changes nothing: the straight line from (0,0) to (1,1) and no other point. */
export function isIdentityCurve(points: readonly CurvePoint[]): boolean {
  const [first, last] = points;
  return points.length === 2 && first?.x === 0 && first.y === 0 && last?.x === 1 && last.y === 1;
}

/** Which of an image's channels the curve is applied to: the one of a greyscale image always. */
export function curvedChannels(settings: Pick<CurvesSettings, "red" | "green" | "blue">, channels: number): readonly boolean[] {
  return channels >= 3 ? [settings.red, settings.green, settings.blue] : [true];
}

/** The step changes nothing in an image of so many channels. */
export function curvesDoNothing(settings: CurvesSettings, channels: number): boolean {
  return isIdentityCurve(settings.points) || !curvedChannels(settings, channels).some(Boolean);
}

// ---- The curve ----

/** The curve between its points: segment i, from xs[i], is ys[i] + d·(b[i] + d·(c[i] + d·e[i])) with d = x − xs[i]. */
export interface CurvePieces {
  readonly linear: boolean;
  /** Where each segment is measured from, and its height there. */
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  readonly b: readonly number[];
  readonly c: readonly number[];
  readonly e: readonly number[];
  /** The points themselves, as they are compared with. */
  readonly knots: readonly CurvePoint[];
}

/** The natural cubic spline through the knots, as Siril's cubic_spline_fit works it out. */
function spline(knots: readonly CurvePoint[]): CurvePieces {
  const n = knots.length - 1;
  const x = knots.map((k) => k.x);
  const a = knots.map((k) => k.y);
  const h: number[] = [];
  for (let i = 0; i < n; i++) h.push(x[i + 1]! - x[i]!);
  const alpha = new Array<number>(n + 1).fill(0);
  for (let i = 1; i < n; i++) alpha[i] = (3 / h[i]!) * (a[i + 1]! - a[i]!) - (3 / h[i - 1]!) * (a[i]! - a[i - 1]!);
  const l = new Array<number>(n + 1).fill(1);
  const mu = new Array<number>(n + 1).fill(0);
  const z = new Array<number>(n + 1).fill(0);
  for (let i = 1; i < n; i++) {
    l[i] = 2 * (x[i + 1]! - x[i - 1]!) - h[i - 1]! * mu[i - 1]!;
    mu[i] = h[i]! / l[i]!;
    z[i] = (alpha[i]! - h[i - 1]! * z[i - 1]!) / l[i]!;
  }
  const c = new Array<number>(n + 1).fill(0);
  const b = new Array<number>(n).fill(0);
  const e = new Array<number>(n).fill(0);
  for (let j = n - 1; j >= 0; j--) {
    c[j] = z[j]! - mu[j]! * c[j + 1]!;
    b[j] = (a[j + 1]! - a[j]!) / h[j]! - (h[j]! * (c[j + 1]! + 2 * c[j]!)) / 3;
    e[j] = (c[j + 1]! - c[j]!) / (3 * h[j]!);
  }
  return { linear: false, xs: x.slice(0, n), ys: a.slice(0, n), b, c: c.slice(0, n), e, knots };
}

/**
 * Straight lines between the knots, as Siril's apply_curve draws them: the slope from the points as they are,
 * the height and the start of the segment as 32-bit floats.
 */
function lines(knots: readonly CurvePoint[]): CurvePieces {
  const n = knots.length - 1;
  const b: number[] = [];
  for (let i = 0; i < n; i++) b.push((knots[i + 1]!.y - knots[i]!.y) / (knots[i + 1]!.x - knots[i]!.x));
  const zeros = b.map(() => 0);
  return {
    linear: true,
    xs: knots.slice(0, n).map((k) => Math.fround(k.x)),
    ys: knots.slice(0, n).map((k) => Math.fround(k.y)),
    b,
    c: zeros,
    e: zeros,
    knots,
  };
}

/** How the curve runs between its points. */
export function curvePieces(points: readonly CurvePoint[], interpolation: CurveInterpolation): CurvePieces {
  const knots = knotsOf(points);
  return interpolation === "linear" ? lines(knots) : spline(knots);
}

/**
 * The curve as Siril's `pm` works out the expression `curveExpression` writes: the same operations in the same
 * order, in double precision, the result a 32-bit float. What the step's live picture and its graph go by.
 */
export function curveTransfer(pieces: CurvePieces): (x: number) => number {
  const { xs, ys, b, c, e, knots, linear } = pieces;
  const first = knots[0]!;
  const last = knots[knots.length - 1]!;
  const segments = xs.length;
  const firstY = Math.fround(first.y);
  const lastY = Math.fround(last.y);
  return (x) => {
    if (x > last.x) return lastY;
    if (x < first.x) return firstY;
    // (the first segment whose end is not below x, as Siril looks for it and as the nested iifs choose; the
    // last where there is none, x being no number)
    let i = 0;
    let high = segments - 1;
    while (i < high) {
      const middle = (i + high) >> 1;
      if (x <= knots[middle + 1]!.x) high = middle;
      else i = middle + 1;
    }
    const d = xs[i] === 0 ? x : x - xs[i]!;
    if (linear) return Math.fround(ys[i]! + b[i]! * d);
    const value = ys[i]! + d * (b[i]! + d * (c[i]! + d * e[i]!));
    // (C's macros, as pm's max and min are: max(v, 0) is v where v > 0)
    const low = value > 0 ? value : 0;
    return Math.fround(low < 1 ? low : 1);
  };
}

/** The curve of a step's settings, as `curveTransfer` works it out. */
export function curveOf(settings: Pick<CurvesSettings, "points" | "interpolation">): (x: number) => number {
  return curveTransfer(curvePieces(settings.points, settings.interpolation));
}

// ---- As Siril's pm ----

/** A number as written into the expression: the shortest that reads back as the same double (C's strtod reads an exponent). */
const written = (value: number): string => (Object.is(value, -0) ? "0" : String(value));

/** `+value` or `-value`, after something. */
const signed = (value: number): string => (value < 0 ? `-${written(-value)}` : `+${written(value)}`);

/**
 * The curve as one expression of Siril's pm on the image `image`: which segment a value is in is chosen by
 * nested iifs, the image repeated in each; outside the points it is their heights, and a spline is kept
 * within 0 and 1, as Siril's curve is. No spaces (Siril takes them out anyway).
 */
export function curveExpression(pieces: CurvePieces, image = "I1"): string {
  const { xs, ys, b, c, e, knots, linear } = pieces;
  const first = knots[0]!;
  const last = knots[knots.length - 1]!;
  const distance = (i: number): string => (xs[i] === 0 ? image : `(${image}${signed(-xs[i]!)})`);
  const segment = (i: number): string => {
    const d = distance(i);
    if (linear) return `${written(ys[i]!)}${signed(b[i]!)}*${d}`;
    return `${written(ys[i]!)}+${d}*(${written(b[i]!)}+${d}*(${written(c[i]!)}+${d}*${written(e[i]!)}))`;
  };
  let inside = segment(xs.length - 1);
  for (let i = xs.length - 2; i >= 0; i--) inside = `iif(${image}<=${written(knots[i + 1]!.x)},${segment(i)},${inside})`;
  if (!linear) inside = `min(max(${inside},0),1)`;
  return `iif(${image}>${written(last.x)},${written(last.y)},iif(${image}<${written(first.x)},${written(first.y)},${inside}))`;
}

/**
 * The settings of a Pixel math step (siril.ts, PM) that do what the Curves step does to an image of so many
 * channels: one expression where every channel is curved, or one for each of red, green and blue, a channel
 * that is not curved being I1 as it is. Undefined where the step changes nothing.
 */
export function curvesPm(settings: CurvesSettings, channels: number): Record<string, unknown> | undefined {
  if (curvesDoNothing(settings, channels)) return undefined;
  const expression = curveExpression(curvePieces(settings.points, settings.interpolation));
  const curved = curvedChannels(settings, channels);
  const base = { parameters: "", rescale: false, rescaleLow: 0, rescaleHigh: 1 };
  if (curved.every(Boolean)) return { ...base, singleExpression: true, expression };
  const [red, green, blue] = curved.map((on) => (on ? expression : "I1"));
  return { ...base, singleExpression: false, expression: "I1", expressionRed: red, expressionGreen: green, expressionBlue: blue };
}

// ---- Changes to the points of a curve. Each returns new points and leaves what it is given alone. ----

/** How close two points of a curve may be in x. */
export const MIN_POINT_GAP = 0.001;

/** A coordinate as it is kept: within 0 and 1, to six decimals. */
const kept = (value: number): number => Math.round(clamp01(value) * 1e6) / 1e6;

/** The point nearest to `at`, if it is within `reach` each way. */
export function pointNear(
  points: readonly CurvePoint[],
  at: CurvePoint,
  reach: { readonly x: number; readonly y: number },
): number | undefined {
  let best: number | undefined;
  let distance = Infinity;
  points.forEach((point, index) => {
    const dx = Math.abs(point.x - at.x) / reach.x;
    const dy = Math.abs(point.y - at.y) / reach.y;
    if (dx > 1 || dy > 1) return;
    const d = Math.hypot(dx, dy);
    if (d < distance) {
      best = index;
      distance = d;
    }
  });
  return best;
}

/** Moves a point: it stays between its neighbours, never closer than MIN_POINT_GAP to one, and within [0,1]. */
export function movePoint(points: readonly CurvePoint[], index: number, x: number, y: number): CurvePoint[] {
  return points.map((point, i) => {
    if (i !== index) return point;
    const low = i === 0 ? 0 : points[i - 1]!.x + MIN_POINT_GAP;
    const high = i === points.length - 1 ? 1 : points[i + 1]!.x - MIN_POINT_GAP;
    return { x: kept(Math.min(high, Math.max(low, x))), y: kept(y) };
  });
}

/** Adds a point where it falls in x. Undefined where there is no room for one, or the curve has as many as it can. */
export function addPoint(points: readonly CurvePoint[], x: number, y: number): { points: CurvePoint[]; index: number } | undefined {
  if (points.length >= MAX_CURVE_POINTS) return undefined;
  const at = kept(x);
  const index = points.findIndex((point) => point.x > at);
  const place = index < 0 ? points.length : index;
  const before = points[place - 1];
  const after = points[place];
  if ((before && at - before.x < MIN_POINT_GAP) || (after && after.x - at < MIN_POINT_GAP)) return undefined;
  return { points: [...points.slice(0, place), { x: at, y: kept(y) }, ...points.slice(place)], index: place };
}

/** Removes a point. Undefined where only two are left, which a curve needs. */
export function removePoint(points: readonly CurvePoint[], index: number): CurvePoint[] | undefined {
  if (points.length <= 2 || index < 0 || index >= points.length) return undefined;
  return points.filter((_, i) => i !== index);
}
