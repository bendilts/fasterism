// The arithmetic of a logarithmic slider (a number field with `slider: { scale: "log" }`, field.ts): where on
// the slider a value is, the value at a place of it, and the value written as one that spans orders of
// magnitude is best read: a coefficient from 1 to 9.99 and a power of ten, 2.00 × 10⁻³.

/** How many decimals the coefficient has: it goes from 1.00 to 9.99. */
export const COEFFICIENT_DECIMALS = 2;

/** Where `value` is on a logarithmic slider from `min` to `max` (both above 0): from 0 to 1, clamped. */
export function logPlace(value: number, min: number, max: number): number {
  if (!(value > 0)) return 0;
  const place = Math.log(value / min) / Math.log(max / min);
  return Math.min(1, Math.max(0, place));
}

/**
 * The value at a place (0 to 1) of a logarithmic slider from `min` to `max`: to three significant digits, as
 * the coefficient shows it, and within the range.
 */
export function logValue(place: number, min: number, max: number): number {
  const value = min * (max / min) ** Math.min(1, Math.max(0, place));
  const { coefficient, exponent } = scientific(value);
  return Math.min(max, Math.max(min, fromScientific(coefficient, exponent)));
}

/** A value above 0 as a coefficient from 1 to 9.99 (rounded to its decimals) and a power of ten. 0 is 0 × 10⁰. */
export function scientific(value: number): { readonly coefficient: number; readonly exponent: number } {
  if (!(value > 0) || !Number.isFinite(value)) return { coefficient: 0, exponent: 0 };
  let exponent = Math.floor(Math.log10(value));
  // (log10 is a hair off for some exact powers of ten: 1e-3 must be 1 × 10⁻³, not 10 × 10⁻⁴)
  let coefficient = Number((value / 10 ** exponent).toFixed(COEFFICIENT_DECIMALS));
  if (coefficient >= 10) {
    exponent += 1;
    coefficient = Number((coefficient / 10).toFixed(COEFFICIENT_DECIMALS));
  } else if (coefficient < 1) {
    exponent -= 1;
    coefficient = Number((coefficient * 10).toFixed(COEFFICIENT_DECIMALS));
  }
  return { coefficient, exponent };
}

/** coefficient × 10^exponent, as exactly as a number can be written: 2 and -3 are 0.002, not 0.0020000000000000005. */
export function fromScientific(coefficient: number, exponent: number): number {
  return Number(`${coefficient}e${exponent}`);
}

/** The powers of ten a value between `min` and `max` can be written with: [-8, 3] for 10⁻⁸ to 1000. */
export function exponentRange(min: number, max: number): { readonly low: number; readonly high: number } {
  return { low: scientific(min).exponent, high: scientific(max).exponent };
}
