import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Gives one frame out of a set: the one you name, the one with the most stars among a sample, or the one at a position.",
    "For the reference frame of Register or of Sky matching, for a single image out of a Files step, or for a frame to try settings on. Once the step before is generated, the frames arriving are shown as small pictures beside the step, and a click picks one.",
    "! A position means another frame whenever the steps before are worked out again. Choose by name or by most stars for a frame that stays the same.",
  ],
};

export const HELP: ToolHelp = {
  by: {
    title: "Choose by",
    text: ["How the one frame is chosen from the set: typically the reference for registration, or a frame to try settings on."],
    options: {
      name: "The frame of the file name in Frame. Clicking a frame in the pictures beside the step chooses it. It stays that frame when the steps before are worked out again.",
      stars:
        "Of the first Sample size frames of the set, the one in which the most stars are detected: usually the sharpest and clearest, a good registration reference. FITS frames only.",
      index:
        "The frame at Position. Frames are in the order of their content, so whenever the steps before are worked out again (a calibration run anew, say) the same position is usually another frame. Choose a frame by name instead.",
    },
  },
  frame: {
    title: "Frame (file name)",
    text: [
      "The frame to pick, with Choose by at Named frame: its file name, with or without the extension. Click a frame in the pictures beside the step rather than typing it.",
      "The app's steps hand a frame on under the name it arrived with, so a name stays good through calibration and registration. What another program added to the end of a name after a `_` does not matter either: `Light_0005` finds `Light_0005_c.fit`.",
      "! The step fails if that frame does not arrive, for instance when a selection before it dropped the frame: choose another.",
    ],
  },
  index: {
    text: [
      "Which frame, counting from 0, with Choose by at Position. Frames are in the order of their content, not their names, and that order changes whenever the steps before are worked out again.",
      "! A position past the end of the set fails the step.",
    ],
  },
  sample: {
    title: "Sample size (most stars)",
    text: [
      "How many frames are opened and their stars counted, with Choose by at Most stars. Each takes a moment to read; more frames give a better chance of the best one, slower.",
    ],
  },
};
