// What a Saturation step does to an image (Siril's satu, as the step runs it: sirilscript.ts), on its real
// values: the arithmetic of the step's live picture. Worked out from what Siril 1.4.4 gave for known pixels
// (satu.siril.ts, satu.spec.ts), which it matches to a step or two of a 32-bit float.
//
// Every pixel is taken to hue, saturation and lightness (HSL: the lightness the mean of its largest and its least
// channel), in 32-bit floats. A pixel whose lightness is not above the threshold is left exactly as it was. Of
// the others, the saturation of those whose hue is in the range is multiplied by 1 + amount and kept within
// [0, 1], and every one of them is taken back to red, green and blue (so a pixel outside the hue range may still
// move by the last bit). The threshold is the background factor times the median plus the standard deviation of
// the green channel, as Siril's statistics have them (shared/src/tool/sirilpm-statistics.ts: zeros left out, the
// median from its histogram search, the deviation of the whole population); 0 is no threshold. The ranges have
// hard ends, in degrees of hue, and between two of them some hues are in none (20° to 21°, 60° to 61°).
import type { ChannelStatistics } from '@fasterism/shared/picture/values';
import { sirilStatistic, type StatisticsChannel } from '@fasterism/shared/tool/sirilpm-statistics';

/** Siril's hue ranges, by the values of the step's setting, in the order of Siril's numbers for them (0 to 6), with their ends in degrees. */
export const HUE_RANGES = [
  { value: 'pinkToOrange', from: 346, to: 20 },
  { value: 'orangeToYellow', from: 21, to: 60 },
  { value: 'yellowToCyan', from: 61, to: 200 },
  { value: 'cyan', from: 170, to: 200 },
  { value: 'cyanToMagenta', from: 201, to: 280 },
  { value: 'magentaToPink', from: 281, to: 345 },
  { value: 'all', from: 0, to: 360 },
] as const;
export type HueRange = (typeof HUE_RANGES)[number]['value'];

export interface SaturationSettings {
  /** How much the saturation is multiplied by, less 1: 1 doubles it, below 0 takes it away. */
  readonly amount: number;
  /** The threshold of lightness, in times the median plus the standard deviation of green; 0: none. */
  readonly backgroundFactor: number;
  readonly hueRange: HueRange;
}

/** What the kernel is given: the settings with the threshold worked out from the image. */
export interface SaturationDrawing {
  readonly amount: number;
  /** The lightness a pixel must be above to be changed. */
  readonly threshold: number;
  /** The place of the hue range in HUE_RANGES. */
  readonly range: number;
}

const isHueRange = (value: unknown): value is HueRange => HUE_RANGES.some((range) => range.value === value);

/** The settings from a step's `params`: what is missing or of another kind is the tool's default. */
export function saturationSettingsOf(params: Readonly<Record<string, unknown>>): SaturationSettings {
  const { amount, backgroundFactor, hueRange } = params;
  return {
    amount: typeof amount === 'number' && Number.isFinite(amount) ? amount : 0.25,
    backgroundFactor: typeof backgroundFactor === 'number' && Number.isFinite(backgroundFactor) ? backgroundFactor : 1,
    hueRange: isHueRange(hueRange) ? hueRange : 'all',
  };
}

/** The median and standard deviation of the green channel as Siril works them out: what the threshold is made of. */
export type GreenStatistics = Readonly<Pick<ChannelStatistics, 'median'> & { readonly sdev: number }>;

/** The median and standard deviation of the green channel of an image at its full size, as Siril has them; undefined where it has none. */
export function greenStatistics(green: StatisticsChannel): GreenStatistics | undefined {
  const median = sirilStatistic(green, 'median');
  const sdev = sirilStatistic(green, 'sdev');
  return median === undefined || sdev === undefined ? undefined : { median, sdev };
}

/** The drawing of the settings, for an image whose green has these statistics (needed only with a background factor). */
export function saturationDrawing(settings: SaturationSettings, green: GreenStatistics | undefined): SaturationDrawing {
  const range = HUE_RANGES.findIndex((entry) => entry.value === settings.hueRange);
  const threshold = settings.backgroundFactor === 0 || !green ? 0 : settings.backgroundFactor * (green.median + green.sdev);
  return { amount: settings.amount, threshold, range: range < 0 ? HUE_RANGES.length - 1 : range };
}

const f = Math.fround;
/** a·b + c rounded once, as Siril's build fuses it. */
const fma = (a: number, b: number, c: number): number => f(a * b + c);

/** The ends of a range as the hue is compared with them: fractions of the turn, in 32-bit floats. */
export function rangeEnds(range: number): { readonly from: number; readonly to: number } {
  const { from, to } = HUE_RANGES[range] ?? { from: 0, to: 360 };
  return { from: f(from / 360), to: f(to / 360) };
}

/**
 * The step applied to the channels of a colour image, into `out` (three channels of the same length). An image
 * that is not in colour is copied as it is: the step does not run on one.
 */
export function renderSaturation(channels: readonly Float32Array[], drawing: SaturationDrawing, out: readonly Float32Array[]): void {
  const [red, green, blue] = channels;
  const [or, og, ob] = out;
  if (!red || !green || !blue || !or || !og || !ob || channels.length !== 3) {
    out.forEach((channel, c) => channel.set(channels[c] ?? channels[0] ?? new Float32Array(channel.length)));
    return;
  }
  const { from, to } = rangeEnds(drawing.range);
  const wraps = from > to;
  const factor = f(1 + drawing.amount);
  const threshold = f(drawing.threshold);
  for (let i = 0; i < red.length; i++) {
    const r = red[i] ?? 0;
    const g = green[i] ?? 0;
    const b = blue[i] ?? 0;
    const v = Math.max(r, g, b);
    const m = Math.min(r, g, b);
    const l = f((m + v) / 2);
    if (!(l > threshold)) {
      or[i] = r;
      og[i] = g;
      ob[i] = b;
      continue;
    }
    // to hue and saturation
    const vm = f(v - m);
    let h = 0;
    let s = 0;
    if (vm > 0) {
      s = f(vm / (l <= 0.5 ? f(v + m) : f(f(2 - v) - m)));
      const r2 = f(f(v - r) / vm);
      const g2 = f(f(v - g) / vm);
      const b2 = f(f(v - b) / vm);
      const turned =
        r === v ? (g === m ? f(5 + b2) : f(1 - g2)) : g === v ? (b === m ? f(1 + r2) : f(3 - b2)) : r === m ? f(3 + g2) : f(5 - r2);
      h = f(turned / 6);
    }
    if (wraps ? h >= from || h <= to : h >= from && h <= to) s = Math.min(1, Math.max(0, f(s * factor)));
    // and back
    const top = l <= 0.5 ? f(l * f(1 + s)) : fma(-l, s, f(l + s));
    if (top <= 0) {
      or[i] = 0;
      og[i] = 0;
      ob[i] = 0;
      continue;
    }
    const low = f(f(l + l) - top);
    const sv = f(f(top - low) / top);
    const h6 = f(h * 6);
    let sextant = Math.trunc(h6);
    const fract = f(h6 - sextant);
    if (sextant >= 6) sextant = 0;
    const vsf = f(f(top * sv) * fract);
    const mid1 = f(low + vsf);
    const mid2 = f(top - vsf);
    const [nr, ng, nb] =
      sextant === 0
        ? [top, mid1, low]
        : sextant === 1
          ? [mid2, top, low]
          : sextant === 2
            ? [low, top, mid1]
            : sextant === 3
              ? [low, mid2, top]
              : sextant === 4
                ? [mid1, low, top]
                : [top, low, mid2];
    or[i] = nr;
    og[i] = ng;
    ob[i] = nb;
  }
}
