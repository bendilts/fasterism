import type { ToolAbout, ToolHelp } from "../help.ts";

const NO_PSF_IMAGE = "Shown while nothing is connected to the PSF port: an image there is the PSF, and none is made.";
const AIRY = "For the Airy disc profile.";

export const ABOUT: ToolAbout = {
  text: [
    "Undoes part of the blur of seeing and optics. A point spread function (PSF: the shape a star is blurred into) is made first, and the image is restored with it by Richardson-Lucy, Split Bregman or Wiener deconvolution.",
    "On a linear image, after gradient removal and before the stretch. The PSF comes from the stars of the image, from a blind estimate, from numbers, or from an image on the PSF port (a Measure PSF step on the same image).",
    "! Pushed, it amplifies noise and puts dark rings round stars. Few iterations, and a mask that keeps it off the background, do most of the good. Where there are stars, use Richardson-Lucy.",
    "> If the background turns gritty, a light Denoise (NL-Bayes) before this step is what Siril's documentation suggests: its variance stabilised variant at an amount of 0.5 to 0.6.",
    "**Instead:** BlurXTerminator, which copes with a PSF that changes across the field and needs no tuning.",
  ],
};

export const HELP: ToolHelp = {
  method: {
    text: ["How the image is restored once the PSF is there."],
    options: {
      rl: "Richardson-Lucy: iterative, and made for the noise that counting photons gives. The method for deep-sky images, and the only one of the three that behaves round stars.",
      sb: "Split Bregman: a regularised restoration that needs hardly any iterations. For images without stars: a starless image, the Moon, a planet. Poor round stars.",
      wiener: "Wiener: a single pass that assumes the same noise everywhere. For the Moon and planets; usually poor on deep-sky images.",
    },
  },
  iterations: {
    text: [
      "How many times Richardson-Lucy refines its estimate. Every pass sharpens a little more and brings out a little more noise; too many put dark rings round stars.",
      "The default 10 is Siril's. Gradient descent needs more passes than the multiplicative method for the same effect. Raise it in steps and stop at the first sign of rings.",
    ],
  },
  sbIterations: {
    title: "Iterations (Split Bregman)",
    text: ["How many passes Split Bregman makes. The default 1 is Siril's, and more seldom changes much."],
  },
  alpha: {
    title: "Regularisation (alpha)",
    text: [
      "How strongly the restoration is kept from amplifying noise. **Lower regularises more**: a smoother, safer result. Higher lets more detail through, and more noise with it.",
      "The default 3000 is Siril's for all three methods. For Richardson-Lucy it counts only with a regularisation chosen; with the multiplicative method very low values make the iterations unstable.",
    ],
  },
  regularisation: {
    text: ["What Richardson-Lucy penalises to keep noise down, with the strength alpha gives it."],
    options: {
      tv: "Total variation: penalises fine ups and downs from pixel to pixel, which is what amplified noise is. The default of the step.",
      fh: "The Frobenius norm of the Hessian: penalises curvature rather than slope.",
      none: "Nothing, and alpha then does nothing either. Only for a very few iterations on clean data.",
    },
  },
  multiplicative: {
    title: "Multiplicative method",
    text: [
      "Uses the classic multiplicative form of Richardson-Lucy instead of gradient descent. It gets there in fewer iterations, and Siril's documentation finds it good enough for stretched images.",
      "Off (gradient descent) is the one for linear data: its step can be made small where rings appear, and it stands stronger regularisation.",
    ],
  },
  stepSize: {
    title: "Gradient descent step",
    text: [
      "How far each iteration of the gradient descent moves. Smaller is gentler and needs more iterations; too large, and the iterations never settle.",
      "The default 0.0005 is Siril's. Lower it if rings appear round bright stars.",
    ],
  },
  stop: {
    title: "Stop when an iteration changes less than",
    text: [
      "Ends the iterations early, once one of them changes the image by less than this. 0 runs them all.",
      "Raise it if rings appear round stars before the iterations are through.",
    ],
  },
  psf: {
    title: "PSF (where it comes from)",
    text: [
      "How the PSF is made. The restoration undoes a blur of exactly this shape, so it has to match the stars of the image.",
      NO_PSF_IMAGE,
      "> A Measure PSF step on the same linear image, connected to PSF, shows the PSF before it is used and says its FWHM.",
    ],
    options: {
      stars:
        "Siril detects the stars of the image, takes those that are neither faint nor saturated, and builds the PSF from their average profile. For linear deep-sky images; it needs enough such stars to be found.",
      blind: "Estimated from the image itself, with stars or without. It also works on stretched images, the Moon and planets.",
      manual: "Drawn from the numbers below: a Gaussian, a Moffat, a disc or an Airy pattern.",
    },
  },
  psfSize: {
    title: "PSF size (px)",
    text: [
      "The side of the square the PSF is drawn in. It must be odd, as the PSF is centred on a pixel: an even number fails the step. 0 leaves the size to Siril.",
      "It has to hold the whole PSF: too small cuts its wings off. Much too large slows a blind estimate down and makes it worse.",
      NO_PSF_IMAGE,
    ],
  },
  symmetric: {
    title: "Symmetric PSF",
    text: [
      "Makes the PSF from the stars round: their average width, without their elongation.",
      "On where the stars are round, or elongated differently across the field. Off to correct an elongation that is the same everywhere (a guiding drift).",
    ],
  },
  blindMethod: {
    text: ["How the PSF is estimated from the image."],
    options: {
      l0: "ℓ0 descent: Siril's default, faster and usually the better of the two. It needs edges in the image to go by.",
      si: "Spectral irregularity: slow and usually weaker, but it needs no edges. Worth trying where ℓ0 fails, or on a low-contrast image without stars.",
    },
  },
  multiscale: {
    title: "Multi-scale estimate",
    text: [
      "Estimates the PSF on a reduced image first and refines it scale by scale.",
      "It can help when the PSF is large. With small and medium ones it can give unnatural shapes, which is why it is off.",
    ],
  },
  lambda: {
    title: "Regularisation constant (lambda)",
    text: ["The regularisation of the ℓ0 estimate. Start from the default, and lower it for a noisy image."],
  },
  profile: {
    text: ["The shape of a PSF drawn from numbers."],
    options: {
      gaussian: "A Gaussian of the FWHM given: the blur of seeing, without wings.",
      moffat: "A Moffat profile: a core like a Gaussian's with broader wings, as real stars have. Beta sets the wings.",
      disc: "A flat disc: the blur of an image slightly out of focus. FWHM is then its diameter.",
      airy: "The diffraction pattern of the telescope's aperture, worked out from its diameter, the focal length, the wavelength and the pixel size. For images limited by the optics rather than the seeing: planets, the Moon.",
    },
  },
  fwhm: {
    title: "FWHM (px)",
    text: [
      "The width of the PSF at half its height, in pixels; of a disc, its diameter.",
      "Take it from a measurement of the image's stars (the status line of a Measure PSF step), not by eye. Too large over-sharpens: hard dark rings round stars and a gritty background.",
    ],
  },
  angle: {
    title: "Angle (°)",
    text: ["The direction of the long axis of an elongated PSF, in degrees. It changes nothing while the aspect ratio is 1."],
  },
  ratio: {
    title: "Aspect ratio",
    text: [
      "How elongated the PSF is: the ratio of its two widths. 1 is round.",
      "Change it only when the stars are elongated the same way over the whole frame, and set the angle to their direction.",
    ],
  },
  beta: {
    title: "Moffat beta",
    text: [
      "The wings of the Moffat profile: lower gives broader wings, and towards 10 it is as good as a Gaussian. The default 4.5 is Siril's.",
    ],
  },
  aperture: {
    title: "Telescope diameter (mm)",
    text: [`The clear diameter of the telescope's objective or mirror. ${AIRY}`],
  },
  focalLength: {
    title: "Focal length (mm)",
    text: [
      `The focal length the image was taken at, with any reducer or Barlow counted in. 0 leaves it to Siril, which reads it from the image's header. ${AIRY}`,
    ],
  },
  wavelength: {
    title: "Wavelength (nm)",
    text: [
      `The wavelength the diffraction pattern is worked out for. 525 nm, green, is Siril's default; for a narrowband image give the filter's own. ${AIRY}`,
    ],
  },
  pixelSize: {
    title: "Pixel size (µm)",
    text: [`The size of the camera's pixels, as binned. 0 leaves it to Siril, which reads it from the image's header. ${AIRY}`],
  },
  obstruction: {
    title: "Central obstruction (% of the aperture's area)",
    text: [
      `How much of the aperture's area the secondary mirror covers. Siril's documentation gives 0 for a refractor, around 20 for a Newtonian, and 40 to 50 for some corrected Dall-Kirkham telescopes. ${AIRY}`,
    ],
  },
};
