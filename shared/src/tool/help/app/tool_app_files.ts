import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Lists the image files in a folder as a set: where a workflow's data comes from.",
    "The first step of a chain: a night's lights, a library of darks, a finished master to work on. The folder is read again on every run, so new files in it are picked up. Follow it with Select by header to split a folder by filter or frame type, or with Pick one frame where a single image is wanted.",
    "! Say whether the images are linear or stretched when you load masters or finished pictures. The files do not say so themselves, and the app can warn of a step given the wrong kind only when it knows.",
  ],
};

export const HELP: ToolHelp = {
  path: {
    text: [
      "The folder the images are taken from. A path that is not absolute is inside the app's home folder (set in the app's settings): `calibration/darks`.",
      "It is read again on every run, so new files in it are picked up. A folder that does not exist gives an empty set, not an error (the step says so).",
    ],
  },
  glob: {
    title: "Name pattern",
    text: [
      "Which file names are taken, case ignored: `*` any run of characters, `?` one character, `{a,b}` either. `*` takes every image; `Light_*_Ha_*` or `*.{fit,fits}` narrow it.",
      "Only image files are ever listed (FITS, TIFF, PNG, JPEG and the raw files of cameras); hidden files are skipped. Calibrate, Register and Stack take FITS frames only.",
      "> To split a night's folder by filter or frame type, a Select by header step after this is more reliable than names.",
    ],
  },
  recursive: {
    title: "Include subfolders",
    text: ["Also takes the images in the folders inside it, all the way down. Off, only the folder's own files."],
  },
  linearity: {
    title: "The images are",
    text: [
      "Whether the files are still linear (straight from the camera, calibrated or stacked) or already stretched. A file does not say so itself; told here, the steps after know, and the app warns where a step gets the wrong kind.",
    ],
    options: {
      unknown: "Not said: the app checks nothing for these images.",
      linear: "Raw frames, masters, stacks not yet stretched.",
      stretched: "Images already stretched for viewing, such as an edited picture brought back in.",
    },
  },
};
