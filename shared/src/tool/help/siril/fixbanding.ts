import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Evens out the level of the rows of the image, or of its columns: the bands that some sensors leave across a frame and that darks, bias and flats do not take out.",
    "On an image that shows such bands, while it is linear: a stretch only makes them plainer. It takes a set too, to treat every frame before stacking.",
    "! A bright object lying along a row raises that row's level and would be taken for a band: the highlight protection is there to keep bright pixels out of the measure.",
    "**Instead:** nothing else here removes banding. Gradients across the whole frame are for Background extraction.",
  ],
};

export const HELP: ToolHelp = {
  amount: {
    text: [
      "How strongly the correction is applied, from 0 to 4. 1 applies it just as it was worked out, which is right most of the time; above 1 it is exaggerated, for bands that survive.",
    ],
  },
  sigma: {
    title: "Highlight protection (sigma)",
    text: [
      "How firmly bright pixels (stars, nebula) are kept out of the measure of a row's level, from 0 to 5: higher protects more.",
      "Siril's help calls 1, with an amount of 1, often good enough. Raise it where a bright object leaves a dark streak along its rows after the correction.",
    ],
  },
  vertical: {
    title: "Vertical banding (columns)",
    text: ["Evens out the columns instead of the rows. Most banding runs along the rows; a few cameras have it the other way."],
  },
};
