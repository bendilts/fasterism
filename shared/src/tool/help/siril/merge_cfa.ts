import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Puts four greyscale images back together as the pixels of a Bayer pattern: one raw frame of twice their width and height, ready to be debayered.",
    "The other half of Split CFA channels: split a frame, work on its four parts, and merge them here. All four are needed, of one size, and on the ports they left the split by: CFA 0 back on CFA 0.",
    "! The result is a raw frame, not a colour image: it still has to be debayered.",
    "**Instead:** Channel combination to make a colour image of three greyscale ones.",
  ],
};

export const HELP: ToolHelp = {
  bayerPattern: {
    text: [
      "The pattern the merged frame is said to have: which colour sits at each of the four places, read along the first two rows.",
      "Choose the pattern of the frames the four images were split from. Another one gives a frame that debayers to wrong colours.",
    ],
  },
};
