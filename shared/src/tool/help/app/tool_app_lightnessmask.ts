import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Gives the lightness of an image (its CIE L\\*) as a greyscale mask: white where the image is bright, or the other way round with Invert on.",
    "Connect it to the Mask port of a step. As it is, a saturation or contrast boost reaches the subject and spares the noisy background; inverted, noise reduction or darkening reaches the background and leaves the subject alone. A Curves or Histogram transformation step after it shapes the mask.",
    "! Make it from a stretched image. On a linear one nearly everything is dark, and the mask lets little through.",
    "**Instead:** Background mask for the sky alone, made from a linear starless image; the Stars image of a star removal as a mask of the stars; Pixel math (`iif`) for a mask of everything between two levels.",
  ],
};

export const HELP: ToolHelp = {
  invert: {
    title: "Invert (white where the image is dark)",
    text: [
      "Off, the mask is the image's lightness (CIE L\\*): white where the image is bright, black where it is dark. On, it is turned round: white on the dark background, black on stars and bright nebula.",
      "A step lets its effect through where the mask is white. So off suits a saturation or contrast boost on the subject that should spare the noisy background; on suits work on the background (noise reduction, darkening) that should leave the subject alone.",
      "> The step that takes the mask has its own Invert mask switch, which does the same: one Lightness mask can feed both kinds of step.",
      "! Use it on a stretched image. On a linear one nearly everything is dark, so the mask lets little through and its shape follows only the brightest stars.",
    ],
  },
};
