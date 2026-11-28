import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Sharpens by adding to the image the difference between it and a blurred copy of itself: result = image × (1 + amount) − blurred × amount.",
    "A quick last touch on a stretched image, best through a mask that keeps it off the background and the stars. It raises the contrast of edges about as wide as the blur; it restores nothing.",
    "! It overshoots: dark rims round stars, bright ones along dark lanes, and values past white and black. Noise is sharpened with everything else.",
    "**Instead:** Wavelet sharpening for several scales at once; Deconvolution or BlurXTerminator on linear data; Local contrast (CLAHE) for large structure.",
  ],
};

export const HELP: ToolHelp = {
  sigma: {
    title: "Sigma (px)",
    text: [
      "The width of the blur (the standard deviation of its Gaussian, in pixels): the size of detail that is brought out.",
      "A pixel or two sharpens fine detail, and noise; larger values raise the contrast of bigger structure.",
    ],
  },
  amount: {
    text: [
      "How much of the difference is added. 0 leaves the image as it is; 1 doubles the contrast of what the blur took away.",
      "Raise it until rims just begin to show round stars, then go back a little.",
    ],
  },
};
