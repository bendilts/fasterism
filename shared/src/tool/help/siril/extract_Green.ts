import type { ToolAbout, ToolHelp } from "../help.ts";
import { BAYER_PATTERN_FROM_HEADER } from "../common/channels.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes the green pixels out of a colour camera's raw frame: the two greens of every group of four are averaged into one pixel of a greyscale image at half the width and height.",
    "For measuring rather than for pictures (photometry of a star, the quality of a frame): green is where such a sensor is most sensitive, averaging two pixels lowers the noise, and nothing is interpolated. Give it calibrated frames that were not debayered. It has no settings.",
    `! ${BAYER_PATTERN_FROM_HEADER}`,
    "**Instead:** Split CFA channels for the two greens separately, with red and blue; Channel extraction for the green of an image that is already in colour.",
  ],
};

export const HELP: ToolHelp = {};
