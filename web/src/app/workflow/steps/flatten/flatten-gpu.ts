// The kernel of a Flatten large scales step on the GPU (../sketch/gpu-kernels.ts): shared/src/tool/flatten.ts's
// flattenBand, one pixel at a time, in 32-bit floats.
//
// `data`: the share, where the pixels drawn are in the whole image (left, top, step), how many channels have large
// scales; for each, its blocks across and down, their size, their median and where its blocks start in `data`;
// then the blocks of every channel, row by row (made on the page, from the whole image: ../sketch/stages.ts).
import type { FlattenDrawing } from '@fasterism/shared/tool/flatten';
import type { GpuKernel } from '../sketch/gpu-kernels';

const HEAD = 5;
const PER_CHANNEL = 5;

const FLATTEN_WGSL = /* wgsl */ `
// flatten.ts's largeAt: channel c's blocks read bilinearly at the pixel x, y of the whole image
fn largeAt(c: u32, x: f32, y: f32) -> f32 {
  let base = ${HEAD}u + c * ${PER_CHANNEL}u;
  let cols = data[base];
  let rows = data[base + 1u];
  let factor = data[base + 2u];
  let start = u32(data[base + 4u]);
  let gx = clamp((x + 0.5) / factor - 0.5, 0.0, cols - 1.0);
  let gy = clamp((y + 0.5) / factor - 0.5, 0.0, rows - 1.0);
  let x0 = u32(floor(gx));
  let y0 = u32(floor(gy));
  let x1 = min(x0 + 1u, u32(cols) - 1u);
  let y1 = min(y0 + 1u, u32(rows) - 1u);
  let fx = gx - f32(x0);
  let fy = gy - f32(y0);
  let w = u32(cols);
  let top = data[start + y0 * w + x0] * (1.0 - fx) + data[start + y0 * w + x1] * fx;
  let bottom = data[start + y1 * w + x0] * (1.0 - fx) + data[start + y1 * w + x1] * fx;
  return top * (1.0 - fy) + bottom * fy;
}

fn flattened(c: u32, value: f32, x: f32, y: f32) -> f32 {
  let median = data[${HEAD}u + c * ${PER_CHANNEL}u + 3u];
  return value - data[0] * (largeAt(c, x, y) - median);
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  let px = data[1] + f32(x) * data[3];
  let py = data[2] + f32(y) * data[3];
  let v = pixelOf(0u, at);
  let r = flattened(0u, v.x, px, py);
  if (channelsOf(0u) != 3u || u32(data[4]) < 3u) { return out(vec3<f32>(r)); }
  return out(vec3<f32>(r, flattened(1u, v.y, px, py), flattened(2u, v.z, px, py)));
}
`;

export const FLATTEN_KERNEL: GpuKernel<FlattenDrawing> = {
  wgsl: FLATTEN_WGSL,
  data: (drawing) => {
    const count = drawing.scales.length;
    const blocks = drawing.scales.reduce((sum, scales) => sum + scales.values.length, 0);
    const data = new Float32Array(HEAD + PER_CHANNEL * count + blocks);
    data.set([drawing.share, drawing.place.left, drawing.place.top, drawing.place.step, count]);
    let start = HEAD + PER_CHANNEL * count;
    drawing.scales.forEach((scales, c) => {
      data.set([scales.cols, scales.rows, scales.factor, scales.median, start], HEAD + PER_CHANNEL * c);
      data.set(scales.values, start);
      start += scales.values.length;
    });
    return data;
  },
};
