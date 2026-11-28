import type { ToolAbout, ToolHelp } from "../help.ts";
import { RC_ASTRO_COMMON, RC_ASTRO_NEEDED } from "../common/rcastro.ts";

const NOT_CORRECT_ONLY = "Set aside with Correct only on.";

export const ABOUT: ToolAbout = {
  text: [
    "RC Astro's BlurXTerminator: deconvolution by a neural network. It sharpens the stars and everything else by separate amounts, and can estimate the blur from the stars of the image itself.",
    "On a linear image, early: after cropping and gradient removal, before noise reduction and the stretch. With Correct only it mends the shapes of stars and sharpens nothing, which is worth a pass of its own on each master.",
    RC_ASTRO_NEEDED,
    "**Instead:** Deconvolution, with the PSF of a Measure PSF step; Wavelet sharpening or Unsharp mask on a stretched image.",
  ],
};

export const HELP: ToolHelp = {
  correct_only: {
    text: [
      "Corrects the aberrations of the point spread function, stars that the optics or the guiding left misshapen, and sharpens nothing. Every other setting of the sharpening is then set aside.",
      "For a first pass that only repairs: on each channel's master before they are combined, or where the stars are bad and the image is to stay as soft as it is.",
    ],
  },
  sharpen_stars: {
    text: [
      "How much the stars are sharpened, which makes them smaller: from 0, their size as it is, to 0.7.",
      `The default 0.5 is the tool's own. Lower it if stars come out with dark rims or look pinched. ${NOT_CORRECT_ONLY}`,
    ],
  },
  adjust_star_halos: {
    text: [
      "Makes the halos round stars fainter (below 0) or stronger (above 0). 0 leaves them as the sharpening gives them.",
      `Below 0 where stars keep a glow round them after the sharpening, above 0 where it left them with dark rims. ${NOT_CORRECT_ONLY}`,
    ],
  },
  auto_nonstellar_psf: {
    title: "Automatic PSF",
    text: [
      "Has the tool estimate, from the stars of the image, the blur by which everything that is not a star is sharpened. Off, the PSF diameter below says how wide that blur is.",
      "Keep it on for images with stars. It is always off in lunar/planetary mode.",
    ],
  },
  nonstellar_diameter: {
    title: "PSF diameter (px)",
    text: [
      "The width in pixels of the blur that is taken out of everything that is not a star, used while Automatic PSF is off or in lunar/planetary mode.",
      "Take it from the stars of the image: a Measure PSF step on the same image says their FWHM, and this step offers that number. Too large a diameter over-sharpens.",
    ],
  },
  sharpen_nonstellar: {
    text: [
      "How much nebulae, galaxies and everything else that is not a star are sharpened, from 0 to 1.",
      `The default 0.5 is the tool's own. Higher brings out more detail and, in noisy parts, texture that is not in the sky: judge it on the faint parts, not the bright ones. ${NOT_CORRECT_ONLY}`,
    ],
  },
  lunar_planetary: {
    title: "Lunar/planetary mode",
    text: [
      "For images of the Moon and the planets, which have no stars to go by: the two settings for stars are set to 0, and the blur is the PSF diameter given, never an estimate.",
    ],
  },
  ...RC_ASTRO_COMMON,
};
