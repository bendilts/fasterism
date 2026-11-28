// A function of one value from 0 to 1 (a curve, a transfer function) read from a table of its values, straight
// between them: a lookup in place of whatever the function costs, for each of the millions of samples of an
// image at its full size.
/** A function of one value. */
export type Transfer = (x: number) => number;

/** How far a tabulated curve may be from the exact one: far below one level of a screen (1/255). */
const TABLE_TOLERANCE = 1e-5;
/** The table has 2^TABLE_BITS intervals over 0 to 1. */
const TABLE_BITS = 18;

/**
 * The function read from a table of its values. Each interval of the table is
 * checked halfway (where a straight line is furthest from a smooth curve); in one that is more than
 * TABLE_TOLERANCE off, which only a curve bent very sharply has (a strong stretch about a symmetry point near
 * black), the exact function is used. Outside 0 to 1 the exact function is used too. Made once per change of
 * settings: about half a million evaluations.
 */
export function tabulated(f: Transfer): Transfer {
  const n = 1 << TABLE_BITS;
  const table = new Float32Array(n + 1);
  for (let i = 0; i <= n; i++) table[i] = f(i / n);
  const exact = new Uint8Array(n);
  let anyExact = false;
  for (let i = 0; i < n; i++) {
    const halfway = ((table[i] ?? 0) + (table[i + 1] ?? 0)) / 2;
    if (Math.abs(f((i + 0.5) / n) - halfway) > TABLE_TOLERANCE) {
      exact[i] = 1;
      anyExact = true;
    }
  }
  const first = table[0] ?? 0;
  const last = table[n] ?? 0;
  return (x) => {
    if (!(x > 0)) return x === 0 ? first : f(x);
    if (x >= 1) return x === 1 ? last : f(x);
    const p = x * n;
    const i = p | 0;
    if (anyExact && exact[i] === 1) return f(x);
    const a = table[i] ?? 0;
    return a + ((table[i + 1] ?? 0) - a) * (p - i);
  };
}
