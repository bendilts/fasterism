import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Raises local contrast (contrast-limited adaptive histogram equalisation): the image is divided into tiles, the histogram of each is spread out up to a limit, and the tiles are blended into each other.",
    "For bringing out structure in nebulae and galaxies on a stretched image, late, usually through a mask and at part strength: Blend images mixes the result with the image as it was.",
    "! Stretched images only: on a linear one it acts as a violent stretch. It lifts the noise of even areas and flattens the natural fall of brightness from a core outwards.",
    "**Instead:** Curves or Generalised hyperbolic stretch to place contrast at chosen levels over the whole image; Wavelet sharpening or Unsharp mask for finer detail.",
  ],
};

export const HELP: ToolHelp = {
  clipLimit: {
    title: "Contrast limit",
    text: [
      "How far the histogram of a tile may be spread: the limit that keeps the noise of an even tile from being blown up.",
      "Higher gives stronger local contrast and more noise where little is going on. Start from the default 2 and raise it in small steps.",
    ],
  },
  tileSize: {
    title: "Tiles across and down",
    text: [
      "How many tiles the image is cut into each way: 8 makes a grid of 8 × 8.",
      "More, smaller tiles follow smaller structure and make the result busier. Fewer act on larger regions and look calmer.",
    ],
  },
};
