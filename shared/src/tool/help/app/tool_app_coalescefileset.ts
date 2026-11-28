import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Passes on the set of the first of its inputs, from the top, that receives a set with anything in it: whole and alone, the sets are not merged.",
    "For a fallback: the reference frames if there are any, or else the frames themselves. With nothing arriving anywhere it gives nothing, and the steps after it do not run.",
    "It has room for eight choices and shows the ones in use and one more: the third appears once the second has a line.",
    "**Instead:** Coalesce file does the same for single files. To join sets into one, connect them all to the same input of the step that takes them.",
  ],
};

export const HELP: ToolHelp = {};
