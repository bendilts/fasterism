import type { ToolAbout, ToolHelp } from "../help.ts";
import { BAYER_PATTERN_FROM_HEADER } from "../common/channels.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes a colour camera's raw frame apart into four greyscale images of half its width and height, one for each of the four places of the Bayer pattern: on an RGGB sensor red, the two greens and blue.",
    "To work on the four separately before the frame is debayered and put them back with Merge CFA channels, or to treat them as four mono frames. Give it calibrated frames that were not debayered. It has no settings.",
    `! Which output holds which colour follows from the sensor's pattern. ${BAYER_PATTERN_FROM_HEADER}`,
    "**Instead:** Extract Hα (CFA), Extract Hα and OIII (CFA) or Extract green (CFA) where only those are wanted; Channel extraction for an image already in colour.",
  ],
};

export const HELP: ToolHelp = {};
