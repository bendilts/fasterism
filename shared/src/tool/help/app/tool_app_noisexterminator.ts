import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";
import { RC_ASTRO_COMMON, RC_ASTRO_NEEDED } from "../common/rcastro.ts";

/** One of the strengths: `of` is what it is the strength for, `when` which of the two separations it is used with. */
function strength(of: string, when: string): FieldHelp {
  return {
    text: [`How much of ${of} is taken out, from 0 to 1. The default 0.9 is the tool's own.`, `Used ${when}.`],
  };
}

export const ABOUT: ToolAbout = {
  text: [
    "RC Astro's NoiseXTerminator: noise reduction by a neural network trained on astronomical images.",
    "On a linear image after deconvolution, or on a stretched one; a mask on the step keeps it to the background. One strength does for most images. The two separations split it up: brightness against colour, fine grain against coarse blotches, or all four.",
    RC_ASTRO_NEEDED,
    "**Instead:** Denoise (NL-Bayes), which Siril has built in; Edge-preserving filter or Median filter for something simple through a mask.",
  ],
};

export const HELP: ToolHelp = {
  denoise: {
    text: [
      "How much of the noise the network finds is taken out, from 0 to 1. The default 0.9 is the tool's own.",
      "Lower it if the result looks waxen: some grain left in reads as more natural than none. Used while both separations are off.",
    ],
  },
  enable_color_separation: {
    title: "Intensity/colour separation",
    text: [
      "Treats the noise of brightness and the noise of colour separately, each with a strength of its own.",
      "Colour noise can usually be taken out harder than brightness noise before the image suffers. Nothing to gain on a greyscale image.",
    ],
  },
  enable_frequency_separation: {
    title: "Frequency separation",
    text: [
      "Treats fine noise (high frequency: grain from pixel to pixel) and coarse noise (low frequency: blotches) separately, each with a strength of its own, divided at the HF/LF scale.",
      "For blotchy backgrounds that one strength either leaves or over-smooths.",
    ],
  },
  denoise_intensity: strength("the noise of brightness", "with intensity/colour separation on and frequency separation off"),
  denoise_color: strength("the noise of colour", "with intensity/colour separation on and frequency separation off"),
  denoise_high_freq: strength("the fine noise", "with frequency separation on and intensity/colour separation off"),
  denoise_low_freq: strength("the coarse noise", "with frequency separation on and intensity/colour separation off"),
  denoise_intensity_high_freq: strength("the fine noise of brightness", "with both separations on"),
  denoise_intensity_low_freq: strength("the coarse noise of brightness", "with both separations on"),
  denoise_color_high_freq: strength("the fine noise of colour", "with both separations on"),
  denoise_color_low_freq: strength("the coarse noise of colour", "with both separations on"),
  frequency_scale: {
    title: "HF/LF scale (px)",
    text: [
      "The size in pixels at which fine noise ends and coarse noise begins, for the frequency separation. The default 5 is the tool's own.",
      "Raise it when the blotches to be treated as coarse are larger than that.",
    ],
  },
  iterations: {
    text: ["How many times the network goes over the image, from 1 to 5. The default 2 is the tool's own; more passes take longer."],
  },
  ...RC_ASTRO_COMMON,
};
