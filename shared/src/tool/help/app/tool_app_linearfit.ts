import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Brings an image to the levels of a reference with one factor and one offset: the straight line that maps its pixels onto the reference's, pixel against pixel, fitted by least absolute deviation, which the bulk of the pixels decides and their noise does not flatten (Siril's Linear match fits by least squares, whose slope the noise of a faint channel pulls down).",
    "Use it to match OIII and SII to Hα before a palette combines them. The fit follows the bulk of the pixels, so the noise of a faint master does not flatten the line, as it flattens Linear match's least-squares line: a weak channel keeps its share of the colour.",
    "Image and reference have to be registered and of one size, and both linear.",
    "**Instead:** Linear match (Siril's own, least squares).",
  ],
};

export const HELP: ToolHelp = {
  rejectLow: {
    title: "Ignore pixels at or below",
    text: [
      "Pixels this dark or darker, in the image or in the reference, are left out of the fit: the empty borders of a registered frame, and what is clipped to black.",
    ],
  },
  rejectHigh: {
    title: "Ignore pixels at or above",
    text: [
      "Pixels this bright or brighter, in either image, are left out of the fit, so that saturated stars do not steer it. 0.92 keeps all but the brightest stars' cores out.",
    ],
  },
};
