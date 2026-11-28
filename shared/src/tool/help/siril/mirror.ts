import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Flips the image: left to right, top to bottom, or both.",
    "To undo the mirror image that a star diagonal or an odd number of mirrors gives, or to bring an image the same way round as another before they are compared. Pixels are moved and none is changed.",
    "**Instead:** Rotation for a turn. Both mirrors at once are a half turn.",
  ],
};

export const HELP: ToolHelp = {
  axis: {
    title: "Mirror",
    text: ["Which way the image is flipped."],
    options: {
      horizontal: "Left and right change places: what a mirror beside the picture shows.",
      vertical: "Top and bottom change places.",
      both: "Both: the image turned by half a turn, not mirrored at all.",
    },
  },
};
