import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Makes the negative of the image: every value v becomes 1 − v.",
    "Two uses. A mask turned round for every step it feeds. And, on an SHO image, a pair of these with Remove green noise between them: the negative of magenta is green, so Invert, Remove green noise, Invert takes magenta out, the usual cure for magenta stars.",
    "A mask on this step keeps the image as it arrived where the mask is black.",
    "**Instead:** Invert mask, on any step that takes a mask, turns the mask round for that step alone; `~I1` in Pixel math is the same arithmetic.",
  ],
};

export const HELP: ToolHelp = {};
