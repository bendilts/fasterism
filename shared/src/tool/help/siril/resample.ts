import type { ToolAbout, ToolHelp } from "../help.ts";
import { CLAMPING, interpolation } from "../common/geometry.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Makes the image larger or smaller, its proportions kept: by a factor, or to a width, a height or a longest side in pixels.",
    "Mostly at the very end, for a copy to share (a JPEG step after it), and sometimes to bring an image to the size of another. The step says what size the result will have.",
    "! Enlarging adds no detail, and reducing throws detail away for good: keep working on the full-size image. Two images of one size are not thereby aligned: that is registration.",
    "**Instead:** Binning to reduce by whole pixels with nothing interpolated; Register, with its Output scale, to resize the frames of a stack as they are aligned.",
  ],
};

export const HELP: ToolHelp = {
  mode: {
    title: "Resize",
    text: ["How the new size is given."],
    options: {
      RelativeDimensions: "Width and height are multiplied by the factor: 0.5 halves them, 2 doubles them. A factor of 1 changes nothing.",
      AbsolutePixels: "One side is given in pixels and the other follows from the image's proportions.",
    },
  },
  absoluteMode: {
    title: "Size given",
    text: ["Which side the size in pixels is of."],
    options: {
      ForceWidth: "The width; the height follows.",
      ForceHeight: "The height; the width follows.",
      ForceLongestSide:
        "Whichever side is longer: the same setting then suits upright and level pictures alike, as a website's size limit does.",
    },
  },
  xSize: {
    title: "Factor, or width or longest side (px)",
    text: [
      "By a factor: the factor, where 1 is the size as it is. To a size in pixels: the width or the longest side, whichever Size given says, rounded to a whole pixel.",
      "The same number means quite different things in the two: check Resize when you change it.",
    ],
  },
  ySize: {
    title: "Height (px)",
    text: ["The height of the result in pixels, used with Size given at Height. Rounded to a whole pixel."],
  },
  interpolation: {
    ...interpolation("resized"),
    text: [
      ...interpolation("resized").text,
      "> For making an image much smaller, Pixel area relation averages everything a new pixel covers and leaves no moiré.",
    ],
  },
  clamping: CLAMPING,
};
