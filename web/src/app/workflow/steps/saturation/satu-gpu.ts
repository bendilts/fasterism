// The kernel of a Saturation step on the GPU (../sketch/gpu-kernels.ts): satu.ts's arithmetic, one pixel at a
// time, in 32-bit floats. The engine (../sketch/gpu-sketcher.ts) applies the mask and averages the result down.
//
// `data` is the drawing: 1 + amount, the threshold of lightness, and the two ends of the hue range (fractions of
// the turn, `rangeEnds`).
import type { GpuKernel } from '../sketch/gpu-kernels';
import { rangeEnds, type SaturationDrawing } from './satu';

/** The kernel: satu.ts's renderSaturation for one pixel. */
const SATURATION_WGSL = /* wgsl */ `
fn kernel(x: u32, y: u32, at: u32) -> Out {
  // the step does not run on a greyscale image
  if (channelsOf(0u) != 3u) { return out(vec3<f32>(sampleOf(0u, 0u, at))); }
  let c = pixelOf(0u, at);
  let v = max(max(c.x, c.y), c.z);
  let m = min(min(c.x, c.y), c.z);
  let l = (m + v) / 2.0;
  // no brighter than the threshold: left exactly as it was
  if (!(l > data[1])) { return out(c); }
  let vm = v - m;
  var h = 0.0;
  var s = 0.0;
  if (vm > 0.0) {
    if (l <= 0.5) { s = vm / (v + m); } else { s = vm / ((2.0 - v) - m); }
    let r2 = (v - c.x) / vm;
    let g2 = (v - c.y) / vm;
    let b2 = (v - c.z) / vm;
    var turned: f32;
    if (c.x == v) { turned = select(1.0 - g2, 5.0 + b2, c.y == m); }
    else if (c.y == v) { turned = select(3.0 - b2, 1.0 + r2, c.z == m); }
    else { turned = select(5.0 - r2, 3.0 + g2, c.x == m); }
    h = turned / 6.0;
  }
  let first = data[2];
  let last = data[3];
  var inRange = h >= first && h <= last;
  if (first > last) { inRange = h >= first || h <= last; }
  if (inRange) { s = clamp(s * data[0], 0.0, 1.0); }
  var top: f32;
  if (l <= 0.5) { top = l * (1.0 + s); } else { top = fma(-l, s, l + s); }
  if (top <= 0.0) { return out(vec3<f32>(0.0)); }
  let low = (l + l) - top;
  let sv = (top - low) / top;
  let h6 = h * 6.0;
  var sextant = u32(h6);
  let fract6 = h6 - f32(sextant);
  if (sextant >= 6u) { sextant = 0u; }
  let vsf = (top * sv) * fract6;
  let mid1 = low + vsf;
  let mid2 = top - vsf;
  switch sextant {
    case 0u: { return out(vec3<f32>(top, mid1, low)); }
    case 1u: { return out(vec3<f32>(mid2, top, low)); }
    case 2u: { return out(vec3<f32>(low, top, mid1)); }
    case 3u: { return out(vec3<f32>(low, mid2, top)); }
    case 4u: { return out(vec3<f32>(mid1, low, top)); }
    default: { return out(vec3<f32>(top, low, mid2)); }
  }
}
`;

export const SATURATION_KERNEL: GpuKernel<SaturationDrawing> = {
  wgsl: SATURATION_WGSL,
  data: (drawing) => {
    const { from, to } = rangeEnds(drawing.range);
    return Float32Array.of(1 + drawing.amount, drawing.threshold, from, to);
  },
};
