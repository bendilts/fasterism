import type { ToolAbout, ToolHelp } from "../help.ts";
import { CLAMPING, INTERPOLATION_OPTIONS } from "../common/geometry.ts";

const DRIZZLE_ONLY = "Used with Drizzle on.";

export const ABOUT: ToolAbout = {
  text: [
    "Aligns the frames of a set on their stars, with Siril: the stars of each frame are found and matched with those of a reference frame, and the frame is redrawn on the reference's grid.",
    "After calibration and before Stack. With a frame on Reference the others are aligned to it (Pick one frame gives one); without, Siril looks at every frame first and takes the best as the reference. What it measured of each frame (FWHM, roundness, stars, background) travels on with the frame, for Stack to weigh and filter by, and the step lists it.",
    "! A frame in which too few stars match the reference is dropped: the status line says how many were registered. FITS frames only.",
    "**Instead:** nothing else here aligns images. The masters of several filters are aligned the same way: as one set, onto one of them.",
  ],
};

export const HELP: ToolHelp = {
  transformation: {
    text: [
      "How a frame may be moved and bent to fit the reference. More freedom fits more kinds of difference and needs more matched stars to be pinned down: with few stars the simpler ones are steadier.",
    ],
    options: {
      homography:
        "Shift, rotation, scale and perspective. Siril's default, right for most sets and for wide fields. It needs four pairs of stars at the least.",
      affine: "Shift, rotation, a scale each way and shear. For frames with little distortion.",
      similarity: "Shift, rotation and one scale. For frames with no distortion to speak of.",
      shift: "A shift alone: for frames that are neither turned nor scaled against each other.",
    },
  },
  framing: {
    title: "Framing (without a reference)",
    text: [
      "How large the registered frames are and what part of the sky they hold. It applies while nothing is connected to Reference; with a reference given, every frame is drawn on the reference's own frame.",
    ],
    options: {
      current: "The frame of the reference Siril chose: what lies outside it is cut off, and where a frame does not reach, it is black.",
      min: "The area every frame covers: smaller frames, with no black borders left to crop.",
      cog: "The size of the reference, moved to the middle of where the frames lie: the least is lost when the field drifted through the session.",
    },
  },
  interpolation: {
    text: [
      "How the pixels of a frame are worked out on the reference's grid. Every choice but the last two mixes neighbouring pixels.",
      "> Keep Lanczos-4 unless the registered frames show dark rings round stars; then try bicubic.",
    ],
    options: {
      ...INTERPOLATION_OPTIONS,
      none: "No interpolation: every frame is moved by whole pixels only, whatever the transformation. Pixel values and noise stay untouched. Only for frames that are merely shifted against each other.",
    },
  },
  clamping: {
    ...CLAMPING,
    text: [...CLAMPING.text, "! With few frames the rejection of the stack cannot remove rings that are left: they end in the master."],
  },
  minPairs: {
    title: "Minimum star pairs",
    text: [
      "How many stars of a frame must be matched with stars of the reference for the frame to be registered. A frame with fewer is dropped.",
      "Lower it to keep frames with few stars (short exposures, narrowband). Raise it to drop frames whose match rests on too little.",
    ],
  },
  maxStars: {
    title: "Maximum stars per frame",
    text: [
      "The most stars Siril looks for in a frame. More stars make the registration more precise and take longer.",
      "Start from the default. Siril takes any number from 100 to 2000.",
    ],
  },
  starSigma: {
    title: "Star detection threshold (sigma)",
    text: [
      "How far above the noise a peak must stand to be looked at as a star. Lower finds fainter stars and more of them, and in the end takes noise for stars; higher keeps to the bright ones.",
      "Lower it when frames are dropped for want of star pairs. Raise it for very noisy frames.",
    ],
  },
  starRoundness: {
    title: "Minimum star roundness",
    text: [
      "How round a detection must be to count as a star: the ratio of its short to its long width, where 1 is a circle. Lower accepts more elongated stars.",
      "Lower it when the stars of the frames are trailed and too few are found.",
    ],
  },
  starRadius: {
    title: "Star search radius (px)",
    text: [
      "Half the side of the box in which each star is looked for and measured. Siril's documentation finds the default usually right.",
      "Raise it if large, bloated stars are not found.",
    ],
  },
  starRelax: {
    title: "Relaxed star checks",
    text: [
      "Relaxes the checks that tell stars from other things, so that what is not shaped like a star is accepted too.",
      "A last resort for frames in which almost nothing is found: it lets many false stars in, and with them false matches.",
    ],
  },
  drizzle: {
    text: [
      "Redraws the frames with the drizzle algorithm instead of an interpolation: each pixel of a frame is dropped onto the new grid as a small tile, and the tiles of many frames fill it in.",
      "For frames that are undersampled and were dithered, with an Output scale above 1: the stack then holds detail finer than a pixel of one frame. It needs many frames, and memory and disk grow with the square of the scale.",
      "! With a colour camera give it frames that are *not* debayered (Calibrate with Debayer off): the drizzle then does the debayering too.",
    ],
  },
  scale: {
    title: "Output scale",
    text: [
      "The size of the registered frames against the frames arriving: 2 doubles width and height, 0.5 halves them, 1 leaves them.",
      "Above 1 it belongs with Drizzle. With an interpolation it only enlarges the frames, and adds nothing.",
    ],
  },
  pixelFraction: {
    title: "Drizzle pixel fraction",
    text: [
      "How much each pixel of a frame is shrunk before it is dropped onto the new grid: 1 drops it at full size.",
      `Smaller keeps more of the resolution, and needs more frames and better dither: with too few, the stack shows a grid or holes. Start from the default 1. ${DRIZZLE_ONLY}`,
    ],
  },
  drizzleKernel: {
    text: [`The shape a pixel is dropped as. ${DRIZZLE_ONLY}`],
    options: {
      square: "A square the size the pixel fraction gives. The classic drizzle, and Siril's default.",
      point: "A single point: the sharpest, and only for very many, well dithered frames.",
      turbo: "A faster stand-in for the square, close to it where the frames are hardly turned against each other.",
      gaussian: "A Gaussian: smoother noise, a little resolution lost.",
      lanczos2: "A Lanczos kernel of two lobes: sharp. Meant for a scale and a pixel fraction of 1.",
      lanczos3: "A Lanczos kernel of three lobes: sharper still, with the same condition.",
    },
  },
};
