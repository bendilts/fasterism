import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Fits a smooth model of the sky to samples that Siril places itself, and subtracts it: the gradients of light pollution, moonlight and twilight are taken out.",
    "On a linear image, early: after stacking and after the ragged edges are cropped away (Auto crop), before colour calibration and the stretch. It works on a greyscale image and on each channel of a colour one.",
    "! The samples go on a grid and are dropped where the image is brighter than the tolerance allows. You cannot place them by hand, and the model is only ever subtracted. On a frame filled with nebulosity few samples are true sky, and the model takes signal with it.",
    "**Instead:** nothing else here models the sky of one image. Sky matching before Stack takes out what differs from frame to frame; vignetting and dust shadows belong to flats (Calibrate), not to this step.",
  ],
};

export const HELP: ToolHelp = {
  model: {
    text: ["The kind of surface fitted through the samples."],
    options: {
      rbf: "Radial basis functions: a flexible surface that follows a gradient of any shape, as stiff as Smoothing makes it. Siril's newer method, and the default; it gets by with fewer samples.",
      polynomial:
        "A polynomial surface of the degree given: a tilted plane, a bowl, and so on. It cannot follow anything local, which is also what keeps it off the subject.",
    },
  },
  degree: {
    title: "Polynomial degree",
    text: [
      "The order of the polynomial: 1 is a tilted plane, 2 adds one curvature, 3 and 4 allow more complicated shapes. 4 is the highest Siril has.",
      "Use the lowest that removes the gradient. 1 is the safe choice for a single frame or a simple gradient. A high degree bends towards the subject as well as the sky and overcorrects: dark hollows round bright objects.",
    ],
  },
  smoothing: {
    text: [
      "How stiff the RBF surface is, from 0 to 1. Higher gives a smoother model, for large, even gradients. Lower lets it follow smaller, local changes of the sky, and faint nebulosity with them.",
      "Start at the default 0.5 and move in small steps.",
    ],
  },
  samples: {
    title: "Samples per line",
    text: [
      "How many samples Siril puts across the width of the image; the grid has the same spacing down it.",
      "More samples follow a complicated gradient more closely and are likelier to land on faint nebulosity. Fewer give a smoother, safer model. The default 20 is Siril's own; the RBF model usually needs fewer than a polynomial.",
    ],
  },
  tolerance: {
    title: "Tolerance (MAD above the median)",
    text: [
      "How bright a place may be and still get a sample: none is put where the image is above its median by more than this many times its MAD (the median absolute deviation, a measure of the noise that outliers do not disturb).",
      "Lower drops more samples, which keeps them off nebulosity and star halos. Higher keeps samples in brighter places, which a strong gradient needs: otherwise its bright side loses every sample and stays as it is.",
      "! Where a strong gradient and a large subject come together no value is right: every sample dropped is a part of the sky the model knows nothing of.",
    ],
  },
  dither: {
    text: [
      "Adds a very little noise to the result, which breaks up the bands that can show in a smooth sky after a faint gradient is subtracted.",
      "Off unless you see such bands under a hard stretch.",
    ],
  },
};
