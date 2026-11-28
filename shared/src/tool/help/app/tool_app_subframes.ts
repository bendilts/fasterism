import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";

const ZERO = "0 switches this limit off. A changed limit shows its effect in the step's table at once, from the last run's measurements.";

const VARIABLES =
  "The names are those of the measurements: `FWHM`, `Eccentricity`, `Stars`, `Noise`, `SNRWeight`, `PSFSignalWeight`, `PSFSNR`, `Median`, … Each also comes as `…Min`, `…Max`, `…Median` and `…Sigma` over the measured frames: `FWHMSigma` is how far the frame is from the median, in mean absolute deviations.";

/** A limit relative to the median of the set. */
function relative(what: string, direction: "above" | "below", more: string): FieldHelp {
  return {
    text: [
      `Drops a frame whose ${what} is more than this percentage ${direction} the median of the frames measured: a limit relative to the night, so the same value works across sessions and setups.`,
      more,
      ZERO,
    ],
  };
}

const DETECTION_CACHE =
  "Each frame's measurement is kept by its content and the two star detection settings: changing either measures every frame again; nothing else does.";

export const ABOUT: ToolAbout = {
  text: [
    "Measures every frame of a set (the width and roundness of its stars, how many there are, its noise, its star signal), drops the bad ones by a rule, and gives the rest on, with a weight in their headers if you ask for one.",
    "Put it on the calibrated frames, before Register. After a run the step lists every frame, with why the rule drops it; any frame can be kept or dropped by hand, and a changed limit shows its effect at once, with nothing measured again.",
    "A satellite trail is not for this step to catch: leave it to the rejection of Stack.",
    "**Instead:** the Keep by filters of Stack, which go by what Register measured, drop frames without a step of their own; they show no table and take no decisions by hand.",
  ],
};

export const HELP: ToolHelp = {
  maxFwhm: relative(
    "FWHM (star size)",
    "above",
    "Catches frames out of focus, with poor seeing or bad guiding. The default 30 % is a newcomer's rule, not a documented value.",
  ),
  maxEccentricity: {
    text: [
      "Drops a frame whose eccentricity (how elongated its stars are) is above this: 0 is perfectly round, 0.6 a star whose short width is four fifths of its long one, 0.87 one half as wide as it is long. An absolute limit, unlike the others.",
      "Catches trailing, wind and guiding errors. The default 0.7 drops only clearly elongated frames. It never drops more than half the set: where most frames are above it, the stars were long all night (a tilt, the mount), and the limit used is the median of the set, which the step's table shows. Some optics give elongated stars in every frame: then raise it.",
      "0 switches this limit off.",
    ],
  },
  minStars: relative("star count", "below", "Catches cloud, haze, dew and frames lost to twilight, where most stars disappear."),
  minPsfSignal: relative(
    "PSF signal weight",
    "below",
    "PSF signal weight is the light of the frame's bright stars against its noise and the size of its stars, in one figure. It falls with haze and cloud, with a bright sky, and with poor seeing, focus and guiding: the limit that catches thin cloud the star count misses.",
  ),
  maxNoise: relative(
    "noise",
    "above",
    "Off by default. Noise rises with sky brightness (Moon, twilight, light pollution); for frames of one exposure it can catch the bright ones.",
  ),
  approval: {
    title: "Approval expression",
    text: [
      "A condition every frame must also meet besides the limits above: `FWHMSigma < 2 && Stars > 100`. Empty: none.",
      VARIABLES,
      "FWHM is in arcseconds here when the image scale is known (see Image scale), in pixels otherwise. `Weight` is the frame's value of the weighting expression.",
      "> The limits above handle the common cases: use this for what they cannot say.",
    ],
  },
  weighting: {
    title: "Weights",
    text: ["Whether the approved frames carry a weight on to Stack."],
    options: {
      none: "The approved frames are passed on as they are. Stack weighs them itself, if its Weighting says so, or not at all. The default and usually all that is needed.",
      keyword:
        "The approved frames are passed on as copies with the weighting expression's value in the Weight keyword of their headers. Set the Weighting of the Stack step to Weights of Select subframes.",
    },
  },
  weightExpression: {
    title: "Weighting expression",
    text: [
      "A formula for each frame's weight, with the same names as the approval expression. The weights are scaled so the best approved frame has 1. Empty is `PSFSignalWeight`.",
      "Written into the frames only with Weights set to the header keyword; it is also `Weight` in the approval expression.",
      "> `PSFSignalWeight` already covers star signal, sharpness and noise; hand-built FWHM and noise formulas are seldom better.",
    ],
  },
  weightKeyword: {
    text: [
      "The FITS keyword the weight is written under: up to 8 letters, digits, `-` and `_`.",
      "Leave it at STACKCNT: it is the one number in a frame's header that Siril's stack weighs by, and the weight is written there as a whole number of thousandths. Under any other keyword the weight is written as it is, for other programs to read; Stack does not see it.",
      "Siril keeps the keyword when it saves a frame it has worked on, so the weighted frames can be registered before they are stacked.",
    ],
  },
  subframeScale: {
    title: "Image scale (arcseconds per pixel)",
    text: [
      "Shows FWHM in arcseconds in the table and the expressions. 0 works it out for each frame from its `XPIXSZ` and `FOCALLEN` keywords; without them, FWHM stays in pixels.",
      "Only how FWHM is shown and compared: the measuring and the relative limits are the same in either unit.",
    ],
  },
  sensitivity: {
    title: "Star detection sensitivity",
    text: [
      "How faint a star is still found when each frame is measured: a source has to stand so many times the noise above the sky, 10 times at 0, 5 times at the default 0.5, and 2.5 times at 1. **Higher finds more, fainter stars.**",
      "Raise it for sparse fields and short frames in which too few stars are found; lower it where noise is taken for stars.",
      DETECTION_CACHE,
    ],
  },
  structureLayers: {
    title: "Star detection structure layers",
    text: [
      "How coarsely the sky background is followed before stars are looked for: on a mesh that doubles with every layer, 64 pixels wide at the default 5. What is wider than the mesh is taken for background, not for a star.",
      "The default suits most frames. Raise it for strongly oversampled frames with large, soft stars; lower it where nebulosity or a steep gradient is taken for stars.",
      DETECTION_CACHE,
    ],
  },
  overrides: {
    title: "Kept or dropped by hand",
    text: [
      "Frames kept or dropped whatever the limits and the expression say. Filled by the step's table and the frame viewer (keys K, D, R): you seldom edit it directly.",
      "A frame is recognized by its content, or by its file name if it was calibrated again after an upstream change.",
    ],
  },
};
