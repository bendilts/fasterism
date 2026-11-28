import type { ToolAbout, ToolHelp } from "../help.ts";

const SIGMA_NEEDS_DARK = "Used with Cosmetic correction at the master dark, and a master dark connected.";

export const ABOUT: ToolAbout = {
  text: [
    "Calibrates a set of frames with Siril: the master bias and the master dark are subtracted from each frame, and what is left is divided by the master flat. Whatever arrives on the three ports is used. Where none arrives and no bias level is set (and Debayer is off), the frames are passed on as they are, and the status line says so.",
    "The first step for light frames, and for flat frames before they are stacked into a master flat (with a bias, or a dark of the flats' own exposure). The masters come from Stack steps; Match calibration frames finds, in a library, the frames that fit a session.",
    "! FITS frames only. Calibration takes the fixed signals of the sensor out and puts a little noise of its own in: masters made of few frames add the most.",
    "**Instead:** Cosmetic correction for the hot pixels of frames that have no master dark.",
  ],
};

export const HELP: ToolHelp = {
  cosmetic: {
    text: ["Whether the sensor's bad pixels are replaced in every frame, and how they are found."],
    options: {
      none: "No pixel is replaced. Hot pixels stay in the frames, for the rejection of the stack to deal with.",
      dark: "Siril looks in the master dark for pixels that stand out from it by more than the two sigma below, and replaces those pixels in every frame from their neighbours. It needs a master dark: without one nothing is corrected, and the log of the run says so.",
    },
  },
  coldSigma: {
    title: "Cold pixels (sigma)",
    text: [
      "A pixel of the master dark counts as cold when it is below the dark's median by more than this many standard deviations. 0 corrects no cold pixels.",
      SIGMA_NEEDS_DARK,
    ],
  },
  hotSigma: {
    title: "Hot pixels (sigma)",
    text: [
      "A pixel of the master dark counts as hot when it is above the dark's median by more than this many standard deviations. 0 corrects no hot pixels.",
      "Lower finds more. Siril's own check calls more than 1 % of the sensor's pixels too many: raise it if the correction starts to eat into the image.",
      SIGMA_NEEDS_DARK,
    ],
  },
  darkOptimization: {
    title: "Dark scaling",
    text: ["Whether the master dark is multiplied by a factor before it is subtracted: for a dark that was not taken as the lights were."],
    options: {
      none: "The dark is subtracted as it is. Right when it has the exposure, gain and temperature of the frames.",
      auto: "Siril finds, for each frame, the factor that leaves the least noise after the subtraction. It needs the bias apart from the dark current: a master bias, or a bias level, besides the dark. Without one the step fails and says so.",
      exposure: "The factor is the ratio of the exposure times that the headers of the frame and of the dark give.",
    },
  },
  biasLevel: {
    title: "Bias level without a master bias",
    text: [
      "A level subtracted in place of a master bias, used only while nothing is connected to Master bias: a number in the camera's own units, as `2048`, or a sum with a keyword of the frame's header, as `64*$OFFSET`.",
      "The bias of a modern sensor is even enough for one number to stand for it, and a number brings no noise with it. `$OFFSET` needs the OFFSET keyword in the frames.",
      "> For flats with neither a master bias nor a master dark of their own: without a level they are passed on with the offset still in them, and a master flat made of those overcorrects.",
    ],
  },
  cfa: {
    title: "Colour sensor (CFA) frames",
    text: [
      "Says the frames are a colour camera's and not yet debayered, so that the cosmetic correction takes the colour pattern into account.",
      "On for the raw frames of a colour camera. It matters only with the cosmetic correction.",
    ],
  },
  equalizeCfa: {
    title: "Equalize the flat's colour channels",
    text: [
      "Brings the red, green and blue pixels of the master flat to one mean level before it is used. A flat taken in coloured light otherwise tints every frame it calibrates.",
      "For a colour camera with a master flat. It does nothing useful for mono frames.",
    ],
  },
  debayer: {
    title: "Debayer the calibrated frames",
    text: [
      "Turns each calibrated frame into a colour image as it is saved. Off, the frames stay raw: one channel, with the colour pattern in it.",
      "On for the ordinary course with a colour camera: calibrate, debayer, register, stack. Off where the next step wants the pattern itself: the CFA extraction steps, or Register with Drizzle.",
    ],
  },
  fixXtrans: {
    title: "Fix X-Trans autofocus pattern",
    text: [
      "For Fujifilm X-Trans cameras: takes out the square that the sensor's autofocus pixels leave in the middle of dark and bias frames.",
      "It does nothing for other sensors, and only with a master bias or dark connected.",
    ],
  },
};
