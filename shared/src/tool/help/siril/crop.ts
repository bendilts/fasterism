import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";

/** One margin. `of` is what a fraction is a fraction of. */
function margin(side: string, of: string): FieldHelp {
  return {
    title: `${side.charAt(0).toUpperCase()}${side.slice(1)} margin`,
    text: [
      `How much is cut away from the ${side} side: a negative number, or 0 for nothing. As a fraction, −0.1 cuts a tenth of the image's ${of}; in pixels, −100 cuts a hundred.`,
      "Dragging the rectangle on the step's picture sets it. A margin above 0 would add pixels, which Siril's crop cannot do: the step refuses it.",
    ],
  };
}

export const ABOUT: ToolAbout = {
  text: [
    "Cuts the edges off the image: a margin for each side, as a fraction of the image's width or height, or in pixels.",
    "For framing, and for cutting away what registration and stacking left ragged before gradients are modelled. The step draws the rectangle on the picture of the image arriving. With every margin at 0 it does nothing.",
    "! Margins only cut: nothing can be added round the image. Images that are combined later must all be cropped alike, and a crop moves everything that a later step measures in pixels.",
    "**Instead:** Auto crop finds the borders that hold no data by itself, and gives several channels one common box.",
  ],
};

export const HELP: ToolHelp = {
  leftMargin: margin("left", "width"),
  topMargin: margin("top", "height"),
  rightMargin: margin("right", "width"),
  bottomMargin: margin("bottom", "height"),
  mode: {
    title: "Margins are",
    text: ["What the four numbers are measured in."],
    options: {
      RelativeMargins:
        "Fractions of the image's width (left, right) and height (top, bottom): the same settings cut the same share of an image of any size.",
      AbsolutePixels: "Pixels: exact for images of one size, and a different share of any other.",
    },
  },
};
