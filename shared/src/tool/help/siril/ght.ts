import type { ToolAbout, ToolHelp } from "../help.ts";
import { aboveWhite, HIGHLIGHT_PROTECTION, localIntensity, MEDIAN_IS_SKY, SHADOW_PROTECTION } from "../common/stretch.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Siril's family of shaped stretches in one step: the generalised hyperbolic stretch (ght), the modified arcsinh stretch (modasinh), either of them run backwards (invght, invmodasinh), and a plain move of the black point (linstretch).",
    "The main road from a linear image to a stretched one, once the gradients, colour, deconvolution and noise have been dealt with, and later the tool for putting contrast where it is wanted. The step draws the curve over the histogram of the image arriving and shows its result live. A few mild stretches, each centred where it should add contrast, usually beat one hard one.",
    "! Siril's strength ends at 10. linstretch has no inverse and no luminance model.",
    "**Instead:** Auto stretch or Auto generalised hyperbolic stretch when nothing needs tuning; Histogram transformation for Siril's shadows, midtones and highlights; Arcsinh stretch for a stretch that keeps star colour with one number; Curves once the image is stretched.",
  ],
};

export const HELP: ToolHelp = {
  stretch: {
    text: ["Which of Siril's stretch commands the step runs. The settings below change with it."],
    options: {
      ght: "The generalised hyperbolic curve: strength, intensity, symmetry point and the two linear ends. The one to reach for first.",
      modasinh:
        "A modified arcsinh curve round the symmetry point, with the two linear ends but no intensity. Gentle on the highlights; with a luminance colour model it brings up faint signal while keeping star colour.",
      linstretch:
        "No curve: the black point moves and everything above it is spread out to fill the range, so a linear image stays linear. For taking a pedestal off before the real stretch.",
    },
  },
  inverse: {
    title: "Inverse (invght, invmodasinh)",
    text: [
      "Runs the curve the other way. Given the settings of an earlier stretch it takes that stretch back; on its own it darkens, compressing the levels the forward curve would spread.",
      "Exact when each channel is stretched on its own. With a luminance or the saturation the way back is not quite the way there.",
      "Not shown for linstretch, which Siril cannot run backwards; and Automatic stretch is not offered with it, as there is no sky to aim for.",
    ],
  },
  autoStretch: {
    title: "Automatic stretch",
    text: [
      "On, the symmetry point and the strength are worked out from the image every time the step runs: the symmetry point goes to the sky (the median of the channels stretched) and the strength is whatever brings the sky to Target background with the curve as the other settings shape it. The status line reports what was found.",
      "Lets one workflow handle other data without retuning. Intensity and the linear ends still shape the curve: a high intensity keeps the stretch on the faint end and the stars tight.",
      "! A very dark sky can need more than Siril's largest strength, 10: the step then uses 10 and the status line says the sky fell short. Lower the target or stretch twice. Not available with the Saturation colour model.",
    ],
  },
  targetBackground: {
    text: [
      "How bright the sky (the median) ends up after the automatic stretch, from 0 to 1.",
      "0.25, the default, matches Siril's own screen stretch: bright, for judging faint detail. A finished image usually wants a darker sky, either from a lower target here or from Curves afterwards.",
      MEDIAN_IS_SKY,
    ],
  },
  strength: {
    title: "Stretch strength (D)",
    text: [
      "How hard the image is stretched, Siril's -D=, from 0 to 10. At 0 nothing happens (and Siril is given no command).",
      "Put the symmetry point in place first, then raise this until the subject appears. Bring linear data up over a couple of moderate stretches rather than one: each can then aim its contrast somewhere else.",
      "Hidden while Automatic stretch is on, which finds it from the image.",
    ],
  },
  intensity: {
    ...localIntensity("from 0 to 15"),
    text: [
      ...localIntensity("from 0 to 15").text,
      "Only ght has it. Siril's help mentions values down to −5, but the command refuses anything below 0.",
    ],
  },
  symmetryPoint: {
    title: "Symmetry point (SP)",
    text: [
      "The level where the stretch bites hardest: contrast is added around it, pushing the levels on either side apart.",
      "For the first stretch of linear data, set it where the sky gives way to the faint signal: on or just below the histogram's peak for a field full of nebula, a little above it for a galaxy on dark sky. Afterwards, set it on the tones that should gain contrast. A click on the histogram, or Pick and a click on the picture, puts it there.",
      "Hidden while Automatic stretch is on, which puts it at the sky.",
    ],
  },
  shadowsLinearTo: SHADOW_PROTECTION,
  highlightsLinearFrom: HIGHLIGHT_PROTECTION,
  autoBlackPoint: {
    text: [
      "linstretch only: the black point is worked out from the image each time the step runs, Black point σ standard deviations of the sky below its median, one value for all the channels stretched. The status line reports where it went.",
      "For a workflow meant for other data: a typed black point only fits the image it was typed for.",
    ],
  },
  blackPointSigma: {
    title: "Black point (sigma from the sky)",
    text: [
      "Where the automatic black point lands, counted in standard deviations of the sky's noise from its median; below 0 is under the sky.",
      "The default −2.8 trims only the darkest noise. Nearer 0 gives a darker sky with more of it clipped to black; further below keeps everything and leaves the sky grey.",
    ],
  },
  blackPoint: {
    title: "Black point (BP)",
    text: [
      "linstretch only, Siril's -BP=: the level that becomes black. Everything at or below it goes to 0 and the rest is spread up to 1.",
      "Set it just under the foot of the histogram to remove a pedestal before stretching. Past the foot, faint signal is cut away for good.",
    ],
  },
  channels: {
    text: [
      "Which channels of a colour image are stretched; the others pass through untouched. Siril's channels argument. A greyscale image has its one channel stretched whatever is chosen.",
      "Stretching one or two channels shifts the colour: for a cast, or a narrowband channel that came out weak.",
      "With a luminance colour model, the luminance is made of the chosen channels only, and Siril weights them evenly when not all three are chosen.",
    ],
    options: {
      all: "Red, green and blue.",
    },
  },
  colourModel: {
    text: [
      "How the curve is applied to a colour image (Siril's -independent, -human, -even, -sat). Nothing changes for a greyscale image.",
    ],
    options: {
      independent:
        "Each channel goes through the curve by itself. Simple, and undone exactly by Inverse, but colours wash out towards white where the stretch is strong.",
      human:
        "A luminance with green counting most and blue least, as the eye sees them, goes through the curve, and every channel is multiplied by the same factor, so the colour is kept. Suits true-colour images. With only some channels chosen Siril weights them evenly instead.",
      even: "The same with the plain mean of the channels as the luminance. Suits narrowband palettes, whose channels are not the colours the eye weights were made for.",
      sat: "The curve is applied to how saturated each pixel is, not how bright: stretching raises the saturation most near the symmetry point, the inverse lowers it. Takes all three channels. For an image already stretched. linstretch with it moves the black point of the saturation.",
    },
  },
  clipMode: aboveWhite(["Shown for the two luminance colour models, the only ones where it can happen."]),
};
