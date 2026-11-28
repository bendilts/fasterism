import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Lowers a broad glow the subject sits on, so that the stretch gives the lanes and filaments inside it their contrast instead of lifting the glow: the image less a share of its own large scales (a wide blur of it).",
    "Use it on the starless image of a star removal, before the stretches: a blur of an image with its stars spreads each bright star into a wide disc, and taking that out leaves a dark hole round the star.",
    "> The live picture follows both settings, and can be of a stretch after it: choose that step above the picture to tune the share on the stretched result.",
    "**Instead:** Survey gradient's own flatten setting, where the channel has a survey.",
  ],
};

export const HELP: ToolHelp = {
  share: {
    title: "Share taken out",
    text: [
      "How much of the large scales is taken out: 0 changes nothing. A broad glow is lowered by this share of what of it the blur keeps (a glow about as wide as the blur keeps about half). Too much and the dark lanes inside a glow fall below the sky.",
    ],
  },
  sigma: {
    title: "Large from",
    text: [
      "How wide the blur is (its sigma, in pixels): what counts as large. 128 takes broad glows and leaves filaments and lanes, which are narrower.",
    ],
  },
};
