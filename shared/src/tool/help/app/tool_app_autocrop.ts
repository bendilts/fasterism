import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Cuts away the borders that not every sub covers: the ragged edges that registration and stacking leave round a master, and the strips where only some of the subs reach, which are noisier or darker than the rest.",
    "Use it on a master straight after stacking, before gradient removal and colour calibration: stacking edges mislead gradient models and statistics. A master from the app's Stack says which rectangle every one of its subs covers, and is cut to that; another image is cut to where it holds data. With the other channels' masters on Others, the box is what all of them share, so steps that list each other give every channel the same size, covered by every sub of every filter. The images must already be registered to one frame.",
    "> After a run the step draws the rectangle it kept on the picture of the image arriving.",
    "**Instead:** Crop to choose the framing yourself.",
  ],
};

export const HELP: ToolHelp = {
  coverage: {
    title: "Minimum coverage of a row or column",
    text: [
      "How much of a row or column must hold data for it to be kept, as a fraction: at 0.95 an edge row is cut away while more than 5 % of it is empty. The step works inwards from each edge, judging rows and columns inside the box found so far.",
      "> Only for an image that does not come from the app's Stack: a stacked master is cut to the rectangle every one of its subs covers, whatever this says.",
      "Lower keeps more of a ragged edge (with some empty corners left in); higher cuts tighter, to fully covered data only.",
      "With images on the Others port, the box is what all of them cover, so channels cropped by steps that list each other come out the same size. They must already be registered to the same frame and size.",
    ],
  },
  margin: {
    title: "Extra margin (px)",
    text: [
      "Pixels cut away on every side beyond the edge of the covered area. The last few rows at the edge of a sub can be softened by registration's interpolation, and those that pass the coverage test of an image not from the app's Stack are often only partly stacked; the margin takes them off too.",
      "Raise it if a thin bright or dark seam is left along an edge.",
    ],
  },
  threshold: {
    title: "Empty at or below",
    text: [
      "A pixel at or below this value counts as no data. At 0 only pure black counts: the border registration and stacking leave.",
      "Raise it slightly when the uncovered border is not exactly black (it has a little noise or a pedestal), so that it is still recognized. Not used for a master from the app's Stack, which says itself what its subs cover.",
      "! Too high, and dark sky counts as empty: the step then cuts deep or fails with 'almost nothing is covered'. It refuses a result under 64 px on a side.",
    ],
  },
};
