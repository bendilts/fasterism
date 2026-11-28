import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";

const NEEDS_REGISTERED =
  "It goes by what Register measured of each frame: frames that do not come from a Register step fail the step, which says so.";

/** A filter on what registration measured: `what` is measured, `kept` says which side is the better one. */
function keep(what: string, kept: string, more: readonly string[] = []): FieldHelp {
  return {
    text: [
      `Stacks only the frames that pass by ${what}; ${kept}. Empty stacks them all.`,
      "- `3.5`: the worst value a frame may have and still be stacked.",
      "- `90%`: the best 90 % of the frames.",
      "- `2k`: the frames no worse than 2 sigma from the mean of the set.",
      ...more,
      `! ${NEEDS_REGISTERED}`,
    ],
  };
}

export const ABOUT: ToolAbout = {
  text: [
    "Makes one image of a set of frames, with Siril: their mean with the outlying pixels rejected, or their median, sum, minimum or maximum.",
    "Used twice over in a workflow: for the master bias, dark and flat from their frames, and for the registered light frames. The step says how many frames were stacked and how much was rejected, and gives the low and high rejection maps on ports of their own while a line leaves them.",
    "- **Bias and darks:** Normalization None.",
    "- **Flats:** Multiplicative.",
    "- **Lights:** registered first; Additive with scaling, or None after Sky matching.",
    "Pixels at exactly 0 (the empty borders of registered frames) are left out of the rejection, the normalization and the weights.",
    "! FITS frames only. Weighting by FWHM or by stars, and every Keep by filter, need frames that come from Register (Sky matching hands on what Register measured).",
    "**Instead:** nothing else here stacks.",
  ],
};

export const HELP: ToolHelp = {
  method: {
    text: ["How the frames are made one."],
    options: {
      rej: "The mean of each pixel over the frames, after the rejection has thrown out what stands apart (satellites, aircraft, cosmic rays, hot pixels). The least noise of all, and the one for lights and for masters of many frames.",
      med: "The median of each pixel: sturdy with nothing to set, and somewhat noisier than a mean. For masters of few frames.",
      sum: "The sum, scaled so that the brightest pixel is white. Nothing is normalized and nothing rejected: for planetary and lucky-imaging sets.",
      min: "The darkest value of each pixel: what every frame has in common, the black borders of a registered set among it.",
      max: "The brightest value of each pixel: star trails, or a look at everything that crossed the field.",
    },
  },
  rejection: {
    text: [
      "With Average with rejection: how a pixel of one frame is told to be an outlier among the same pixel of the other frames. The status line gives the share rejected low and high.",
    ],
    options: {
      auto: "Chosen by how many frames there are, with Siril's usual limits for each: percentile clipping (0.2 and 0.1) for fewer than 6, generalized ESD (0.3 and 0.05) for 50 and more, Winsorized sigma clipping (3 and 3) between. The two limits below are then not used.",
      winsorized:
        "Sigma clipping with a sigma that the outliers themselves cannot inflate. Siril's default, and the one to start from for an ordinary set of lights.",
      sigma: "A pixel further from the median than so many standard deviations is rejected, and that is repeated until nothing more goes.",
      mad: "As sigma clipping, with the median absolute deviation in place of the standard deviation. Siril's documentation suggests it for noisy sets and for drizzled frames of a colour camera.",
      median: "As sigma clipping, but a rejected pixel is replaced by the median and not left out.",
      linear:
        "A straight line is fitted through the values of each pixel, and what lies far off the line is rejected. For large sets, and where the sky's brightness drifted through the session.",
      generalized:
        "The generalized ESD test, which looks for several outliers at once. For large sets: 50 frames and more. Its two limits are no sigma.",
      percentile:
        "One pass: a pixel further from the median than a fraction of the median is rejected. For very small sets, where no sigma means much. Its two limits are fractions.",
      none: "No rejection: a plain mean. Only for frames with nothing in them to reject.",
    },
  },
  sigmaLow: {
    title: "Low limit",
    text: [
      "How far below the others a pixel may be before it is rejected. What the number is depends on the rejection:",
      "- **The sigma clippings and linear fit:** a number of sigma. 3 is the usual start.",
      "- **Percentile clipping:** a fraction of the median, between 0 and 1. Siril starts from 0.2.",
      "- **Generalized ESD:** the largest share of the frames that may be outliers at one pixel, between 0 and 1. Siril starts from 0.3.",
      "Lower rejects more: more of what is wrong, and more good data with it. Not used with the rejection chosen by the number of frames.",
      "! The default 3 suits the sigma clippings alone: with percentile clipping or ESD chosen by hand the step fails until both limits are fractions. And 0 does not switch a side off: it rejects everything on that side of the median.",
    ],
  },
  sigmaHigh: {
    title: "High limit",
    text: [
      "How far above the others a pixel may be before it is rejected: the side on which satellites, aircraft and cosmic rays are.",
      "- **The sigma clippings and linear fit:** a number of sigma. 3 is the usual start.",
      "- **Percentile clipping:** a fraction of the median, between 0 and 1. Siril starts from 0.1.",
      "- **Generalized ESD:** the significance of the test, between 0 and 1. Siril starts from 0.05.",
      "Lower the sigma if trails survive in the stack; the rejection maps show what was thrown out, and where. Not used with the rejection chosen by the number of frames.",
    ],
  },
  normalization: {
    text: [
      "How the frames are brought to one level, each against the reference frame, before they are compared and averaged. Without it a frame taken under a brighter sky has its whole sky rejected as an outlier. Only the mean and the median are normalized.",
    ],
    options: {
      addscale:
        "The backgrounds are matched by adding an offset, and the spread of the frames by a factor. Siril's default, and the one for lights.",
      mulscale: "The backgrounds are matched by a factor, and the spread as well.",
      add: "An offset alone.",
      mul: "A factor alone. The one for flats, which are frames to divide by.",
      none: "Nothing. The one for bias and dark frames, whose level is the very thing being measured.",
    },
  },
  fastNormalization: {
    title: "Faster normalization estimators",
    text: [
      "Works the level and the spread of each frame out from its median and its median absolute deviation, which is quicker than Siril's usual estimator and gives way to outliers a little more easily.",
      "For very long sets, where the normalization takes most of the time. Nothing to do with Normalization at None.",
    ],
  },
  weighting: {
    text: ["With Average with rejection: whether better frames count for more in the mean."],
    options: {
      none: "Every frame counts alike.",
      noise:
        "Frames with less noise in their background count for more. It needs a normalization: with Normalization at None, Siril leaves the weights out without stopping.",
      wfwhm: `Frames with a better weighted FWHM (the width of their stars, corrected for how many stars they have against the reference) count for more: sharp, clear frames. ${NEEDS_REGISTERED}`,
      nbstars: `Frames in which more stars were found count for more: a clear sky. ${NEEDS_REGISTERED}`,
      nbstack:
        "Each frame counts by the number under STACKCNT in its header. Select subframes writes its weights there when it is told to write them; in frames that are stacks themselves it is the number of frames that went into each.",
    },
  },
  outputNormalization: {
    title: "Normalize the result to 0–1",
    text: [
      "Spreads the result out so that it fills the range from 0 to 1. Only for the mean and the median: Siril passes over it otherwise.",
      "! Off for a master bias, dark or flat, which must keep its levels. On a stack of lights it changes the levels and nothing else.",
    ],
  },
  equalizeRgb: {
    title: "Equalize the colour channels",
    text: [
      "For colour frames: the normalization brings the backgrounds of red, green and blue to one level, so that the stack has a neutral sky.",
      "Worth having where no colour calibration follows. Leave it off before Photometric or Spectrophotometric colour calibration, which do the same with better reason. Only the mean and the median, with a normalization.",
    ],
  },
  feather: {
    title: "Feather frame edges (px)",
    text: [
      "Fades each frame out over this many pixels from its edges before it is averaged in, so that frames which do not cover the whole field leave no seams. 0 is off. Only with Average with rejection.",
      "For mosaics, and for sets with much dither or rotation between the frames. Every frame gets a mask of its own, which takes time.",
    ],
  },
  filterFwhm: keep("the FWHM of its stars, in pixels", "smaller is better"),
  filterWeightedFwhm: keep(
    "its weighted FWHM (the FWHM, made worse for a frame that has fewer stars than the reference)",
    "smaller is better",
    ["It throws out hazy frames that a plain FWHM lets through."],
  ),
  filterRoundness: keep("the roundness of its stars, from 0 to 1", "rounder, nearer 1, is better", ["It throws out trailed frames."]),
  filterBackground: keep("the level of its sky background", "darker is better", [
    "It throws out frames taken in moonlight, twilight or through cloud.",
  ]),
  filterStars: keep("the number of stars found in it", "more is better", ["It throws out frames taken through cloud."]),
};
