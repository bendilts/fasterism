import type { ToolAbout, ToolHelp } from "../help.ts";
import { channelWeight } from "../common/channels.ts";

const shown = (port: string): string =>
  `Shown while an image is connected to ${port}: the channels of a colour image are taken as they are.`;

export const ABOUT: ToolAbout = {
  text: [
    "Puts a luminance image onto a colour image: detail and brightness come from L, the colour from the image on Colour image or from those on R, G and B (a channel with no image connected is black).",
    "For the L of a mono camera with its RGB, and for a narrowband or synthetic luminance (Hα as L). It is made for stretched images: stretch L and the colour separately until they are about as bright as each other, then combine. All of them must be registered and of one size.",
    "! Give the colour as one colour image or as R, G and B, not both: the step says so. A luminance much brighter than the colour washes the colour out.",
    "**Instead:** Channel combination for colour without a luminance; Blend images for a weighted mix of two images.",
  ],
};

export const HELP: ToolHelp = {
  kL: {
    ...channelWeight("L", "L"),
    text: [
      "What the luminance image is multiplied by before it is put on the colour. The app does this to a copy of the image first; above 1 the copy is cut off at white.",
      "1 takes it as it is. Lower it when the result is washed out because L is brighter than the colour; a better cure is to stretch the two alike before this step.",
    ],
  },
  kR: { ...channelWeight("R", "R"), text: [...channelWeight("R", "R").text, shown("R")] },
  kG: { ...channelWeight("G", "G"), text: [...channelWeight("G", "G").text, shown("G")] },
  kB: { ...channelWeight("B", "B"), text: [...channelWeight("B", "B").text, shown("B")] },
};
