// The colour arithmetic of the live pictures, written from the models' own definitions:
//
//   HSL            hue, saturation and lightness (Joblove and Greenberg, 1978), as Siril has them: what its
//                  stretches of the saturation go through, and what its LRGB composition puts a luminance on;
//   linear L*a*b*  CIE 1976 L*a*b* of red, green and blue taken as linear light (sRGB's primaries, IEC
//                  61966-2-1, and its D65 white), with no transfer function undone: what Siril's "Remove green noise"
//                  keeps the lightness in.
//
// Each was held against what Siril 1.4.4 gave for the same pixels (ghs/ghs-render.spec.ts, rmgreen/rmgreen.spec.ts,
// combination/render.spec.ts). The same arithmetic for the GPU is colour-models-gpu.ts.

/** Red, green and blue into `out` as [hue (0–1, 0 for a grey), saturation, lightness]. */
export function rgbToHsl(r: number, g: number, b: number, out: Float64Array): void {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const range = max - min;
  const lightness = (max + min) / 2;
  let hue = 0;
  let saturation = 0;
  if (range > 0) {
    saturation = lightness > 0.5 ? range / (2 - max - min) : range / (max + min);
    if (max === r) hue = ((g - b) / range + 6) % 6;
    else if (max === g) hue = (b - r) / range + 2;
    else hue = (r - g) / range + 4;
    hue /= 6;
  }
  out[0] = hue;
  out[1] = saturation;
  out[2] = lightness;
}

/** One channel of an HSL colour: `p` and `q` are its least and greatest channels, `t` the hue turned to the channel. */
function hslChannel(p: number, q: number, turned: number): number {
  const t = turned < 0 ? turned + 1 : turned > 1 ? turned - 1 : turned;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

/** Hue (0–1), saturation and lightness into `out` as red, green and blue. */
export function hslToRgb(h: number, s: number, l: number, out: Float64Array): void {
  if (s === 0) {
    out[0] = l;
    out[1] = l;
    out[2] = l;
    return;
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  out[0] = hslChannel(p, q, h + 1 / 3);
  out[1] = hslChannel(p, q, h);
  out[2] = hslChannel(p, q, h - 1 / 3);
}

/** Linear red, green and blue of sRGB's primaries to CIE XYZ (Y = 1 for white), row by row; and back. */
export const RGB_TO_XYZ = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
] as const;
export const XYZ_TO_RGB = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
] as const;
/** The D65 white, as XYZ with Y = 1. */
export const D65 = [0.95047, 1, 1.08883] as const;

const DELTA = 6 / 29;
/** The function L*a*b* puts each of X, Y and Z (over the white's) through, and its inverse. */
export const labF = (t: number): number => (t > DELTA ** 3 ? Math.cbrt(t) : t / (3 * DELTA * DELTA) + 4 / 29);
export const labInverse = (f: number): number => (f > DELTA ? f * f * f : 3 * DELTA * DELTA * (f - 4 / 29));

/**
 * Linear red, green and blue into `out` as [f(X), f(Y), f(Z)]: L* is 116·f(Y) − 16, a* is 500·(f(X) − f(Y)) and
 * b* is 200·(f(Y) − f(Z)), which is all anything here needs of them.
 */
export function linearToLabF(r: number, g: number, b: number, out: Float64Array): void {
  const [x, y, z] = RGB_TO_XYZ;
  out[0] = labF((x[0] * r + x[1] * g + x[2] * b) / D65[0]);
  out[1] = labF((y[0] * r + y[1] * g + y[2] * b) / D65[1]);
  out[2] = labF((z[0] * r + z[1] * g + z[2] * b) / D65[2]);
}

/** The other way: [f(X), f(Y), f(Z)] into `out` as linear red, green and blue, not cut off anywhere. */
export function labFToLinear(fx: number, fy: number, fz: number, out: Float64Array): void {
  const x = D65[0] * labInverse(fx);
  const y = D65[1] * labInverse(fy);
  const z = D65[2] * labInverse(fz);
  const [r, g, b] = XYZ_TO_RGB;
  out[0] = r[0] * x + r[1] * y + r[2] * z;
  out[1] = g[0] * x + g[1] * y + g[2] * z;
  out[2] = b[0] * x + b[1] * y + b[2] * z;
}
