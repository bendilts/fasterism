// Every kernel the sketch engine can run on the GPU (gpu-sketcher.ts), by the name of the same kernel on the CPU
// (kernels.ts): its arithmetic as a WGSL function, `fn kernel(x: u32, y: u32, at: u32) -> Out`, written against
// what the engine's prelude gives it (gpu-sketcher.ts), and the numbers it reads (`data`: its settings and
// tables, made on the page whenever they change). A kernel that is not here is worked out by the workers.
import { ARCSINH_KERNEL } from '../arcsinh/arcsinh-gpu';
import { COLORIZE_KERNEL } from '../colorize/colorize-gpu';
import { FLATTEN_KERNEL } from '../flatten/flatten-gpu';
import { COMBINATION_KERNEL } from '../combination/combination-gpu';
import { CURVES_KERNEL } from '../curves/curves-gpu';
import { GHS_KERNEL } from '../ghs/ghs-gpu';
import { HISTOGRAM_KERNEL } from '../histogram/histogram-gpu';
import { NEUTRAL_SAMPLE_KERNEL, NEUTRALIZE_KERNEL } from '../neutralize/neutralize-gpu';
import { PIXELMATH_KERNEL } from '../pixelmath/pixelmath-gpu';
import { REMOVE_GREEN_KERNEL } from '../rmgreen/rmgreen-gpu';
import { SATURATION_KERNEL } from '../saturation/satu-gpu';
import { STARS_KERNEL } from '../stars/stars-gpu';
import type { ValuedPicture } from '../live-values-picture';
import type { KernelName } from './kernels';

export interface GpuKernel<P> {
  /** Its WGSL: whatever it needs, and `kernel`. */
  readonly wgsl: string;
  /** The settings and tables `kernel` reads as `data`. */
  data(params: P, images: readonly ValuedPicture[]): Float32Array;
  /** `data` depends on the statistics of the images too, not only on the settings. */
  readonly dependsOnImages?: boolean;
  /** What each of the kernel's `counts` is called in the report (as the CPU's kernel names it), at most four. */
  readonly counts?: readonly string[];
  /** The kernel gives the largest value it found (for a kernel that measures: Kernel.measures). */
  readonly largest?: boolean;
  /** And the least. */
  readonly least?: boolean;
  /** Whether it can work out a drawing with these settings and images; one it cannot, the workers work out. Always, if left out. */
  supports?(params: P, images: readonly ValuedPicture[]): boolean;
  /**
   * Its WGSL made for these settings and images, in place of `wgsl`, for a kernel whose code depends on them (a
   * pixel math expression): the engine keeps a pipeline for each text, the last few.
   */
  wgslFor?(params: P, images: readonly ValuedPicture[]): string;
  /** The names of its counts for these settings and images, in place of `counts`. */
  countsFor?(params: P, images: readonly ValuedPicture[]): readonly string[];
  /**
   * The image it works out over the whole image before `kernel` runs, for these settings and images, which its
   * `kernel` reads (a blur reaches across rows: gpu-sketcher.ts); undefined where these settings need none. A
   * kernel with `before` has a WGSL `before` function too.
   */
  before?(params: P, images: readonly ValuedPicture[]): GpuBefore | undefined;
}

/** The image a kernel works out before its run pass (GpuKernel.before). */
export interface GpuBefore {
  readonly width: number;
  readonly height: number;
  /** How many planes it has: 1 to 3. */
  readonly planes: number;
  /** The weights it is blurred with along its rows and then its columns (an odd number, the middle one the pixel's own); none: not blurred. */
  readonly blur?: Float32Array;
}

export const GPU_KERNELS = {
  arcsinh: ARCSINH_KERNEL,
  ghs: GHS_KERNEL,
  combination: COMBINATION_KERNEL,
  curves: CURVES_KERNEL,
  histogram: HISTOGRAM_KERNEL,
  rmgreen: REMOVE_GREEN_KERNEL,
  saturation: SATURATION_KERNEL,
  neutralize: NEUTRALIZE_KERNEL,
  neutralSample: NEUTRAL_SAMPLE_KERNEL,
  colorize: COLORIZE_KERNEL,
  flatten: FLATTEN_KERNEL,
  pixelMath: PIXELMATH_KERNEL,
  stars: STARS_KERNEL,
} satisfies Partial<Record<KernelName, GpuKernel<never>>>;

export type GpuKernelName = keyof typeof GPU_KERNELS;
