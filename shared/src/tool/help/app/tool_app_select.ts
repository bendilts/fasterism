import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Keeps the frames of a set whose FITS headers have the values given: the image type, the filter, and any other keywords.",
    "Follows a Files step, to take the lights of one filter, or the flats, out of a folder that holds a whole night. A setting left empty lets every value through.",
    "> When nothing matches, the step says which values the frames do have: the quickest way to find the spelling your capture program used.",
    "**Instead:** the name pattern of the Files step, where the file names say reliably what the frames are; Match calibration frames to find the darks, bias or flats that fit a set of frames.",
  ],
};

export const HELP: ToolHelp = {
  imageType: {
    title: "Image type (IMAGETYP)",
    text: [
      'Keeps the frames whose FITS keyword IMAGETYP is this: `Light`, `Dark`, `Flat`, `Bias`. Case and a trailing "Frame" are ignored, so `light` matches `LIGHT` and `Light Frame`. Empty keeps every type.',
      "When nothing matches, the step says which values the frames do have.",
    ],
  },
  filter: {
    title: "Filter (FILTER)",
    text: [
      "Keeps the frames whose FILTER keyword is this, case and surrounding spaces ignored: `Ha`, `OIII`, `L`. Empty keeps every filter.",
      "! It must be the whole name as your capture program wrote it: `Ha` does not match `H-alpha`. The step lists the values it found when nothing matches.",
    ],
  },
  where: {
    title: "Other keywords",
    text: [
      "More conditions, one row each: a FITS keyword (`EXPTIME`, `GAIN`, `OBJECT`, `XBINNING`) and the value it must have. A frame is kept only if every row matches.",
      "Numbers compare by value (`300` matches `300.0`), text without regard to case, true/false as `T` or `true`. A frame without the keyword never matches; a row with no keyword is ignored.",
    ],
  },
};
