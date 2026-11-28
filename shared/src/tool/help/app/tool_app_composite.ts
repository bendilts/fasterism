import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "A step that is a whole sub-workflow: a group of steps shown and used as one.",
    "For a part of the processing that belongs together or is used more than once (one channel's calibration, a star separation), and to keep a large workflow readable. Its ports are the Input and Output steps placed inside it. Image to display and Status to display steps say what it shows once it has run, and the toggle before a setting's name inside puts that setting on the composite too.",
    "> **Save composite for re-use**, in the ☰ menu, keeps it for other workflows: the tool search then offers it, and puts in a copy.",
  ],
};

export const HELP: ToolHelp = {};
