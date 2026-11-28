import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Siril's chromatic noise reduction for green: green that neither red nor blue accounts for is taken out. Hardly anything in deep space is really green, so a green that rises above red and blue is treated as noise.",
    "For a colour image whose sky or stars are still greenish after colour calibration, and for SHO palettes, where Hα mapped to green swamps the other lines. Siril meant it for a stretched image. The step shows its result live.",
    "! The background must be neutral first: on an image whose sky is still green it ruins the colour. Comets and a few planetary nebulae really are green.",
    "> Magenta stars in an SHO image: Invert, Remove green noise, Invert again.",
    "**Instead:** Curves on the green channel for a correction by hand; Pixel math for a formula of your own.",
  ],
};

export const HELP: ToolHelp = {
  type: {
    title: "Protection type",
    text: ["What the green of a pixel is compared with, to decide how much of it is too much. Siril's type argument, 0 to 3."],
    options: {
      averageNeutral: "Green is brought down to the mean of red and blue wherever it is higher (0). The default.",
      maximumNeutral: "Green is brought down to the brighter of red and blue (1): less is removed, and yellows and cyans survive better.",
      maximumMask:
        "The brighter of red and blue is used as a mask (2): green is kept where they are bright and taken out where they are dark, so it acts most on the dark background.",
      additiveMask: "Like the maximum mask, with red plus blue (at most 1) as the mask (3): a little more green is left.",
    },
  },
  amount: {
    text: [
      "How strongly the green is removed, from 0 to 1: 1 fully, 0 not at all (the step then runs no command).",
      "For the mask types it is Siril's own amount. Siril applies the neutral types in full whatever it is told, so for those the step keeps this share of Siril's result and the image as it arrived for the rest, the same in every pixel (and multiplied with the mask where one is connected).",
      "Lower it if the sky turns magenta.",
    ],
  },
  preserveLightness: {
    text: [
      "Gives every pixel back the lightness (CIE L\\*) it had, so that only its colour changes. Off (Siril's -nopreserve), taking green out darkens the pixel too.",
      "Leave it on, as Siril advises.",
    ],
  },
};
