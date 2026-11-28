import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Writes the image as a TIFF at full size, and offers it for download on the step.",
    "For taking the finished image into another program, such as Photoshop for a print: unlike a JPEG, nothing is lost to compression, and at 16 bits there is room for further editing. The file is not compressed, and carries the image's colour profile (sRGB; a greyscale image gets a grey profile with the same tone curve).",
    "The TIFF is also on the step's output, for a Write-up step. Nothing is saved to a folder of your choosing: the Download button is how the file is had.",
    "! Nothing is stretched or resized. A linear image comes out almost black: stretch it first.",
  ],
};

export const HELP: ToolHelp = {
  name: {
    title: "File name",
    text: [
      "What the downloaded TIFF is called, without `.tif`. Empty, it is named after the workflow's title. Characters a file system refuses are replaced by `-`.",
    ],
  },
  bits: {
    text: [
      "How many bits each channel of a pixel is written with.",
      "16 bits (65,536 levels) keeps smooth gradients smooth through further curves and print sharpening; it is what to hand a print workflow. 8 bits (256 levels) gives a file half the size, for a program that reads nothing else.",
    ],
    options: {
      "16": "65,536 levels a channel: room for further editing. The default.",
      "8": "256 levels a channel: half the size, and bands in smooth gradients if the picture is edited again.",
    },
  },
};
