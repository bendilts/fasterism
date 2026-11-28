// What a Remove green noise step does to an image (Siril's rmgreen, as the step runs it: sirilscript.ts), on its real
// values: the arithmetic of the step's live picture. Written from the command's description in Siril's
// documentation and held against what Siril 1.4.4 gave for the same pixels (rmgreen.spec.ts), which it matches to
// the last digit of a 32-bit float.
//
// With g the green of a pixel, r and b its red and blue, and a the amount:
//
//   Average neutral   m = (r + b) / 2      g' = min(g, m)
//   Maximum neutral   m = max(r, b)        g' = min(g, m)
//   Maximum mask      m = max(r, b)        g' = g·(1 − a)·(1 − m) + m·g
//   Additive mask     m = min(1, r + b)    g' = g·(1 − a)·(1 − m) + m·g
//
// The neutral types cut the green down to what red and blue make of neutral and leave a pixel alone whose
// green is not above that; the mask types scale it down everywhere, less where red and blue are bright. With
// "Preserve lightness" the pixel then gets back the CIE L* it had, with the a* and b* of the result (worked out
// from the values as they are, taken as linear light: ../colour-models.ts), and is cut off at black and white.
//
// Siril's neutral types take no amount: they are applied in full, whatever amount is given. The step's amount
// is then the share of that result it keeps, the pixel as it arrived making up the rest (the worker's blend,
// server/worker/masking.py, by the script's `weight`: shared/src/tool/sirilscript.ts), done here after the
// lightness is given back as the worker does it after Siril. An amount of 0 changes nothing, of any type.
import { labFToLinear, linearToLabF } from '../colour-models';

/** Siril's protection types, by the names the step's setting has for them, in the order of Siril's numbers for them (0 to 3). */
export const PROTECTION_TYPES = ['averageNeutral', 'maximumNeutral', 'maximumMask', 'additiveMask'] as const;
export type ProtectionType = (typeof PROTECTION_TYPES)[number];

export interface RemoveGreenSettings {
  readonly type: ProtectionType;
  /** How much of the reduction is applied, from 0 (none) to 1: Siril's own for a mask type, a blend with the image for a neutral one. */
  readonly amount: number;
  readonly preserveLightness: boolean;
}

const isProtectionType = (value: unknown): value is ProtectionType => PROTECTION_TYPES.some((type) => type === value);

/** Whether a type is one of the two that cut the green down to neutral: Siril applies those in full, whatever the amount (the step blends). */
export const isNeutral = (type: ProtectionType): boolean => type === 'averageNeutral' || type === 'maximumNeutral';

/** The settings from a step's `params`: what is missing or of another kind is the tool's default. */
export function removeGreenSettingsOf(params: Readonly<Record<string, unknown>>): RemoveGreenSettings {
  const { amount, type, preserveLightness } = params;
  return {
    type: isProtectionType(type) ? type : 'averageNeutral',
    amount: typeof amount === 'number' && amount >= 0 && amount <= 1 ? amount : 1,
    preserveLightness: typeof preserveLightness === 'boolean' ? preserveLightness : true,
  };
}

/**
 * What Siril makes of the green of a pixel, `green`, whose red and blue are `red` and `blue`: with a neutral
 * type whatever the amount (the step's blend by the amount comes after: renderRemoveGreen).
 */
export function reduced(type: ProtectionType, amount: number, green: number, red: number, blue: number): number {
  switch (type) {
    case 'averageNeutral':
      return Math.min(green, (red + blue) / 2);
    case 'maximumNeutral':
      return Math.min(green, Math.max(red, blue));
    case 'maximumMask': {
      const m = Math.max(red, blue);
      return green * (1 - amount) * (1 - m) + m * green;
    }
    case 'additiveMask': {
      const m = Math.min(1, red + blue);
      return green * (1 - amount) * (1 - m) + m * green;
    }
  }
}

const unit = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * The step applied to the channels of a colour image, into `out` (three channels of the same length). A pixel
 * the reduction leaves alone is left exactly as it was. A neutral type with an amount below 1 is Siril's result
 * blended with the pixel as it arrived, by the amount. An image that is not in colour is copied as it is: the
 * step does not run on one.
 */
export function renderRemoveGreen(channels: readonly Float32Array[], settings: RemoveGreenSettings, out: readonly Float32Array[]): void {
  const [red, green, blue] = channels;
  const [or, og, ob] = out;
  if (!red || !green || !blue || !or || !og || !ob || channels.length !== 3) {
    out.forEach((channel, c) => channel.set(channels[c] ?? channels[0] ?? new Float32Array(channel.length)));
    return;
  }
  const { amount, type, preserveLightness } = settings;
  // (no amount changes nothing, and the step runs no command)
  const none = amount === 0;
  // (the share of Siril's result a neutral type keeps: the worker's blend)
  const weight = isNeutral(type) && amount < 1 ? amount : undefined;
  const had = new Float64Array(3);
  const has = new Float64Array(3);
  for (let i = 0; i < red.length; i++) {
    const r = red[i] ?? 0;
    const g = green[i] ?? 0;
    const b = blue[i] ?? 0;
    const next = none ? g : reduced(type, amount, g, r, b);
    if (next === g) {
      or[i] = r;
      og[i] = g;
      ob[i] = b;
      continue;
    }
    let nr = r;
    let ng = next;
    let nb = b;
    if (preserveLightness) {
      linearToLabF(r, g, b, had);
      linearToLabF(r, next, b, has);
      // L* is of f(Y) alone, a* of f(X) − f(Y) and b* of f(Y) − f(Z): the lightness the pixel had, the colour it has now
      const fy = had[1] ?? 0;
      labFToLinear(fy + ((has[0] ?? 0) - (has[1] ?? 0)), fy, fy - ((has[1] ?? 0) - (has[2] ?? 0)), has);
      nr = unit(has[0] ?? 0);
      ng = unit(has[1] ?? 0);
      nb = unit(has[2] ?? 0);
    }
    if (weight !== undefined) {
      // (Siril writes 32-bit floats, and the worker blends what it wrote: result·w + image·(1 − w))
      nr = Math.fround(nr) * weight + r * (1 - weight);
      ng = Math.fround(ng) * weight + g * (1 - weight);
      nb = Math.fround(nb) * weight + b * (1 - weight);
    }
    or[i] = nr;
    og[i] = ng;
    ob[i] = nb;
  }
}
