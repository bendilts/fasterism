import type { ToolAbout, ToolHelp } from "../help.ts";
import { RC_ASTRO_COMMON, RC_ASTRO_NEEDED } from "../common/rcastro.ts";

export const ABOUT: ToolAbout = {
  text: [
    "RC Astro's StarXTerminator: takes the stars out of an image with a neural network. The starless image leaves on one port; the stars leave on the other, and are made only while a line leaves it.",
    "On a linear or a stretched image, to work on the nebula and the stars apart and put them together again with Blend images. The stars image also serves as a mask of the stars.",
    RC_ASTRO_NEEDED,
    "**Instead:** Star removal (StarNet), which is free; Separate stars to make the stars smaller in one step.",
  ],
};

export const HELP: ToolHelp = {
  unscreen: {
    title: "Unscreen the stars",
    text: [
      "How the stars image is made. It counts only while a line leaves the Stars port.",
      "- **Off:** the image minus the starless one. Put back by adding: Blend images as a Weighted sum, weights 1 and 1, Divide off (or `I1 + I2` in Pixel math).",
      "- **On:** a layer that gives the image back when it is *screened* onto the starless one: Blend images in Screen mode (or `~(~I1 * ~I2)` in Pixel math).",
      "On is for a stretched image. The stars of a linear image are added back as they are: leave it off there.",
      "! Put the stars back the way they were made. Screening stars made by subtraction, or adding unscreened ones, gives the wrong star brightness.",
    ],
  },
  ...RC_ASTRO_COMMON,
};
