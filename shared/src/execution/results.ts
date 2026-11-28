// What a run of a step measured, beside the files it gave: the numbers that say how the run went (how much a
// stack rejected, which frames registered and how sharp they are, what a sky matching found of each frame). The
// worker's operation hands them back with its outputs (`results`, server/worker), the engine keeps them in the
// step's cache record, and they come with the step's status like its status line: the editor shows them on the
// step, and an assistant reads them to judge a run.
//
// A step whose operation measures nothing has none, and so has a step run over a set (one run on each image).
import {
  isArray,
  isBoolean,
  isEqual,
  isNullable,
  isNumber,
  isObject,
  isOption,
  isSome,
  isString,
  type ValidatedType,
} from "../validator.ts";
import { isSubframeResults } from "./subframes.ts";

/** The share of the pixels of one channel that a stack rejected as too dark and as too bright, as fractions (0.00807 is 0.807 %). */
export const isRejectedShare = isObject({ low: isNumber, high: isNumber });
export type RejectedShare = ValidatedType<typeof isRejectedShare>;

/** A stack (Stack): what Siril says of it. */
export const isIntegrationResults = isObject({
  kind: isEqual("integration"),
  /** The rejection it was done with, as Siril names it ("winsorized sigma clipping"); null for none said. */
  rejection: isNullable(isString),
  /** One for each channel; none for a stack without rejection. */
  rejected: isArray(isRejectedShare),
  /** How many frames went into the stack, of how many arrived (frames can be left out by a filter). */
  stacked: isNumber,
  total: isNumber,
  /** The background noise of the result as Siril estimates it, one for each channel, in the image's 0–1 range; null if it said none. */
  noise: isNullable(isArray(isNumber)),
});
export type IntegrationResults = ValidatedType<typeof isIntegrationResults>;

/** A registration (Register): what was measured of each frame as its stars were found, and whether it could be aligned. */
export const isRegistrationResults = isObject({
  kind: isEqual("registration"),
  /** The file name of the frame the others were aligned to; null if nothing says. */
  reference: isNullable(isString),
  frames: isArray(
    isObject({
      name: isString,
      registered: isBoolean,
      /** The full width at half maximum of its stars, in pixels; its stars' roundness (1 is round); how many stars; its background level. */
      fwhm: isNullable(isNumber),
      roundness: isNullable(isNumber),
      stars: isNullable(isNumber),
      background: isNullable(isNumber),
    }),
  ),
});
export type RegistrationResults = ValidatedType<typeof isRegistrationResults>;

/**
 * A sky matching: the reference whose sky every frame was given, and what was found of each frame against the
 * common image (server/worker/ops_skymatch.py says how).
 */
export const isSkyMatchResults = isObject({
  kind: isEqual("skymatch"),
  /** The file name of the frame (or the image on the step's reference input) whose sky the frames were given. */
  reference: isString,
  /** Whether that frame was chosen by the step (the one whose sky is the most like all of theirs), or arrived on its reference input. */
  chosen: isBoolean,
  frames: isArray(
    isObject({
      name: isString,
      /** Whether this is the reference. */
      reference: isBoolean,
      /** One for each channel: how bright the frame shows what is in the sky against the common image (1 the same); null where it was not matched (the setting is off) or could not be measured (nothing stands out from the noise). */
      transparency: isArray(isNullable(isNumber)),
      /** One for each channel: the least and the greatest of the sky surface taken off the frame, in the image's 0–1 range. */
      skyLow: isArray(isNumber),
      skyHigh: isArray(isNumber),
      /** One for each channel: the scatter left after the fit over that of noise alone (1: nothing but noise left); null where it could not be said. */
      residual: isArray(isNullable(isNumber)),
    }),
  ),
  /** The frames that could not be matched, each with why: they are not among what the step gives. */
  leftOut: isOption(isArray(isObject({ name: isString, reason: isString }))),
});
export type SkyMatchResults = ValidatedType<typeof isSkyMatchResults>;

/** A colour calibration (photometric or spectrophotometric): the factors it multiplied red, green and blue by. */
export const isColourCalibrationResults = isObject({
  kind: isEqual("colour-calibration"),
  whiteBalance: isArray(isNumber),
  /** How many stars it used; null if it did not say. */
  stars: isNullable(isNumber),
});
export type ColourCalibrationResults = ValidatedType<typeof isColourCalibrationResults>;

/** Measure PSF: the stars' profile. */
export const isPsfResults = isObject({
  kind: isEqual("psf"),
  /** The FWHM in pixels: the geometric mean of the FWHM along and across the major axis, and those two. */
  fwhm: isNumber,
  along: isNumber,
  across: isNumber,
  /** The angle of the major axis, in degrees. */
  theta: isNumber,
  model: isSome(isEqual("gaussian"), isEqual("moffat")),
  /** The exponent of a Moffat profile; null for a Gaussian. */
  beta: isNullable(isNumber),
  /** How many stars it was measured on. */
  stars: isNumber,
});
export type PsfResults = ValidatedType<typeof isPsfResults>;

/** Auto crop: the size of the image, and the edges of what was kept of it, in pixels from its upper left corner. */
export const isAutoCropResults = isObject({
  kind: isEqual("autocrop"),
  width: isNumber,
  height: isNumber,
  left: isNumber,
  top: isNumber,
  right: isNumber,
  bottom: isNumber,
});
export type AutoCropResults = ValidatedType<typeof isAutoCropResults>;

export const isStepResults = isSome(
  isIntegrationResults,
  isRegistrationResults,
  isSkyMatchResults,
  isColourCalibrationResults,
  isPsfResults,
  isAutoCropResults,
  isSubframeResults,
);
export type StepResults = ValidatedType<typeof isStepResults>;
