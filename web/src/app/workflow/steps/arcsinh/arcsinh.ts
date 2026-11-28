// What Siril's `asinh` does to an image, on its real values: the arithmetic of the Arcsinh stretch step's live
// picture, and of the image the step gives where it is worked out live in place of generating it
// (../sketch/stages.ts). Written from the command's description in Siril's documentation and held against
// what Siril 1.4.4 gave for the same pixels (arcsinh.spec.ts), which it matches to the last digit of a 32-bit
// float.
//
// With the stretch s and the black point o, for every pixel:
//
//   x = max(0, (v − o) / (1 − o))             each channel, the black point taken away and white kept at white
//   m = x                                     of a greyscale image;
//       0.3333·(r + g + b)                    of a colour image, the three channels weighing alike (Siril's
//                                             own constant, which is not quite a third);
//       0.2126·r + 0.7152·g + 0.0722·b        of a colour image with "Weigh the channels as the eye does"
//   k = asinh(s·m) / (m·asinh(s))             1 where s is 0, and 0 where m is 0 (the pixel is black anyway)
//   result = x·k, cut off at white
//
// One factor for the three channels of a pixel keeps its colour; a channel the factor takes above white is cut
// off there, which does not (Siril has other ways of dealing with it in name, but in 1.4.4 they all cut off).
import type { PictureHistogram } from '@fasterism/shared/picture/values';
import type { SliderScale } from '../scaled-slider';

/** The settings of an Arcsinh stretch step that decide its result. */
export interface ArcsinhSettings {
  /** s: how hard the faint parts are stretched, 1 to 1000. */
  readonly stretch: number;
  /** o: what is taken away from every pixel first, in the image's 0–1 range. */
  readonly blackPoint: number;
  /** The channels of a colour image weigh as the eye sees them, not alike. */
  readonly human: boolean;
}

export const STRETCH_RANGE = { min: 1, max: 1000 } as const;
export const BLACK_POINT_RANGE = { min: 0, max: 0.2 } as const;

const within = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
/** A number a setting holds, if it is one its range takes; otherwise the setting's default, as the step itself is run (sirilscript.ts). */
const held = (value: unknown, range: { readonly min: number; readonly max: number }, fallback: number): number =>
  typeof value === 'number' && value >= range.min && value <= range.max ? value : fallback;

/** The settings from a step's `params`: what is missing, of another kind or outside its range is the tool's default. */
export function arcsinhSettingsOf(params: Readonly<Record<string, unknown>>): ArcsinhSettings {
  return {
    stretch: held(params['stretch'], STRETCH_RANGE, 1),
    blackPoint: held(params['blackPoint'], BLACK_POINT_RANGE, 0),
    human: params['human'] === true,
  };
}

/** What each channel of a colour image weighs in the level the stretch is read at. */
export const EVEN_WEIGHTS = [0.3333, 0.3333, 0.3333] as const;
export const EYE_WEIGHTS = [0.2126, 0.7152, 0.0722] as const;

/** The channels' weights for these settings. */
export function weightsOf(settings: ArcsinhSettings): readonly [number, number, number] {
  return settings.human ? EYE_WEIGHTS : EVEN_WEIGHTS;
}

/**
 * A channel counts as cut off at white from here: the uneven thirds take a pixel that is white already a
 * hair above white (by less than a ten-thousandth), which cuts nothing off that could be seen.
 */
export const OVER_WHITE = 1.0002;

/** What the step makes of an image. */
export interface ArcsinhResult {
  /** The stretched channels, within 0 and 1. */
  readonly channels: Float32Array[];
  /** How many pixels have a channel the stretch took above white, which is cut off there. */
  readonly clippedWhite: number;
}

/** A channel to write into: the one given if it is of the right length, otherwise a new one. */
function channelFor(into: readonly Float32Array[] | undefined, channel: number, pixels: number): Float32Array {
  const given = into?.[channel];
  return given?.length === pixels ? given : new Float32Array(pixels);
}

/**
 * The stretch applied to the channels of an image (one, or red, green and blue), into `into` where that is
 * given and of the right size.
 */
export function arcsinhStretch(
  channels: readonly Float32Array[],
  settings: ArcsinhSettings,
  into?: readonly Float32Array[],
): ArcsinhResult {
  const pixels = channels[0]?.length ?? 0;
  const out = channels.map((_, c) => channelFor(into, c, pixels));
  const { stretch, blackPoint } = settings;
  const span = 1 - blackPoint;
  const norm = Math.asinh(stretch);
  const factor = (level: number): number => (!(level > 0) ? 0 : !(norm > 0) ? 1 : Math.asinh(stretch * level) / (level * norm));
  const [r, g, b] = channels;
  const [or, og, ob] = out;
  let clippedWhite = 0;
  if (!r || !or) return { channels: out, clippedWhite };
  if (!g || !b || !og || !ob) {
    for (let i = 0; i < pixels; i++) {
      const x = Math.max(0, ((r[i] ?? 0) - blackPoint) / span);
      const value = x * factor(x);
      if (value > OVER_WHITE) clippedWhite++;
      or[i] = value > 1 ? 1 : value;
    }
    return { channels: out, clippedWhite };
  }
  const [wr, wg, wb] = weightsOf(settings);
  for (let i = 0; i < pixels; i++) {
    const xr = Math.max(0, ((r[i] ?? 0) - blackPoint) / span);
    const xg = Math.max(0, ((g[i] ?? 0) - blackPoint) / span);
    const xb = Math.max(0, ((b[i] ?? 0) - blackPoint) / span);
    const k = factor(wr * xr + wg * xg + wb * xb);
    const vr = xr * k;
    const vg = xg * k;
    const vb = xb * k;
    if (vr > OVER_WHITE || vg > OVER_WHITE || vb > OVER_WHITE) clippedWhite++;
    or[i] = vr > 1 ? 1 : vr;
    og[i] = vg > 1 ? 1 : vg;
    ob[i] = vb > 1 ? 1 : vb;
  }
  return { channels: out, clippedWhite };
}

// ---- What the black point cuts off ----

/** How many of an image's pixels have a channel at or below a level, and how many pixels it has: counted in its histogram. */
export interface ClippedBlack {
  /** Of each channel, the samples at or below the black point. */
  readonly samples: readonly number[];
  /** The samples of one channel: the pixels of the image. */
  readonly pixels: number;
}

/**
 * The samples of each channel that a black point of `blackPoint` makes black: those at a level of the histogram at
 * or below it. None for a black point of 0, which takes nothing away (what is black already stays so).
 */
export function clippedBlack(histogram: PictureHistogram, blackPoint: number): ClippedBlack {
  const last = blackPoint > 0 ? Math.floor(within(blackPoint, 0, 1) * (histogram.bins - 1)) : -1;
  let pixels = 0;
  const samples = histogram.channels.map((channel, index) => {
    let below = 0;
    let all = 0;
    for (let level = 0; level < channel.length; level++) {
      const count = channel[level] ?? 0;
      all += count;
      if (level <= last) below += count;
    }
    if (index === 0) pixels = all;
    return below;
  });
  return { samples, pixels };
}

/** A count as a share of a whole, in words: "none", "0.02%", "12.3%". */
export function share(count: number, whole: number): string {
  if (count <= 0 || whole <= 0) return 'none';
  const percent = (count / whole) * 100;
  if (percent < 0.01) return 'less than 0.01%';
  return `${percent.toFixed(percent < 1 ? 2 : 1)}%`;
}

/** What the black point cuts off, in words: for the line under its slider. */
export function clippedBlackText(clipped: ClippedBlack): string {
  const { samples, pixels } = clipped;
  if (samples.every((count) => count === 0)) return 'The black point cuts nothing off at black.';
  if (samples.length < 3) return `The black point cuts off ${share(samples[0] ?? 0, pixels)} of the image at black.`;
  const names = ['red', 'green', 'blue'];
  return `The black point cuts off at black: ${samples.map((count, index) => `${share(count, pixels)} of ${names[index] ?? ''}`).join(', ')}.`;
}

// ---- The sliders ----
//
// The stretch that suits an image may be 5 or 500, and a black point is found among the first thousandths: so
// neither slider's place, from 0 to 1, is its value in proportion.

const rounded = (value: number, decimals: number): number => Number(value.toFixed(decimals));
const unit = (p: number): number => within(p, 0, 1);

/** The stretch, logarithmic: the same distance multiplies it by the same. */
export const STRETCH_SLIDER: SliderScale = {
  at: (p) => rounded(STRETCH_RANGE.max ** unit(p), 2),
  place: (v) => unit(Math.log(within(v, STRETCH_RANGE.min, STRETCH_RANGE.max)) / Math.log(STRETCH_RANGE.max)),
};

/** The black point: a cube, finer the nearer it is to black. */
export const BLACK_POINT_SLIDER: SliderScale = {
  at: (p) => rounded(BLACK_POINT_RANGE.max * unit(p) ** 3, 6),
  place: (v) => Math.cbrt(within(v, BLACK_POINT_RANGE.min, BLACK_POINT_RANGE.max) / BLACK_POINT_RANGE.max),
};
