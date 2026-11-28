import type { ToolAbout, ToolHelp } from "../help.ts";
import { CURVE_PICTURE, HIGHLIGHTS_TEXT, MIDTONES_TEXT, SHADOWS_TEXT } from "../common/stretch.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Siril's midtones transfer (`mtf`): a black point, a midtones balance and a white point, applied to every channel or to the ones you choose.",
    "The plain way to take an image from linear to stretched once the linear work is done, or to set the levels of one channel. The step draws the histogram of the image arriving with the three points as markers to drag, the histogram of the result above it, and how many pixels the two ends clip.",
    "! Stretching some channels and not the others changes the colour balance. Siril takes a midtones balance above 0 and below 1 only.",
    "**Instead:** Auto stretch for the same curve worked out from the image; Generalised hyperbolic stretch for close control of where the contrast goes; Arcsinh stretch to keep the colour of the stars.",
  ],
};

export const HELP: ToolHelp = {
  low: {
    title: "Shadows (low)",
    text: [...SHADOWS_TEXT, CURVE_PICTURE],
  },
  mid: {
    title: "Midtones balance (mid)",
    text: [
      ...MIDTONES_TEXT,
      "> The step's Auto stretch button fills in the black point and the balance Siril's autostretch would choose for the image arriving: start from there.",
    ],
  },
  high: {
    title: "Highlights (high)",
    text: [...HIGHLIGHTS_TEXT, "At the black point it makes a hard threshold: everything at or below goes to black, the rest to white."],
  },
  channels: {
    text: [
      "Which channels are put through the curve (Siril's channels argument); the others pass through as they are.",
      "Of a greyscale image Siril counts its one channel as red: it is stretched only where red is among the channels.",
      "! Once the colours are calibrated, stretch all channels together: one channel stretched apart shifts the balance the calibration found.",
    ],
    options: {
      all: "Red, green and blue alike. The default.",
    },
  },
};
