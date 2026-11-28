// Help for settings that many tools have and that mean the same in each: used for any tool that has the field
// and no help of its own for it (fieldHelp in ../help.ts).
import type { ToolHelp } from "../help.ts";

/** By field id: the help any tool with this field gets unless its own file says otherwise. */
export const COMMON_HELP: ToolHelp = {
  invertMask: {
    title: "Invert mask",
    text: [
      "Turns the mask connected to this step round before it is applied: where the mask is white the image is left alone, where it is black the step acts in full.",
      "A mask lets the step through where it is white and keeps the image as it arrived where it is black; in between, the two are mixed. Invert it when the mask you have shows the thing you want to *protect*: the stars of a star removal, to denoise or stretch the background but not the stars; a lightness mask, to work on the faint parts but not the bright core.",
      "The mask is applied by the app after the step has run: the step's result and the image that arrived are blended through it. It must be of the image's size.",
      "> Turn on the mask overlay (the switch on the corner of the picture) to see which parts of the image the mask lets through. Red is protected.",
    ],
  },
  starsLuminance: {
    title: "Stretch only luminance",
    text: [
      "How the stars on the Stars port are given this step's curve. They leave on its Stars output as bright as the curve makes them in the image with its stars, so that screened back onto the stretched image (Blend images, screen) they give what the curve would have made of the image before the stars were taken out. Nothing about them is set by hand.",
      "- **Off**: each channel of the stars is stretched as that channel of the image is. A stretch of each channel on its own whitens the stars' colour, as it whitens the image's.",
      "- **On**: the stars keep the colour they arrive with, brightened by what the curve does to the mean of the channels; a star that would go above white is dimmed as a whole rather than clipped in one channel.",
      "> Give the stars of a star removal to the first stretch, and each stretch's Stars to the next one's, up to the blend: every stretch on the way then gives them its curve.",
    ],
  },
};
