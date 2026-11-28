import type { ToolAbout, ToolHelp } from "../help.ts";
import { BAYER_PATTERN_FROM_HEADER } from "../common/channels.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes a colour camera's raw frame, taken through a dual-band filter, apart into its Hα (the red pixels) and its OIII (the green and blue pixels), each a greyscale image.",
    "Green and blue are first brought to one level, as both see the same OIII, and the place of each red pixel is filled in from its neighbours: the OIII comes out at the size of the frame, the Hα at half of it. Run the step over the calibrated frames before they are debayered, register and stack the two sets like mono frames, and combine them with Channel combination.",
    `! ${BAYER_PATTERN_FROM_HEADER}`,
    "**Instead:** Extract Hα (CFA) for the Hα alone; Split CFA channels for the four pixels of the pattern untouched.",
  ],
};

export const HELP: ToolHelp = {
  resample: {
    title: "Sizes",
    text: [
      "The Hα has half the width and height of the OIII as they are extracted. This says which of them is resized so that the two fit each other.",
    ],
    options: {
      ha: "The Hα is enlarged two times, to the size of the OIII and of the sensor. The default.",
      oiii: "The OIII is reduced to half, the size of the Hα: smaller images, and no pixels made up.",
      none: "Neither: the OIII is twice the size of the Hα. They cannot be combined until one is resized (Resample), but nothing is interpolated before stacking.",
    },
  },
};
