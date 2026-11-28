// The kernel of a Colourize step on the GPU (../sketch/gpu-kernels.ts): shared/src/tool/colorize.ts's
// arithmetic, one pixel at a time, in 32-bit floats. `data` is the tint (tintOf) and the luminance weights.
import { LUMINANCE, tintOf, type ColorizeSettings } from '@fasterism/shared/tool/colorize';
import type { GpuKernel } from '../sketch/gpu-kernels';

/** The kernel: colorize.ts's colorizePixel of the brightness of the pixel arriving. */
const COLORIZE_WGSL = /* wgsl */ `
fn kernel(x: u32, y: u32, at: u32) -> Out {
  let weights = vec3<f32>(data[3], data[4], data[5]);
  var m = sampleOf(0u, 0u, at);
  if (channelsOf(0u) == 3u) { m = dot(pixelOf(0u, at), weights); }
  if (!(m > 0.0)) { return out(vec3<f32>(max(m, 0.0))); }
  if (m >= 1.0) { return out(vec3<f32>(1.0)); }
  let tinted = m * vec3<f32>(data[0], data[1], data[2]);
  let most = max(tinted.x, max(tinted.y, tinted.z));
  // (towards grey of the same luminance until the largest channel is white)
  var k = 1.0;
  if (most > 1.0) { k = (1.0 - m) / (most - m); }
  return out(vec3<f32>(m) + k * (tinted - vec3<f32>(m)));
}
`;

export const COLORIZE_KERNEL: GpuKernel<ColorizeSettings> = {
  wgsl: COLORIZE_WGSL,
  data: (settings) => Float32Array.of(...tintOf(settings), ...LUMINANCE),
};
