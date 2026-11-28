import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Makes the sky of a linear colour image grey: each channel is lowered by the median of its background, measured in a region of plain sky, and raised by the least of the three, so the sky's colour is gone and nothing is pushed below black.",
    "Choose a region of sky with no nebulosity in it: a corner, often. Without one the whole image is measured, which is right only where sky fills most of the frame; on a frame full of nebula it makes the nebula's average colour grey instead.",
    "After the channels are combined and the gradient is out, before the stretch. The step shows its result live beside it, with the background it finds in each channel, and its picture can be of a step after it instead (green removal, a stretch), set on the grey sky.",
    "**Instead:** Photometric or spectrophotometric colour calibration, which neutralizes the background too, for broadband images.",
  ],
};

export const HELP: ToolHelp = {
  left: { title: "Region: left", text: ["The left edge of the region of sky, in pixels from the left of the image."] },
  top: { title: "Region: top", text: ["The top edge of the region of sky, in pixels from the top of the image as it is shown."] },
  width: { title: "Region: width", text: ["How wide the region is, in pixels. 0 (or a height of 0) measures the whole image."] },
  height: { title: "Region: height", text: ["How tall the region is, in pixels. 0 (or a width of 0) measures the whole image."] },
  low: {
    title: "Background above",
    text: ["Pixels of the region at or below this are not background: the empty borders of a registered frame."],
  },
  high: {
    title: "Background below",
    text: [
      "Pixels of the region at or above this are not background (stars, the subject). 0.1 is far above a linear sky, and below most bright subjects.",
    ],
  },
};
