import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Writes an account of the image connected to it, for a post: what was captured, with what, and what was done to it, without a single parameter.",
    "Connect the finished image, or its JPEG, at the end of the workflow. The account is made from the workflow itself and the headers of the frames (frames, exposures and nights per filter, calibration frames, camera, the processing steps), so it is true to the run that made the picture. Once generated, the step shows it, with buttons to copy it as rich text or as Markdown.",
    "> Telescope, mount and closing notes are what no header carries. Their defaults are on the Settings page.",
  ],
};

export const HELP: ToolHelp = {
  title: {
    text: [
      'The heading of the write-up. Empty, it is the workflow\'s title, or else the OBJECT keyword of the frames. When OBJECT is a catalogue number the heading does not already say ("ngc7380"), it is added after it: "Wizard Nebula (NGC 7380)".',
    ],
  },
  telescope: {
    title: "Telescope / optics",
    text: [
      "Your telescope or lens, as you want it written (\"Esprit 100 with 0.8× reducer\"). It goes first in the Equipment line; focal length and the camera's gain, offset and temperature are added from the frames' headers. Empty, it is the telescope on the Settings page.",
    ],
  },
  mount: {
    title: "Mount / tracking",
    text: [
      "The mount (and guiding, if worth saying), added at the end of the Equipment line. Empty, it is the mount on the Settings page, or else left out.",
    ],
  },
  notes: {
    title: "Closing notes",
    text: [
      "A paragraph added at the end, after the processing steps: location, conditions, thanks. Empty, it is the closing notes on the Settings page, or else nothing.",
    ],
  },
};
