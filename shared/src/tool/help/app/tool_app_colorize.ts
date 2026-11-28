import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Gives a greyscale image one colour and keeps how bright every part of it is: a single-channel stack (Hα, say) in a hue of your choosing, in one step.",
    "The brightest parts fade to white, as a bright emission core does, rather than clipping in one channel. Of a colour image, its brightness is coloured.",
    "Use it on a stretched image, after the stretches, before the stars go back.",
    "> The picture follows both sliders; the swatch shows the colour from dark to bright.",
    "**Instead:** LRGB combination, to colour a luminance from a colour image of its own.",
  ],
};

export const HELP: ToolHelp = {
  hue: {
    title: "Hue",
    text: [
      "The colour, as an angle around the colour wheel: 0 red, 30 orange, 60 yellow, 120 green, 180 cyan, 210 sky blue, 240 blue, 300 magenta.",
    ],
  },
  saturation: {
    title: "Saturation",
    text: [
      "How strong the colour is: 0 leaves the image grey, 1 is the hue at its purest. Around 0.4 to 0.6 looks natural; a pure blue at 1 is a dark colour, so the image turns white sooner in its bright parts to stay as bright.",
    ],
  },
};
