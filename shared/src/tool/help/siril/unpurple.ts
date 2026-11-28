import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Turns down the purple fringes round stars that a lens or an achromatic refractor leaves, by lowering the blue of purple pixels.",
    "A cosmetic step for a stretched colour image. With Only round the stars off, every purple pixel above the threshold is changed: right for a star field, or for the Stars image of a star removal. With it on, Siril finds the stars and changes only what is round them: right for a picture with a nebula or a galaxy in it.",
    "! Whatever is truly purple or blue within its reach loses colour too.",
    "**Instead:** nothing else here does this in one step. Taking the stars out, correcting the stars image alone and putting it back with Blend images leaves the subject untouched.",
  ],
};

export const HELP: ToolHelp = {
  starMask: {
    title: "Only round the stars",
    text: [
      "Off, every pixel that is purple and brighter than the threshold is corrected, wherever it is. On, Siril detects the stars and corrects only round them, in a patch for each star whose size the threshold sets.",
      "Detecting the stars takes a few seconds more.",
    ],
  },
  blue: {
    title: "Blue kept in the purple",
    text: [
      "How much of its blue a purple pixel keeps, from 0 to 1: lower takes more of the purple out.",
      "Siril's makers suggest about 0.14. At 0 everything the step reaches turns yellow: a way to see its reach while setting the threshold, before this is raised again until the yellow is gone.",
    ],
  },
  threshold: {
    title: "Threshold",
    text: [
      "It means two things.",
      "- **Only round the stars off:** the luminance above which a purple pixel is corrected. Keep it low.",
      "- **Only round the stars on:** how large the patch round each star is, from 0 to 1. It has to cover the whole fringe; Siril's makers give about 0.5 as usual.",
    ],
  },
};
