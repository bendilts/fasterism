import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Cuts away the borders that hold no data: the black, ragged edges that registration and stacking leave round a master.",
    "Use it on a master straight after stacking, before gradient removal and colour calibration: stacking edges mislead gradient models and statistics. With the other channels' masters on Others, the box is what all of them cover, so steps that list each other give every channel the same size. The images must already be registered to one frame.",
    "> After a run the step draws the rectangle it kept on the picture of the image arriving.",
    "**Instead:** Crop to choose the framing yourself.",
  ],
};

export const HELP: ToolHelp = {
  coverage: {
    title: "Minimum coverage of a row or column",
    text: [
      "How much of a row or column must hold data for it to be kept, as a fraction: at 0.95 an edge row is cut away while more than 5 % of it is empty. The step works inwards from each edge, judging rows and columns inside the box found so far.",
      "Lower keeps more of a ragged edge (with some empty corners left in); higher cuts tighter, to fully covered data only.",
      "With images on the Others port, the box is what all of them cover, so channels cropped by steps that list each other come out the same size. They must already be registered to the same frame and size.",
    ],
  },
  margin: {
    title: "Extra margin (px)",
    text: [
      "Pixels cut away on every side beyond the edge of the covered area. The last few rows that pass the coverage test are often only partly stacked, noisier or darker; the margin takes them off too.",
      "Raise it if a thin bright or dark seam is left along an edge.",
    ],
  },
  threshold: {
    title: "Empty at or below",
    text: [
      "A pixel at or below this value counts as no data. At 0 only pure black counts: the border registration and stacking leave.",
      "Raise it slightly when the uncovered border is not exactly black (it has a little noise or a pedestal), so that it is still recognized.",
      "! Too high, and dark sky counts as empty: the step then cuts deep or fails with 'almost nothing is covered'. It refuses a result under 64 px on a side.",
    ],
  },
};
