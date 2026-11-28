import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Stretches the image with an arcsinh curve that multiplies the three channels of a pixel alike, so the colour of stars and nebulae is kept while the faint signal comes up.",
    "A first stretch of a colour image whose stars should keep their colour, after the linear work is done; often followed by a second, gentler stretch or Curves. The step shows its result live. On a greyscale image it is simply a stretch.",
    "! What the stretch takes above white is cut off (Siril's clip modes change nothing here): strong values burn out bright stars. Even the lowest stretch, 1, brightens the image a little.",
    "**Instead:** Generalised hyperbolic stretch with the modified arcsinh stretch and a luminance colour model, which adds a symmetry point, linear highlights and a choice of what happens above white.",
  ],
};

export const HELP: ToolHelp = {
  stretch: {
    text: [
      "How strong the stretch is, from 1 to 1000. Each pixel is multiplied by a factor that is large for faint pixels and falls towards 1 for bright ones; the higher this is, the larger the factor at the faint end.",
      "No value suits every image: raise it until the faint signal shows, and watch what it does to the stars. Set the black point first, or the lifted sky comes out grey.",
      "! Bright stars are cut off at white as it rises.",
    ],
  },
  blackPoint: {
    title: "Black point offset",
    text: [
      "A level taken away from every pixel before the stretch: what is at or below it becomes black.",
      "Raise it to just below the sky's level, so that the stretch works on the signal and not on the pedestal under it. Too high, and faint signal is clipped away with the sky.",
    ],
  },
  human: {
    title: "Luminance weighted as the eye sees (-human)",
    text: [
      "How the one brightness of a colour pixel, from which its stretch factor is worked out, is made from its channels. On, green counts most and blue least, as the eye sees them; off, it is the plain mean of the three.",
      "On suits true-colour images, off narrowband palettes. Makes no difference to a greyscale image.",
    ],
  },
};
