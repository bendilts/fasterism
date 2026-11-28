import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "Measures the point spread function of an image on its stars and draws it as a small image: the profile most of the stars have, with their median widths and angle.",
    "For the PSF port of Deconvolution. Measure the linear image the deconvolution is run on. The status line says the FWHM found, and a BlurXTerminator step on the same image offers it as its PSF diameter.",
    "! It is one PSF for the whole frame. Where the stars change shape across the field, it fits none of them well.",
    "**Instead:** Deconvolution can make its PSF from the stars itself; BlurXTerminator finds the blur by itself, and copes with one that changes across the field.",
  ],
};

export const HELP: ToolHelp = {
  shape: {
    title: "Profile",
    text: [
      "The star profile fitted to each star. The PSF made is the profile most of the measured stars have, with their median widths, angle and (for Moffat) median β.",
      "> Keep **The one that fits best**: real stars have broader wings than a Gaussian, and the fit finds out.",
    ],
    options: {
      auto: "Each star is fitted with a Gaussian and with a Moffat; the PSF has whichever profile is the better fit of most stars. The default.",
      gaussian: "Gaussian only: no wings to speak of.",
      moffat: "Moffat only, its β (wing strength) fitted per star: lower β, broader wings.",
    },
  },
  maxStars: {
    title: "Stars measured",
    text: [
      "How many stars count: the brightest ones below the saturation limit that stand alone, not doubles or stars cut by the edge. Their medians make the PSF, so a few odd fits do not matter.",
      "The default 100 is plenty for a steady result; fewer bright stars give the cleanest fits, more reach into fainter, noisier ones. The status line says how many were used.",
    ],
  },
  saturation: {
    title: "Leave out stars brighter than",
    text: [
      "Stars whose peak (background plus amplitude, in the image's 0–1 values) reaches this are left out: a saturated star has a flat top and would make the PSF too wide.",
      "! On a linear image keep it below where the camera saturates. If the step says every star is above the saturation level, the image may be stretched: measure the linear one.",
    ],
  },
  size: {
    title: "PSF image size (pixels)",
    text: [
      "The side of the PSF image made, in pixels (made odd so the peak is in the middle). 0 draws it out as far as the profile reaches a thousandth of its peak.",
      "Keep 0 unless the deconvolution needs a fixed size: too small cuts off the wings, which matter for Moffat profiles.",
    ],
  },
};
