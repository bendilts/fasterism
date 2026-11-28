import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";

function weight(image: string): FieldHelp {
  return {
    title: `Weight of ${image}`,
    text: [
      `What the image on ${image} is multiplied by before it is blended.`,
      image !== "A" && image !== "B"
        ? `Used only when an image is connected to ${image}.`
        : "In a weighted sum a negative weight subtracts the image (A − B with weights 1 and −1, Divide off). In Screen mode a weight below 1 dims that image: 0.7 on the stars puts them back fainter.",
      "! The result is clipped to 0–1: weights that add up to more than 1, without dividing, can burn out the bright parts.",
    ],
  };
}

export const ABOUT: ToolAbout = {
  text: [
    "Makes one image of two or more (up to eight): a weighted sum or average, or a screen blend, in which each image brightens the others without passing white.",
    "- **Weighted sum:** mixing masters into one channel (Hα into red), a synthetic luminance, adding back stars that were made by subtraction.",
    "- **Screen:** putting the stars of a star remover back onto the starless image.",
    "A and B are needed. C appears once B has a line, D once C has, and so on to H: the step shows the inputs in use and one more, and a weight for each image connected.",
    "! The images must be registered and of one size. The result is clipped to 0–1: weights that add up to more than 1, undivided, burn out the bright parts.",
    "**Instead:** Pixel math for any other formula; Channel combination to make a colour image of separate channels; LRGB combination to put a luminance onto a colour image.",
  ],
};

export const HELP: ToolHelp = {
  wa: weight("A"),
  wb: weight("B"),
  wc: weight("C"),
  wd: weight("D"),
  we: weight("E"),
  wf: weight("F"),
  wg: weight("G"),
  wh: weight("H"),
  normalize: {
    title: "Divide by the sum of the weights",
    text: [
      "In a weighted sum: on, the sum is divided by the total of the weights, so the result is a weighted *average* that stays at the images' brightness. Off, the weighted images are simply added.",
      "On to mix two masters into one channel (Hα into red). Off to add back a subtractive star layer (weights 1 and 1) or to subtract an image.",
      "Ignored in Screen mode.",
    ],
  },
  mode: {
    title: "Blend (mode)",
    text: ["How the weighted images are joined. The result has the colour space of A."],
    options: {
      sum: "wa·A + wb·B (+ wc·C and so on, for each further image connected), divided by the sum of the weights if that is on. For mixing masters, or for adding back stars that were made by subtraction (Unscreen off).",
      screen:
        "1 − (1 − wa·A)(1 − wb·B)…: each image brightens the others without passing white. The usual way to put stretched stars back onto a starless image, and the exact one for unscreened stars.",
    },
  },
};
