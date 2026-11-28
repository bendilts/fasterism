import { forks, pathOf, resolve, type Geometry, type Point } from './draw';
import { portKey, route, type RouteEdge, type Routing, type RoutingInput } from './route';

// A made-up page: columns 1000 apart with a step 300 wide in the middle of each, rows 600 apart with a step 300
// high, ports 20 apart from 50 below the step's top. Wide enough gaps for any number of tracks in these tests.
const COLUMN = 1000;
const ROW = 600;
const box = (column: number, row: number) => ({
  left: column * COLUMN + 350,
  right: column * COLUMN + 650,
  top: row * ROW + 150,
  bottom: row * ROW + 450,
});

interface Step {
  readonly id: string;
  readonly column: number;
  readonly row: number;
}

function problem(steps: readonly Step[], wires: readonly (readonly [string, number, string, number])[]) {
  const cells = new Map(steps.map((step) => [step.id, { column: step.column, row: step.row }]));
  const edges: RouteEdge[] = wires.map(([from, out, to, into], index) => ({
    id: `e${index}`,
    from: { key: portKey(from, `out_${out}`), node: from, line: out },
    to: { key: portKey(to, `in_${into}`), node: to, line: into },
  }));
  const columns = Math.max(0, ...steps.map((step) => step.column + 1));
  const rows = Math.max(0, ...steps.map((step) => step.row + 1));
  const input: RoutingInput = { columns, cells, edges };
  const ports = new Map<string, Point>();
  for (const step of steps) {
    const { left, right, top } = box(step.column, step.row);
    for (let line = 0; line < 8; line++) {
      ports.set(portKey(step.id, `in_${line}`), { x: left, y: top + 50 + line * 20 });
      ports.set(portKey(step.id, `out_${line}`), { x: right, y: top + 50 + line * 20 });
    }
  }
  const geometry: Geometry = {
    vertical: Array.from({ length: columns + 1 }, (_, c) => c * COLUMN),
    horizontal: Array.from({ length: rows + 1 }, (_, r) => r * ROW),
    ports,
  };
  return { input, edges, geometry, steps };
}

function drawn(p: ReturnType<typeof problem>, routing: Routing): Map<string, Point[]> {
  const paths = new Map<string, Point[]>();
  for (const edge of p.edges) {
    const vertices = routing.routes.get(edge.id);
    const points = vertices && resolve(vertices, routing, p.geometry);
    if (!points) throw new Error(`no route for ${edge.id}`);
    paths.set(edge.id, points);
  }
  return paths;
}

type Piece = readonly [Point, Point];
const pieces = (path: readonly Point[]): Piece[] => path.slice(1).map((point, index) => [path[index] ?? point, point] as const);
const horizontal = ([a, b]: Piece) => a.y === b.y;

/** The length two pieces have in common when they lie along the same line. */
function shared(p: Piece, q: Piece): number {
  if (horizontal(p) !== horizontal(q)) return 0;
  const [along, fixed] = horizontal(p) ? (['x', 'y'] as const) : (['y', 'x'] as const);
  if (p[0][fixed] !== q[0][fixed]) return 0;
  const low = Math.max(Math.min(p[0][along], p[1][along]), Math.min(q[0][along], q[1][along]));
  const high = Math.min(Math.max(p[0][along], p[1][along]), Math.max(q[0][along], q[1][along]));
  return Math.max(0, high - low);
}

function crosses(p: Piece, q: Piece): boolean {
  if (horizontal(p) === horizontal(q)) return false;
  const [h, v] = horizontal(p) ? [p, q] : [q, p];
  const x = v[0].x;
  const y = h[0].y;
  return x > Math.min(h[0].x, h[1].x) && x < Math.max(h[0].x, h[1].x) && y > Math.min(v[0].y, v[1].y) && y < Math.max(v[0].y, v[1].y);
}

/** Everything that must hold of any routing: only right angles, no line through a step, no two nets on top of each other. */
function check(p: ReturnType<typeof problem>, routing: Routing): { crossings: number } {
  const paths = drawn(p, routing);
  let crossings = 0;
  for (const edge of p.edges) {
    const path = paths.get(edge.id) ?? [];
    expect(path[0]).toEqual(p.geometry.ports.get(edge.from.key));
    expect(path.at(-1)).toEqual(p.geometry.ports.get(edge.to.key));
    for (const piece of pieces(path)) {
      expect(piece[0].x === piece[1].x || piece[0].y === piece[1].y, `${edge.id} has a slanted piece`).toBe(true);
      for (const step of p.steps) {
        const { left, right, top, bottom } = box(step.column, step.row);
        const inside =
          Math.max(piece[0].x, piece[1].x) > left &&
          Math.min(piece[0].x, piece[1].x) < right &&
          Math.max(piece[0].y, piece[1].y) > top &&
          Math.min(piece[0].y, piece[1].y) < bottom;
        expect(inside, `${edge.id} runs through ${step.id}`).toBe(false);
      }
    }
    for (const other of p.edges) {
      if (other.id <= edge.id || other.from.key === edge.from.key) continue;
      const end = p.geometry.ports.get(edge.to.key);
      for (const a of pieces(path)) {
        for (const b of pieces(paths.get(other.id) ?? [])) {
          if (crosses(a, b)) crossings++;
          // the one overlap there may be: the last stretch into an input both lines end on
          const meeting = other.to.key === edge.to.key && horizontal(a) && a[0].y === end?.y;
          if (!meeting) expect(shared(a, b), `${edge.id} and ${other.id} overlap`).toBe(0);
        }
      }
    }
  }
  return { crossings };
}

describe('route', () => {
  it('draws a straight line between ports at the same height, using no track', () => {
    const p = problem(
      [
        { id: 'a', column: 0, row: 0 },
        { id: 'b', column: 1, row: 0 },
      ],
      [['a', 0, 'b', 0]],
    );
    const routing = route(p.input);
    expect(routing.vertical).toEqual([0, 0, 0]);
    expect(drawn(p, routing).get('e0')).toHaveLength(2);
    expect(pathOf(drawn(p, routing).get('e0') ?? [])).toBe('M650 200L1350 200');
  });

  it('turns once in the channel between neighbours, and runs straight through empty cells', () => {
    const p = problem(
      [
        { id: 'a', column: 0, row: 0 },
        { id: 'b', column: 2, row: 1 },
      ],
      [['a', 0, 'b', 0]],
    );
    const routing = route(p.input);
    expect(routing.vertical).toEqual([0, 0, 1, 0]);
    expect(routing.horizontal).toEqual([0, 0, 0]);
    // out of a, straight over the empty cell, down the channel just before b
    expect(
      drawn(p, routing)
        .get('e0')
        ?.map((point) => point.x),
    ).toEqual([650, 2000, 2000, 2350]);
    check(p, routing);
  });

  it('goes around a step that is in the way, along the channel between the rows', () => {
    const p = problem(
      [
        { id: 'a', column: 0, row: 0 },
        { id: 'x', column: 1, row: 0 },
        { id: 'b', column: 2, row: 0 },
      ],
      [['a', 0, 'b', 0]],
    );
    const routing = route(p.input);
    expect(routing.vertical).toEqual([0, 1, 1, 0]);
    expect(routing.horizontal).toEqual([0, 1]);
    expect(drawn(p, routing).get('e0')).toHaveLength(6);
    check(p, routing);
  });

  it('gives the lines of one output one track and marks where they fork', () => {
    const p = problem(
      [
        { id: 'a', column: 0, row: 1 },
        { id: 'b', column: 1, row: 0 },
        { id: 'c', column: 1, row: 1 },
        { id: 'd', column: 1, row: 2 },
      ],
      [
        ['a', 0, 'b', 0],
        ['a', 0, 'c', 0],
        ['a', 0, 'd', 0],
      ],
    );
    const routing = route(p.input);
    expect(routing.vertical).toEqual([0, 1, 0]);
    // where the trunk meets the output's height: up to b, on to c, down to d
    expect(forks([...drawn(p, routing).values()])).toEqual([{ x: 1000, y: 800 }]);
  });

  it('nests lines that turn the same way, so that they do not cross', () => {
    const p = problem(
      [
        { id: 'a', column: 0, row: 0 },
        { id: 'b', column: 0, row: 1 },
        { id: 'c', column: 1, row: 2 },
        { id: 'd', column: 1, row: 3 },
      ],
      [
        ['a', 0, 'd', 0],
        ['b', 0, 'c', 0],
        ['a', 1, 'c', 1],
        ['b', 1, 'd', 1],
      ],
    );
    const routing = route(p.input);
    // a→d and b→c nest; a.1→c.1 against b.1→d.1 cannot help crossing some
    expect(check(p, routing).crossings).toBeLessThanOrEqual(4);
    expect(routing.vertical[1]).toBe(4);
  });

  it('splits a line with a jog when two lines swap heights between neighbours', () => {
    const p = problem(
      [
        { id: 'a', column: 0, row: 0 },
        { id: 'b', column: 1, row: 0 },
      ],
      [
        ['a', 0, 'b', 1],
        ['a', 1, 'b', 0],
      ],
    );
    const routing = route(p.input);
    expect(check(p, routing).crossings).toBe(1);
    expect(routing.vertical).toEqual([0, 3, 0]);
  });

  it('lets several lines into one input meet only on the way in', () => {
    const p = problem(
      [
        { id: 'a', column: 0, row: 0 },
        { id: 'b', column: 0, row: 1 },
        { id: 'c', column: 0, row: 2 },
        { id: 'd', column: 2, row: 1 },
      ],
      [
        ['a', 0, 'd', 0],
        ['b', 0, 'd', 0],
        ['c', 0, 'd', 0],
      ],
    );
    const routing = route(p.input);
    // the lines turn in the channel just before d, not right after their own steps
    expect(routing.vertical).toEqual([0, 0, 2, 0]);
    check(p, routing);
  });

  it('keeps every invariant on random workflows, loops and backward lines included', () => {
    let seed = 12345;
    // mulberry32: the same sequence every run
    const random = (below: number): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % below;
    };
    for (let round = 0; round < 3000; round++) {
      const steps: Step[] = [];
      // small and crowded as often as large: swapped lines between neighbours are what makes jogs
      const columns = 2 + random(round % 2 ? 4 : 2);
      const rows = 1 + random(round % 2 ? 4 : 2);
      for (let column = 0; column < columns; column++) {
        for (let row = 0; row < rows; row++) {
          if (random(3) > 0) steps.push({ id: `n${column}_${row}`, column, row });
        }
      }
      const wires: [string, number, string, number][] = [];
      const taken = new Set<string>();
      for (let count = random(14); count > 0 && steps.length > 1; count--) {
        const from = steps[random(steps.length)];
        const to = steps[random(steps.length)];
        if (!from || !to || from === to) continue;
        const wire: [string, number, string, number] = [from.id, random(3), to.id, random(3)];
        if (taken.has(wire.join())) continue;
        taken.add(wire.join());
        wires.push(wire);
      }
      const p = problem(steps, wires);
      try {
        check(p, route(p.input));
      } catch (error) {
        // the workflow that failed, to make a test of its own from
        throw new Error(`${String(error)}\n${JSON.stringify({ steps, wires })}`, { cause: error });
      }
    }
    // (thousands of random workflows: a second here, more than the default 5 s on a slow CI machine)
  }, 30_000);
});
