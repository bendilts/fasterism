import type { ToolAbout, ToolHelp } from "../help.ts";
import { STARNET_INSTALLED } from "../common/stars.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Makes the stars smaller without removing any: StarNet separates them, each star's profile is narrowed about its own peak, and the stars are screened back onto the starless image.",
    "Usually late, on the stretched image, where stars crowd the subject. The starless image and the stars (not reduced) come out on ports of their own too, so it also serves as a star-separation step. Linear input must say what the image arriving is.",
    STARNET_INSTALLED,
    "**Instead:** Star removal (StarNet) or StarXTerminator where only the separation is wanted; BlurXTerminator, which tightens the stars of a linear image as it sharpens.",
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
      "It applies to the combined image and to the Stars output alike (the stars there are not reduced, but have the same colour).",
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
  linear: {
    title: "Linear input",
    text: [
      "Says the image arriving is linear: Siril then stretches it for StarNet and undoes the stretch on the starless image. Off for a stretched image, the usual place for star reduction.",
      "! Set it to match the image: the step says so under it when the image arriving is known to be the other kind, with a button that sets it.",
    ],
  },
};
