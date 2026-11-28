// colour-models.ts's arithmetic as WGSL, for the kernels on the GPU that need it (sketch/gpu-kernels.ts). The
// numbers are written into the code from colour-models.ts, so that the two cannot drift apart.
//
//   toHsl(rgb)          red, green and blue to hue (0–1), saturation and lightness (rgbToHsl)
//   fromHsl(hsl)        and back (hslToRgb)
//   toLabF(linear)      linear red, green and blue to f(X), f(Y), f(Z) (linearToLabF)
//   fromLabF(f)         and back, not cut off anywhere (labFToLinear)
import { D65, RGB_TO_XYZ, XYZ_TO_RGB } from './colour-models';

/** A number as WGSL writes a 32-bit float. */
const float = (value: number): string => (Number.isInteger(value) ? `${value}.0` : String(value));
const row = (values: readonly number[]): string => `vec3<f32>(${values.map(float).join(', ')})`;

export const HSL_WGSL = /* wgsl */ `
fn toHsl(c: vec3<f32>) -> vec3<f32> {
  let high = max(c.x, max(c.y, c.z));
  let low = min(c.x, min(c.y, c.z));
  let range = high - low;
  let lightness = (high + low) / 2.0;
  if (!(range > 0.0)) { return vec3<f32>(0.0, 0.0, lightness); }
  var saturation = range / (high + low);
  if (lightness > 0.5) { saturation = range / (2.0 - high - low); }
  var hue = 0.0;
  if (high == c.x) {
    hue = (c.y - c.z) / range;
    if (hue < 0.0) { hue = hue + 6.0; }
  } else if (high == c.y) {
    hue = (c.z - c.x) / range + 2.0;
  } else {
    hue = (c.x - c.y) / range + 4.0;
  }
  return vec3<f32>(hue / 6.0, saturation, lightness);
}

fn hslChannel(p: f32, q: f32, turned: f32) -> f32 {
  var t = turned;
  if (t < 0.0) { t = t + 1.0; }
  if (t > 1.0) { t = t - 1.0; }
  if (t < 1.0 / 6.0) { return p + (q - p) * 6.0 * t; }
  if (t < 0.5) { return q; }
  if (t < 2.0 / 3.0) { return p + (q - p) * (2.0 / 3.0 - t) * 6.0; }
  return p;
}

fn fromHsl(hsl: vec3<f32>) -> vec3<f32> {
  let l = hsl.z;
  if (hsl.y == 0.0) { return vec3<f32>(l); }
  var q = l + hsl.y - l * hsl.y;
  if (l < 0.5) { q = l * (1.0 + hsl.y); }
  let p = 2.0 * l - q;
  return vec3<f32>(hslChannel(p, q, hsl.x + 1.0 / 3.0), hslChannel(p, q, hsl.x), hslChannel(p, q, hsl.x - 1.0 / 3.0));
}
`;

export const LINEAR_LAB_WGSL = /* wgsl */ `
const LAB_DELTA: f32 = 6.0 / 29.0;
const LAB_WHITE = ${row(D65)};

fn labFOf(t: f32) -> f32 {
  if (t > LAB_DELTA * LAB_DELTA * LAB_DELTA) { return pow(t, 1.0 / 3.0); }
  return t / (3.0 * LAB_DELTA * LAB_DELTA) + 4.0 / 29.0;
}

fn labInverseOf(f: f32) -> f32 {
  if (f > LAB_DELTA) { return f * f * f; }
  return 3.0 * LAB_DELTA * LAB_DELTA * (f - 4.0 / 29.0);
}

fn toLabF(c: vec3<f32>) -> vec3<f32> {
  let xyz = vec3<f32>(dot(${row(RGB_TO_XYZ[0])}, c), dot(${row(RGB_TO_XYZ[1])}, c), dot(${row(RGB_TO_XYZ[2])}, c)) / LAB_WHITE;
  return vec3<f32>(labFOf(xyz.x), labFOf(xyz.y), labFOf(xyz.z));
}

fn fromLabF(f: vec3<f32>) -> vec3<f32> {
  let xyz = LAB_WHITE * vec3<f32>(labInverseOf(f.x), labInverseOf(f.y), labInverseOf(f.z));
  return vec3<f32>(dot(${row(XYZ_TO_RGB[0])}, xyz), dot(${row(XYZ_TO_RGB[1])}, xyz), dot(${row(XYZ_TO_RGB[2])}, xyz));
}
`;
