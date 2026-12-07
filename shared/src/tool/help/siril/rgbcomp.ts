import type { ToolAbout, ToolHelp } from "../help.ts";
import { channelWeight } from "../common/channels.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Makes one colour image of greyscale ones: the image on R becomes its red, the one on G its green, the one on B its blue. A channel with no image connected is black.",
    "For the masters of a mono camera's filters, and for narrowband palettes (SHO: SII on R, Hα on G, OIII on B). They must be registered to each other and of one size; at least one is needed. Combine while the images are linear and calibrate the colour afterwards, or bring the channels to one level first with Linear match. The step shows the combination live.",
    "! Siril takes the three as they are, pixel by pixel: nothing is aligned and nothing is normalised here.",
    "**Instead:** LRGB combination to put a luminance on as well; Blend images or Pixel math to mix masters into one channel first (Hα into red); Colour correction matrix to remix a colour image.",
  ],
};

export const HELP: ToolHelp = {
  kR: channelWeight("R", "R"),
  kG: channelWeight("G", "G"),
  kB: channelWeight("B", "B"),
};
