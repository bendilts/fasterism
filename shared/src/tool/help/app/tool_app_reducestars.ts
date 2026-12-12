import type { ToolAbout, ToolHelp } from "../help.ts";
import { STARNET_INSTALLED } from "../common/stars.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Makes the stars smaller without removing any: StarNet or StarXTerminator separates them, each star's profile is narrowed about its own peak, and the stars are screened back onto the starless image.",
    "Usually late, on the stretched image. It is a star separation too: the starless image, the stars as they were and the stars made smaller (Reduced stars, for the Stars input of a stretch of the starless image) leave on ports of their own.",
    STARNET_INSTALLED,
    "! Set to StarXTerminator, it needs RC Astro's tool, licensed for it, and not StarNet.",
    "**Instead:** Star removal (StarNet) or StarXTerminator for the separation alone; BlurXTerminator, which tightens the stars of a linear image.",
  ],
};

export const HELP: ToolHelp = {
  factor: {
    title: "Star size factor",
    text: [
      "How wide each star ends up, as a fraction of its width now: 0.5 makes stars half as wide, 1 leaves them as they are.",
      "StarNet separates the stars, each star's profile is narrowed about its own peak, and the stars are screened back onto the starless image. The peak is kept, so faint stars get smaller rather than disappear.",
      "Values below 0.05 are treated as 0.05.",
    ],
  },
  saturation: {
    title: "Star colour saturation",
    text: [
      "How much of the stars' colour is kept: 1 keeps it as it is, 0 makes every star white (each pixel's channels pulled up to its brightest one).",
      "It applies to the combined image and to the Stars and Reduced stars outputs alike (the stars on Stars are not reduced, but have the same colour).",
      "Lower it to tame garish or noisy star colour. Values above 1 do nothing more than 1: the step does not boost colour.",
    ],
  },
  starRadius: {
    title: "Largest star radius (px)",
    text: [
      "How far round each pixel, in pixels, the step looks for the peak of the star it belongs to. The narrowing is measured from that peak.",
      "It should be at least the radius of the biggest stars you want reduced. Too small, and the outskirts of big stars are taken for their own peak and hardly shrink; much too large, and a faint star close to a bright one is measured against the bright one's peak and fades away.",
    ],
  },
  separator: {
    title: "Separate the stars with",
    text: [
      "Which program takes the stars out of the image: StarNet, which is free, or RC Astro's StarXTerminator. Everything after the separation is the same: the narrowing, the colour and what leaves on each output.",
      "The two draw the line between star and nebula differently, so compare the Starless output of each where it matters: leftovers of bright stars, and small bright knots of nebula taken for stars.",
      "! StarXTerminator needs RC Astro's command line tool, installed and licensed for it; StarNet needs StarNet and its script. Settings › Siril › Check says what was found.",
    ],
  },
  linear: {
    title: "Linear input",
    text: [
      "Says the image arriving is linear: Siril then stretches it for StarNet and undoes the stretch on the starless image. Off for a stretched image, the usual place for star reduction. Only StarNet is told: StarXTerminator takes an image of either kind as it is, and the setting is not shown for it.",
      "! Set it to match the image: the step says so under it when the image arriving is known to be the other kind, with a button that sets it.",
    ],
  },
};
