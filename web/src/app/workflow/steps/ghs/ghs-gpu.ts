// The kernel of a generalised hyperbolic stretch step on the GPU (../sketch/gpu-kernels.ts): ghs-render.ts's
// ghsPixels, one pixel at a time, in 32-bit floats. The engine (../sketch/gpu-sketcher.ts) applies the mask and
// averages the result down. A luminance model with globalrescale measures first: the first pass finds the
// largest channel times its factor of any pixel before its clip mode, and the second scales by it.
//
// The curve is not read from a table: it is shared/src/tool/ghs.ts's ghsTransfer itself, worked out for every
// value. Its constants (the slopes and values at the ends of the linear parts, where the curve starts and how far
// it spans) are worked out on the page in 64 bits, and only the base curve of ght or modasinh and its inverse
// are worked out here. Those are written in forms that keep their digits in 32 bits (by way of ln(1 + x) and
// e^x − 1, where the CPU's `1 − (1 + x)^k` loses them for a small x), and the symmetry point and the ends of the
// linear parts are given as two floats each (the second what the first leaves over), so that x − SP is exact
// even for a curve so steep about a symmetry point near black that a step of a 32-bit float there is a level of
// the result.
import { appliedTo, base, CLIP_MODES, type GhsSettings, type Stretch } from '@fasterism/shared/tool/ghs';
import { HSL_WGSL } from '../colour-models-gpu';
import { FUNCTIONS_WGSL } from '../sketch/gpu-functions';
import type { GpuKernel } from '../sketch/gpu-kernels';
import { luminanceWeights } from './ghs-render';

/** What the curve is: as ghsTransfer works it out. */
const CURVE = { identity: 0, linear: 1, curve: 3, curveInverse: 4 } as const;

/** The base curves: modasinh's, and ght's by its intensity b. */
const BASE = { arcsinh: 1, exponential: 5, hyperbolic: 6, above: 7 } as const;

function baseKind(stretch: Exclude<Stretch, 'linstretch'>, b: number): number {
  if (stretch === 'modasinh') return BASE.arcsinh;
  return b === 0 ? BASE.exponential : b === 1 ? BASE.hyperbolic : BASE.above;
}

/** The colour models as `data` gives them. */
const MODEL = { independent: 0, sat: 1, luminance: 2 } as const;

/** Where each number is in `data`. */
const AT = {
  curve: 0,
  base: 1,
  d: 2,
  b: 3,
  sp: 7,
  lp: 9,
  hp: 11,
  low: 13,
  slope2: 15,
  slope3: 16,
  t2lp: 17,
  t3hp: 18,
  span: 19,
  yLp: 20,
  ySp: 21,
  yHp: 22,
  blackPoint: 23,
  linearSpan: 24,
  model: 25,
  clip: 26,
  weights: 27,
  chosen: 30,
  size: 33,
} as const;

/** A number as two floats: the nearest, and what is left over. */
function split(data: Float32Array, at: number, value: number): void {
  const high = Math.fround(value);
  data[at] = high;
  data[at + 1] = value - high;
}

/** `data`: the curve's constants (ghsTransfer's, the same arithmetic), then how the colour model applies it. */
export function ghsData(settings: GhsSettings): Float32Array {
  const data = new Float32Array(AT.size);
  const applied = appliedTo(settings, 3);
  data[AT.model] = applied.model === 'sat' ? MODEL.sat : applied.model === 'independent' ? MODEL.independent : MODEL.luminance;
  data[AT.clip] = CLIP_MODES.indexOf(settings.clipMode);
  data.set(luminanceWeights(settings), AT.weights);
  data.set(
    [0, 1, 2].map((c) => (applied.channels.includes(c) ? 1 : 0)),
    AT.chosen,
  );
  data[AT.curve] = CURVE.identity;
  if (settings.stretch === 'linstretch') {
    const bp = settings.blackPoint;
    if (bp === 0) return data;
    data[AT.curve] = CURVE.linear;
    data[AT.blackPoint] = bp;
    data[AT.linearSpan] = 1 - bp;
    return data;
  }
  if (settings.strength === 0) return data;
  const D = Math.expm1(settings.strength);
  const b = settings.intensity;
  const { t, slope } = base(settings.stretch, D, b);
  const sp = settings.symmetryPoint;
  const lp = Math.min(settings.shadowsLinearTo, sp);
  const hp = Math.max(settings.highlightsLinearFrom, sp);
  const t2 = (x: number): number => -t(sp - x);
  const t3 = (x: number): number => t(x - sp);
  const slope2 = slope(sp - lp);
  const slope3 = slope(hp - sp);
  const t2lp = t2(lp);
  const t3hp = t3(hp);
  const t1 = (x: number): number => slope2 * (x - lp) + t2lp;
  const t4 = (x: number): number => slope3 * (x - hp) + t3hp;
  const low = t1(0);
  const span = t4(1) - low;
  if (!(span > 0)) return data;
  const at = (x: number): number => ((x < lp ? t1(x) : x < sp ? t2(x) : x < hp ? t3(x) : t4(x)) - low) / span;
  data[AT.curve] = settings.inverse ? CURVE.curveInverse : CURVE.curve;
  data[AT.base] = baseKind(settings.stretch, b);
  data[AT.d] = D;
  data[AT.b] = b;
  split(data, AT.sp, sp);
  split(data, AT.lp, lp);
  split(data, AT.hp, hp);
  split(data, AT.low, low);
  data[AT.slope2] = slope2;
  data[AT.slope3] = slope3;
  data[AT.t2lp] = t2lp;
  data[AT.t3hp] = t3hp;
  data[AT.span] = span;
  data[AT.yLp] = at(lp);
  data[AT.ySp] = at(sp);
  data[AT.yHp] = at(hp);
  return data;
}

/** The clip modes as `data` gives them: their places in the shared list. */
const CLIP = (name: GhsSettings['clipMode']): number => CLIP_MODES.indexOf(name);

/** The kernel: ghsPixels for one pixel, the curve ghsTransfer. */
const GHS_WGSL = /* wgsl */ `
${FUNCTIONS_WGSL}
${HSL_WGSL}

const INDEPENDENT: u32 = ${MODEL.independent}u;
const SATURATION: u32 = ${MODEL.sat}u;
const CLIP_EACH: u32 = ${CLIP('clip')}u;
const RESCALE: u32 = ${CLIP('rescale')}u;
const RGB_BLEND: u32 = ${CLIP('rgbblend')}u;
const GLOBAL_RESCALE: u32 = ${CLIP('globalrescale')}u;
// (larger than any value a curve gives: an inverse that has no value is this, and cut off at white or black
// on the side it is on, as ghsTransfer does with one that is not finite)
const BEYOND: f32 = 1e30;

fn setting(at: u32) -> f32 { return data[at]; }

// x below a point given as two floats, and x less the point
fn below(x: f32, at: u32) -> bool { return x < data[at] || (x == data[at] && data[at + 1u] > 0.0); }
fn less(x: f32, at: u32) -> f32 { return (x - data[at]) - data[at + 1u]; }

// T(x) of the stretch, x 0 or more
fn baseCurve(x: f32) -> f32 {
  let D = setting(${AT.d}u);
  let b = setting(${AT.b}u);
  switch u32(setting(${AT.base}u)) {
    case ${BASE.arcsinh}u: { return asinhOf(D * x); }
    case ${BASE.exponential}u: { return -expm1Of(-D * x); }
    case ${BASE.hyperbolic}u: { return D * x / (1.0 + D * x); }
    default: { return -expm1Of((-1.0 / b) * log1pOf(b * D * x)); }
  }
}

// T's inverse; BEYOND where it has none (where the CPU's is not a finite number)
fn baseInverse(y: f32) -> f32 {
  let D = setting(${AT.d}u);
  let b = setting(${AT.b}u);
  switch u32(setting(${AT.base}u)) {
    case ${BASE.arcsinh}u: { return sinhOf(y) / D; }
    case ${BASE.exponential}u: {
      if (y >= 1.0) { return BEYOND; }
      return -log1pOf(-y) / D;
    }
    case ${BASE.hyperbolic}u: {
      if (y == 1.0) { return BEYOND; }
      return y / (D * (1.0 - y));
    }
    default: {
      if (y >= 1.0) { return BEYOND; }
      return expm1Of(-b * log1pOf(-y)) / (b * D);
    }
  }
}

// ghsTransfer
fn transfer(x: f32) -> f32 {
  let curve = u32(setting(${AT.curve}u));
  if (curve == ${CURVE.identity}u) { return x; }
  if (curve == ${CURVE.linear}u) { return clamp01((x - setting(${AT.blackPoint}u)) / setting(${AT.linearSpan}u)); }
  let span = setting(${AT.span}u);
  let slope2 = setting(${AT.slope2}u);
  let slope3 = setting(${AT.slope3}u);
  let t2lp = setting(${AT.t2lp}u);
  let t3hp = setting(${AT.t3hp}u);
  if (curve == ${CURVE.curve}u) {
    var raw: f32;
    if (below(x, ${AT.lp}u)) { raw = slope2 * less(x, ${AT.lp}u) + t2lp; }
    else if (below(x, ${AT.sp}u)) { raw = -baseCurve(-less(x, ${AT.sp}u)); }
    else if (below(x, ${AT.hp}u)) { raw = baseCurve(less(x, ${AT.sp}u)); }
    else { raw = slope3 * less(x, ${AT.hp}u) + t3hp; }
    return clamp01(less(raw, ${AT.low}u) / span);
  }
  let raw = (setting(${AT.low}u) + x * span) + setting(${AT.low + 1}u);
  let sp = setting(${AT.sp}u);
  if (x < setting(${AT.yLp}u)) {
    // (a slope that is 0 sends the shadows to black, as the CPU's infinite x does)
    if (slope2 == 0.0) { return 0.0; }
    return clamp01(setting(${AT.lp}u) + (raw - t2lp) / slope2);
  }
  if (x < setting(${AT.ySp}u)) { return clamp01(sp - baseInverse(-raw)); }
  if (x < setting(${AT.yHp}u)) { return clamp01(sp + baseInverse(raw)); }
  if (slope3 == 0.0) { return 1.0; }
  return clamp01(setting(${AT.hp}u) + (raw - t3hp) / slope3);
}

fn largestOf(c: vec3<f32>) -> f32 { return max(c.x, max(c.y, c.z)); }

fn chosen() -> vec3<bool> {
  return vec3<bool>(setting(${AT.chosen}u) != 0.0, setting(${AT.chosen + 1}u) != 0.0, setting(${AT.chosen + 2}u) != 0.0);
}

// a luminance model, before the scale of globalrescale; .largest is the largest channel times k before the clip mode
fn luminanceModel(v: vec3<f32>) -> Out {
  let weights = vec3<f32>(setting(${AT.weights}u), setting(${AT.weights + 1}u), setting(${AT.weights + 2}u));
  let clip = u32(setting(${AT.clip}u));
  let on = chosen();
  let z = dot(v, weights);
  var k = 0.0;
  if (z > 0.0) { k = transfer(z) / z; }
  var c = select(v, v * k, on);
  // (the largest of all three times k, the channels not chosen too, as Siril takes it)
  let top = largestOf(v * k);
  var o = out(vec3<f32>(0.0));
  if (top > 1.0) { o.counts.x = 1u; }
  o.largest = max(top, 0.0);
  if (top > 1.0) {
    if (clip == CLIP_EACH) { c = select(c, min(c, vec3<f32>(1.0)), on); }
    else if (clip == RESCALE) { c = select(c, c / top, on); }
    else if (clip == RGB_BLEND) {
      let p = vec3<f32>(transfer(v.x), transfer(v.y), transfer(v.z));
      let most = largestOf(select(vec3<f32>(0.0), p, on));
      let share = (1.0 - most) / (top - most);
      c = select(c, share * c + (1.0 - share) * p, on);
    }
  }
  o.value = c;
  return o;
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  let model = u32(setting(${AT.model}u));
  let v = pixelOf(0u, at);
  if (channelsOf(0u) == 1u) { return out(vec3<f32>(transfer(v.x), transfer(v.y), transfer(v.z))); }
  if (model == INDEPENDENT) {
    return out(select(v, vec3<f32>(transfer(v.x), transfer(v.y), transfer(v.z)), chosen()));
  }
  if (model == SATURATION) {
    let hsl = toHsl(v);
    return out(clamp(fromHsl(vec3<f32>(hsl.x, clamp01(transfer(hsl.y)), hsl.z)), vec3<f32>(0.0), vec3<f32>(1.0)));
  }
  var o = luminanceModel(v);
  if (E.measuring != 0u) { return o; }
  var scale = 1.0;
  if (u32(setting(${AT.clip}u)) == GLOBAL_RESCALE && E.measured > 1.0) { scale = 1.0 / E.measured; }
  o.value = clamp(select(o.value, o.value * scale, chosen()), vec3<f32>(0.0), vec3<f32>(1.0));
  return o;
}
`;

export const GHS_KERNEL: GpuKernel<GhsSettings> = {
  wgsl: GHS_WGSL,
  data: ghsData,
  counts: ['overWhite'],
  largest: true,
};
