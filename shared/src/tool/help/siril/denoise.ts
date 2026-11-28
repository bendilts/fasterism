import type { ToolAbout, ToolHelp } from "../help.ts";
import { amount } from "../common/filters.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Reduces noise with Siril's non-local Bayesian filter (NL-Bayes). It measures the noise of the image itself and averages patches that look alike, so there is no strength to set: only how much of the result is taken.",
    "Best on a linear image, before sharpening or deconvolution change the character of the noise; it works on a stretched one too, less well. The plain filter is for stacks; the variance stabilised variant is for single frames.",
    "! It is made for fine, even noise. Blotches of colour and the noise of debayered frames respond less.",
    "**Instead:** NoiseXTerminator, a network trained on astronomical images; Edge-preserving filter or Median filter for something simple through a mask.",
  ],
};

export const HELP: ToolHelp = {
  modulation: amount("the denoised image"),
  method: {
    title: "Variant",
    text: ["What is done besides the filter itself. Only one of them at a time: Siril has it so."],
    options: {
      standard: "The filter alone. The default, and usually all that is needed.",
      da3d: "A second filter (DA3D) refines the result of the first, using it as its guide: a little more detail and fewer steps in smooth gradients, for more time.",
      sos: "The filter is run several times, each time on its last result with a little of the noisy image mixed back in (SOS boosting). Worth trying when the plain filter leaves marks in the background.",
      vst: "The image is first transformed so that noise which grows with brightness (photon noise) becomes even, then filtered, then transformed back. For single, photon-starved frames; on a stack it usually gains nothing.",
    },
  },
  sosIterations: {
    title: "SOS iterations",
    text: ["How many times the SOS variant runs the filter. The default 3 is Siril's; each one takes as long as the plain filter."],
  },
  sosRho: {
    title: "SOS: noisy image mixed in",
    text: [
      "How much of the noisy image is mixed into the result between two runs of the SOS variant, as a share between 0 and 1.",
      "The default 0.2 is Siril's. Keep it low: with high values the runs may never settle.",
    ],
  },
  independentChannels: {
    title: "Each channel on its own",
    text: [
      "Denoises red, green and blue each by itself instead of together. Slower.",
      "For the rare colour image that comes out with blocky coloured patches. Off otherwise.",
    ],
  },
  cosmetic: {
    title: "Remove hot and cold pixels first",
    text: [
      "Before the filter, single pixels that stand far out from their neighbours are replaced by the median round them. Such pixels mislead the filter and leave marks.",
      "Leave it on: it does no harm on an image that was cleaned already.",
    ],
  },
};
