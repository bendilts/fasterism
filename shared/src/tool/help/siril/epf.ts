import type { ToolAbout, ToolHelp } from "../help.ts";
import { amount } from "../common/filters.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Smooths the image where neighbouring pixels differ little and leaves it alone where they differ much: the noise of even areas goes, edges stay. It is Siril's guided filter.",
    "For the noise of a background, or to clean a mask without softening its edges. With an image on Guide image the edges are taken from that image instead of from the image itself: a clean luminance can guide the smoothing of noisy colour.",
    "! The guide must have the image's width and height, and a colour guide for a greyscale image stops Siril outright. Siril's bilateral filter is not offered: version 1.4.4 gives up in the middle of it.",
    "**Instead:** Denoise (NL-Bayes) or NoiseXTerminator for the noise of a picture; Gaussian blur where no edge has to be kept.",
  ],
};

export const HELP: ToolHelp = {
  diameter: {
    title: "Diameter (px)",
    text: [
      "The width of the neighbourhood the filter looks at round each pixel.",
      "Larger smooths over larger patches and takes longer: Siril warns that above 20 it gets expensive. Start from the default.",
    ],
  },
  intensitySigma: {
    title: "Smooth differences below (sigma)",
    text: [
      "How large a difference between neighbouring pixels still counts as noise, on the image's own scale of 0 to 1. Differences well above it are taken for edges and kept.",
      "Raise it to smooth more, at the risk of real faint detail; lower it to protect detail. It belongs a little above the noise of an even patch of the image, so a linear image needs a far smaller value than a stretched one.",
      "The step turns it into the scale Siril's command takes.",
    ],
  },
  modulation: amount("the filtered image"),
};
