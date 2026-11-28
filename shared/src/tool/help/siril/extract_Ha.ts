import type { ToolAbout, ToolHelp } from "../help.ts";
import { BAYER_PATTERN_FROM_HEADER } from "../common/channels.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes the pixels behind the red filters out of a colour camera's raw frame and gives them as one greyscale image of half the width and height: the Hα of a frame taken through an Hα or a dual-band filter.",
    "Only a quarter of such a sensor's pixels see Hα, and debayering would mix the others in. Run this over the calibrated frames before they are debayered (Calibrate with Debayer off; the step takes a set), then register and stack what it gives like the frames of a mono camera.",
    `! ${BAYER_PATTERN_FROM_HEADER}`,
    "**Instead:** Extract Hα and OIII (CFA) behind a dual-band filter, for the OIII as well; Split CFA channels for all four pixels of the pattern.",
  ],
};

export const HELP: ToolHelp = {
  upscale: {
    title: "Upscale to the size of the sensor",
    text: [
      "Enlarges the result two times, to the width and height of the frame it came from, so that it fits other images of that sensor at full size.",
      "Off keeps the pixels as they were measured, at half size: what to register and stack. Enlarging adds no detail.",
    ],
  },
};
