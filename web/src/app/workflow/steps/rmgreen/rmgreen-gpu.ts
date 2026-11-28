// The kernel of a Remove green noise step on the GPU (../sketch/gpu-kernels.ts): rmgreen.ts's arithmetic, one
// pixel at a time, in 32-bit floats. The engine (../sketch/gpu-sketcher.ts) applies the mask and averages the
// result down.
//
// `data` is the settings: the amount, the protection type (by its place in PROTECTION_TYPES), whether the
// lightness is kept (0 or 1), whether nothing is changed (an amount of 0), and the share of Siril's result a
// neutral type keeps (its amount; 1 for a mask type, whose amount is Siril's own).
import { LINEAR_LAB_WGSL } from '../colour-models-gpu';
import type { GpuKernel } from '../sketch/gpu-kernels';
import { isNeutral, PROTECTION_TYPES, type RemoveGreenSettings } from './rmgreen';

/** The kernel: rmgreen.ts's renderRemoveGreen for one pixel. */
const REMOVE_GREEN_WGSL = /* wgsl */ `
${LINEAR_LAB_WGSL}

// rmgreen.ts's reduced: what becomes of the green 'value', where red and blue are 'a' and 'b'
fn reducedBy(kind: u32, amount: f32, value: f32, a: f32, b: f32) -> f32 {
  switch kind {
    case ${PROTECTION_TYPES.indexOf('maximumMask')}u: {
      let m = max(a, b);
      return value * (1.0 - amount) * (1.0 - m) + m * value;
    }
    case ${PROTECTION_TYPES.indexOf('additiveMask')}u: {
      let m = min(1.0, a + b);
      return value * (1.0 - amount) * (1.0 - m) + m * value;
    }
    case ${PROTECTION_TYPES.indexOf('maximumNeutral')}u: { return min(value, max(a, b)); }
    default: { return min(value, (a + b) / 2.0); }
  }
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  // the step does not run on a greyscale image
  if (channelsOf(0u) != 3u) { return out(vec3<f32>(sampleOf(0u, 0u, at))); }
  let c = pixelOf(0u, at);
  if (data[3] != 0.0) { return out(c); }
  let next = reducedBy(u32(data[1]), data[0], c.y, c.x, c.z);
  // a pixel the reduction leaves alone is left exactly as it was
  if (next == c.y) { return out(c); }
  var result = vec3<f32>(c.x, next, c.z);
  if (data[2] != 0.0) {
    let had = toLabF(c);
    let has = toLabF(result);
    result = clamp(fromLabF(vec3<f32>(had.y + (has.x - has.y), had.y, had.y - (has.y - has.z))), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  // a neutral type's amount: Siril's result blended with the pixel as it arrived, as the worker does
  let weight = data[4];
  if (weight < 1.0) { result = result * weight + c * (1.0 - weight); }
  return out(result);
}
`;

export const REMOVE_GREEN_KERNEL: GpuKernel<RemoveGreenSettings> = {
  wgsl: REMOVE_GREEN_WGSL,
  data: (settings) =>
    Float32Array.of(
      settings.amount,
      PROTECTION_TYPES.indexOf(settings.type),
      settings.preserveLightness ? 1 : 0,
      // (no amount changes nothing)
      settings.amount === 0 ? 1 : 0,
      isNeutral(settings.type) ? settings.amount : 1,
    ),
};
