// The kernel of an Arcsinh stretch step on the GPU (../sketch/gpu-kernels.ts): arcsinh.ts's arcsinhStretch, one
// pixel at a time, in 32-bit floats. The engine (../sketch/gpu-sketcher.ts) applies the mask and averages the
// result down.
//
// `data` is what arcsinhStretch works out once: the stretch and its asinh, the black point and what is left of
// the range above it, and the weights of the three channels of a colour image.
import { FUNCTIONS_WGSL } from '../sketch/gpu-functions';
import type { GpuKernel } from '../sketch/gpu-kernels';
import { OVER_WHITE, weightsOf, type ArcsinhSettings } from './arcsinh';

/** The kernel: arcsinhStretch for one pixel. */
const ARCSINH_WGSL = /* wgsl */ `
${FUNCTIONS_WGSL}

// asinh(s·m) / (m·asinh(s)): what every channel of a pixel whose level is 'level' is multiplied by
fn factorAt(level: f32) -> f32 {
  if (!(level > 0.0)) { return 0.0; }
  if (!(data[1] > 0.0)) { return 1.0; }
  return asinhOf(data[0] * level) / (level * data[1]);
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  let black = data[2];
  let span = data[3];
  var o = out(vec3<f32>(0.0));
  if (channelsOf(0u) == 1u) {
    let v = max(0.0, (sampleOf(0u, 0u, at) - black) / span);
    let value = v * factorAt(v);
    if (value > ${OVER_WHITE}) { o.counts.x = 1u; }
    o.value = vec3<f32>(min(value, 1.0));
    return o;
  }
  let v = max(vec3<f32>(0.0), (pixelOf(0u, at) - vec3<f32>(black)) / span);
  let value = v * factorAt(dot(v, vec3<f32>(data[4], data[5], data[6])));
  if (max(value.x, max(value.y, value.z)) > ${OVER_WHITE}) { o.counts.x = 1u; }
  o.value = min(value, vec3<f32>(1.0));
  return o;
}
`;

export const ARCSINH_KERNEL: GpuKernel<ArcsinhSettings> = {
  wgsl: ARCSINH_WGSL,
  data: (settings) =>
    Float32Array.of(settings.stretch, Math.asinh(settings.stretch), settings.blackPoint, 1 - settings.blackPoint, ...weightsOf(settings)),
  counts: ['clippedWhite'],
};
