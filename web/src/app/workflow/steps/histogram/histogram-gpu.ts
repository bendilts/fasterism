// The kernel of a Histogram transformation step on the GPU (../sketch/gpu-kernels.ts): render.ts's arithmetic,
// one pixel at a time, in 32-bit floats. The engine (../sketch/gpu-sketcher.ts) applies the mask and averages
// the result down.
//
// `data` is the three numbers (low, mid, high), whether they change anything (0 or 1), and for each of red,
// green and blue whether it is stretched (0 or 1; of a greyscale image, its one channel as red).
import { isIdentityLevels, stretchedChannels, type MtfSettings } from '@fasterism/shared/tool/mtf';
import type { GpuKernel } from '../sketch/gpu-kernels';

/** The kernel: render.ts's renderMtf for one pixel. */
const HISTOGRAM_WGSL = /* wgsl */ `
// mtf.ts's mtfTransfer: black at and below low, white at and above high, the midtones transfer between
fn transferOf(x: f32) -> f32 {
  if (data[3] == 0.0) { return x; }
  let low = data[0];
  let high = data[2];
  if (x <= low) { return 0.0; }
  if (x >= high) { return 1.0; }
  let m = data[1];
  let y = (x - low) / (high - low);
  if (y <= 0.0) { return 0.0; }
  if (y >= 1.0) { return 1.0; }
  return ((m - 1.0) * y) / ((2.0 * m - 1.0) * y - m);
}

fn channelOf(index: u32, x: f32) -> f32 {
  if (data[4u + index] == 0.0) { return x; }
  return transferOf(x);
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  if (channelsOf(0u) == 1u) { return out(vec3<f32>(channelOf(0u, sampleOf(0u, 0u, at)))); }
  let c = pixelOf(0u, at);
  return out(vec3<f32>(channelOf(0u, c.x), channelOf(1u, c.y), channelOf(2u, c.z)));
}
`;

export const HISTOGRAM_KERNEL: GpuKernel<MtfSettings> = {
  wgsl: HISTOGRAM_WGSL,
  // (which channels are stretched depends on whether the image is in colour)
  dependsOnImages: true,
  data: (settings, images) => {
    const channels = images[0]?.values.channels.length ?? 3;
    const stretched = stretchedChannels(settings.channels, channels);
    return Float32Array.of(
      settings.low,
      settings.mid,
      settings.high,
      isIdentityLevels(settings) ? 0 : 1,
      ...[0, 1, 2].map((index) => (stretched.includes(index) ? 1 : 0)),
    );
  },
};
