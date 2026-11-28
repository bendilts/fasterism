import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes a colour image apart into three greyscale ones: its red, green and blue or, converted first, its hue, saturation and lightness (HSL), its hue, saturation and value (HSV), or its CIE L\\*a\\*b\\*.",
    "To work on one channel by itself (noise reduction on blue alone, a mask made of the lightness) and, for red, green and blue, to put them together again with Channel combination.",
    "! Colour images only. The parts of HSL, HSV or L\\*a\\*b\\* do not go back through Channel combination, which makes red, green and blue of whatever it is given: take those apart to look at them or to make a mask.",
    "**Instead:** Lightness mask for a mask of the lightness in one step; Pixel math with one expression for each channel, in which an image stands for that channel.",
  ],
};

export const HELP: ToolHelp = {
  space: {
    title: "Colour space",
    text: ["What the three images leaving the step are. The outputs are named for all four: the first is R, H or L\\*, and so on."],
    options: {
      rgb: "Red, green and blue as they are in the image: nothing is converted. The choice for nearly everything.",
      hsl: "Hue, saturation and lightness, in that order on the three outputs.",
      hsv: "Hue, saturation and value (the brightest of the three channels), in that order.",
      lab: "CIE L\\* (lightness), a\\* (green to red) and b\\* (blue to yellow), in that order.",
    },
  },
};
