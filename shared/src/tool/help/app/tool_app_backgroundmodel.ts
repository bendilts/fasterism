import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes the background gradient out of a linear image: a smooth model of the sky, fitted to samples of it on a grid, is subtracted, and the sky keeps its level.",
    "Connect a Background mask, made from a starless copy, to Sky mask: samples are then taken only where it says sky, so the subject never pulls the model up. A sample well above the model (a star, the subject) is left out besides.",
    "A spline follows what flats leave (corners brighter or darker) as well as light pollution; a polynomial of degree 1, a plane, is the safe choice where nebulosity fills the frame and no mask finds the sky.",
    "Connect Model to see what was taken out: the subject's shape in it means samples fell on the subject.",
    "**Instead:** Background extraction (Siril's, which places its own samples and takes no mask); the Starless gradient removal block, which runs this on a starless copy.",
  ],
};

export const HELP: ToolHelp = {
  model: {
    title: "Model",
    text: [
      "Spline: a thin-plate spline through the samples, as smooth as Smoothing asks. It follows any gradient, light pollution or vignetting alike, so it needs the samples kept off the subject: give it a sky mask.",
      "Polynomial: one polynomial over the whole frame, of the degree below. Degree 1, a plane, cannot take faint nebulosity for background however much of the frame it fills.",
      "The lowest degree that fits the sky: degree 1 to 4 tried in turn, the lowest kept beyond which one more degree takes less than a quarter off the samples' scatter about it. A higher degree gains little after that but the shape of faint nebulosity among the samples. Use it with a sky mask, where a plane leaves a bowl or a slope that bends and a spline takes the faint emission.",
      "> The status line says the degree chosen, and how much of the level of the fainter half of the subject the model takes beyond what a plane would: a third or more means it follows faint nebulosity, or the gradient really bends there. Compare the models of one image by it.",
    ],
  },
  degree: {
    title: "Polynomial degree",
    text: [
      "1 is a plane (a gradient from one side to the other); 2 adds a bowl or a saddle, as vignetting left by flats looks; 3 and 4 bend more, and need samples all over the frame.",
    ],
  },
  smoothing: {
    title: "Smoothing",
    text: [
      "How closely the spline follows the samples. 0 passes through them, which is right for most images: each sample is the median of thousands of pixels, so it carries little noise. 1 is all but a plane.",
      "Raise it if the result shows soft blotches the size of the grid; keep it low where the corners are brighter or darker than the middle, which a stiff spline leaves in.",
    ],
  },
  samples: {
    title: "Samples per row",
    text: [
      "How many samples across the image; rows are spaced the same. Each sample is the median of a box most of a grid cell wide.",
      "More follow a gradient that changes quickly; fewer make bigger boxes, which a small image or a mask with little sky needs.",
    ],
  },
  tolerance: {
    title: "Sample tolerance (σ)",
    text: [
      "A sample standing more than this many times the samples' scatter above the model is left out, and the model fitted again, until nothing more is left out. A sample below it is left out only three times as far down: a dark lane is still sky.",
      "With a sky mask made from a starless copy the subject is out already: raise it (the Starless gradient removal block runs at 6), or the samples of a corner the flats left brighter are left out as well, and the corner stays bright.",
      "> The status line says how many samples the model was fitted to of how many were taken.",
    ],
  },
};
