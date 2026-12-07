// The kernel of a Background neutralization step on the GPU (../sketch/gpu-kernels.ts): neutralize.ts's
// renderNeutralize, one pixel at a time, in 32-bit floats. The engine (../sketch/gpu-sketcher.ts) applies the mask
// and averages the result down.
//
// `data` is what is added to each channel: the least background less its own (worked out on the page in double
// precision, so that one rounding is left on the GPU where the CPU has none).
import type { GpuKernel } from '../sketch/gpu-kernels';
import type { NeutralizeDrawing, NeutralSample } from './neutralize';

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

// neutralize.ts's sampleBand: the pixel as it is where it is of the background, and no number where it is not.
// `data`: a NaN first (by its bits: a compiler may take one never to be one), then the region, the limits and the
// placement.
const NEUTRAL_SAMPLE_WGSL = /* wgsl */ `
fn sampled(v: f32, inside: bool) -> f32 {
  if (inside && v > data[5] && v < data[6]) { return v; }
  return data[0];
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  let px = data[7] + f32(x) * data[9];
  let py = data[8] + f32(y) * data[9];
  let inside = px >= data[1] && px < data[3] && py >= data[2] && py < data[4];
  if (channelsOf(0u) != 3u) { return out(vec3<f32>(sampled(sampleOf(0u, 0u, at), inside))); }
  let v = pixelOf(0u, at);
  return out(vec3<f32>(sampled(v.x, inside), sampled(v.y, inside), sampled(v.z, inside)));
}
`;

/** Past any column or row of an image, as a 32-bit float holds it. */
const FAR = 2 ** 30;

export const NEUTRAL_SAMPLE_KERNEL: GpuKernel<NeutralSample> = {
  wgsl: NEUTRAL_SAMPLE_WGSL,
  data: (sample) =>
    Float32Array.from([
      NaN,
      sample.left,
      sample.top,
      Math.min(FAR, sample.right),
      Math.min(FAR, sample.bottom),
      sample.low,
      sample.high,
      sample.place.left,
      sample.place.top,
      sample.place.step,
    ]),
};
