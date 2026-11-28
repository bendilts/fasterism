import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Finds the sky and gives it as a soft mask: white on background far from the subject, black on the subject and a margin round it, with a smooth ramp between.",
    "Make it from a linear, starless image (Star removal (StarNet) or StarXTerminator before it). Connect it to the Mask of any step that should work on the sky alone, to darken it or to reduce its noise; turn on Invert mask there to work on the subject instead.",
    "! A target that fills the frame leaves no sky to find, and the mask means nothing. The status line says how much of the image is subject.",
    "**Instead:** Lightness mask, inverted, on a stretched image; Pixel math (`iif`) for a mask of everything between two levels.",
  ],
};

export const HELP: ToolHelp = {
  threshold: {
    title: "Subject threshold (σ above the sky)",
    text: [
      "How far above the sky, in standard deviations of the sky's own scatter, the image must rise to count as subject. The step fits a smooth surface to the sky and marks what rises above it by more than this, measured on patches of a few dozen pixels so faint outer arms count.",
      "Lower takes in fainter outskirts (a bigger subject, less sky); higher keeps the subject to its brighter parts.",
      "> The status line says how much of the image the subject covers: if it is far off what you see, adjust this first.",
    ],
  },
  margin: {
    title: "Margin round the subject",
    text: [
      "A band of this many pixels round the subject that stays black (protected), so its faintest edges, below the threshold, are not taken for sky.",
      "Raise it for a subject with a faint halo that fades out slowly.",
    ],
  },
  feather: {
    title: "Feather",
    text: [
      "Past the margin, the mask rises smoothly from black to white over this many pixels.",
      "Wider gives a softer transition, so anything done to the sky through the mask fades out gently instead of leaving an edge. 0 gives a hard edge.",
    ],
  },
  smallest: {
    title: "Smallest subject",
    text: [
      "Patches of subject smaller than this share of the image are dropped back into the sky: what a star removal left of a star, a hot spot, a faint glow that a gradient step left round the subject.",
      "1 % by default. A patch that small is often the faint remains of a gradient, and a sky mask with holes there lets a spline interpolate over them; a small bright patch of real subject is left out of a Background model's samples by their tolerance anyway.",
      "Lower it to keep a small galaxy or planetary nebula in the field as subject where the mask protects it from a step (noise reduction of the sky, a darkening); raise it if specks of leftover stars punch holes in the sky.",
      "! The mask is meant to be made from a starless, linear image: on an image with stars, every bright star is a patch to protect.",
    ],
  },
};
