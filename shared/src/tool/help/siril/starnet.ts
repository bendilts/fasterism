import type { ToolAbout, ToolHelp } from "../help.ts";
import { ADD_STARS_BACK, STARNET_INSTALLED } from "../common/stars.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes the stars out of the image with StarNet, a neural network: the starless image leaves on one port, the stars on the others.",
    "To work on the nebula and the stars apart; the stars also make a mask.",
    "**Stars** is the image less the starless one; **Stars, to screen** goes back by a Screen blend, once the two are stretched apart. Each is made only for a line from its port.",
    ADD_STARS_BACK,
    STARNET_INSTALLED,
    "**Instead:** StarXTerminator; Separate stars for smaller stars in one step.",
  ],
};

export const HELP: ToolHelp = {
  stretch: {
    title: "Linear image",
    text: [
      "Says the image arriving is linear. StarNet was trained on stretched images, so the script stretches the image for it (Siril's automatic stretch, each channel apart) and undoes that stretch on what comes back: the results leave linear again.",
      "On for a linear image, off for a stretched one. Either mistake spoils the result: StarNet finds few stars in a linear image as it is, and a stretched one would be stretched once more. The step says so when it knows the image is the other kind.",
    ],
  },
  stride: {
    text: [
      "How far apart the tiles are that StarNet works through the image in, in pixels: an even number up to 512.",
      "512 here, which is about twice as fast as 256, the default of StarNet's authors, and was found to give the same starless image to within a few millionths, with no seams between tiles. A smaller stride overlaps the tiles more and takes longer; try 256 or less only where the borders of tiles show, or round very large stars.",
    ],
  },
  upscale: {
    title: "Upsample ×2",
    text: [
      "Has StarNet work on the image enlarged two times, and reduces what comes back again.",
      "For very tight stars that are otherwise left behind. It takes several times as long.",
    ],
  },
  protectHighlights: {
    title: "Protect highlights",
    text: [
      "StarNet's own guard for the brightest parts of the image, on unless there is a reason: it keeps a bright core of nebula or galaxy from being taken for a star.",
      "Off only where a bright star is left behind in the starless image. Needs StarNet 2.5.3 or later.",
    ],
  },
};
