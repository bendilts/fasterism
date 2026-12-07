// The kernel of a combination step on the GPU (../sketch/gpu-kernels.ts): the combination kernel of
// ../sketch/kernels.ts (which image is which) and render.ts's renderCombination, one pixel at a time, in 32-bit
// floats. The result is always red, green and blue; the engine (../sketch/gpu-sketcher.ts) averages it down.
//
// `data` is which image the sketch was given for each of the colour image, R, G, B and L (−1: none), then the
// weights of R, G, B and L. The colour image's channels stand for R, G and B where it is there.
import { HSL_WGSL } from '../colour-models-gpu';
import type { GpuKernel } from '../sketch/gpu-kernels';
import type { CombinationKey } from '../sketch/kernels';
import type { Combination } from './render';

/** The kernel: the combination kernel's choice of images, and renderCombination for one pixel. */
const COMBINATION_WGSL = /* wgsl */ `
${HSL_WGSL}

// the image the sketch was given for a key (data[key], −1 for none), as an index among the images
fn imageOf(key: u32) -> i32 { return i32(data[key]); }

// the channel 'index' of the colour: of the colour image where there is one, else the image of its own key
fn colourOf(key: u32, index: u32, at: u32) -> f32 {
  let whole = imageOf(0u);
  if (whole >= 0) { return clamp01(sampleOf(u32(whole), index, at)); }
  let own = imageOf(key);
  if (own < 0) { return 0.0; }
  return clamp01(sampleOf(u32(own), 0u, at) * data[4u + key]);
}

fn kernel(x: u32, y: u32, at: u32) -> Out {
  let c = vec3<f32>(colourOf(1u, 0u, at), colourOf(2u, 1u, at), colourOf(3u, 2u, at));
  let l = imageOf(4u);
  if (l < 0) { return out(c); }
  let hsl = toHsl(c);
  return out(fromHsl(vec3<f32>(hsl.x, hsl.y, clamp01(sampleOf(u32(l), 0u, at) * data[8]))));
}
`;

const KEYS = ['rgb', 'r', 'g', 'b', 'l'] as const satisfies readonly CombinationKey[];

export const COMBINATION_KERNEL: GpuKernel<{ readonly keys: readonly CombinationKey[]; readonly combination: Combination }> = {
  wgsl: COMBINATION_WGSL,
  data({ keys, combination }) {
    const { weights } = combination;
    return Float32Array.of(...KEYS.map((key) => keys.indexOf(key)), weights.r, weights.g, weights.b, weights.l);
  },
  // (an image of the wrong kind on a port is the workers' to refuse: kernels.ts says why)
  // (a channel with no image is black: `colourOf`)
  supports: ({ keys }) => keys.includes('rgb') || keys.includes('r') || keys.includes('g') || keys.includes('b'),
};
