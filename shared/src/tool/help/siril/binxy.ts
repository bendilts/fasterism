import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Makes one pixel of every square of pixels, as a camera bins: with 2, every 2 × 2 becomes one, their mean or their sum.",
    "For oversampled images: fewer, less noisy pixels, with nothing interpolated. An image binned no longer fits one that is not: bin everything that is to be combined, or nothing.",
    "! The sum of a square can pass white. The mean keeps the image's levels, and is what the step does unless told otherwise.",
    "**Instead:** Resample for any other factor, or for a size in pixels.",
  ],
};

export const HELP: ToolHelp = {
  factor: {
    title: "Pixels a side",
    text: [
      "The side of the square that becomes one pixel: 2 halves the width and the height, 3 makes a third of them.",
      "Averaging the pixels of a square lowers the noise by about this factor: a square of 2 × 2 has four pixels, and four halve it.",
    ],
  },
  sum: {
    title: "Sum the pixels",
    text: [
      "Off, the new pixel is the mean of the square: the image stays as bright as it was.",
      "On, it is their sum, as a CCD bins on the chip: the image gets brighter by the number of pixels in the square, and its bright parts end above white. Only for data that is rescaled afterwards.",
    ],
  },
};
