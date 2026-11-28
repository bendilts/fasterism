import type { FieldHelp, ToolAbout, ToolHelp } from "../help.ts";

/** The coefficient of one layer. */
function layer(number: number): FieldHelp {
  const size = 2 ** (number - 1);
  return {
    title: number === 1 ? "Layer 1 (finest)" : `Layer ${number}`,
    text: [
      `What layer ${number} is multiplied by before the image is put together again: detail of about ${size === 1 ? "a pixel" : `${size} pixels`}. 1 leaves it as it is, above 1 strengthens it (sharpens), below 1 weakens it, and 0 takes it out.`,
      number === 1
        ? "Most of the noise is here. On a deep-sky image keep it at 1 or below; on a clean planetary stack it is the one to raise."
        : number <= 3
          ? "The layers that carry the detail of nebulae and galaxies. Raise in small steps and watch the stars for dark rims."
          : "Large structure: raising it acts more like a local contrast than a sharpening.",
      ...(number > 1 ? [`Shown while there are at least ${number} layers.`] : []),
    ],
  };
}

export const ABOUT: ToolAbout = {
  text: [
    "Takes the image apart into layers of detail, the finest first and each twice the scale of the one before, multiplies each by a number, and puts them together again: above 1 a layer is sharpened, below 1 it is smoothed.",
    "The classic sharpening of planetary and lunar stacks, and useful on a stretched deep-sky image through a mask that keeps it to the subject: strengthening the fine layers strengthens noise first. With every layer at 1 the step does nothing.",
    "! Pushed, it rings: dark rims round stars, and values past white. Keep it off the stars with a mask.",
    "**Instead:** Unsharp mask for a single scale; Deconvolution or BlurXTerminator on linear data, which restore rather than exaggerate; Local contrast (CLAHE) for large structure.",
  ],
};

export const HELP: ToolHelp = {
  layers: {
    text: [
      "How many layers of detail the image is taken apart into, from 1 to 6. Layer 1 holds detail of about a pixel, layer 2 of about two, then four, eight and so on.",
      "Everything larger than the last layer is kept as it is. The step shows a coefficient for each layer in use.",
    ],
  },
  algorithm: {
    text: ["How the scales are separated."],
    options: {
      bspline: "B-spline: a cleaner separation of the scales, a little slower. The one Siril's documentation says is usually chosen.",
      linear: "Linear: faster, with cruder layers.",
    },
  },
  layer1: layer(1),
  layer2: layer(2),
  layer3: layer(3),
  layer4: layer(4),
  layer5: layer(5),
  layer6: layer(6),
};
