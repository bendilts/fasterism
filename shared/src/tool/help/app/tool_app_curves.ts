import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "One tone curve, drawn over the histogram of the image arriving, as in Siril's Curves dialog: each point sends a level coming in to a level going out, and the curve runs smoothly (or straight) between them. Red, green and blue each take it or not.",
    "For a stretched image: more contrast, a darker sky, brighter midtones, or one channel lifted or lowered against the others to take out a cast. The step shows its result live.",
    "! Siril's dialog cannot be scripted, so the step writes the curve out as one Pixel math expression and runs it with `pm`: the result is the same curve, to the last bit of a 32-bit float.",
    "! On a linear image almost everything sits at the far left of the graph: stretch first.",
    "**Instead:** Generalised hyperbolic stretch to place contrast at a chosen level; Histogram transformation for black, midtones and white alone; Saturation for colour.",
  ],
};

export const HELP: ToolHelp = {
  points: {
    title: "Curve points",
    text: [
      "The points the curve goes through: X is a level coming in, Y the level it goes out as, both from 0 to 1. Press on the graph to add one, drag it, right-click it or press Delete to take it out; the arrows nudge the chosen one.",
      "Below the first point the curve stays at that point's height, and above the last at the last one's, so moving an end point in is a black or white point. The straight line from corner to corner changes nothing. Up to 100 points.",
    ],
  },
  interpolation: {
    title: "Interpolation",
    text: ["How the curve runs between its points."],
    options: {
      spline:
        "A natural cubic spline: smooth through every point, straight at both ends. Between points close together it can swing above white or below black; there it is cut off at 1 and 0, as Siril cuts it.",
      linear: "Straight lines from point to point: no swings, but a corner at each point, which can show as a sudden change of tone.",
    },
  },
  red: {
    title: "Red",
    text: [
      "Whether the curve is applied to the red channel. A channel switched off is left as it arrives, so a curve on one or two channels shifts the colour balance at the levels it bends.",
      "A greyscale image has one channel, which always takes the curve.",
    ],
  },
  green: {
    title: "Green",
    text: [
      "Whether the curve is applied to the green channel; switched off, green is left as it arrives. Curving red and blue alone, slightly raised, takes out a green cast.",
    ],
  },
  blue: {
    title: "Blue",
    text: ["Whether the curve is applied to the blue channel; switched off, blue is left as it arrives."],
  },
};
