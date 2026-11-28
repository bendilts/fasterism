// The sketch engine on the GPU (gpu.ts): what sketcher.ts does with the workers, done by compute shaders. The
// passes are those of plan.ts, driven the same way, each worked out here over the whole image at once:
//
//   run        the step's kernel (gpu-kernels.ts: its WGSL `kernel` function, one pixel at a time) for every
//              pixel of the image at its full size, the mask applied, averaged down into the picture, which is
//              all that is read back; the full-size result is kept on the GPU where its median and MAD are
//              wanted, and what the kernel counts (pixels over white) is added up, as are the samples of each
//              channel of the result at 0 and blown (band.ts `tallied`: the same counts, by the same names),
//              and where they are (band.ts `markInto`): two more planes of the picture, after its channels.
//              `measuring`: only the largest (and least) value the kernel gives is found.
//   extent, histogram, collect
//              the search for the median and MAD of the result (plan.ts), over the result kept on the GPU.
//
// A kernel whose result at a pixel needs the whole image first (a blur reaches across rows: the CPU's `whole`
// kernels) works it out before these, in two passes of its own, once for each drawing:
//
//   prepare    the kernel's WGSL `before` function for every pixel of an image of its own (GpuKernel.before:
//              its size, which may be smaller than the image's, and up to three planes), kept on the GPU;
//   blur       that image blurred with the weights `before` gives, along its rows and then along its columns,
//              mirrored at its borders as range.ts's `blurred` is (none: not blurred).
//
// Its `kernel` then reads that image (`beforeOf`) in the run pass. A kernel with no `before` has neither pass,
// and its shader is just as it was.
//
// A kernel whose WGSL depends on its settings (a pixel math expression, made into WGSL: GpuKernel.wgslFor) has a
// pipeline for each text it is given, the last few kept.
//
// The images of a drawing (the one the step is applied to first) are put on the GPU once, all their channels in
// one buffer, and kept for the next drawings of the same images.
//
// Several steps in a row (Sketcher.drawChain) are drawn one after the other without the image between two of
// them leaving the GPU: each but the last is drawn with `keep`, which writes its result at full size and reads
// nothing back, and the next is drawn `from` that result as its image.
import { AT_ZERO, BLOWN } from '@fasterism/shared/picture/health';
import { BINS, tallyNames, type BandDone, type Pass, type Target } from './band';
import type { ValuedPicture } from '../live-values-picture';
import { BUFFER_USAGE, gpuDevice, gpuRefusedKernel, imagesOnGpu, MAP_READ, onGpuRetry, type ImagesOnGpu } from './gpu';
import { GPU_KERNELS, type GpuBefore, type GpuKernel, type GpuKernelName } from './gpu-kernels';
import { settingsKey, type Kernel, type Report } from './kernel';
import { KERNELS, type KernelName } from './kernels';
import { channelStatistics, driveThere, sketchPlan, type Planned } from './plan';
import type { ChannelStatistics } from '@fasterism/shared/picture/values';
import { reducedSize } from './reduce';
import type { SketchRequest } from './sketcher';

/** How many images a kernel may read. */
export const MOST_IMAGES = 8;
/** How many numbers a kernel may count, besides the largest and the least value. */
export const COUNTS = 4;
/** How many numbers the engine counts of the result itself: of each of up to three channels, its samples at 0 and its blown ones. */
const TALLIES = 6;
/** The words of a run pass's reports: the kernel's counts, the largest value, the least, the engine's tallies. */
const REPORT_WORDS = COUNTS + 2 + TALLIES;
/** Where the least is among them, and the tallies. */
const LEAST_WORD = COUNTS + 1;
const TALLIES_WORD = COUNTS + 2;
/** How many planes the picture has after its channels: where the result is at 0, and where it is blown (band.ts `markInto`). */
const MARKS = 2;
/** What a run pass reads back of the picture: its channels, and those planes. */
interface Pictures {
  shown?: Float32Array[];
  marks?: Float32Array[];
}
/** How many workgroups a search pass is dispatched as: its WGSL's GROUPS. */
const SEARCH_GROUPS = 1024;
/** How many samples a collect pass gathers at most: plan.ts collects only so few, to pick one out of on the page. */
const COLLECT_CAPACITY = (1 << 16) + 1024;

/**
 * What every kernel's WGSL has before it: the engine's bindings and what a kernel reads them by.
 *
 *   sampleOf(image, channel, at)   one channel of a pixel of an image (the first channel of a greyscale image
 *                                  for any channel), `at` = y × width + x
 *   pixelOf(image, at)             its pixel as RGB (a greyscale value three times)
 *   channelsOf(image)              1 or 3
 *   data[i]                        the kernel's own numbers (its settings and tables), as `data` gives them
 *   E.measuring, E.measured        the first pass of a kernel that measures, and the largest it found
 *   E.least                        and the least, for a kernel that reports one
 *
 * and, for a kernel with `before` (BEFORE, below), its image worked out before the run pass:
 *
 *   beforeOf(plane, x, y)          one plane of a pixel of it (E.beforeWidth × E.beforeHeight pixels,
 *                                  E.beforePlanes planes; 0 × 0 where `before` gave none for these settings)
 *
 * and what a kernel returns, for each pixel: `value` (the result; channels past E.outChannels are not used),
 * `largest` and `least` (counted only by kernels that measure; any number but NaN), `counts` (each 0 or more,
 * added up over the image into its report, by the names the kernel gives them).
 */
const PRELUDE = /* wgsl */ `
struct Engine {
  width: u32,
  height: u32,
  factor: u32,
  outWidth: u32,
  outHeight: u32,
  outChannels: u32,
  masked: u32,
  inverted: u32,
  maskChannels: u32,
  measuring: u32,
  writeResult: u32,
  imageCount: u32,
  measured: f32,
  beforeWidth: u32,
  beforeHeight: u32,
  beforePlanes: u32,
  least: f32,
  stride: u32,
  images: array<vec4<u32>, ${MOST_IMAGES}>,
};

struct Out {
  value: vec3<f32>,
  largest: f32,
  counts: vec4<u32>,
  least: f32,
};

@group(0) @binding(0) var<uniform> E: Engine;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read> maskData: array<f32>;
@group(0) @binding(3) var<storage, read> data: array<f32>;
@group(0) @binding(4) var<storage, read_write> shown: array<f32>;
@group(0) @binding(5) var<storage, read_write> result: array<f32>;
@group(0) @binding(6) var<storage, read_write> reports: array<atomic<u32>>;
// (the images of a drawing may be in up to four buffers: each where an earlier step of a chain kept it, read
// there rather than copied into one; which one an image is in is the high bits of its channel count)
@group(0) @binding(8) var<storage, read> src1: array<f32>;
@group(0) @binding(9) var<storage, read> src2: array<f32>;
@group(0) @binding(10) var<storage, read> src3: array<f32>;

fn channelsOf(image: u32) -> u32 { return E.images[image].w & 0xffu; }

fn sampleOf(image: u32, channel: u32, at: u32) -> f32 {
  let place = E.images[image];
  let c = min(channel, (place.w & 0xffu) - 1u);
  let i = place[c] + at;
  switch (place.w >> 8u) {
    case 1u: { return src1[i]; }
    case 2u: { return src2[i]; }
    case 3u: { return src3[i]; }
    default: { return src[i]; }
  }
}

fn pixelOf(image: u32, at: u32) -> vec3<f32> {
  return vec3<f32>(sampleOf(image, 0u, at), sampleOf(image, 1u, at), sampleOf(image, 2u, at));
}

fn clamp01(v: f32) -> f32 { return clamp(v, 0.0, 1.0); }

fn out(value: vec3<f32>) -> Out { return Out(value, 0.0, vec4<u32>(0u), 0.0); }

// a float as a u32 in the same order, negative ones included (what the largest and least are kept as)
fn orderedOf(v: f32) -> u32 {
  let bits = bitcast<u32>(v);
  if ((bits & 0x80000000u) != 0u) { return ~bits; }
  return bits | 0x80000000u;
}
`;

/** What follows every kernel's WGSL: the run pass. */
const RUN = /* wgsl */ `
var<workgroup> groupCounts: array<atomic<u32>, ${COUNTS}>;
var<workgroup> groupLargest: atomic<u32>;
var<workgroup> groupLeast: atomic<u32>;
// of each channel of the result, its samples at 0, then its blown ones
var<workgroup> groupTallies: array<atomic<u32>, ${TALLIES}>;

// the level of the mask at a pixel: of a mask of several channels their mean (../masked.ts)
fn maskLevel(at: u32) -> f32 {
  var level = 0.0;
  for (var c = 0u; c < E.maskChannels; c++) { level += maskData[c * E.width * E.height + at]; }
  let clipped = clamp01(level / f32(max(E.maskChannels, 1u)));
  if (E.inverted != 0u) { return 1.0 - clipped; }
  return clipped;
}

@compute @workgroup_size(8, 8)
fn run(@builtin(global_invocation_id) id: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  if (local == 0u) {
    for (var i = 0u; i < ${COUNTS}u; i++) { atomicStore(&groupCounts[i], 0u); }
    atomicStore(&groupLargest, 0u);
    atomicStore(&groupLeast, 0xffffffffu);
    for (var i = 0u; i < ${TALLIES}u; i++) { atomicStore(&groupTallies[i], 0u); }
  }
  workgroupBarrier();
  let inside = id.x < E.outWidth && id.y < E.outHeight;
  var counts = vec4<u32>(0u);
  // (from the least float there is, and the greatest: what no pixel goes beyond)
  var largest = bitcast<f32>(0xff7fffffu);
  var least = bitcast<f32>(0x7f7fffffu);
  var anyMeasured = false;
  var atZero = vec3<u32>(0u);
  var blown = vec3<u32>(0u);
  // the pixels of this block at 0 in a channel of the result, and those blown in one
  var markZero = 0u;
  var markBlown = 0u;
  if (inside) {
    // (the block of the whole image's pixels this pixel of the picture stands for; of a draft, every stride-th
    // pixel of the image each way, those of the draft that fall in it: sketch/draft.ts)
    let left = (id.x * E.factor + E.stride - 1u) / E.stride;
    let top = (id.y * E.factor + E.stride - 1u) / E.stride;
    let right = min(E.width, ((id.x + 1u) * E.factor + E.stride - 1u) / E.stride);
    let bottom = min(E.height, ((id.y + 1u) * E.factor + E.stride - 1u) / E.stride);
    let plane = E.width * E.height;
    var sum = vec3<f32>(0.0);
    for (var y = top; y < bottom; y++) {
      for (var x = left; x < right; x++) {
        let at = y * E.width + x;
        let o = kernel(x, y, at);
        counts += o.counts;
        largest = max(largest, o.largest);
        least = min(least, o.least);
        anyMeasured = true;
        if (E.measuring == 0u) {
          var v = o.value;
          if (E.masked != 0u) {
            let original = pixelOf(0u, at);
            let m = maskLevel(at);
            v = original * (1.0 - m) + v * m;
          }
          if (E.writeResult != 0u) {
            for (var c = 0u; c < E.outChannels; c++) { result[c * plane + at] = v[c]; }
          }
          let z = vec3<u32>(v < vec3<f32>(${AT_ZERO.toExponential()}));
          let b = vec3<u32>(v >= vec3<f32>(${BLOWN}));
          atZero += z;
          blown += b;
          var anyZero = 0u;
          var anyBlown = 0u;
          for (var c = 0u; c < E.outChannels; c++) {
            anyZero = max(anyZero, z[c]);
            anyBlown = max(anyBlown, b[c]);
          }
          markZero += anyZero;
          markBlown += anyBlown;
          sum += v;
        }
      }
    }
    if (E.measuring == 0u) {
      let count = f32(max(1u, (right - left) * (bottom - top)));
      let outPlane = E.outWidth * E.outHeight;
      let index = id.y * E.outWidth + id.x;
      for (var c = 0u; c < E.outChannels; c++) { shown[c * outPlane + index] = sum[c] / count; }
      shown[E.outChannels * outPlane + index] = f32(markZero) / count;
      shown[(E.outChannels + 1u) * outPlane + index] = f32(markBlown) / count;
    }
  }
  for (var i = 0u; i < ${COUNTS}u; i++) {
    if (counts[i] != 0u) { atomicAdd(&groupCounts[i], counts[i]); }
  }
  if (anyMeasured) {
    atomicMax(&groupLargest, orderedOf(largest));
    atomicMin(&groupLeast, orderedOf(least));
  }
  for (var c = 0u; c < 3u; c++) {
    if (atZero[c] != 0u) { atomicAdd(&groupTallies[c], atZero[c]); }
    if (blown[c] != 0u) { atomicAdd(&groupTallies[3u + c], blown[c]); }
  }
  workgroupBarrier();
  if (local == 0u) {
    for (var i = 0u; i < ${COUNTS}u; i++) {
      let n = atomicLoad(&groupCounts[i]);
      if (n != 0u) { atomicAdd(&reports[i], n); }
    }
    let l = atomicLoad(&groupLargest);
    if (l != 0u) { atomicMax(&reports[${COUNTS}u], l); }
    let s = atomicLoad(&groupLeast);
    if (s != 0xffffffffu) { atomicMin(&reports[${COUNTS + 1}u], s); }
    for (var i = 0u; i < ${TALLIES}u; i++) {
      let n = atomicLoad(&groupTallies[i]);
      if (n != 0u) { atomicAdd(&reports[${COUNTS + 2}u + i], n); }
    }
  }
}
`;

/**
 * What a kernel with `before` has besides the prelude, before its WGSL: the image `before` makes, which the
 * prepare pass writes and the blur and run passes read. Its WGSL then has, besides `kernel`,
 *
 *   fn before(x: u32, y: u32) -> vec3<f32>
 *
 * a pixel of that image (its planes past E.beforePlanes are not used), and its `kernel` reads the image with
 * `beforeOf`, as every shader of a kernel with `before` binds it.
 */
const BEFORE = /* wgsl */ `
@group(0) @binding(7) var<storage, read_write> early: array<f32>;

fn beforeOf(plane: u32, x: u32, y: u32) -> f32 {
  return early[(plane * E.beforeHeight + y) * E.beforeWidth + x];
}
`;

/** What follows the run pass of a kernel with `before`: the prepare pass. */
const PREPARE = /* wgsl */ `
@compute @workgroup_size(8, 8)
fn prepare(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= E.beforeWidth || id.y >= E.beforeHeight) { return; }
  let v = before(id.x, id.y);
  let plane = E.beforeWidth * E.beforeHeight;
  let at = id.y * E.beforeWidth + id.x;
  for (var c = 0u; c < E.beforePlanes; c++) { early[c * plane + at] = v[c]; }
}
`;

/**
 * The blur pass: each plane of an image blurred along its rows (`across`) or its columns with an odd number of
 * weights, the middle one the pixel's own, the image mirrored at its borders (its last pixel twice), as
 * range.ts's `blurred` does it.
 */
const BLUR = /* wgsl */ `
struct Blur {
  width: u32,
  height: u32,
  planes: u32,
  radius: u32,
  across: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
};

@group(0) @binding(0) var<uniform> B: Blur;
@group(0) @binding(1) var<storage, read> weights: array<f32>;
@group(0) @binding(2) var<storage, read> blurFrom: array<f32>;
@group(0) @binding(3) var<storage, read_write> blurInto: array<f32>;

// the pixel a place beyond the border of a line of 'length' pixels stands for
fn mirrored(at: i32, length: i32) -> i32 {
  if (length == 1) { return 0; }
  var i = at;
  loop {
    if (i >= 0 && i < length) { break; }
    if (i < 0) { i = -1 - i; } else { i = 2 * length - 1 - i; }
  }
  return i;
}

@compute @workgroup_size(8, 8)
fn blur(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= B.width || id.y >= B.height) { return; }
  let plane = B.width * B.height;
  let r = i32(B.radius);
  let x = i32(id.x);
  let y = i32(id.y);
  for (var c = 0u; c < B.planes; c++) {
    var sum = 0.0;
    for (var k = 0; k <= 2 * r; k++) {
      var at: u32;
      if (B.across != 0u) { at = id.y * B.width + u32(mirrored(x + k - r, i32(B.width))); }
      else { at = u32(mirrored(y + k - r, i32(B.height))) * B.width + id.x; }
      sum += weights[k] * blurFrom[c * plane + at];
    }
    blurInto[c * plane + id.y * B.width + id.x] = sum;
  }
}
`;

/** The search passes over the result kept on the GPU (plan.ts): one target at a time. */
const SEARCH = /* wgsl */ `
struct Search {
  plane: u32,
  offset: u32,
  useCentre: u32,
  capacity: u32,
  centre: f32,
  lo: f32,
  hi: f32,
  scale: f32,
};

@group(0) @binding(0) var<uniform> S: Search;
@group(0) @binding(1) var<storage, read> samples: array<f32>;
@group(0) @binding(2) var<storage, read_write> found: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> kept: array<f32>;

const BINS: u32 = ${BINS}u;
const THREADS: u32 = 256u;
const GROUPS: u32 = ${SEARCH_GROUPS}u;

var<workgroup> least: atomic<u32>;
var<workgroup> greatest: atomic<u32>;
var<workgroup> number: atomic<u32>;
var<workgroup> partial: array<f32, 256>;
var<workgroup> bins: array<atomic<u32>, ${BINS + 1}>;

// a float as a u32 in the same order, negative ones included
fn ordered(v: f32) -> u32 {
  let bits = bitcast<u32>(v);
  if ((bits & 0x80000000u) != 0u) { return ~bits; }
  return bits | 0x80000000u;
}

fn measured(i: u32) -> f32 {
  let v = samples[S.offset + i];
  if (S.useCentre != 0u) { return abs(v - S.centre); }
  return v;
}

fn isNan(v: f32) -> bool { return !(v == v); }

// (and the sum of the samples: each group's, as a float at found[3 + its index], added up on the page)
@compute @workgroup_size(256)
fn extent(
  @builtin(global_invocation_id) id: vec3<u32>,
  @builtin(local_invocation_index) local: u32,
  @builtin(workgroup_id) group: vec3<u32>,
) {
  if (local == 0u) {
    atomicStore(&least, 0xffffffffu);
    atomicStore(&greatest, 0u);
    atomicStore(&number, 0u);
  }
  workgroupBarrier();
  var lo = 0xffffffffu;
  var hi = 0u;
  var n = 0u;
  var sum = 0.0;
  for (var i = id.x; i < S.plane; i += THREADS * GROUPS) {
    let v = samples[S.offset + i];
    if (isNan(v)) { continue; }
    let m = measured(i);
    let o = ordered(m);
    lo = min(lo, o);
    hi = max(hi, o);
    sum += m;
    n++;
  }
  partial[local] = sum;
  workgroupBarrier();
  for (var step = THREADS / 2u; step > 0u; step /= 2u) {
    if (local < step) { partial[local] += partial[local + step]; }
    workgroupBarrier();
  }
  if (local == 0u) { atomicStore(&found[3u + group.x], bitcast<u32>(partial[0])); }
  if (n != 0u) {
    atomicMin(&least, lo);
    atomicMax(&greatest, hi);
    atomicAdd(&number, n);
  }
  workgroupBarrier();
  if (local == 0u) {
    let m = atomicLoad(&number);
    if (m != 0u) {
      atomicMin(&found[0], atomicLoad(&least));
      atomicMax(&found[1], atomicLoad(&greatest));
      atomicAdd(&found[2], m);
    }
  }
}

@compute @workgroup_size(256)
fn histogram(@builtin(global_invocation_id) id: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  for (var b = local; b <= BINS; b += THREADS) { atomicStore(&bins[b], 0u); }
  workgroupBarrier();
  for (var i = id.x; i < S.plane; i += THREADS * GROUPS) {
    let raw = samples[S.offset + i];
    if (isNan(raw)) { continue; }
    let v = measured(i);
    if (v < S.lo) { atomicAdd(&bins[0], 1u); }
    else if (v <= S.hi) {
      let bin = 1u + min(BINS - 1u, u32(floor((v - S.lo) * S.scale)));
      atomicAdd(&bins[bin], 1u);
    }
  }
  workgroupBarrier();
  for (var b = local; b <= BINS; b += THREADS) {
    let n = atomicLoad(&bins[b]);
    if (n != 0u) { atomicAdd(&found[b], n); }
  }
}

@compute @workgroup_size(256)
fn collect(@builtin(global_invocation_id) id: vec3<u32>) {
  for (var i = id.x; i < S.plane; i += THREADS * GROUPS) {
    let raw = samples[S.offset + i];
    if (isNan(raw)) { continue; }
    let v = measured(i);
    if (v >= S.lo && v <= S.hi) {
      let index = atomicAdd(&found[0], 1u);
      if (index < S.capacity) { kept[index] = v; }
    }
  }
}
`;

/**
 * The GPU refused a pass of one kernel's WGSL (a validation error, or too little memory for it): that kernel, or
 * that one generated WGSL of a kernel that makes its own (a pixel math expression), is drawn by the workers from
 * now on, and every other kernel stays on the GPU. Anything else that fails (the device lost) moves every live
 * picture to the workers (gpu.ts gpuFailed).
 */
export class GpuRefused extends Error {}

/** The WGSL the GPU has refused, by kernel and the WGSL it made for its settings: at most a few hundred kept. */
const refusedShaders = new Set<string>();
const MOST_REFUSED = 256;
// (asked for again, the GPU is tried with all of it again)
onGpuRetry(() => refusedShaders.clear());

function shaderKey(name: string, wgsl: string | undefined): string {
  return wgsl === undefined ? name : `${name}\n${wgsl}`;
}

function refuse(key: string): void {
  refusedShaders.add(key);
  for (const oldest of refusedShaders) {
    if (refusedShaders.size <= MOST_REFUSED) break;
    refusedShaders.delete(oldest);
  }
}

/** The u32 of `ordered` back to its float. */
function unordered(bits: number): number {
  const word = new Uint32Array(1);
  word[0] = (bits & 0x80000000) !== 0 ? bits & 0x7fffffff : ~bits >>> 0;
  return new Float32Array(word.buffer)[0] ?? 0;
}

interface Pipelines {
  readonly run: GPUComputePipeline;
  /** A kernel with `before`: its prepare pass. */
  readonly prepare: GPUComputePipeline | undefined;
}

const kernelPipelines = new WeakMap<GPUDevice, Map<string, Pipelines>>();
const searchPipelines = new WeakMap<GPUDevice, Readonly<Record<'extent' | 'histogram' | 'collect', GPUComputePipeline>>>();
const blurPipelines = new WeakMap<GPUDevice, GPUComputePipeline>();
/** How many pipelines of WGSL made for settings (GpuKernel.wgslFor) are kept, besides those of the kernels' own WGSL. */
const MADE_PIPELINES = 16;
/** GPUShaderStage.COMPUTE (as gpu.ts's numbers: the page may have no WebGPU constants). */
const COMPUTE_STAGE = 4;

/** A kernel of gpu-kernels.ts as the engine calls it: with the params its request pairs it with (KernelParams). */
function kernelOf(name: GpuKernelName): GpuKernel<unknown> {
  // (every kernel gpu-kernels.ts names takes the params it was registered with: the request pairs them)
  return GPU_KERNELS[name] as GpuKernel<unknown>;
}

/**
 * The WGSL of a kernel's run pass: the prelude, the kernel (`wgsl`: its own, or what it made for its settings),
 * the pass; for a kernel with `before`, its image and the prepare pass too.
 */
export function kernelShader(name: GpuKernelName, wgsl: string = GPU_KERNELS[name].wgsl): string {
  return kernelOf(name).before ? PRELUDE + BEFORE + wgsl + RUN + PREPARE : PRELUDE + wgsl + RUN;
}

/** The WGSL of the search passes. */
export const SEARCH_SHADER = SEARCH;

/** The WGSL of the blur pass. */
export const BLUR_SHADER = BLUR;

/**
 * The layout of a kernel with `before`: every binding of the run pass and its image, whichever the kernel's code
 * reads (an automatic layout would have only those its entry point reaches; the prepare pass binds the same).
 */
function beforeLayout(gpu: GPUDevice): GPUPipelineLayout {
  const kinds: readonly GPUBufferBindingType[] = [
    'uniform',
    'read-only-storage',
    'read-only-storage',
    'read-only-storage',
    'storage',
    'storage',
    'storage',
    'storage',
  ];
  const sources = SOURCE_BINDINGS.map((binding) => ({
    binding,
    visibility: COMPUTE_STAGE,
    buffer: { type: 'read-only-storage' as const },
  }));
  const group = gpu.createBindGroupLayout({
    entries: [...kinds.map((type, binding) => ({ binding, visibility: COMPUTE_STAGE, buffer: { type } })), ...sources],
  });
  return gpu.createPipelineLayout({ bindGroupLayouts: [group] });
}

/** The bindings of the buffers of a drawing's images after the first (the prelude's src1 … src3). */
const SOURCE_BINDINGS = [8, 9, 10] as const;

/** The pipelines of a kernel, for its own WGSL or for what it made for these settings (`wgsl`). */
function kernelPipeline(gpu: GPUDevice, name: GpuKernelName, wgsl: string | undefined): Pipelines {
  let all = kernelPipelines.get(gpu);
  if (!all) kernelPipelines.set(gpu, (all = new Map()));
  const key = wgsl === undefined ? name : `${name}\n${wgsl}`;
  let found = all.get(key);
  if (found) {
    // the most recently used last
    all.delete(key);
    all.set(key, found);
    return found;
  }
  const module = gpu.createShaderModule({ code: kernelShader(name, wgsl) });
  if (kernelOf(name).before) {
    const layout = beforeLayout(gpu);
    found = {
      run: gpu.createComputePipeline({ layout, compute: { module, entryPoint: 'run' } }),
      prepare: gpu.createComputePipeline({ layout, compute: { module, entryPoint: 'prepare' } }),
    };
  } else found = { run: gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'run' } }), prepare: undefined };
  all.set(key, found);
  const made = [...all.keys()].filter((one) => one.includes('\n'));
  for (const oldest of made.slice(0, Math.max(0, made.length - MADE_PIPELINES))) all.delete(oldest);
  return found;
}

function blurPipeline(gpu: GPUDevice): GPUComputePipeline {
  let found = blurPipelines.get(gpu);
  if (!found) {
    const module = gpu.createShaderModule({ code: BLUR });
    found = gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'blur' } });
    blurPipelines.set(gpu, found);
  }
  return found;
}

function searchPipeline(gpu: GPUDevice, kind: 'extent' | 'histogram' | 'collect'): GPUComputePipeline {
  let found = searchPipelines.get(gpu);
  if (!found) {
    const module = gpu.createShaderModule({ code: SEARCH });
    const make = (entryPoint: string) => gpu.createComputePipeline({ layout: 'auto', compute: { module, entryPoint } });
    found = { extent: make('extent'), histogram: make('histogram'), collect: make('collect') };
    searchPipelines.set(gpu, found);
  }
  return found[kind];
}

/** A buffer's contents read back. */
async function readBack(gpu: GPUDevice, from: GPUBuffer, size: number): Promise<ArrayBuffer> {
  const read = gpu.createBuffer({ size, usage: BUFFER_USAGE.MAP_READ | BUFFER_USAGE.COPY_DST });
  const encoder = gpu.createCommandEncoder();
  encoder.copyBufferToBuffer(from, 0, read, 0, size);
  gpu.queue.submit([encoder.finish()]);
  await read.mapAsync(MAP_READ);
  try {
    return read.getMappedRange().slice(0);
  } finally {
    read.unmap();
    read.destroy();
  }
}

/** What a run pass's reports start at: nothing counted, and no largest or least yet. */
function emptyReports(): Uint32Array {
  const words = new Uint32Array(REPORT_WORDS);
  words[LEAST_WORD] = 0xffffffff;
  return words;
}

/** A float of a report from the u32 it was kept as in its order (the WGSL's `orderedOf`); undefined for what no pixel wrote. */
function reported(word: number): number | undefined {
  return word === 0 || word === 0xffffffff ? undefined : unordered(word);
}

/** A buffer of 32-bit words with these initial values. */
function wordsBuffer(gpu: GPUDevice, words: Uint32Array, usage: number): GPUBuffer {
  const buffer = gpu.createBuffer({ size: Math.max(16, words.byteLength), usage: usage | BUFFER_USAGE.COPY_DST });
  gpu.queue.writeBuffer(buffer, 0, words);
  return buffer;
}

/**
 * Where a drawing's images are that are on the GPU already: the image it is applied to (what the step before
 * kept), or, by the image's place in the drawing, each that an earlier step of a chain kept (undefined for a
 * picture, put there from the page).
 */
export type GpuFrom = ImagesOnGpu | readonly (ImagesOnGpu | undefined)[];

const isImagesOnGpu = (from: GpuFrom): from is ImagesOnGpu => 'buffer' in from;

/** What one drawing of a sketch is drawn into: its sizes and the buffers of the picture and the result. */
interface Drawing {
  readonly gpu: GPUDevice;
  readonly name: GpuKernelName;
  readonly width: number;
  readonly height: number;
  readonly factor: number;
  /** Of a draft (SketchRequest.full): every how many pixels of the whole image each way its images are; 1 otherwise. */
  readonly stride: number;
  /** The size of the picture. */
  readonly out: { readonly width: number; readonly height: number };
  /** Its numbers are read back: of a step kept for the next, only where its result is measured after. */
  readonly reported: boolean;
  readonly outChannels: number;
  readonly images: ImagesOnGpu;
  readonly mask: { readonly buffer: GPUBuffer; readonly channels: number } | undefined;
  readonly inverted: boolean;
  readonly data: GPUBuffer;
  readonly statistics: boolean;
  /** The result at full size is the point: it is written and kept on the GPU for a step after this one, and the picture is not read back. */
  readonly keep: boolean;
  /** The WGSL the kernel made for these settings (GpuKernel.wgslFor), if it makes its own. */
  readonly wgsl: string | undefined;
  /** A kernel with `before`: the image it made, and its size (undefined where it needs none for these settings). */
  readonly early: { readonly buffer: GPUBuffer; readonly before: GpuBefore | undefined } | undefined;
}

/**
 * Draws sketches on the GPU: what a live picture keeps from one drawing to the next (the data of the settings it
 * last drew, the buffers of the picture and of the result). One drawing at a time.
 */
export class GpuSketcher {
  private data: { readonly of: string; readonly on: GPUDevice; readonly buffer: GPUBuffer } | undefined;
  /** The image the step before kept and the step's other images in one buffer (`joined`), kept while its size stays the same. */
  private joint: { readonly on: GPUDevice; readonly size: number; readonly buffer: GPUBuffer } | undefined;
  /** The image a kernel with `before` makes, and the one it is blurred through, kept while their size stays the same. */
  private early: { readonly on: GPUDevice; readonly size: number; readonly image: GPUBuffer; readonly blurred: GPUBuffer } | undefined;
  private outputs:
    | {
        readonly on: GPUDevice;
        readonly shownSize: number;
        readonly resultSize: number;
        readonly shown: GPUBuffer;
        readonly result: GPUBuffer;
      }
    | undefined;

  /** Whether there is a GPU version of this kernel. */
  static has(kernel: string): kernel is GpuKernelName {
    return Object.hasOwn(GPU_KERNELS, kernel);
  }

  /**
   * Whether this drawing can be worked out on the GPU: its kernel has a GPU version, which supports its settings,
   * and the GPU has not refused that kernel's WGSL (for these settings, if it makes its own) before.
   */
  static can(request: SketchRequest<KernelName>): boolean {
    const name = request.kernel;
    if (!GpuSketcher.has(name) || request.images.length > MOST_IMAGES) return false;
    const own = kernelOf(name);
    if (own.supports && !own.supports(request.params, request.images)) return false;
    if (refusedShaders.size === 0) return true;
    return !refusedShaders.has(shaderKey(name, own.wgslFor?.(request.params, request.images)));
  }

  /** Gives up the buffers kept on the GPU for the next drawing: after the last one (Sketcher.release). */
  release(): void {
    this.data?.buffer.destroy();
    this.joint?.buffer.destroy();
    this.joint = undefined;
    this.early?.image.destroy();
    this.early?.blurred.destroy();
    this.outputs?.shown.destroy();
    this.outputs?.result.destroy();
    this.data = undefined;
    this.early = undefined;
    this.outputs = undefined;
  }

  /**
   * The result of a drawing into a picture of `target`'s size, as Sketcher.draw gives it. `from`: the image
   * the step is applied to is the result of a step before, on the GPU already (`keep`), and `request.images`
   * only say its size and channels.
   */
  async draw(
    request: SketchRequest<KernelName>,
    target: { readonly width: number; readonly height: number },
    from?: GpuFrom,
  ): Promise<Planned & { shown: Float32Array[]; marks: Float32Array[] }> {
    const made = await this.drawn(request, target, from, false);
    return { ...made.planned, shown: made.shown, marks: made.marks };
  }

  /**
   * A drawing whose result at full size is kept on the GPU for the step after this one, and nothing of it read
   * back: that result, as images for the next drawing's `from`. It is this sketcher's, until its next drawing.
   */
  async keep(
    request: SketchRequest<KernelName>,
    target: { readonly width: number; readonly height: number },
    from?: GpuFrom,
    measure = false,
  ): Promise<{ readonly kept: ImagesOnGpu; readonly statistics: readonly ChannelStatistics[] | undefined }> {
    const made = await this.drawn(request, target, from, true, measure);
    return { kept: made.kept, statistics: made.measured };
  }

  private async drawn(
    request: SketchRequest<KernelName>,
    target: { readonly width: number; readonly height: number },
    from: GpuFrom | undefined,
    keep: boolean,
    measure = false,
  ): Promise<{
    readonly planned: Planned;
    readonly shown: Float32Array[];
    readonly marks: Float32Array[];
    readonly kept: ImagesOnGpu;
    readonly measured: readonly ChannelStatistics[] | undefined;
  }> {
    const name = request.kernel;
    if (!GpuSketcher.has(name)) throw new Error(`the ${name} kernel has no GPU version`);
    const gpu = await gpuDevice();
    if (!gpu) throw new Error('there is no GPU to draw on');
    const own = kernelOf(name);
    const [first] = request.images;
    if (!first) throw new Error('a sketch needs an image');
    if (request.images.length > MOST_IMAGES) throw new Error(`a sketch on the GPU reads at most ${MOST_IMAGES} images`);
    const { width, height } = first.values;
    // (a draft: the factor is the whole image's, and its pixels every `stride`-th of it)
    const full = request.full;
    const stride = full ? Math.max(1, Math.round(full.width / width)) : 1;
    const factor = factorFor(full?.width ?? width, full?.height ?? height, target);
    const outChannels = request.channels ?? first.values.channels.length;
    // (what the steps before kept, and the step's other images, where it reads some: Blend's B …)
    const images = this.placed(gpu, from, request.images, width * height);
    const mask = request.mask ? { buffer: imagesOnGpu(gpu, [request.mask]).buffer, channels: request.mask.length } : undefined;
    const statistics = !keep && (request.statistics ?? false);
    const before = own.before?.(request.params, request.images);
    const drawing: Drawing = {
      gpu,
      name,
      width,
      height,
      factor,
      stride,
      out: { width: target.width, height: target.height },
      reported: !keep || measure,
      outChannels,
      images,
      mask,
      inverted: request.inverted ?? false,
      data: this.dataFor(gpu, name, request),
      statistics,
      keep,
      wgsl: own.wgslFor?.(request.params, request.images),
      early: own.before ? { buffer: this.earlyFor(gpu, before), before } : undefined,
    };
    const counts = own.countsFor?.(request.params, request.images) ?? own.counts ?? [];
    const out = drawing.out;
    const { shown, result } = this.outputsFor(
      gpu,
      (outChannels + MARKS) * out.width * out.height * 4,
      statistics || keep ? outChannels * width * height * 4 : 16,
    );
    // (the kernels of the CPU's engine say which measure first: the same arithmetic, so the same answer)
    const cpu = KERNELS[name] as Kernel<unknown>;
    const pictures: Pictures = {};
    if (before) await this.checked(drawing, () => Promise.resolve(this.prepare(drawing, before, shown, result)));
    const planned = await driveThere(sketchPlan(cpu, request.params, outChannels, statistics), (pass) =>
      this.pass(drawing, pass, shown, result, counts, pictures).then((done) => [done]),
    );
    const plane = width * height;
    const kept: ImagesOnGpu = { buffer: result, layout: [Array.from({ length: outChannels }, (_, c) => c * plane)] };
    // (the statistics of the result kept, for the step after this one: found on the GPU, where it is)
    const measured =
      keep && measure
        ? await driveThere(channelStatistics(outChannels), (pass) =>
            this.pass(drawing, pass, shown, result, counts, pictures).then((done) => [done]),
          )
        : undefined;
    return { planned, shown: pictures.shown ?? [], marks: pictures.marks ?? [], kept, measured };
  }

  /** A pass; a mistake the GPU found in it (which WebGPU only reports, doing nothing) is thrown. */
  private async pass(
    drawing: Drawing,
    pass: Pass,
    shown: GPUBuffer,
    result: GPUBuffer,
    counts: readonly string[],
    pictures: Pictures,
  ): Promise<BandDone> {
    if (pass.kind === 'reduce') throw new Error('the GPU does not reduce an image as it arrives');
    return this.checked(drawing, () =>
      pass.kind === 'run'
        ? this.run(drawing, pass.measuring, pass.measured, pass.least, shown, result, counts, pictures)
        : this.search(drawing, pass.kind, pass.targets, result),
    );
  }

  /** What `work` does on the GPU; a mistake the GPU found in it (which WebGPU only reports, doing nothing) is thrown. */
  private async checked<T>(drawing: Drawing, work: () => Promise<T>): Promise<T> {
    const { gpu } = drawing;
    gpu.pushErrorScope('validation');
    gpu.pushErrorScope('out-of-memory');
    let done: { readonly value: T } | undefined;
    let failed: unknown;
    try {
      done = { value: await work() };
    } catch (err: unknown) {
      failed = err;
    }
    const memory = await gpu.popErrorScope();
    const validation = await gpu.popErrorScope();
    const error = validation ?? memory;
    if (error) {
      refuse(shaderKey(drawing.name, drawing.wgsl));
      gpuRefusedKernel(drawing.name, error.message);
      throw new GpuRefused(`the GPU refused a pass of the ${drawing.name} sketch: ${error.message}`);
    }
    if (failed !== undefined || !done) throw failed instanceof Error ? failed : new Error('a pass of a sketch on the GPU failed');
    return done.value;
  }

  /** The engine's numbers for a pass of the kernel (the prelude's `Engine`), in a new uniform buffer. */
  private engineUniforms(drawing: Drawing, measuring: boolean, measured: number | undefined, least?: number): GPUBuffer {
    const { gpu, width, height, factor, outChannels, out } = drawing;
    // (the images start at 80 bytes: the 17 numbers before them, rounded up to the 16 an array of vec4 begins at)
    const engine = new ArrayBuffer(80 + MOST_IMAGES * 16);
    const words = new Uint32Array(engine);
    const before = drawing.early?.before;
    words.set([
      width,
      height,
      factor,
      out.width,
      out.height,
      outChannels,
      drawing.mask ? 1 : 0,
      drawing.inverted ? 1 : 0,
      drawing.mask?.channels ?? 1,
      measuring ? 1 : 0,
      (drawing.statistics || drawing.keep) && !measuring ? 1 : 0,
      drawing.images.layout.length,
      0,
      before?.width ?? 0,
      before?.height ?? 0,
      before?.planes ?? 0,
    ]);
    new Float32Array(engine, 48, 1)[0] = measured ?? 0;
    new Float32Array(engine, 64, 1)[0] = least ?? 0;
    words[17] = drawing.stride;
    drawing.images.layout.forEach((layout, image) =>
      words.set(
        [layout[0] ?? 0, layout[1] ?? 0, layout[2] ?? 0, layout.length | ((drawing.images.bufferOf?.[image] ?? 0) << 8)],
        20 + image * 4,
      ),
    );
    const uniforms = gpu.createBuffer({ size: engine.byteLength, usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST });
    gpu.queue.writeBuffer(uniforms, 0, engine);
    return uniforms;
  }

  /** The prepare pass of a kernel with `before`, and its blur: its image, made on the GPU and kept there for the run pass. */
  private prepare(drawing: Drawing, before: GpuBefore, shown: GPUBuffer, result: GPUBuffer): void {
    const { gpu } = drawing;
    const early = this.early;
    const pipeline = kernelPipeline(gpu, drawing.name, drawing.wgsl).prepare;
    if (!pipeline || !early) throw new Error(`the ${drawing.name} kernel has no prepare pass`);
    const uniforms = this.engineUniforms(drawing, false, undefined);
    // (what it does not write to, bound all the same: the layout is the run pass's)
    const reports = wordsBuffer(gpu, emptyReports(), BUFFER_USAGE.STORAGE);
    const encoder = gpu.createCommandEncoder();
    const groups = (size: { readonly width: number; readonly height: number }) =>
      [Math.ceil(size.width / 8), Math.ceil(size.height / 8)] as const;
    const compute = encoder.beginComputePass();
    compute.setPipeline(pipeline);
    compute.setBindGroup(
      0,
      gpu.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: this.kernelBindings(drawing, uniforms, shown, result, reports),
      }),
    );
    compute.dispatchWorkgroups(...groups(before));
    compute.end();
    const made: GPUBuffer[] = [uniforms, reports];
    if (before.blur) {
      const blur = blurPipeline(gpu);
      const weights = gpu.createBuffer({ size: Math.max(16, before.blur.byteLength), usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST });
      gpu.queue.writeBuffer(weights, 0, before.blur);
      made.push(weights);
      // along the rows into the second buffer, and along the columns back
      for (const [across, from, into] of [
        [1, early.image, early.blurred],
        [0, early.blurred, early.image],
      ] as const) {
        const settings = wordsBuffer(
          gpu,
          Uint32Array.from([before.width, before.height, before.planes, (before.blur.length - 1) / 2, across, 0, 0, 0]),
          BUFFER_USAGE.UNIFORM,
        );
        made.push(settings);
        const pass = encoder.beginComputePass();
        pass.setPipeline(blur);
        pass.setBindGroup(
          0,
          gpu.createBindGroup({
            layout: blur.getBindGroupLayout(0),
            entries: [settings, weights, from, into].map((buffer: GPUBuffer, binding) => ({ binding, resource: { buffer } })),
          }),
        );
        pass.dispatchWorkgroups(...groups(before));
        pass.end();
      }
    }
    gpu.queue.submit([encoder.finish()]);
    // (the work submitted keeps what it uses)
    for (const buffer of made) buffer.destroy();
  }

  /** The bindings of a kernel's shader: the prelude's, and for a kernel with `before` its image. */
  private kernelBindings(
    drawing: Drawing,
    uniforms: GPUBuffer,
    shown: GPUBuffer,
    result: GPUBuffer,
    reports: GPUBuffer,
  ): GPUBindGroupEntry[] {
    const buffers = [uniforms, drawing.images.buffer, drawing.mask?.buffer ?? drawing.images.buffer, drawing.data, shown, result, reports];
    if (drawing.early) buffers.push(drawing.early.buffer);
    const more = drawing.images.more ?? [];
    return [
      ...buffers.map((buffer: GPUBuffer, binding) => ({ binding, resource: { buffer } })),
      ...SOURCE_BINDINGS.map((binding, index) => ({ binding, resource: { buffer: more[index] ?? drawing.images.buffer } })),
    ];
  }

  private async run(
    drawing: Drawing,
    measuring: boolean,
    measured: number | undefined,
    least: number | undefined,
    shown: GPUBuffer,
    result: GPUBuffer,
    counts: readonly string[],
    pictures: Pictures,
  ): Promise<BandDone> {
    const { gpu, outChannels, out } = drawing;
    const uniforms = this.engineUniforms(drawing, measuring, measured, least);
    const reports = wordsBuffer(gpu, emptyReports(), BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_SRC);

    const pipeline = kernelPipeline(gpu, drawing.name, drawing.wgsl).run;
    const group = gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: this.kernelBindings(drawing, uniforms, shown, result, reports),
    });
    const encoder = gpu.createCommandEncoder();
    const compute = encoder.beginComputePass();
    compute.setPipeline(pipeline);
    compute.setBindGroup(0, group);
    compute.dispatchWorkgroups(Math.ceil(out.width / 8), Math.ceil(out.height / 8));
    compute.end();
    gpu.queue.submit([encoder.finish()]);
    // (a step of a chain kept for the next, whose numbers nobody reads: queued, and not waited for, so that the GPU
    // goes from one step to the next without a round trip between; what it writes is there for the next pass)
    if (drawing.keep && !measuring && !drawing.reported) {
      uniforms.destroy();
      reports.destroy();
      return { report: {} };
    }

    const plane = out.width * out.height;
    const [found, picture] = await Promise.all([
      readBack(gpu, reports, REPORT_WORDS * 4),
      measuring || drawing.keep ? undefined : readBack(gpu, shown, (outChannels + MARKS) * plane * 4),
    ]);
    uniforms.destroy();
    reports.destroy();
    const numbers = new Uint32Array(found);
    const report: Record<string, number> = {};
    counts.forEach((name, index) => (report[name] = numbers[index] ?? 0));
    const own = kernelOf(drawing.name);
    if (own.largest) report['largest'] = reported(numbers[COUNTS] ?? 0) ?? 0;
    if (own.least) {
      const found = reported(numbers[LEAST_WORD] ?? 0xffffffff);
      if (found !== undefined) report['least'] = found;
    }
    if (!measuring) {
      for (let c = 0; c < Math.min(3, outChannels); c++) {
        const names = tallyNames(c);
        report[names.zero] = numbers[TALLIES_WORD + c] ?? 0;
        report[names.blown] = numbers[TALLIES_WORD + 3 + c] ?? 0;
      }
    }
    if (picture) {
      const all = new Float32Array(picture);
      pictures.shown = Array.from({ length: outChannels }, (_, c) => all.slice(c * plane, (c + 1) * plane));
      pictures.marks = Array.from({ length: MARKS }, (_, m) => all.slice((outChannels + m) * plane, (outChannels + m + 1) * plane));
    }
    return { report };
  }

  private async search(
    drawing: Drawing,
    kind: 'extent' | 'histogram' | 'collect',
    targets: readonly Target[],
    result: GPUBuffer,
  ): Promise<BandDone> {
    const { gpu, width, height } = drawing;
    const plane = width * height;
    const pipeline = searchPipeline(gpu, kind);
    const done = await Promise.all(
      targets.map(async (target) => {
        const settings = new ArrayBuffer(32);
        const scale = target.hi > target.lo ? BINS / (target.hi - target.lo) : 0;
        new Uint32Array(settings, 0, 4).set([plane, target.channel * plane, target.centre === undefined ? 0 : 1, COLLECT_CAPACITY]);
        new Float32Array(settings, 16, 4).set([target.centre ?? 0, target.lo, target.hi, scale]);
        const uniforms = gpu.createBuffer({ size: 32, usage: BUFFER_USAGE.UNIFORM | BUFFER_USAGE.COPY_DST });
        gpu.queue.writeBuffer(uniforms, 0, settings);
        const initial =
          kind === 'extent'
            ? Uint32Array.from({ length: 3 + SEARCH_GROUPS }, (_, i) => (i === 0 ? 0xffffffff : 0))
            : new Uint32Array(kind === 'histogram' ? BINS + 1 : 1);
        const found = wordsBuffer(gpu, initial, BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_SRC);
        const kept = gpu.createBuffer({
          size: kind === 'collect' ? COLLECT_CAPACITY * 4 : 16,
          usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_SRC,
        });
        const group = gpu.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          // (an automatic layout has only the bindings its entry point uses: `kept` is collect's alone)
          entries: (kind === 'collect' ? [uniforms, result, found, kept] : [uniforms, result, found]).map((buffer: GPUBuffer, binding) => ({
            binding,
            resource: { buffer },
          })),
        });
        const encoder = gpu.createCommandEncoder();
        const compute = encoder.beginComputePass();
        compute.setPipeline(pipeline);
        compute.setBindGroup(0, group);
        compute.dispatchWorkgroups(SEARCH_GROUPS);
        compute.end();
        gpu.queue.submit([encoder.finish()]);
        const words = new Uint32Array(await readBack(gpu, found, initial.byteLength));
        let values: Float64Array | undefined;
        if (kind === 'collect') {
          const count = Math.min(words[0] ?? 0, COLLECT_CAPACITY);
          values = count === 0 ? new Float64Array(0) : Float64Array.from(new Float32Array(await readBack(gpu, kept, count * 4)));
        }
        uniforms.destroy();
        found.destroy();
        kept.destroy();
        return { words, values };
      }),
    );
    if (kind === 'extent')
      return {
        report: {},
        extents: done.map(({ words }): readonly [number, number, number] => {
          const count = words[2] ?? 0;
          return count === 0 ? [Infinity, -Infinity, 0] : [unordered(words[0] ?? 0), unordered(words[1] ?? 0), count];
        }),
        // (each group's sum, a float, added up here in double precision)
        sums: done.map(({ words }) => new Float32Array(words.buffer, 12, SEARCH_GROUPS).reduce((sum, part) => sum + part, 0)),
      };
    if (kind === 'histogram') return { report: {}, counts: done.map(({ words }) => words) };
    return { report: {}, values: done.map(({ values }) => values ?? new Float64Array(0)) };
  }

  /** The kernel's numbers for these settings on the GPU, made again only when they change. */
  private dataFor(gpu: GPUDevice, name: GpuKernelName, request: SketchRequest<KernelName>): GPUBuffer {
    const own = GPU_KERNELS[name];
    const of = `${settingsKey(name, request.params)}:${own.dependsOnImages ? request.images.map((p) => JSON.stringify(p.statistics.channels)).join() : ''}`;
    if (this.data?.of === of && this.data.on === gpu) return this.data.buffer;
    // (every kernel gpu-kernels.ts names takes the params it was registered with: the request pairs them)
    const made = (own.data as (params: unknown, images: SketchRequest<GpuKernelName>['images']) => Float32Array)(
      request.params,
      request.images,
    );
    const bytes = Math.max(16, made.byteLength);
    let buffer = this.data?.on === gpu && this.data.buffer.size === bytes ? this.data.buffer : undefined;
    if (!buffer) {
      this.data?.buffer.destroy();
      buffer = gpu.createBuffer({ size: bytes, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST });
    }
    gpu.queue.writeBuffer(buffer, 0, made);
    this.data = { of, on: gpu, buffer };
    return buffer;
  }

  /**
   * The buffer of the image a kernel with `before` makes (and the one it is blurred through), kept while its
   * size stays the same; a small one where it needs none for these settings, which the run pass binds all the same.
   */
  private earlyFor(gpu: GPUDevice, before: GpuBefore | undefined): GPUBuffer {
    const size = Math.max(16, before ? before.planes * before.width * before.height * 4 : 16);
    const kept = this.early;
    if (kept?.on === gpu && kept.size === size) return kept.image;
    kept?.image.destroy();
    kept?.blurred.destroy();
    const make = () => gpu.createBuffer({ size, usage: BUFFER_USAGE.STORAGE });
    this.early = { on: gpu, size, image: make(), blurred: make() };
    return this.early.image;
  }

  /**
   * A drawing's images in one buffer: each that an earlier step kept on the GPU (`from`, by the image's place;
   * one image alone: that image's own buffer, `from` itself) copied in there, and the rest from where they are
   * kept (gpu.ts `imagesOnGpu`).
   */
  private placed(gpu: GPUDevice, from: GpuFrom | undefined, images: readonly ValuedPicture[], plane: number): ImagesOnGpu {
    const parts: readonly (ImagesOnGpu | undefined)[] = from === undefined ? [] : isImagesOnGpu(from) ? [from] : from;
    if (!parts.some((part) => part !== undefined))
      return imagesOnGpu(
        gpu,
        images.map((picture) => picture.values.channels),
      );
    const [only] = parts;
    if (images.length === 1 && only) return only;
    const pictures = images.flatMap((picture, index) => (parts[index] ? [] : [picture.values.channels]));
    const uploaded = pictures.length > 0 ? imagesOnGpu(gpu, pictures) : undefined;
    // each image read where it is, from up to four buffers: the steps' that kept them, and the pictures' one
    const buffers: GPUBuffer[] = [];
    const bufferOf: number[] = [];
    const where: number[][] = [];
    let picture = 0;
    images.forEach((_, index) => {
      const part = parts[index];
      const buffer = part ? part.buffer : uploaded?.buffer;
      const starts = part ? (part.layout[0] ?? []) : (uploaded?.layout[picture++] ?? []);
      if (!buffer) return;
      let at = buffers.indexOf(buffer);
      if (at < 0) at = buffers.push(buffer) - 1;
      bufferOf.push(at);
      where.push([...starts]);
    });
    const [first] = buffers;
    if (first && buffers.length <= 1 + SOURCE_BINDINGS.length && where.length === images.length)
      return { buffer: first, layout: where, more: buffers.slice(1), bufferOf };
    // (more than four: copied into one, as before)
    picture = 0;
    const counts = images.map((picture, index) => parts[index]?.layout[0]?.length ?? picture.values.channels.length);
    const size = Math.max(16, counts.reduce((sum, count) => sum + count, 0) * plane * 4);
    let joint = this.joint;
    if (joint?.on !== gpu || joint.size !== size) {
      joint?.buffer.destroy();
      joint = { on: gpu, size, buffer: gpu.createBuffer({ size, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST }) };
      this.joint = joint;
    }
    const encoder = gpu.createCommandEncoder();
    const layout: number[][] = [];
    let at = 0;
    images.forEach((_, index) => {
      const part = parts[index];
      const starts = part ? (part.layout[0] ?? []) : (uploaded?.layout[picture++] ?? []);
      const buffer = part ? part.buffer : uploaded?.buffer;
      const own: number[] = [];
      for (const start of starts.slice(0, counts[index])) {
        if (buffer) encoder.copyBufferToBuffer(buffer, start * 4, joint.buffer, at * 4, plane * 4);
        own.push(at);
        at += plane;
      }
      layout.push(own);
    });
    gpu.queue.submit([encoder.finish()]);
    return { buffer: joint.buffer, layout };
  }

  /** The picture's and the result's buffers, kept while their sizes stay the same. */
  private outputsFor(gpu: GPUDevice, shownSize: number, resultSize: number): { readonly shown: GPUBuffer; readonly result: GPUBuffer } {
    const kept = this.outputs;
    if (kept?.on === gpu && kept.shownSize === shownSize && kept.resultSize === resultSize) return kept;
    kept?.shown.destroy();
    kept?.result.destroy();
    this.outputs = {
      on: gpu,
      shownSize,
      resultSize,
      shown: gpu.createBuffer({ size: shownSize, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_SRC }),
      // (copied from where the step after this one reads other images too: `joined`)
      result: gpu.createBuffer({ size: resultSize, usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_SRC }),
    };
    return this.outputs;
  }
}

/** The factor an image of this size is averaged down by to a picture of `target`'s size (sketcher.ts's rule). */
function factorFor(width: number, height: number, target: { readonly width: number; readonly height: number }): number {
  for (let factor = 1; factor <= Math.max(width, height); factor++) {
    const size = reducedSize(width, height, factor);
    if (size.width === target.width && size.height === target.height) return factor;
  }
  throw new Error('the canvas is not the size of the picture');
}

/** The numbers a kernel reports, merged: what a drawing's report is. */
export type GpuReport = Report;
