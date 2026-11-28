import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    'Says which status lines the composite step shows of itself once it has run: the line of every step connected here ("86 of 131 frames registered").',
    "It belongs only inside a composite, and takes any number of connections. The files that come along them are not used. It is not a port: nothing leaves through it, and it does nothing itself.",
  ],
};

export const HELP: ToolHelp = {};
