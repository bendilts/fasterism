// The GPU the live pictures are worked out on, where the browser has WebGPU: one device for the page, asked for
// the first time a picture wants it, and the images on it. A step's kernel that has a GPU version
// (gpu-kernels.ts) is worked out there for every pixel of the image at its full size, and only the picture,
// averaged down, is read back (gpu-sketcher.ts): milliseconds where the workers (sketcher.ts) take hundreds.
//
// An image is tens to hundreds of MB, so it is put on the GPU once and kept, by the channels it arrived as, for a
// few images at a time. If the device is lost (the GPU reset, the driver updated), what was on it goes with it
// and the next drawing asks for a new one; if WebGPU is missing or refuses, the pictures are worked out by the
// workers as before (`gpuUsable`). Whatever keeps the pictures off the GPU is kept for the user to read (`gpuTrouble`),
// who can ask for the GPU again (`gpuRetry`).
import { signal } from '@angular/core';

/**
 * The usage flags of a buffer and the mode of reading one back, as WebGPU numbers them (the browser has them as
 * GPUBufferUsage and GPUMapMode, which TypeScript's own declarations leave out).
 */
export const BUFFER_USAGE = { MAP_READ: 0x1, COPY_SRC: 0x4, COPY_DST: 0x8, UNIFORM: 0x40, STORAGE: 0x80 } as const;
export const MAP_READ = 0x1;

/** How many sets of images are kept on the GPU: the last few pictures were drawn from. */
const KEPT_IMAGES = 4;

let device: Promise<GPUDevice | undefined> | undefined;
/** The device there is, once it has been given and until it is lost. */
let current: GPUDevice | undefined;
/** WebGPU was missing, refused a device, or failed a drawing: the workers draw from now on. */
let refused = false;
/** What the browser said of the last device it took away, until another is given. */
let lost: string | undefined;
/** The device the kept images are on, and the sets of images on it, by the channels they arrived as. */
let keptOn: GPUDevice | undefined;
const kept = new Map<string, ImagesOnGpu>();

/**
 * Why live pictures are not worked out on the GPU, for the user to read under them (live-picture.ts): the
 * workers are slower, and nothing else would say that it is them.
 */
export interface GpuTrouble {
  /** What is not on the GPU. */
  readonly what: string;
  /** Why, as far as is known: what the browser said. */
  readonly why: string;
  /** Whether asking again may help: not where the browser has no WebGPU at all. */
  readonly retry: boolean;
}

const ALL = 'Live pictures are worked out on the CPU, which is slower: the GPU is not being used.';

const trouble = signal<GpuTrouble | undefined>(undefined);
/** What keeps live pictures off the GPU, if anything does. */
export const gpuTrouble = trouble.asReadonly();
const tries = signal(0);
/** How often the GPU was asked for again (`gpuRetry`): a picture on screen is drawn again each time, which tries it. */
export const gpuTries = tries.asReadonly();
const retrying = signal(false);
/** The GPU is being asked for again. */
export const gpuRetrying = retrying.asReadonly();

const working = signal(false);
/** A drawing has been worked out on the GPU, and nothing has failed on it since: said beneath a picture as well. */
export const gpuWorking = working.asReadonly();

/** A drawing was worked out on the GPU. */
export function gpuDrew(): void {
  working.set(true);
}

/** What is forgotten when the GPU is asked for again (gpu-sketcher.ts: the WGSL it refused). */
const forgetting: (() => void)[] = [];
export function onGpuRetry(forget: () => void): void {
  forgetting.push(forget);
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message || err.name : String(err);
}

/** Whether a drawing may be tried on the GPU: the browser has WebGPU, and it has not refused or failed. */
export function gpuUsable(): boolean {
  if (refused) return false;
  if (typeof navigator !== 'undefined' && 'gpu' in navigator && navigator.gpu !== undefined) return true;
  refused = true;
  trouble.set({
    what: ALL,
    why:
      typeof isSecureContext !== 'undefined' && !isSecureContext
        ? 'The browser offers WebGPU only to a page from https or from localhost, and this one is from neither.'
        : 'This browser has no WebGPU (navigator.gpu is missing): it may be too old, or have WebGPU turned off.',
    retry: false,
  });
  return false;
}

/** The GPU stopped being usable (a drawing failed on it, with `err`): the workers draw from now on. */
export function gpuFailed(err?: unknown): void {
  refused = true;
  working.set(false);
  const said = err === undefined ? 'A drawing failed on the GPU.' : `A drawing failed on the GPU: ${messageOf(err)}`;
  trouble.set({ what: ALL, why: lost === undefined ? said : `${lost} ${said}`, retry: true });
}

/**
 * The GPU refused one kind of live picture (gpu-sketcher.ts GpuRefused): the workers draw that kind, and the
 * rest stays on the GPU. Said unless all of them are off it already.
 */
export function gpuRefusedKernel(kernel: string, message: string): void {
  if (refused) return;
  trouble.set({
    what: `The live picture of one kind of step (${kernel}) is worked out on the CPU, which is slower: the GPU refused it.`,
    why: message,
    retry: true,
  });
}

/**
 * The GPU is asked for again, as if it had never refused or failed: a new device, and nothing of what was
 * refused remembered. If there is still none, `gpuTrouble` says why at once; otherwise the pictures on screen
 * are drawn again (`gpuTries`), and one that fails says so.
 */
export async function gpuRetry(): Promise<void> {
  if (retrying()) return;
  retrying.set(true);
  try {
    const old = current;
    current = undefined;
    device = undefined;
    refused = false;
    lost = undefined;
    working.set(false);
    // (its own loss is not news: `current` is no longer it)
    old?.destroy();
    for (const forget of forgetting) forget();
    trouble.set(undefined);
    if (gpuUsable()) await gpuDevice();
  } finally {
    retrying.set(false);
    tries.update((count) => count + 1);
  }
}

/** The page's device, asked for once (undefined where WebGPU gives none). */
export function gpuDevice(): Promise<GPUDevice | undefined> {
  device ??= ask();
  return device;
}

async function ask(): Promise<GPUDevice | undefined> {
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      refused = true;
      trouble.set({
        what: ALL,
        why: 'The browser has WebGPU but gave no GPU to use (no adapter): its hardware acceleration may be turned off, or it may not trust this GPU or its driver. In Chrome, chrome://gpu says which.',
        retry: true,
      });
      return undefined;
    }
    // an image's channel is easily more than the default 128 MB a buffer may be bound as, and the histogram of a
    // search for a median (gpu-sketcher.ts) a little more than the default 16 KB of a workgroup: as much as the GPU
    // allows of both
    const found = await adapter.requestDevice({
      requiredLimits: {
        maxBufferSize: adapter.limits.maxBufferSize,
        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        maxComputeWorkgroupStorageSize: adapter.limits.maxComputeWorkgroupStorageSize,
        // (a drawing's images from up to four buffers, beside the mask, the data and what it writes: gpu-sketcher.ts)
        maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage,
      },
    });
    current = found;
    lost = undefined;
    void found.lost.then((info) => {
      // a lost device is never usable again: the next drawing asks for another (and puts the images on it again)
      if (keptOn === found) {
        kept.clear();
        keptOn = undefined;
      }
      // (one given up for another in `gpuRetry` is not the page's any more)
      if (current !== found) return;
      current = undefined;
      device = undefined;
      // (until a drawing on the next device shows that it is working again)
      working.set(false);
      lost = `The browser took the GPU device away (${[info.reason, info.message].filter(Boolean).join(': ') || 'no reason given'}).`;
    });
    return found;
  } catch (err: unknown) {
    refused = true;
    trouble.set({ what: ALL, why: `The browser has WebGPU but gave no device: ${messageOf(err)}`, retry: true });
    return undefined;
  }
}

/** Images on the GPU: every channel of each, one after the other in one buffer, and where each channel starts. */
export interface ImagesOnGpu {
  readonly buffer: GPUBuffer;
  /** For each image, where each of its channels starts in the buffer (in samples). */
  readonly layout: readonly (readonly number[])[];
  /** Further buffers images are in (at most three), and for each image which: 0 `buffer`, 1 the first of these … */
  readonly more?: readonly GPUBuffer[];
  readonly bufferOf?: readonly number[];
}

/**
 * The images of a drawing on the GPU, all their channels in one buffer: put there the first time, and kept for
 * the next drawings of the same images (known by the channels they arrived as, which a new image never shares).
 */
export function imagesOnGpu(gpu: GPUDevice, images: readonly (readonly Float32Array[])[]): ImagesOnGpu {
  if (keptOn !== gpu) {
    for (const set of kept.values()) set.buffer.destroy();
    kept.clear();
    keptOn = gpu;
  }
  const channels = images.flat();
  const key = keyOf(channels);
  const found = kept.get(key);
  if (found) {
    // the most recently used last
    kept.delete(key);
    kept.set(key, found);
    return found;
  }
  let at = 0;
  const layout = images.map((image) =>
    image.map((channel) => {
      const start = at;
      at += channel.length;
      return start;
    }),
  );
  // (copied from too: a step's other images joined to what the step before kept on the GPU, gpu-sketcher.ts `joined`)
  const buffer = gpu.createBuffer({
    size: Math.max(16, at * 4),
    usage: BUFFER_USAGE.STORAGE | BUFFER_USAGE.COPY_DST | BUFFER_USAGE.COPY_SRC,
  });
  channels.forEach((channel, index) => gpu.queue.writeBuffer(buffer, (layout.flat()[index] ?? 0) * 4, channel));
  const made = { buffer, layout };
  kept.set(key, made);
  for (const [oldest, set] of kept) {
    if (kept.size <= KEPT_IMAGES) break;
    set.buffer.destroy();
    kept.delete(oldest);
  }
  return made;
}

/** A number for each channel ever put on the GPU, which a set of images is known by. */
const channelIds = new WeakMap<Float32Array, number>();
let channelCount = 0;

function keyOf(channels: readonly Float32Array[]): string {
  return channels
    .map((channel) => {
      let id = channelIds.get(channel);
      if (id === undefined) channelIds.set(channel, (id = ++channelCount));
      return id;
    })
    .join(',');
}
