import type { ToolAbout, ToolHelp } from "../help.ts";
import { amount } from "../common/filters.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Replaces every pixel by the median of the square of pixels round it: single pixels that stand out (hot pixels, salt-and-pepper noise) disappear, and with larger squares everything fine does.",
    "A simple tool for impulse noise, and for cleaning specks out of a mask. On a picture it costs small stars and detail quickly: use the smallest size, an amount below 1, or a mask.",
    "**Instead:** Cosmetic correction for hot and cold pixels alone; Denoise (NL-Bayes) or NoiseXTerminator for the noise of a picture; Gaussian blur to soften a mask.",
  ],
};

export const HELP: ToolHelp = {
  kernelSize: {
    title: "Size",
    text: [
      "The square the median is taken over, from 3 × 3 to 15 × 15 pixels.",
      "3 × 3 removes single odd pixels and little else. Every size up smooths more and takes small stars with it.",
    ],
  },
  modulation: amount("the filtered image"),
};
