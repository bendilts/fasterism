import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Brings the levels of the image onto those of a reference with a straight line fitted between the two: the image is multiplied by one factor and has one offset added, so that its background and its signal sit where the reference's do.",
    "For channels before they are combined (narrowband channels onto the strongest, colour channels onto each other), and for images that are to be blended or compared. Both should be linear, and they must be registered to each other and of one size: the fit pairs them pixel by pixel.",
    "! With limits that leave fewer than two reference pixels Siril fits nothing, and the image passes through unchanged without an error.",
    "**Instead:** Photometric or Spectrophotometric colour calibration for the balance of a colour image; Sky matching for the frames of a stack.",
  ],
};

export const HELP: ToolHelp = {
  low: {
    title: "Ignore reference pixels below",
    text: [
      "Pixels of the reference darker than this value (on the scale 0 to 1) are left out of the fit, with the pixels of the image at the same places.",
      "0 keeps everything. Raise it a little above 0 to keep out the black borders that registration leaves.",
    ],
  },
  high: {
    title: "Ignore reference pixels above",
    text: [
      "Pixels of the reference brighter than this value are left out. The default 0.92 is Siril's: it keeps saturated star cores, which no straight line fits, out of the fit.",
      "It must be above the lower limit, or the step fails. On a linear reference nearly every pixel is far below it, which is as it should be.",
    ],
  },
};
