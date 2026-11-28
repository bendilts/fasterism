import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Takes the background gradient out of a linear image by holding it against a sky survey of the same field, which has none: the image is fitted as the survey plus a smooth surface, and the surface is taken out.",
    "The fit covers the whole frame, subject included, so it finds the gradient under nebulosity that fills the frame, where Background model can only guess from the sky around it.",
    "An image without a plate solution is solved against the plates first, from the pointing and pixel scale in its header.",
    "**Reference:** a registered image of the same field there stands for the survey (for OIII, the gradient-corrected Hα of the same frames).",
    "**Network:** a field's survey cutout (DSS2 or IPHAS) is fetched from CDS once, sending only sky coordinates and size, and kept.",
    "Connect Model to see what was taken out: it should be smooth and show nothing of the subject.",
    "**Instead:** Background model with a sky mask, where the sky between the subjects is plain.",
  ],
};

export const HELP: ToolHelp = {
  survey: {
    title: "Survey",
    text: [
      "The survey the image is held against, the nearer to its filter the better. DSS2 red is of the red plates, which take Hα and SII: for those filters, and red or luminance. DSS2 blue is of the blue plates: for blue. DSS2 red and blue gives the fit both: for colour images and luminance.",
      "There is no survey of OIII: the blue plates take Hβ and starlight as much as OIII, so the large scales they give an OIII master are wrong (too strong where Hα is bright, missing an OIII cloud they do not show). For OIII connect the gradient-corrected Hα of the same frames on Reference instead, or use Background model with a sky mask.",
      "With an image on Reference (of the same field, registered to this one), the survey is not used: nothing is fetched and no plate solution is needed. For OIII, the Hα of the same frames with its own gradient taken out keeps the OIII glow where Hα glows, and what is smooth and not in Hα goes with the gradient.",
      "IPHAS Hα is a true Hα survey, sharper than the plates, but of the northern Milky Way only (within about 5° of it); a field outside it is refused.",
      "The plates cover the whole sky. They work best on a field of up to two degrees or so: across a wider one the plates' own vignetting shows.",
    ],
  },
  scale: {
    title: "Gradient scale (px)",
    text: [
      "How large the smallest feature of the gradient may be: the surface has a knot every this many pixels. Smaller follows what flats or a reflection leave (a bright arc along an edge, a corner) as well as light pollution; the survey keeps the subject out of it, so it can be smaller than a model of samples of the sky could be.",
      "512 suits most masters; 256 for an arc or a band the size of a tenth of the frame; 1024 or more for a field whose survey shows little.",
    ],
  },
  flatten: {
    title: "Flatten the subject's large scales by (%)",
    text: [
      "0 keeps the subject's large-scale brightness as the survey shows it. Above 0, that share of it goes with the gradient: a big bright glow is lowered against its faint outskirts, so the stretch can show the outskirts and the structure in the glow, where it would otherwise spend its range on the glow's own slope.",
      "A survey correction whose reference is scaled by the stars' photometry does much the same (on one Hα field such a correction matched 20 %). Keep it at 0 for a measurement, and below 30 % for a picture.",
    ],
  },
  download: {
    title: "Download the survey (from CDS, once)",
    text: [
      "On, the cutout of a field met for the first time is fetched from CDS (sky coordinates and size only). Off, the step works only with cutouts it has kept, and fails on a new field, saying so.",
    ],
  },
};
