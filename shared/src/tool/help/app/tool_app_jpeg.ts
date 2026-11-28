import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Writes the image as a JPEG at full size, and offers it for download on the step.",
    "The end of a workflow: connect the finished image. The JPEG is also on the step's output, for a Write-up step. Nothing is saved to a folder of your choosing: the Download button is how the file is had.",
    "! Nothing is stretched or resized. A linear image comes out almost black: stretch it first, and put a Resample before this step for a smaller web copy.",
  ],
};

export const HELP: ToolHelp = {
  name: {
    title: "File name",
    text: [
      "What the downloaded JPEG is called, without `.jpg`. Empty, it is named after the workflow's title. Characters a file system refuses are replaced by `-`.",
    ],
  },
  quality: {
    text: [
      "JPEG compression quality, 1–100: higher keeps more detail and gives a bigger file.",
      "Smooth gradients and faint nebulosity show compression blocks first; values around 90 are commonly used for sharing.",
      "! The image is written as it arrives, at full size: stretch it first (a linear image comes out almost black), and put a Resample before it for a smaller web copy.",
    ],
  },
};
