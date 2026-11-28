import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Finds pixels that are far hotter or colder than their neighbours, in the image itself, and replaces them.",
    "For frames calibrated without a master dark, which would have shown Calibrate the sensor's bad pixels, and for what calibration left. Run it over the calibrated frames before they are registered: registration smears a hot pixel into a blob this no longer finds.",
    "! Set too low, the hot threshold takes the cores of small stars for hot pixels. For a colour camera's frames that are not debayered yet, turn CFA image on.",
    "**Instead:** Calibrate with its cosmetic correction from the master dark; the rejection of Stack removes what does not stay in one place on the sky, which with dithered frames is every hot pixel.",
  ],
};

export const HELP: ToolHelp = {
  coldSigma: {
    title: "Cold pixels: sigma below",
    text: [
      "How far below its neighbours a pixel must be to count as cold: more than this many times the image's average deviation under the median of the pixels round it. It is then replaced by that median.",
      "Higher finds fewer. Cold pixels are rarer and less visible than hot ones.",
    ],
  },
  hotSigma: {
    title: "Hot pixels: sigma above",
    text: [
      "How far above its neighbours a pixel must be to count as hot: more than this many times the image's average deviation over the median of the pixels round it. It is then replaced by the mean of its neighbours.",
      "Lower finds more hot pixels, and begins to bite into the sharpest stars, most of all where stars are only a pixel or two wide. Raise it if stars lose their cores.",
    ],
  },
  cfa: {
    title: "CFA image",
    text: [
      "Says the image is a colour camera's raw frame, not yet debayered: Siril then runs the variant of the command made for the colour pattern.",
      "On for such frames; off for mono frames and for anything debayered or stacked in colour. Sensors without a Bayer pattern (X-Trans) are not handled.",
    ],
  },
};
