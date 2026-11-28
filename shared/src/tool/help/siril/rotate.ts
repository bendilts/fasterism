import type { ToolAbout, ToolHelp } from "../help.ts";
import { CLAMPING, interpolation } from "../common/geometry.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Turns the image about its centre, by any angle.",
    "For framing: north up, a slanting subject made level. The step's buttons for 90°, 180° and 270° set exact turns. A half turn, and a quarter turn with the image's size left free, only move pixels and lose nothing. Any other angle interpolates, which softens the image a little and smooths its noise: do it once, late.",
    "! Unless the size is kept, the canvas grows to hold the turned image and its new corners are black. Crop them away before anything that goes by the image's statistics.",
    "**Instead:** Mirror to flip an image without interpolating.",
  ],
};

export const HELP: ToolHelp = {
  angle: {
    title: "Angle (radians, counter-clockwise)",
    text: [
      "How far the image is turned, in radians, counter-clockwise as the picture is seen; a negative angle turns clockwise. Degrees × 0.0174533 gives radians: 0.2618 is 15°.",
      "0 does nothing. Use the buttons above for quarter and half turns: an angle typed to six decimals is not exactly a quarter turn, and is interpolated.",
    ],
  },
  keepSize: {
    title: "Keep the image's size",
    text: [
      "Off, the canvas grows to hold the whole turned image, and the corners it gains are black.",
      "On, the result has the width and height of the image arriving: what turns out of the frame is cut off, and where the turned image no longer reaches it is black.",
    ],
  },
  interpolation: interpolation("turned"),
  clamping: CLAMPING,
};
