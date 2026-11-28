// What a step gives the sketch engine (sketcher.ts): its arithmetic, as a kernel that works out a band of rows
// of the images arriving into a band of the result. Everything else (loading the images at full size, the
// workers, the mask, reducing the result to its picture, the statistics of the result) is the engine's.
//
// A kernel is plain code with no state of its own: it is run on the page's thread and in the workers alike
// (kernels.ts names every one, which is how a worker finds it), on any band of rows, as often as the picture
// is drawn. What it is given besides the band is plain data (`params`: what a structured clone carries).
import type { ChannelStatistics } from '@fasterism/shared/picture/values';

/** A band of the images a sketch works on: the rows `top` up to `top + rows` of each, every channel. */
export interface Band {
  /** The images, the one the step is applied to first, then any others it reads (an L image, Pixel math's I2 … I10). */
  readonly images: readonly (readonly Float32Array[])[];
  /** The statistics of each image, at its full size. */
  readonly statistics: readonly (readonly ChannelStatistics[])[];
  readonly width: number;
  readonly rows: number;
  readonly top: number;
  /** How many rows the whole image has. */
  readonly height: number;
}

/** What a kernel has besides the band. */
export interface KernelContext {
  /** This is the first of two passes, which only finds `largest`: see Kernel.measures. */
  readonly measuring: boolean;
  /** The `largest` the first pass found over the whole image. */
  readonly measured: number | undefined;
  /** The `least` it found, for a kernel that reports one (Pixel math's rescale, from its least to its greatest). */
  readonly least?: number | undefined;
  /** Something worked out from the settings alone (a lookup table): made once while they stay the same. */
  prepared<T>(make: () => T): T;
  /** Something worked out from the band of the images alone (their lightness): made once while they stay the same. */
  kept<T>(name: string, make: () => T): T;
}

/**
 * Numbers a kernel says of the band it worked out (how many pixels went over white). The numbers of the bands
 * are added up, all but `largest`, of which the largest is kept, and `least`, of which the least.
 */
export type Report = Readonly<Record<string, number>>;

export interface Kernel<P> {
  /**
   * It needs the whole image at once (a blur reaches across rows): it is worked out as one band, by one worker.
   * Its result is still reduced and measured in bands.
   */
  readonly whole?: boolean;
  /**
   * It needs a number of the whole image first, as "Rescale globally" needs the largest channel of any pixel of
   * the result: a first pass over every band, with `measuring`, reports `largest` (and `least`, where it needs
   * that too), and the second is given them.
   */
  measures?(params: P): boolean;
  /** Works out the band into `out` (one channel of the band for each channel of the result) and says what it found. */
  run(params: P, band: Band, out: readonly Float32Array[], context: KernelContext): Report;
}

/** A kernel, its settings typed: `kernel<GhsSettings>({ run(params, band, out) { … } })`. */
export function kernel<P>(own: Kernel<P>): Kernel<P> {
  return own;
}

/** The reports of two bands as one. */
export function combined(a: Report, b: Report): Report {
  const out: Record<string, number> = { ...a };
  for (const [name, value] of Object.entries(b))
    out[name] =
      name === 'largest'
        ? Math.max(out[name] ?? -Infinity, value)
        : name === 'least'
          ? Math.min(out[name] ?? Infinity, value)
          : (out[name] ?? 0) + value;
  return out;
}

/** Copies channels worked out by a function that makes its own into the band of the result. */
export function copyInto(from: readonly Float32Array[], out: readonly Float32Array[]): void {
  out.forEach((channel, c) => channel.set(from[c] ?? from[0] ?? new Float32Array(channel.length)));
}

/**
 * A kernel's settings as text, for what is kept for them (band.ts, gpu-sketcher.ts): a typed array in them by its
 * kind and length only, as a drawing that carries one (Flatten large scales' blocks: hundreds of thousands of
 * numbers) says what it was made of in a short key of its own. Written out in full, it would take longer than the
 * drawing.
 */
export function settingsKey(kernel: string, params: unknown): string {
  return `${kernel}:${JSON.stringify(params, (_key, value: unknown) =>
    ArrayBuffer.isView(value) ? `${value.constructor.name}(${value.byteLength})` : value,
  )}`;
}
