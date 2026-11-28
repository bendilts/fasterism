import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Draws every star Siril can detect anew as a perfectly round one, with the brightness, width and colour measured on the star in the image. What leaves the step is an image of those stars alone, on black.",
    "A repair for stars spoilt by coma, tilt or tracking drift. Run it on the linear image, before the stretch. Take the real stars out of the same image (Star removal (StarNet) or StarXTerminator) and add these to the starless image with Blend images: a weighted sum, weights 1 and 1, Divide off.",
    "! It has no settings: Siril's star detection alone decides what is a star. A small galaxy or a knot of nebula taken for a star is redrawn as one, and a star that is missed is missing from the result.",
    "**Instead:** BlurXTerminator with Correct only on, which repairs the stars where they are; Deconvolution with a PSF from the stars.",
  ],
};

export const HELP: ToolHelp = {};
