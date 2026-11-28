import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Says which image the composite step shows of itself once it has run: the one connected here, or the first of a set.",
    "It belongs only inside a composite. It is not a port: nothing leaves through it, and it does nothing itself. A composite shows one image, so of several of these steps the first in layout order counts.",
    "> A composite with a single Output step needs none: it shows the image leaving through that step.",
  ],
};

export const HELP: ToolHelp = {
  live: {
    text: [
      "While a setting that the composite shows is being changed, the picture beside the composite is of this image: the composite's own result, following the slider through every step between the setting and here.",
      "It can be, where each of those steps is one the browser works out exactly: the stretches, Curves, Saturation, Remove green noise, and a Pixel math step whose formula it can work out and that reads no other image. Where one of them is not, the picture is the preview of the setting's own step, as it is with this off.",
      "> Turn it on for a block that is tuned by its result (a palette formula with the colour taken out after it). Leave it off where the preview of a step is something to work on, such as a crop or a histogram.",
    ],
  },
};
