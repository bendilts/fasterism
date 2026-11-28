// The kernel of a Background neutralization step on the GPU (../sketch/gpu-kernels.ts): neutralize.ts's
// renderNeutralize, one pixel at a time, in 32-bit floats. The engine (../sketch/gpu-sketcher.ts) applies the mask
// and averages the result down.
//
// `data` is what is added to each channel: the least background less its own (worked out on the page in double
// precision, so that one rounding is left on the GPU where the CPU has none).
import type { GpuKernel } from '../sketch/gpu-kernels';
import type { NeutralizeDrawing } from './neutralize';

const NEUTRALIZE_WGSL = /* wgsl */ `
fn kernel(x: u32, y: u32, at: u32) -> Out {
  // the step does not run on a greyscale image
  if (channelsOf(0u) != 3u) { return out(vec3<f32>(sampleOf(0u, 0u, at))); }
  return out(clamp(pixelOf(0u, at) + vec3<f32>(data[0], data[1], data[2]), vec3<f32>(0.0), vec3<f32>(1.0)));
}
`;

export const NEUTRALIZE_KERNEL: GpuKernel<NeutralizeDrawing> = {
  wgsl: NEUTRALIZE_WGSL,
  data: (drawing) => Float32Array.from([0, 1, 2], (c) => drawing.least - (drawing.levels[c] ?? drawing.least)),
};
