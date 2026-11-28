// The Curves step's curve (curves.ts) and the lines it becomes (curvesscript.ts). What Siril itself makes of
// those lines is pinned by web/src/app/workflow/steps/curves/curves.siril.ts; here the curve is held to the
// expression it is written as, worked out by the app's port of Siril's pm, to the last bit.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addPoint,
  curveExpression,
  curveOf,
  curvePieces,
  curvesDoNothing,
  curvesPm,
  curvesSettingsOf,
  identityPoints,
  isIdentityCurve,
  knotsOf,
  MAX_CURVE_POINTS,
  movePoint,
  pointNear,
  removePoint,
  type CurveInterpolation,
  type CurvePoint,
} from "../src/tool/curves.ts";
import { curvesScript } from "../src/tool/curvesscript.ts";
import { compilePm, checkPm } from "../src/tool/sirilpm-evaluate.ts";
import { parsePm, pmSettingsOf } from "../src/tool/sirilpm.ts";

const BEND: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 0.1, y: 0.95 },
  { x: 0.2, y: 0.05 },
  { x: 1, y: 1 },
];
const ENDS: CurvePoint[] = [
  { x: 0.1, y: 0.05 },
  { x: 0.4, y: 0.7 },
  { x: 0.8, y: 0.9 },
];
const BOTH: CurveInterpolation[] = ["spline", "linear"];

/** The expression worked out by the port of Siril's pm, at x. */
function pmAt(expression: string): (x: number) => number {
  const parsed = parsePm(expression, (name) => name === "I1");
  if (!("node" in parsed)) throw new Error(`does not parse: ${expression}`);
  const run = compilePm(parsed.node, ["I1"]);
  const samples = new Float64Array(1);
  return (x) => {
    samples[0] = Math.fround(x);
    return Math.fround(run(samples));
  };
}

test("the curve is the expression it is written as, to the last bit, inside and outside its points", () => {
  for (const points of [BEND, ENDS, identityPoints()])
    for (const interpolation of BOTH) {
      const expression = curveExpression(curvePieces(points, interpolation));
      const pm = pmAt(expression);
      const curve = curveOf({ points, interpolation });
      for (let i = -50; i <= 1050; i++) {
        const x = Math.fround(i / 1000);
        assert.equal(curve(x), pm(x), `${interpolation} ${JSON.stringify(points)} at ${x}`);
      }
      for (const knot of points) assert.equal(curve(Math.fround(knot.x)), pm(Math.fround(knot.x)));
    }
});

test("the curve goes through its points, is their heights outside them, and a spline is cut off at 0 and 1", () => {
  for (const interpolation of BOTH) {
    const curve = curveOf({ points: ENDS, interpolation });
    for (const point of ENDS) assert.ok(Math.abs(curve(point.x) - point.y) < 1e-6);
    assert.equal(curve(0), Math.fround(0.05));
    assert.equal(curve(0.95), Math.fround(0.9));
  }
  const spline = curveOf({ points: BEND, interpolation: "spline" });
  const values = Array.from({ length: 1001 }, (_, i) => spline(i / 1000));
  // (the natural spline through these swings far above 1 and below 0 between the points)
  assert.ok(values.includes(1) && values.includes(0));
  assert.ok(values.every((v) => v >= 0 && v <= 1));
});

test("the cubic spline is the natural one: straight at both ends", () => {
  const { c, e, xs } = curvePieces(BEND, "spline");
  assert.equal(c[0], 0);
  // the second derivative at the last point, 2c + 6e·h of the last segment
  const last = xs.length - 1;
  const h = 1 - (xs[last] ?? 0);
  assert.ok(Math.abs(2 * (c[last] ?? 0) + 6 * (e[last] ?? 0) * h) < 1e-9);
});

test("Siril's pm takes the expression as the step writes it", () => {
  const many = Array.from({ length: MAX_CURVE_POINTS }, (_, i) => ({ x: i / (MAX_CURVE_POINTS - 1), y: ((i * 37) % 100) / 100 }));
  for (const points of [BEND, ENDS, many])
    for (const interpolation of BOTH) {
      const expression = curveExpression(curvePieces(points, interpolation));
      assert.doesNotMatch(expression, /\s/);
      const problems = checkPm(pmSettingsOf({ expression }), { connected: new Set(["I1"]), images: { I1: { channels: 1 } } });
      assert.deepEqual(problems.expression, [], expression.slice(0, 200));
    }
});

test("the settings: points sorted, one per x and kept in range; every channel on unless switched off", () => {
  const settings = curvesSettingsOf({
    points: [
      { x: 1.2, y: 0.5 },
      { x: 0.3, y: -1 },
      { x: 0.3, y: 0.9 },
    ],
    green: false,
    interpolation: "Akima",
  });
  assert.deepEqual(settings.points, [
    { x: 0.3, y: 0 },
    { x: 1, y: 0.5 },
  ]);
  assert.equal(settings.interpolation, "spline");
  assert.deepEqual([settings.red, settings.green, settings.blue], [true, false, true]);
  assert.deepEqual(knotsOf([{ x: 0.5, y: 0.5 }]), identityPoints());
});

test("what changes nothing: the straight line, or no channel of a colour image switched on", () => {
  const straight = curvesSettingsOf({});
  assert.ok(isIdentityCurve(straight.points) && curvesDoNothing(straight, 3));
  const bent = curvesSettingsOf({ points: BEND, red: false, green: false, blue: false });
  assert.ok(curvesDoNothing(bent, 3));
  // (a greyscale image has its one channel curved whatever the switches say)
  assert.ok(!curvesDoNothing(bent, 1));
  assert.equal(curvesPm(straight, 3), undefined);
});

test("the lines: one pm where every channel is curved, a pm for each channel otherwise", () => {
  const image = { width: 10, height: 10, channels: 3 };
  const all = curvesScript({ points: BEND }, { connected: new Set(["in_image"]), image });
  assert.equal(all.lines.length, 1);
  assert.match(all.lines[0] ?? "", /^pm "iif\(\$I1\$>1,1,/);
  assert.deepEqual(all.staged, [{ port: "in_image", name: "I1" }]);
  assert.equal(all.load, false);

  const some = curvesScript({ points: BEND, green: false }, { connected: new Set(["in_image"]), image });
  assert.deepEqual(some.lines.slice(0, 2), ["load I1", "split I1_r I1_g I1_b"]);
  assert.ok(some.lines.includes('pm "$I1_g$"'));
  assert.equal(some.lines.at(-1), "rgbcomp pm_r pm_g pm_b -out=pm_rgb");
  assert.equal(some.result, "pm_rgb.fit");

  const mono = curvesScript({ points: BEND, red: false }, { connected: new Set(["in_image"]), image: { ...image, channels: 1 } });
  assert.equal(mono.lines.length, 1);
  assert.deepEqual(curvesScript({}, { connected: new Set(["in_image"]), image }).lines, []);
});

test("moving, adding and removing points", () => {
  const points = identityPoints();
  const added = addPoint(points, 0.5, 0.7);
  assert.deepEqual(added, {
    points: [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.7 },
      { x: 1, y: 1 },
    ],
    index: 1,
  });
  assert.equal(addPoint(points, 0.0004, 0.2), undefined);
  // the ends move too, but never past their neighbours
  const moved = movePoint(added?.points ?? [], 0, 0.8, 0.1);
  assert.deepEqual(moved[0], { x: 0.499, y: 0.1 });
  assert.deepEqual(movePoint(points, 1, 1.5, 2)[1], { x: 1, y: 1 });
  assert.equal(removePoint(points, 0), undefined);
  assert.deepEqual(removePoint(added?.points ?? [], 0), [
    { x: 0.5, y: 0.7 },
    { x: 1, y: 1 },
  ]);
  assert.equal(pointNear(points, { x: 0.02, y: 0.01 }, { x: 0.03, y: 0.03 }), 0);
  assert.equal(pointNear(points, { x: 0.5, y: 0.5 }, { x: 0.03, y: 0.03 }), undefined);
});
