import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Stretches the image the way Siril's own display does: the black point a few sigma below the peak of the histogram, and the midtones set so that the peak lands at the target background.",
    "The quickest way from a linear image to one you can look at, with nothing to tune: for a first look, for a mask, or as the stretch of a workflow that has to run unattended. Do the linear work (gradients, colour calibration, deconvolution, noise) before it.",
    "! It brings up everything, stars included, as far as the sky allows: stars come out larger than a careful stretch leaves them. The peak of the histogram is taken as the sky.",
    "**Instead:** Auto generalised hyperbolic stretch, which holds bright stars back; Generalised hyperbolic stretch or Histogram transformation to set the curve yourself (the Histogram transformation's Auto stretch button starts it from the numbers this would choose).",
  ],
};

export const HELP: ToolHelp = {
  linked: {
    title: "One stretch for all channels",
    text: [
      "On, one black point and one midtones balance are worked out for the three channels together, and the colour balance of the image is kept.",
      "Off, each channel gets its own: the three histograms are pulled onto each other, which neutralises a colour cast and also undoes a colour calibration.",
      "! Keep it on after colour calibration. Off is for an image whose colours were never balanced, to look at it.",
    ],
  },
  shadowsClip: {
    title: "Shadows clipping (sigma from the peak)",
    text: [
      "Where the black point goes, in sigma of the sky's noise from the peak of the histogram: below 0 is darker than the sky.",
      "The default −2.8 is that of Siril's display stretch and clips only the darkest noise. Closer to 0 gives a darker, more contrasted sky and clips more of it to black; further below keeps everything and leaves the sky greyer.",
    ],
  },
  targetBackground: {
    text: [
      "How bright the sky (the peak of the histogram) comes out, from 0 to 1.",
      "The default 0.25 is bright, for judging faint detail. A finished picture usually wants a darker sky: lower it.",
      "! On a frame filled by a bright nebula or galaxy the peak is the subject, not the sky, and the real sky comes out darker than this.",
    ],
  },
};
