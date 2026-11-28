import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Blurs the image with a Gaussian of the width you give.",
    "Mostly for masks: a softened edge makes whatever is done through the mask fade out instead of ending at a line. Also a building block: a blurred copy to subtract or divide by in Pixel math. On a picture it only loses detail.",
    "**Instead:** Unsharp mask is this blur used to sharpen; Edge-preserving filter smooths without crossing edges; Median filter removes specks without spreading them.",
  ],
};

export const HELP: ToolHelp = {
  sigma: {
    title: "Sigma (px)",
    text: [
      "The width of the blur: the standard deviation of the Gaussian, in pixels. A point of light is spread into a blob about 2.35 times this wide at half its height.",
      "A few pixels soften the edge of a mask. Tens of pixels leave only the large-scale light.",
    ],
  },
};
