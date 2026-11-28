import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Multiplies an image by one factor, so that a level of its histogram (the brightest 0.1 % by default) lands on a chosen value. Nothing is stretched: a linear image stays linear.",
    "Its use: the stars a star removal separated, before their own stretch. How bright they arrive follows the masters they came from, so a stretch with settings of its own gives big bright stars on one image and faint ones on the next; brought to one level first, the same stretch gives the same stars.",
    "> The status line says the factor and the level it was found at.",
    "**Instead:** Pixel math, for a factor chosen by hand.",
  ],
};

export const HELP: ToolHelp = {
  percentile: {
    title: "The level of",
    text: [
      "Which level of the image is brought to the value below: the one with this share of the pixels under it, of the mean of the channels. 99.9 is the brightest 0.1 %, which in a stars image is the stars' cores and not the black between them.",
    ],
  },
  level: {
    title: "Brought to",
    text: [
      "The value that level is brought to. 0.0024 puts the stars a star removal separates from a linear master where a gentle stretch of its own brings them back at a natural size and brightness; change it once for a look, and it holds from one image to the next.",
    ],
  },
};
