// What Siril's stretches of the Generalised hyperbolic stretch step (ght, modasinh, linstretch and the
// inverses) do to the pixels of an image, on their real values: the arithmetic of the step's live picture and of
// the histogram of its result. The curve itself is shared/src/tool/ghs.ts, and which channels are stretched with
// which colour model is `appliedTo` there; what is here is how each colour model applies the curve, as Siril
// 1.4.4 was found to do on known pixels: ghs-render.spec.ts holds what it gave, which this matches to single
// precision.
//
//   -independent  each channel chosen through the curve, the others left.
//   -sat          the saturation of HSL through the curve, hue and lightness kept (every channel).
//   -even/-human  z = the mean of the channels chosen (-even), or of all three as the eye weighs them (-human:
//                 0.2126, 0.7152, 0.0722); every channel chosen multiplied by k = T(z) / z, the others left. Where
//                 the largest of the three channels times k (Siril counts the channels not chosen too) is above
//                 1, the chosen ones are clipped at 1 each, divided by that largest (rescale), or blended toward
//                 the result of each chosen channel through the curve on its own, as far as takes that largest
//                 to 1 against the largest of those results (rgbblend); or the whole image's chosen channels are
//                 divided by the largest such value of any pixel (globalrescale) (-clipmode=).
//
// To a greyscale image the curve is applied as it is, whatever the settings.
import { appliedTo, ghsTransfer, isLuminance, type Applied, type GhsSettings, type Transfer } from '@fasterism/shared/tool/ghs';
import { transformedHistograms } from '@fasterism/shared/tool/histogramtransformation';
import { GHT } from '@fasterism/shared/tool/siril';
import { hslToRgb, rgbToHsl } from '../colour-models';
export { tabulated } from '../sketch/table';

const EYE_WEIGHTS = [0.2126, 0.7152, 0.0722] as const;

/** What each channel weighs in the luminance of a luminance colour model: none for a channel not chosen. */
export function luminanceWeights(settings: GhsSettings): readonly [number, number, number] {
  const { channels, model } = appliedTo(settings, 3);
  if (model === 'human') return EYE_WEIGHTS;
  const share = channels.length > 0 ? 1 / channels.length : 0;
  return [0, 1, 2].map((c) => (channels.includes(c) ? share : 0)) as [number, number, number];
}

const unit = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/** What the step makes of an image. */
export interface GhsResult {
  /** The stretched channels, within 0 and 1. */
  readonly channels: Float32Array[];
  /** How many pixels a luminance model took above white in a channel (before its clip mode dealt with it). */
  readonly overWhite: number;
  /** A luminance model's largest channel times its factor, of any pixel, before its clip mode dealt with it (0 otherwise): what globalrescale scales by. */
  readonly largest: number;
}

/** How the arithmetic is to be done, for a picture redrawn many times a second. */
export interface GhsOptions {
  /** The curve to use in place of the exact one: `tabulated(ghsTransfer(settings))`, made once per change of settings. */
  readonly transfer?: Transfer;
  /** Where to write the result, one channel for each of the image's, used where it is of the right length. */
  readonly into?: readonly Float32Array[];
  /**
   * What globalrescale scales by, where the channels are a band of the image and not all of it: the `largest`
   * of the whole image, found by a first pass over every band.
   */
  readonly largest?: number;
}

/** A channel to write into: the one given if it is of the right length, otherwise a new one. */
function channelFor(into: readonly Float32Array[] | undefined, channel: number, pixels: number): Float32Array {
  const given = into?.[channel];
  return given && given.length === pixels ? given : new Float32Array(pixels);
}

/**
 * The step applied to the channels of an image (one, or red, green and blue). With globalrescale the scale
 * comes from these channels, unless `options.largest` gives the whole image's.
 */
export function ghsPixels(channels: readonly Float32Array[], settings: GhsSettings, options: GhsOptions = {}): GhsResult {
  const f = options.transfer ?? ghsTransfer(settings);
  const pixels = channels[0]?.length ?? 0;
  const out = channels.map((_, c) => channelFor(options.into, c, pixels));
  const [r, g, b] = channels;
  const [or, og, ob] = out;
  const applied = appliedTo(settings, channels.length);
  if (!r || !or || !g || !b || !og || !ob || channels.length < 3 || applied.model === 'independent') {
    channels.forEach((channel, c) => {
      const target = out[c];
      if (!target) return;
      if (applied.channels.includes(c)) for (let i = 0; i < pixels; i++) target[i] = f(channel[i] ?? 0);
      else target.set(channel);
    });
    return { channels: out, overWhite: 0, largest: 0 };
  }
  if (applied.model === 'sat') {
    const work = new Float64Array(3);
    for (let i = 0; i < pixels; i++) {
      rgbToHsl(r[i] ?? 0, g[i] ?? 0, b[i] ?? 0, work);
      hslToRgb(work[0] ?? 0, unit(f(work[1] ?? 0)), work[2] ?? 0, work);
      or[i] = unit(work[0] ?? 0);
      og[i] = unit(work[1] ?? 0);
      ob[i] = unit(work[2] ?? 0);
    }
    return { channels: out, overWhite: 0, largest: 0 };
  }
  return luminanceModel([r, g, b], [or, og, ob], f, settings, applied, options.largest);
}

/** A luminance model: one factor for the chosen channels of a pixel, read from the curve at their luminance. */
function luminanceModel(
  [r, g, b]: readonly [Float32Array, Float32Array, Float32Array],
  [or, og, ob]: readonly [Float32Array, Float32Array, Float32Array],
  f: Transfer,
  settings: GhsSettings,
  applied: Applied,
  given: number | undefined,
): GhsResult {
  const pixels = r.length;
  const [wr, wg, wb] = luminanceWeights(settings);
  const [sr, sg, sb] = [0, 1, 2].map((c) => applied.channels.includes(c));
  const clip = settings.clipMode;
  // (the result of every pixel is written first: the clipping may need the whole image)
  let largest = 0;
  let overWhite = 0;
  for (let i = 0; i < pixels; i++) {
    const vr = r[i] ?? 0;
    const vg = g[i] ?? 0;
    const vb = b[i] ?? 0;
    const z = vr * wr + vg * wg + vb * wb;
    const k = z > 0 ? f(z) / z : 0;
    // (Siril takes the largest of all three channels so multiplied, those not chosen too, though it writes only the chosen)
    const top = Math.max(vr * k, vg * k, vb * k);
    let cr = sr ? vr * k : vr;
    let cg = sg ? vg * k : vg;
    let cb = sb ? vb * k : vb;
    if (top > 1 + 1e-9) overWhite++;
    if (top > largest) largest = top;
    if (top > 1) {
      if (clip === 'clip') {
        if (sr) cr = Math.min(1, cr);
        if (sg) cg = Math.min(1, cg);
        if (sb) cb = Math.min(1, cb);
      } else if (clip === 'rescale') {
        if (sr) cr /= top;
        if (sg) cg /= top;
        if (sb) cb /= top;
      } else if (clip === 'rgbblend') {
        // as much of the colour result as takes the largest channel to 1 along the way to the result of each
        // chosen channel through the curve on its own, which makes up the rest
        const pr = f(vr);
        const pg = f(vg);
        const pb = f(vb);
        const most = Math.max(sr ? pr : 0, sg ? pg : 0, sb ? pb : 0);
        const share = (1 - most) / (top - most);
        if (sr) cr = share * cr + (1 - share) * pr;
        if (sg) cg = share * cg + (1 - share) * pg;
        if (sb) cb = share * cb + (1 - share) * pb;
      }
    }
    or[i] = cr;
    og[i] = cg;
    ob[i] = cb;
  }
  const by = given ?? largest;
  const scale = clip === 'globalrescale' && by > 1 ? 1 / by : 1;
  for (let i = 0; i < pixels; i++) {
    or[i] = unit((or[i] ?? 0) * (sr ? scale : 1));
    og[i] = unit((og[i] ?? 0) * (sg ? scale : 1));
    ob[i] = unit((ob[i] ?? 0) * (sb ? scale : 1));
  }
  return { channels: [or, og, ob], overWhite, largest };
}

/** Whether a pass over the whole image must first find the largest chosen channel a luminance model makes: globalrescale. */
export function measuresLargest(settings: GhsSettings): boolean {
  return isLuminance(appliedTo(settings, 3).model) && settings.clipMode === 'globalrescale';
}

/**
 * The value the stretch is read at in one pixel: what the symmetry point is to be compared with. The mean of
 * the channels stretched each on its own, the luminance of a luminance model, and the saturation of HSL for
 * -sat.
 */
export function stretchedValue(pixel: readonly number[], settings: GhsSettings): number {
  const [r = 0, g = r, b = r] = pixel;
  if (pixel.length < 3) return r;
  const applied = appliedTo(settings, 3);
  if (applied.model === 'sat') {
    const hsl = new Float64Array(3);
    rgbToHsl(r, g, b, hsl);
    return hsl[1] ?? 0;
  }
  if (isLuminance(applied.model)) {
    const [wr, wg, wb] = luminanceWeights(settings);
    return r * wr + g * wg + b * wb;
  }
  const values = [r, g, b];
  return applied.channels.reduce((sum, c) => sum + (values[c] ?? 0), 0) / Math.max(1, applied.channels.length);
}

/**
 * The mean of `stretchedValue` over a square of `radius` pixels around a point of a picture (x and y from 0 to
 * 1 across it): what a click on the picture reads, a probe of a few pixels a side.
 */
export function readout(
  channels: readonly Float32Array[],
  width: number,
  height: number,
  x: number,
  y: number,
  settings: GhsSettings,
  radius = 3,
): number {
  const cx = Math.min(width - 1, Math.max(0, Math.floor(x * width)));
  const cy = Math.min(height - 1, Math.max(0, Math.floor(y * height)));
  let sum = 0;
  let count = 0;
  const pixel: number[] = [];
  for (let py = Math.max(0, cy - radius); py <= Math.min(height - 1, cy + radius); py++) {
    for (let px = Math.max(0, cx - radius); px <= Math.min(width - 1, cx + radius); px++) {
      const i = py * width + px;
      pixel.length = 0;
      for (const channel of channels) pixel.push(channel[i] ?? 0);
      sum += stretchedValue(pixel, settings);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

/** Whether each channel's histogram can be carried through the step level by level: where every channel goes through the curve alone. */
export function histogramsCarry(settings: GhsSettings, colour: boolean): boolean {
  return !colour || appliedTo(settings, 3).model === 'independent';
}

/**
 * The histograms of the result, channel by channel, worked out level by level from those of the image
 * arriving: exact where `histogramsCarry`, and undefined otherwise (a pixel's result then depends on its
 * other channels, which a histogram does not keep). A channel the step leaves as it is has the histogram it
 * arrived with, itself and not a copy: what was worked out from that one (its running sums) holds for it.
 */
export function resultHistograms(arriving: readonly ArrayLike<number>[], settings: GhsSettings): ArrayLike<number>[] | undefined {
  const colour = arriving.length >= 3;
  if (!histogramsCarry(settings, colour)) return undefined;
  const chosen = colour ? appliedTo(settings, 3).channels : undefined;
  const stretched = arriving.map((_, channel) => chosen === undefined || chosen.includes(channel));
  // (where a level goes is the same for every channel: worked out once for all of them)
  const through = transformedHistograms(
    arriving.filter((_, channel) => stretched[channel]),
    ghsTransfer(settings),
  );
  let next = 0;
  return arriving.map((bins, channel) => (stretched[channel] ? (through[next++] ?? bins) : bins));
}

// ---- The sliders ----
//
// The useful values of most of the numbers are not spread evenly over their range: a symmetry point on linear
// data is a few thousandths, a strength rarely above 5. So a slider's place, from 0 to 1, is not the
// value in proportion: the finer end of each is where the image needs it. The ranges are the tool's own
// (shared/src/tool/siril.ts), which are what Siril takes.

const place = (p: number): number => Math.min(1, Math.max(0, p));
const rounded = (value: number, decimals: number): number => Number(value.toFixed(decimals));

export interface SliderScale {
  readonly at: (position: number) => number;
  readonly place: (value: number) => number;
}

/** A slider over [min, max] whose value goes as the place to a power: finer toward `min`. */
function power({ min, max }: { readonly min: number; readonly max: number }, exponent: number, decimals: number): SliderScale {
  return {
    at: (p) => rounded(min + (max - min) * place(p) ** exponent, decimals),
    place: (v) => place((Math.min(max, Math.max(min, v)) - min) / (max - min)) ** (1 / exponent),
  };
}

const FIELDS = GHT.fields;

/** The strength, finer at the low end: half way is a quarter of the range. */
export const STRENGTH_SLIDER = power(FIELDS.strength, 2, 3);
/** The intensity, evenly. */
export const INTENSITY_SLIDER = power(FIELDS.intensity, 1, 3);
/** A level from 0 to 1 that is found near black on linear data (the symmetry point, the end of the linear shadows, the black point): a cube, so half way is 0.125. */
export const DARK_LEVEL_SLIDER = power({ min: 0, max: 1 }, 3, 6);
/** A level from 0 to 1 spread evenly (the start of the linear highlights). */
export const LEVEL_SLIDER = power({ min: 0, max: 1 }, 1, 6);
/** The automatic black point's distance from the sky, in standard deviations, evenly. */
export const SIGMA_SLIDER = power(FIELDS.blackPointSigma, 1, 2);
/** Where the automatic stretch takes the sky, evenly. */
export const TARGET_BACKGROUND_SLIDER = power(FIELDS.targetBackground, 1, 3);
