// The stars a stretch carries beside its image, in a chain of live pictures (../sketch/sketcher.ts, `drawChain`):
// shared/src/tool/stretchstars.ts's arithmetic on the GPU, one pixel at a time, in 32-bit floats. `data[0]` is
// what is worked out: 0, the image with the stars screened onto it (images: the image, the stars); 1, the stars
// the curve gives (images: the curve applied to the image with the stars, to the image alone, and the stars as
// they arrived), `data[1]` whether their colour is kept.
import type { StarsDrawing } from '@fasterism/shared/tool/stretchstars';
import type { GpuKernel } from '../sketch/gpu-kernels';

const STARS_WGSL = /* wgsl */ `
fn unscreenedOf(full: vec3<f32>, stretched: vec3<f32>) -> vec3<f32> {
  let room = vec3<f32>(1.0) - stretched;
  let safe = select(vec3<f32>(1.0), room, room > vec3<f32>(1e-7));
  let made = clamp(vec3<f32>(1.0) - (vec3<f32>(1.0) - full) / safe, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(vec3<f32>(0.0), made, room > vec3<f32>(1e-7));
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  if (data[0] < 0.5) {
    let image = clamp(pixelOf(0u, at), vec3<f32>(0.0), vec3<f32>(1.0));
    let stars = clamp(pixelOf(1u, at), vec3<f32>(0.0), vec3<f32>(1.0));
    return out(vec3<f32>(1.0) - (vec3<f32>(1.0) - image) * (vec3<f32>(1.0) - stars));
  }
  let full = pixelOf(0u, at);
  let stretched = pixelOf(1u, at);
  if (data[1] < 0.5 || E.outChannels == 1u) { return out(unscreenedOf(full, stretched)); }
  let stars = clamp(pixelOf(2u, at), vec3<f32>(0.0), vec3<f32>(1.0));
  let third = vec3<f32>(1.0 / 3.0);
  let amount = unscreenedOf(vec3<f32>(dot(full, third)), vec3<f32>(dot(stretched, third))).x;
  let mean = dot(stars, third);
  if (!(mean > 0.0) || amount == 0.0) { return out(vec3<f32>(0.0)); }
  let made = stars * (amount / mean);
  let most = max(made.x, max(made.y, made.z));
  return out(select(made, made / most, most > 1.0));
}
`;

export const STARS_KERNEL: GpuKernel<StarsDrawing> = {
  wgsl: STARS_WGSL,
  data: (drawing) => Float32Array.of(drawing.mode === 'screen' ? 0 : 1, drawing.luminance ? 1 : 0),
};
