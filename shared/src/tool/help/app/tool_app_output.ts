import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "A port of the composite, seen from inside it: what is connected to this step leaves through the composite's output port.",
    "It belongs only inside a composite, and does nothing itself. The port gives a set when what is connected here is one. A composite with a single Output step, and no Image to display step, shows the image leaving through it.",
  ],
};

export const HELP: ToolHelp = {
  label: {
    title: "Port name",
    text: [
      'The name of the output port this step makes on the composite step, as seen from outside. Empty, it takes the name of the port connected to it inside (or "Output").',
    ],
  },
};
