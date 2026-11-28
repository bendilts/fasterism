// The generalised hyperbolic stretch, as Siril 1.4.4 runs it: its commands `ght`, `modasinh` (and their
// inverses `invght`, `invmodasinh`) and `linstretch`, which the Generalised hyperbolic stretch step runs
// (siril.ts, sirilscript.ts). Here are its settings as the app reads them and the curve it puts every value
// through. The step's editor (steps/ghs/ in the web app) draws the curve and the histogram of the result with it
// and works out its live picture; the linearity checks ask it whether a step stretches at all; and the
// automatic settings are found with it before the step's commands are made.
//
// The curve is the one Siril documents for its stretches (after the ghsastro.co.uk team's equations), held to
// what Siril 1.4.4 gave for known pixels: shared/test/ghs.test.ts. The ranges of the numbers below are those
// Siril's commands take (siril.ts): `-D=` from 0 to 10 (0 is no stretch, which Siril refuses to be given, so
// the step then has no commands), `-B=` from 0 to 15 (its help says from −5; the command refuses below 0).
//
// For the curves of ght and modasinh, with D = e^(strength) − 1, B the intensity, SP the symmetry point, LP ≤
// SP the end of the linear shadows and HP ≥ SP the start of the linear highlights:
//
//   T(x)            the base curve of the command, steepest at x = 0 (the table of `base` below)
//   T3(x) =  T(x − SP)                         SP ≤ x < HP
//   T2(x) = −T(SP − x)                         LP ≤ x < SP   (T3 turned half a turn about SP)
//   T1(x) =  T2'(LP)·(x − LP) + T2(LP)          0 ≤ x < LP    (a straight line: the shadows kept linear)
//   T4(x) =  T3'(HP)·(x − HP) + T3(HP)          HP ≤ x ≤ 1    (a straight line: the highlights kept linear)
//
// and everything is then spread from T1(0) to T4(1) over [0, 1]. linstretch is the black point alone:
// (x − BP) / (1 − BP), cut off at 0. "Inverse" (invght, invmodasinh) puts each value through the curve the
// other way.
import { autoShadows, SCREEN_STRETCH } from "../picture/stretch.ts";
import type { ChannelStatistics } from "../picture/values.ts";

/** Siril's stretch commands the step runs: ght, modasinh, linstretch. */
export const STRETCHES = ["ght", "modasinh", "linstretch"] as const;
export type Stretch = (typeof STRETCHES)[number];

/** The channels a stretch is applied to, as Siril's `[channels]` argument has them ("all": none given). */
export const CHANNEL_CHOICES = ["all", "R", "G", "B", "RG", "RB", "GB"] as const;
export type ChannelChoice = (typeof CHANNEL_CHOICES)[number];

/** How the curve is applied to the channels of a colour image: Siril's -independent, -human, -even and -sat. */
export const COLOUR_MODELS = ["independent", "human", "even", "sat"] as const;
export type ColourModel = (typeof COLOUR_MODELS)[number];

/** What a luminance stretch does with a pixel it takes above white in a channel: Siril's -clipmode=. */
export const CLIP_MODES = ["clip", "rescale", "rgbblend", "globalrescale"] as const;
export type ClipMode = (typeof CLIP_MODES)[number];

/** The settings of a Generalised hyperbolic stretch step that decide its result. */
export interface GhsSettings {
  readonly stretch: Stretch;
  /** invght or invmodasinh in place of ght or modasinh (linstretch has no inverse, and ignores it). */
  readonly inverse: boolean;
  /** Siril's -D=, within `STRENGTH_RANGE`: 0 is no stretch. */
  readonly strength: number;
  /** Siril's -B= (ght only), within `INTENSITY_RANGE`: how narrowly the stretch is gathered about the symmetry point. */
  readonly intensity: number;
  /** -SP=, from 0 to 1: where the stretch is strongest. */
  readonly symmetryPoint: number;
  /** -LP=, from 0 to SP: below it the curve is a straight line. */
  readonly shadowsLinearTo: number;
  /** -HP=, from SP to 1: above it the curve is a straight line. */
  readonly highlightsLinearFrom: number;
  /** -BP= of linstretch, within `BLACK_POINT_RANGE`. */
  readonly blackPoint: number;
  /** The channels stretched, of a colour image. */
  readonly channels: ChannelChoice;
  readonly colourModel: ColourModel;
  /** The luminance models only: what is done with a channel that ends above 1. */
  readonly clipMode: ClipMode;
  /** linstretch only: the black point is found from the image when the step is run (`autoBlackPointOf`), and `blackPoint` is not used. */
  readonly autoBlackPoint: boolean;
  /** How many standard deviations of the sky from its median the automatic black point is: below 0 is below the sky. */
  readonly blackPointSigma: number;
  /**
   * ght and modasinh: the symmetry point is put at the sky of the image and the strength found that takes the
   * sky to `targetBackground`, when the step is run (`autoStretchOf`).
   */
  readonly autoStretch: boolean;
  /** Where the automatic stretch takes the sky (its median), from 0 to 1. */
  readonly targetBackground: number;
}

export const DEFAULT_GHS: GhsSettings = {
  stretch: "ght",
  inverse: false,
  strength: 0,
  intensity: 0,
  symmetryPoint: 0,
  shadowsLinearTo: 0,
  highlightsLinearFrom: 1,
  blackPoint: 0,
  channels: "all",
  colourModel: "independent",
  clipMode: "rgbblend",
  autoBlackPoint: false,
  blackPointSigma: SCREEN_STRETCH.shadowsClip,
  autoStretch: false,
  targetBackground: SCREEN_STRETCH.targetBackground,
};

export const TARGET_BACKGROUND_RANGE = { min: 0.01, max: 0.9 } as const;
export const BLACK_POINT_SIGMA_RANGE = { min: -10, max: 0 } as const;
export const STRENGTH_RANGE = { min: 0, max: 10 } as const;
export const INTENSITY_RANGE = { min: 0, max: 15 } as const;
export const BLACK_POINT_RANGE = { min: 0, max: 1 } as const;

const within = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const numberOr = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
function oneOf<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return values.find((option) => option === value) ?? fallback;
}

/**
 * The settings from a step's `params`: what is missing or of another kind is the default (`DEFAULT_GHS`), and
 * each number is kept within its range above, the linear ends on their side of the symmetry point.
 */
export function ghsSettingsOf(params: Readonly<Record<string, unknown>>): GhsSettings {
  const symmetryPoint = within(numberOr(params["symmetryPoint"], 0), 0, 1);
  return {
    stretch: oneOf(STRETCHES, params["stretch"], DEFAULT_GHS.stretch),
    inverse: params["inverse"] === true,
    strength: within(numberOr(params["strength"], 0), STRENGTH_RANGE.min, STRENGTH_RANGE.max),
    intensity: within(numberOr(params["intensity"], 0), INTENSITY_RANGE.min, INTENSITY_RANGE.max),
    symmetryPoint,
    shadowsLinearTo: within(numberOr(params["shadowsLinearTo"], 0), 0, symmetryPoint),
    highlightsLinearFrom: within(numberOr(params["highlightsLinearFrom"], 1), symmetryPoint, 1),
    blackPoint: within(numberOr(params["blackPoint"], 0), BLACK_POINT_RANGE.min, BLACK_POINT_RANGE.max),
    channels: oneOf(CHANNEL_CHOICES, params["channels"], DEFAULT_GHS.channels),
    colourModel: oneOf(COLOUR_MODELS, params["colourModel"], DEFAULT_GHS.colourModel),
    clipMode: oneOf(CLIP_MODES, params["clipMode"], DEFAULT_GHS.clipMode),
    autoBlackPoint: params["autoBlackPoint"] === true,
    blackPointSigma: within(
      numberOr(params["blackPointSigma"], DEFAULT_GHS.blackPointSigma),
      BLACK_POINT_SIGMA_RANGE.min,
      BLACK_POINT_SIGMA_RANGE.max,
    ),
    autoStretch: params["autoStretch"] === true,
    targetBackground: within(
      numberOr(params["targetBackground"], DEFAULT_GHS.targetBackground),
      TARGET_BACKGROUND_RANGE.min,
      TARGET_BACKGROUND_RANGE.max,
    ),
  };
}

// ---- How Siril applies it to the channels ----

const CHANNEL_INDEXES: Readonly<Record<ChannelChoice, readonly number[]>> = {
  all: [0, 1, 2],
  R: [0],
  G: [1],
  B: [2],
  RG: [0, 1],
  RB: [0, 2],
  GB: [1, 2],
};

/**
 * How Siril 1.4.4 applies the settings to an image of so many channels: which channels it stretches and with
 * which colour model. A greyscale image has its one channel stretched as it is, whatever the settings. Of a
 * colour image: the saturation is the whole pixel's, so it takes every channel (Siril refuses `-sat` with
 * fewer, and the step then gives none); a luminance of only some of the channels can only be weighted evenly
 * (Siril turns `-human` into `-even` then, saying so); linstretch has no luminance model (Siril refuses
 * `-human` and `-even` for it), so it stretches each channel on its own unless it is the saturation.
 */
export interface Applied {
  /** The indexes of the channels stretched. */
  readonly channels: readonly number[];
  readonly model: ColourModel;
}

export function appliedTo(settings: GhsSettings, channels: number): Applied {
  if (channels < 3) return { channels: channels === 1 ? [0] : [], model: "independent" };
  const model = settings.colourModel;
  if (model === "sat") return { channels: [0, 1, 2], model };
  if (settings.stretch === "linstretch") return { channels: CHANNEL_INDEXES[settings.channels], model: "independent" };
  const picked = CHANNEL_INDEXES[settings.channels];
  return { channels: picked, model: model === "human" && picked.length < 3 ? "even" : model };
}

/** Whether a colour model is one of the two that stretch a luminance (and so has a clip mode). */
export const isLuminance = (model: ColourModel): boolean => model === "human" || model === "even";

/** The black point is found from the image when the step is run: linstretch with "Automatic black point". */
export function blackPointIsAutomatic(settings: GhsSettings): boolean {
  return settings.stretch === "linstretch" && settings.autoBlackPoint;
}

/** The symmetry point and strength are found from the image when the step is run: ght or modasinh with "Automatic stretch". */
export function stretchIsAutomatic(settings: GhsSettings): boolean {
  return settings.stretch !== "linstretch" && settings.autoStretch;
}

/** Medians and MADs of the channels of an image, at its full size: what the automatic settings are found from. */
export type ChannelSpread = readonly Pick<ChannelStatistics, "median" | "mad">[];

/**
 * Why the automatic settings cannot be found for an image of so many channels, if they cannot: the saturation
 * of a colour image is a level that is not one of its channels', and an inverse stretch has no sky to aim at.
 * The step fails with this when its commands are made (sirilscript.ts); the editor says it.
 */
export function automaticProblem(settings: GhsSettings, channels: number): string | undefined {
  const automatic = blackPointIsAutomatic(settings) || stretchIsAutomatic(settings);
  if (!automatic) return undefined;
  if (channels >= 3 && settings.colourModel === "sat")
    return "the automatic settings go by the levels of the channels, and the saturation is not one of them: choose another colour model";
  if (stretchIsAutomatic(settings) && settings.inverse)
    return "the automatic stretch does not go with Inverse, which undoes a stretch made before";
  return undefined;
}

/** The statistics of the channels the step stretches. */
function stretchedChannels(settings: GhsSettings, channels: ChannelSpread): ChannelSpread {
  if (channels.length < 3) return channels.slice(0, 1);
  return appliedTo(settings, 3).channels.flatMap((index) => {
    const channel = channels[index];
    return channel ? [channel] : [];
  });
}

/**
 * The automatic black point: where the automatic screen stretch puts black, `blackPointSigma` standard
 * deviations of the sky from its median (`autoShadows`), of the channels stretched (linked), to six decimals.
 * Undefined where `automaticProblem` says why, or with no channels.
 */
export function autoBlackPointOf(settings: GhsSettings, channels: ChannelSpread): number | undefined {
  if (channels.length === 0 || automaticProblem({ ...settings, autoBlackPoint: true, stretch: "linstretch" }, channels.length))
    return undefined;
  return Number(autoShadows(stretchedChannels(settings, channels), settings.blackPointSigma).toFixed(6));
}

/** What the automatic stretch found: the symmetry point and strength, and whether the sky reaches the target. */
export interface AutoStretch {
  readonly symmetryPoint: number;
  readonly strength: number;
  /** The sky reaches the target background; false where even the largest strength leaves it short. */
  readonly reached: boolean;
}

/**
 * The automatic stretch: the symmetry point at the sky (the median of the channels stretched, linked; to six
 * decimals), and the strength (to three, as the step shows it) with which the curve, as the other settings
 * shape it, takes the sky to `targetBackground`. Found by halving the range of the strength until it is a
 * thousandth wide. A sky already at the target or above it gets a strength of 0; one that the largest strength
 * cannot lift that far gets that one, and `reached` false. Undefined where `automaticProblem` says why, or with
 * no channels.
 */
export function autoStretchOf(settings: GhsSettings, channels: ChannelSpread): AutoStretch | undefined {
  if (channels.length === 0 || settings.stretch === "linstretch" || automaticProblem({ ...settings, autoStretch: true }, channels.length))
    return undefined;
  const of = stretchedChannels(settings, channels);
  if (of.length === 0) return undefined;
  const sky = Number(within(of.reduce((sum, channel) => sum + channel.median, 0) / of.length, 0, 1).toFixed(6));
  const target = settings.targetBackground;
  const at = (strength: number): number =>
    ghsTransfer({
      ...settings,
      inverse: false,
      symmetryPoint: sky,
      strength,
      shadowsLinearTo: Math.min(settings.shadowsLinearTo, sky),
      highlightsLinearFrom: Math.max(settings.highlightsLinearFrom, sky),
    })(sky);
  if (at(0) >= target) return { symmetryPoint: sky, strength: 0, reached: true };
  const top: number = STRENGTH_RANGE.max;
  if (at(top) < target) return { symmetryPoint: sky, strength: top, reached: false };
  let low = 0;
  let high: number = top;
  while (high - low > 0.0005) {
    const middle = (low + high) / 2;
    if (at(middle) < target) low = middle;
    else high = middle;
  }
  return { symmetryPoint: sky, strength: Number(((low + high) / 2).toFixed(3)), reached: true };
}

/**
 * The settings as the step will be run with them, where that can be told: the automatic black point, or the
 * automatic symmetry point and strength, found from the statistics of the image arriving if they are given
 * (the linear ends kept on their sides of the symmetry point found). Without them, or where they cannot be
 * found, the settings as they are. The step's commands are made from what this gives (sirilscript.ts), with the
 * statistics of the whole image.
 */
export function resolvedGhs(settings: GhsSettings, channels: ChannelSpread | undefined): GhsSettings {
  if (!channels) return settings;
  if (blackPointIsAutomatic(settings)) {
    const blackPoint = autoBlackPointOf(settings, channels);
    return blackPoint === undefined ? settings : { ...settings, blackPoint };
  }
  if (stretchIsAutomatic(settings)) {
    const found = autoStretchOf(settings, channels);
    if (!found) return settings;
    return {
      ...settings,
      symmetryPoint: found.symmetryPoint,
      strength: found.strength,
      shadowsLinearTo: Math.min(settings.shadowsLinearTo, found.symmetryPoint),
      highlightsLinearFrom: Math.max(settings.highlightsLinearFrom, found.symmetryPoint),
    };
  }
  return settings;
}

/**
 * What the automatic settings came to, in words, for the status line of a step that was run with them and for
 * the editor: "black point 0.000455, 2.8 σ below the sky", "symmetry point 0.000187 (the sky), strength 8.212:
 * the sky to 0.25". Undefined where nothing is automatic or nothing was found.
 */
export function automaticSummary(settings: GhsSettings, channels: ChannelSpread): string | undefined {
  if (blackPointIsAutomatic(settings)) {
    const blackPoint = autoBlackPointOf(settings, channels);
    const sigma = settings.blackPointSigma;
    return blackPoint === undefined ? undefined : `black point ${blackPoint}, ${Math.abs(sigma)} σ ${sigma < 0 ? "below" : "at"} the sky`;
  }
  if (stretchIsAutomatic(settings)) {
    const found = autoStretchOf(settings, channels);
    if (!found) return undefined;
    const aim = found.reached
      ? `the sky to ${settings.targetBackground}`
      : `the largest there is, and the sky still short of ${settings.targetBackground}`;
    return `symmetry point ${found.symmetryPoint} (the sky), strength ${found.strength}: ${aim}`;
  }
  return undefined;
}

/** The settings that say what is found from the image when the step is run, and are no numbers of the curve themselves. */
export const STEP_SETTINGS = ["autoBlackPoint", "blackPointSigma", "autoStretch", "targetBackground"] as const;

/** The settings that apply only to ght and modasinh, and the one that applies only to linstretch. */
export const CURVE_SETTINGS = ["strength", "intensity", "symmetryPoint", "shadowsLinearTo", "highlightsLinearFrom"] as const;
export const LINEAR_SETTINGS = ["blackPoint"] as const;

/** The step changes nothing at all: what the linearity checks need (a linear image stays linear). */
export function isIdentity(settings: GhsSettings): boolean {
  if (settings.stretch === "linstretch") return !settings.autoBlackPoint && settings.blackPoint === 0;
  if (settings.autoStretch) return false;
  return settings.strength === 0;
}

/** The step is no more than a straight line through the values: linstretch keeps a linear image linear. */
export function keepsLinearity(settings: GhsSettings): boolean {
  return isIdentity(settings) || settings.stretch === "linstretch";
}

// ---- The curve ----

/** A base curve and its slope. */
export interface Base {
  readonly t: (x: number) => number;
  readonly slope: (x: number) => number;
  readonly inverse: (y: number) => number;
}

/** The base curve of ght (with its intensity B) or of modasinh, for D > 0. */
export function base(stretch: Exclude<Stretch, "linstretch">, D: number, b: number): Base {
  switch (stretch) {
    case "modasinh":
      return {
        t: (x) => Math.asinh(D * x),
        slope: (x) => D / Math.sqrt(D * D * x * x + 1),
        inverse: (y) => Math.sinh(y) / D,
      };
    case "ght":
      if (b === 0) {
        return { t: (x) => -Math.expm1(-D * x), slope: (x) => D * Math.exp(-D * x), inverse: (y) => -Math.log1p(-y) / D };
      }
      if (b === 1) {
        return { t: (x) => 1 - 1 / (1 + D * x), slope: (x) => D / (1 + D * x) ** 2, inverse: (y) => y / (D * (1 - y)) };
      }
      return {
        t: (x) => 1 - (1 + b * D * x) ** (-1 / b),
        slope: (x) => D * (1 + b * D * x) ** (-(1 + b) / b),
        inverse: (y) => ((1 - y) ** -b - 1) / (b * D),
      };
  }
}

/** A transformation of one value: the curve of a step's settings, or that curve the other way. */
export type Transfer = (x: number) => number;

const identity: Transfer = (x) => x;
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * The curve the settings put every value through, from [0, 1] to [0, 1] (the inverse one with "Inverse", but
 * for linstretch, which has none): its
 * constants are worked out once, so that it can be called for every pixel.
 */
export function ghsTransfer(settings: GhsSettings): Transfer {
  if (settings.stretch === "linstretch") {
    const bp = settings.blackPoint;
    if (bp === 0) return identity;
    if (bp >= 1) return (x) => (x >= 1 ? 1 : 0);
    return (x) => clamp01((x - bp) / (1 - bp));
  }
  if (settings.strength === 0) return identity;
  const D = Math.expm1(settings.strength);
  const { t, slope, inverse } = base(settings.stretch, D, settings.intensity);
  const sp = settings.symmetryPoint;
  const lp = Math.min(settings.shadowsLinearTo, sp);
  const hp = Math.max(settings.highlightsLinearFrom, sp);

  const t2 = (x: number): number => -t(sp - x);
  const t3 = (x: number): number => t(x - sp);
  const slope2 = slope(sp - lp);
  const slope3 = slope(hp - sp);
  const t2lp = t2(lp);
  const t3hp = t3(hp);
  const t1 = (x: number): number => slope2 * (x - lp) + t2lp;
  const t4 = (x: number): number => slope3 * (x - hp) + t3hp;
  const low = t1(0);
  const span = t4(1) - low;
  if (!(span > 0)) return identity;

  if (!settings.inverse) {
    return (x) => {
      const raw = x < lp ? t1(x) : x < sp ? t2(x) : x < hp ? t3(x) : t4(x);
      return clamp01((raw - low) / span);
    };
  }
  const at = (x: number): number => ((x < lp ? t1(x) : x < sp ? t2(x) : x < hp ? t3(x) : t4(x)) - low) / span;
  const yLp = at(lp);
  const ySp = at(sp);
  const yHp = at(hp);
  return (y) => {
    const raw = low + y * span; // x' of the documentation
    const x =
      y < yLp ? lp + (raw - t2lp) / slope2 : y < ySp ? sp - inverse(-raw) : y < yHp ? sp + inverse(raw) : hp + (raw - t3hp) / slope3;
    return clamp01(Number.isFinite(x) ? x : y < ySp ? 0 : 1);
  };
}
