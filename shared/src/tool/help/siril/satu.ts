import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Siril's `satu`: the colour of the pixels brighter than the background made stronger, or weaker, for every hue or for one range of them.",
    "Late, on a stretched colour image, once the noise is down: more saturation is also more colour noise. A small amount applied twice does better than a large one once. The step shows its result live beside it.",
    "! Colour images only. On a linear image there is little to see of what it does.",
    "**Instead:** Curves on one channel to correct a cast; a Lightness mask on its mask port to keep it further off the sky; Generalised hyperbolic stretch with the saturation colour model to stretch the saturation itself.",
  ],
};

export const HELP: ToolHelp = {
  amount: {
    title: "Amount",
    text: [
      "How far the saturation (of hue, saturation and lightness) is pushed: it is multiplied by 1 + this. 1 doubles it, 0 does nothing (the step runs no command), −1 turns the pixels grey.",
      "Start from the default and repeat the step rather than raise it far: Siril itself advises working up to the result in passes.",
    ],
  },
  backgroundFactor: {
    title: "Background factor",
    text: [
      "Only pixels whose lightness is above this number times the median plus the standard deviation of the green channel are changed; the rest are left exactly as they are. 1 is Siril's default; 0 changes every pixel.",
      "Raise it if the sky's colour noise is being brought out; lower it if faint coloured nebulosity is left behind. The live picture says the level it comes to.",
    ],
  },
  hueRange: {
    title: "Hue range",
    text: [
      "Which colours are changed: all, or one of Siril's six ranges of the colour circle. The ranges have hard edges, and a few hues between two of them (20° to 21°, 60° to 61°) are in none.",
    ],
    options: {
      all: "Every hue. The default.",
      pinkToOrange: "The reds: 346° round through 0° to 20°.",
      orangeToYellow: "21° to 60°.",
      yellowToCyan: "61° to 200°: the yellows and greens.",
      cyan: "170° to 200°.",
      cyanToMagenta: "201° to 280°: the blues.",
      magentaToPink: "281° to 345°.",
    },
  },
};
