import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Passes on the file of the first of its inputs, from the top, that receives one.",
    "It says “this file if there is one, or else that one”: a reference frame you connect, or else the one the workflow picks; inside a composite, an optional input that falls back to something made inside. With nothing arriving anywhere it gives nothing, and the steps after it do not run.",
    "It has room for eight choices and shows the ones in use and one more: the third appears once the second has a line.",
    "**Instead:** Coalesce file set does the same for sets of files.",
  ],
};

export const HELP: ToolHelp = {};
