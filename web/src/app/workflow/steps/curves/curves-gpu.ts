// The kernel of a Curves step on the GPU (../sketch/gpu-kernels.ts): curves-render.ts's arithmetic, one pixel
// at a time, in 32-bit floats: the segment of the curve a value is in, and its polynomial there (the pieces of
// shared/src/tool/curves.ts, which the step's pm expression is written from). The engine
// (../sketch/gpu-sketcher.ts) applies the mask and averages the result down.
//
// `data`: the number of segments, 1 for straight lines, the first and the last point (x, y), whether red, green
// and blue are curved (0 or 1), then for each segment the x where it ends, where it is measured from, its
// height there and its three coefficients.
import { curvedChannels, curvePieces, type CurvesSettings } from '@fasterism/shared/tool/curves';
import type { GpuKernel } from '../sketch/gpu-kernels';

const HEAD = 9;
const SEGMENT = 6;

const CURVES_WGSL = /* wgsl */ `
const HEAD: u32 = ${HEAD}u;
const SEGMENT: u32 = ${SEGMENT}u;

fn curveOf(x: f32) -> f32 {
  if (x > data[4]) { return data[5]; }
  if (x < data[2]) { return data[3]; }
  let segments = u32(data[0]);
  // the first segment whose end is not below x, as the step's expression chooses it
  var low = 0u;
  var high = segments - 1u;
  loop {
    if (low >= high) { break; }
    let middle = (low + high) / 2u;
    if (x <= data[HEAD + middle * SEGMENT]) { high = middle; } else { low = middle + 1u; }
  }
  let at = HEAD + low * SEGMENT;
  let d = x - data[at + 1u];
  if (data[1] != 0.0) { return data[at + 2u] + data[at + 3u] * d; }
  let value = data[at + 2u] + d * (data[at + 3u] + d * (data[at + 4u] + d * data[at + 5u]));
  return min(max(value, 0.0), 1.0);
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  if (channelsOf(0u) != 3u) { return out(vec3<f32>(curveOf(sampleOf(0u, 0u, at)))); }
  let c = pixelOf(0u, at);
  return out(vec3<f32>(
    select(c.x, curveOf(c.x), data[6] != 0.0),
    select(c.y, curveOf(c.y), data[7] != 0.0),
    select(c.z, curveOf(c.z), data[8] != 0.0),
  ));
}
`;

export const CURVES_KERNEL: GpuKernel<CurvesSettings> = {
  wgsl: CURVES_WGSL,
  data(settings) {
    const { xs, ys, b, c, e, knots, linear } = curvePieces(settings.points, settings.interpolation);
    const first = knots[0] ?? { x: 0, y: 0 };
    const last = knots[knots.length - 1] ?? { x: 1, y: 1 };
    const curved = curvedChannels(settings, 3).map((on) => (on ? 1 : 0));
    const segments = xs.flatMap((from, i) => [knots[i + 1]?.x ?? 1, from, ys[i] ?? 0, b[i] ?? 0, c[i] ?? 0, e[i] ?? 0]);
    return Float32Array.from([xs.length, linear ? 1 : 0, first.x, first.y, last.x, last.y, ...curved, ...segments]);
  },
};
