// The tools this app implements itself. Those that work on one image and give what they made of it have that
// input mappable (tool/definition.ts): given a set, they are run on each of its images in turn.
import { defineTool } from "./definition.ts";
import { INVERT_MASK, INVERT_MASK_FIELD } from "./mask.ts";
import { STARS_INPUT, STARS_LUMINANCE, STARS_LUMINANCE_FIELD, STARS_OUTPUT } from "./stretchstars.ts";

/**
 * The image files in a folder: where a workflow's data comes from. A folder that is not an absolute path is
 * inside the home directory of the app's settings ("calibration/darks").
 */
export const FILES = defineTool({
  id: "tool_app_files",
  kind: "custom",
  version: 1,
  name: "Files",
  categories: ["Sources"],
  inputs: [],
  outputs: [{ id: "out_files", label: "Files", kind: "fileset" }],
  fields: {
    path: { type: "string", label: "Folder", chooser: "directory", default: "" },
    glob: { type: "string", label: "Name pattern", default: "*" },
    recursive: { type: "boolean", label: "Include subfolders", default: true },
    /**
     * What the files are, which they do not say themselves (execution/linearity.ts): said here, the steps
     * after know what they are working on.
     */
    linearity: {
      type: "enum",
      label: "The images are",
      options: [
        { value: "unknown", label: "Linear or stretched: not said" },
        { value: "linear", label: "Linear" },
        { value: "stretched", label: "Stretched" },
      ],
      default: "unknown",
    },
  },
});

/**
 * An image as a JPEG at full size: what a workflow's result is looked at and passed around as. The step gives
 * the JPEG on its output like any other step gives its file, and offers it for download in the editor.
 */
export const JPEG = defineTool({
  id: "tool_app_jpeg",
  kind: "custom",
  version: 1,
  name: "JPEG",
  categories: ["Output"],
  inputs: [{ id: "in_image", label: "Image", kind: "file", mappable: true }],
  outputs: [{ id: "out_image", label: "JPEG", kind: "file" }],
  fields: {
    /** What a download is called, without extension (jpegFileName). */
    name: { type: "string", label: "File name (empty = the workflow's title)", default: "" },
    quality: { type: "number", label: "Quality", integer: true, min: 1, max: 100, slider: {}, default: 90 },
  },
});

/**
 * An image as a TIFF at full size, for a program that takes it from here (Photoshop, for a print): 16 bits a
 * channel unless 8 are asked for, not compressed, with the image's colour profile in it. Like the JPEG step,
 * it gives the file on its output and offers it for download in the editor.
 */
export const TIFF = defineTool({
  id: "tool_app_tiff",
  kind: "custom",
  version: 1,
  name: "TIFF",
  categories: ["Output"],
  inputs: [{ id: "in_image", label: "Image", kind: "file", mappable: true }],
  outputs: [{ id: "out_image", label: "TIFF", kind: "file" }],
  fields: {
    /** What a download is called, without extension (tiffFileName). */
    name: { type: "string", label: "File name (empty = the workflow's title)", default: "" },
    bits: {
      type: "enum",
      label: "Bit depth",
      options: [
        { value: "16", label: "16 bits per channel" },
        { value: "8", label: "8 bits per channel" },
      ],
      default: "16",
    },
  },
});

/**
 * The name under which the file of a JPEG or TIFF step is downloaded: the step's own, or else the title of the
 * workflow (the top-level one, also for a step inside a composite), without the characters a file system refuses.
 */
function downloadName(name: string, title: string, extension: string): string {
  const wanted = name.trim() || title.trim() || "image";
  return `${wanted.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")}${extension}`;
}

/** The name under which the JPEG of a JPEG step is downloaded (downloadName). */
export function jpegFileName(name: string, title: string): string {
  return downloadName(name, title, ".jpg");
}

/** The name under which the TIFF of a TIFF step is downloaded (downloadName). */
export function tiffFileName(name: string, title: string): string {
  return downloadName(name, title, ".tif");
}

/** The frames of a set whose FITS headers have the given values: the lights of one filter out of a night's folder. */
export const SELECT = defineTool({
  id: "tool_app_select",
  kind: "custom",
  version: 1,
  name: "Select by header",
  categories: ["Sources"],
  inputs: [{ id: "in_files", label: "Files", kind: "fileset", optional: true }],
  outputs: [{ id: "out_files", label: "Files", kind: "fileset" }],
  fields: {
    imageType: { type: "string", label: "Image type (IMAGETYP; empty = any)", default: "" },
    filter: { type: "string", label: "Filter (FILTER; empty = any)", default: "" },
    where: {
      type: "table",
      label: "Other keywords",
      columns: {
        keyword: { type: "string", label: "Keyword", default: "" },
        value: { type: "string", label: "Value", default: "" },
      },
      default: [],
    },
  },
});

/**
 * The calibration frames of a library that fit a set of frames: the same camera settings and binning, a sensor
 * temperature within the tolerance and, for darks, the same exposure.
 */
export const MATCH_CALIBRATION = defineTool({
  id: "tool_app_matchcalibration",
  kind: "custom",
  version: 1,
  name: "Match calibration frames",
  categories: ["Sources"],
  inputs: [
    { id: "in_frames", label: "Frames to calibrate", kind: "fileset" },
    { id: "in_library", label: "Library", kind: "fileset", optional: true },
  ],
  outputs: [{ id: "out_files", label: "Files", kind: "fileset" }],
  fields: {
    imageType: {
      type: "enum",
      label: "Image type",
      options: [
        { value: "Dark", label: "Dark" },
        { value: "Bias", label: "Bias" },
        { value: "Flat", label: "Flat" },
      ],
      default: "Dark",
    },
    matchExposure: { type: "boolean", label: "Match exposure", default: true },
    exposureTol: { type: "number", label: "Exposure tolerance (fraction of the exposure)", integer: false, min: 0, default: 0.05 },
    tempTol: { type: "number", label: "Temperature tolerance (°C)", integer: false, min: 0, default: 2 },
    /** Taken, exposure ignored, when no frame of the image type fits: the bias for flats that have no dark-flats. */
    fallbackImageType: {
      type: "enum",
      label: "Fallback image type",
      options: [
        { value: "None", label: "None" },
        { value: "Dark", label: "Dark" },
        { value: "Bias", label: "Bias" },
        { value: "Flat", label: "Flat" },
      ],
      default: "None",
    },
  },
});

/**
 * One frame out of a set: the one with the most detected stars among a sample of them, the one of a file name
 * (shared/src/tool/pick.ts), or the one at a position (which names another frame whenever what is before the
 * step is worked out again: a set is in the order of the files' content).
 */
export const PICK = defineTool({
  id: "tool_app_pick",
  kind: "custom",
  version: 1,
  name: "Pick one frame",
  categories: ["Sources"],
  inputs: [{ id: "in_files", label: "Files", kind: "fileset" }],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    by: {
      type: "enum",
      label: "Choose by",
      options: [
        { value: "name", label: "Named frame" },
        { value: "stars", label: "Most stars" },
        { value: "index", label: "Position (changes when frames are worked out again)" },
      ],
      default: "index",
    },
    frame: { type: "string", label: "Frame (file name)", default: "" },
    index: { type: "number", label: "Position", integer: true, min: 0, default: 0 },
    sample: { type: "number", label: "Sample size (most stars)", integer: true, min: 1, default: 12 },
  },
});

/** Crops away the borders that carry no data, down to what the image and all the others have in common. */
export const AUTO_CROP = defineTool({
  id: "tool_app_autocrop",
  kind: "custom",
  version: 1,
  name: "Auto crop",
  categories: ["Geometry"],
  inputs: [
    { id: "in_image", label: "Image", kind: "file" },
    { id: "in_others", label: "Others", kind: "fileset", optional: true },
  ],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    // (gained after steps of it were made; at true it does what they did: fingerprint.ts keyedParams)
    everySub: { type: "boolean", label: "Only what every sub covers", default: true },
    coverage: { type: "number", label: "Minimum coverage", integer: false, min: 0, max: 1, slider: {}, default: 0.95 },
    margin: { type: "number", label: "Extra margin (px)", integer: true, min: 0, default: 8 },
    threshold: { type: "number", label: "Empty at or below", integer: false, min: 0, max: 1, default: 0 },
  },
});

/**
 * The lightness of an image as a mask (its CIE L*): white where the image is bright. Inverted, white where it is
 * dark, to work on the background and keep the stars and the bright nebula as they are. (A step that takes the
 * mask can also invert it itself: mask.ts.)
 */
export const LIGHTNESS_MASK = defineTool({
  id: "tool_app_lightnessmask",
  kind: "custom",
  version: 1,
  name: "Lightness mask",
  categories: ["Masks"],
  inputs: [{ id: "in_image", label: "Image", kind: "file", mappable: true }],
  outputs: [{ id: "out_image", label: "Mask", kind: "file" }],
  fields: {
    // (gained after steps of it were made; at false it does what they did: fingerprint.ts keyedParams)
    invert: { type: "boolean", label: "Invert (white where the image is dark)", default: false },
  },
});

/**
 * Where the sky is, as a soft mask: white on background far from the subject, black on the subject and a margin
 * round it, and a smooth ramp between. Made on a starless linear image (a star removal before it): a smooth
 * surface is fitted to the sky, what rises above it by more than the threshold (on scales of a few dozen pixels,
 * so faint outer arms count) is the subject, small patches of it (a star the removal left) are dropped, and the
 * mask rises from 0 at the margin to 1 a feather further out. The values are continuous (32-bit), so a curve
 * applied through the mask does not band. Its use: the sky alone darkened or smoothed through a step's Mask. The
 * worker's backgroundmask does it (server/worker/ops_tools.py).
 */
export const BACKGROUND_MASK = defineTool({
  id: "tool_app_backgroundmask",
  kind: "custom",
  version: 1,
  name: "Background mask",
  categories: ["Masks"],
  inputs: [{ id: "in_image", label: "Image (starless, linear)", kind: "file", mappable: true }],
  outputs: [{ id: "out_image", label: "Mask", kind: "file" }],
  fields: {
    threshold: {
      type: "number",
      label: "Subject threshold (σ)",
      integer: false,
      min: 0.5,
      max: 20,
      decimals: 1,
      slider: {},
      default: 3,
    },
    margin: { type: "number", label: "Margin round the subject (px)", integer: true, min: 0, max: 2000, default: 100 },
    feather: { type: "number", label: "Feather (px)", integer: true, min: 0, max: 2000, default: 200 },
    smallest: {
      type: "number",
      label: "Smallest subject (% of the image)",
      integer: false,
      min: 0,
      max: 50,
      decimals: 2,
      // (1: a patch smaller than that is ambiguous, and a bright one the Background model leaves out of its
      // samples by their tolerance anyway; at 0.5 the faint glow a gradient step left round a subject made small
      // islands of "subject" that a spline then interpolated over: knowledge/tools/tool_app_backgroundmask.md)
      default: 1,
    },
  },
});

/**
 * A smooth model of the sky taken out of a linear image, fitted to samples of the sky placed on a grid and kept
 * off the subject where a sky mask arrives (Background mask). Siril's `subsky` places its own samples, keeps off only what is brighter than the median
 * of the whole frame (on a strong gradient, the sky of its bright side too) and takes no mask. A thin-plate
 * spline follows what flats leave (corners brighter or darker) as well as light pollution; a polynomial of
 * degree 1 is a plane; "the lowest degree that fits" tries degree 1 to 4 and keeps the lowest beyond which one
 * more takes little off the samples' scatter. The status line says how much of the faint subject the model takes
 * beyond a plane. The worker's backgroundmodel does it (server/worker/ops_background.py).
 */
export const BACKGROUND_MODEL = defineTool({
  id: "tool_app_backgroundmodel",
  kind: "custom",
  version: 1,
  name: "Background model",
  categories: ["Background"],
  inputs: [
    { id: "in_image", label: "Image (linear)", kind: "file", mappable: true },
    { id: "in_sky", label: "Sky mask", kind: "file", optional: true },
  ],
  outputs: [
    { id: "out_image", label: "Image", kind: "file" },
    { id: "out_model", label: "Model", kind: "file" },
  ],
  fields: {
    model: {
      type: "enum",
      label: "Model",
      options: [
        { value: "spline", label: "Spline (thin-plate)" },
        { value: "polynomial", label: "Polynomial" },
        { value: "auto", label: "Polynomial, the lowest degree that fits the sky" },
      ],
      default: "spline",
    },
    degree: { type: "number", label: "Polynomial degree", integer: true, min: 1, max: 4, default: 1 },
    smoothing: { type: "number", label: "Smoothing", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 0 },
    samples: { type: "number", label: "Samples per row", integer: true, min: 4, max: 100, default: 24 },
    tolerance: { type: "number", label: "Sample tolerance (σ)", integer: false, min: 0.5, max: 20, decimals: 1, default: 3 },
  },
});

/**
 * The background gradient of a linear, plate-solved image found against an image of the same field from a sky
 * survey (a cutout of the Digitized Sky Survey's red or blue plates, of IPHAS's Hα, or of the Northern Sky
 * Narrowband Survey's Hα, OIII or SII, fetched once from CDS and kept): the image is fitted as the survey answered by the image's own response, plus a smooth surface, over the
 * whole frame, the subject included, and the surface is taken out. Where nebulosity fills the frame, a model
 * fitted to samples of the sky cannot tell what the gradient does under it; the survey can. An image of the same
 * field registered to this one (the gradient-corrected Hα of the same frames, for an OIII master no survey shows)
 * can stand for the survey on Reference. The worker's surveygradient does it (server/worker/ops_survey.py), which
 * says how.
 */
export const SURVEY_GRADIENT = defineTool({
  id: "tool_app_surveygradient",
  kind: "custom",
  version: 1,
  name: "Survey gradient",
  categories: ["Background"],
  inputs: [
    { id: "in_image", label: "Image (linear, plate-solved)", kind: "file", mappable: true },
    { id: "in_reference", label: "Reference (in place of the survey)", kind: "file", optional: true },
  ],
  outputs: [
    { id: "out_image", label: "Image", kind: "file" },
    { id: "out_model", label: "Model", kind: "file" },
  ],
  fields: {
    survey: {
      type: "enum",
      label: "Survey",
      options: [
        { value: "filter", label: "By the filter (an NSNS line, or DSS2)" },
        { value: "dss2red", label: "DSS2 red (Hα, SII, red)" },
        { value: "dss2blue", label: "DSS2 blue (OIII, blue)" },
        { value: "dss2", label: "DSS2 red and blue" },
        { value: "iphas", label: "IPHAS Hα (northern Milky Way)" },
        { value: "nsns_halpha", label: "NSNS Hα (north of −16°)" },
        { value: "nsns_oiii", label: "NSNS OIII (north of −16°)" },
        { value: "nsns_sii", label: "NSNS SII (north of −16°)" },
      ],
      default: "dss2red",
    },
    // (what a filter choice of a block writes: the filter the master was taken through, read with "By the filter")
    filterWavelength: { type: "number", label: "Filter: wavelength (nm)", integer: false, min: 0, max: 1200, decimals: 1, default: 0 },
    filterBandwidth: { type: "number", label: "Filter: bandwidth (nm)", integer: false, min: 0, max: 1000, decimals: 1, default: 0 },
    filterNarrowband: { type: "boolean", label: "Filter: narrowband", default: false },
    scale: { type: "number", label: "Gradient scale (px)", integer: true, min: 16, max: 8192, default: 512 },
    flatten: { type: "number", label: "Flatten the subject's large scales by (%)", integer: true, min: 0, max: 90, slider: {}, default: 0 },
    download: { type: "boolean", label: "Download the survey (from CDS, once)", default: true },
  },
});

/** The lines of the Northern Sky Narrowband Survey, by the survey choice that is each (SII: its two lines' middle). */
const NSNS_LINES = [
  { survey: "nsns_halpha", wavelength: 656.3 },
  { survey: "nsns_oiii", wavelength: 500.7 },
  { survey: "nsns_sii", wavelength: 672.4 },
] as const;

/**
 * The survey a filter's master is held against: a narrowband filter's own line of NSNS where its passband (with 5 nm
 * to spare) takes one in; otherwise the DSS2 plates, red above 580 nm, blue below 520, both between them or for a
 * filter wider than 200 nm (a luminance). No filter given (a wavelength of 0): NSNS Hα, the survey blocks' choice.
 */
export function surveyOfFilter(wavelength: number, bandwidth: number, narrowband: boolean): string {
  if (!(wavelength > 0)) return "nsns_halpha";
  if (narrowband || (bandwidth > 0 && bandwidth <= 20)) {
    const nearest = [...NSNS_LINES].sort((a, b) => Math.abs(a.wavelength - wavelength) - Math.abs(b.wavelength - wavelength))[0];
    if (nearest && Math.abs(nearest.wavelength - wavelength) <= Math.max(bandwidth / 2, 1.5) + 5) return nearest.survey;
  }
  if (bandwidth > 200) return "dss2";
  return wavelength >= 580 ? "dss2red" : wavelength <= 520 ? "dss2blue" : "dss2";
}

/** The survey a Survey gradient step's settings come to: its Survey, or with "By the filter" the filter's (surveyOfFilter). */
export function surveyOf(params: Readonly<Record<string, unknown>>): string {
  const survey = typeof params["survey"] === "string" ? params["survey"] : "dss2red";
  if (survey !== "filter") return survey;
  const number = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  return surveyOfFilter(number(params["filterWavelength"]), number(params["filterBandwidth"]), params["filterNarrowband"] === true);
}

/**
 * The image brought to the levels of a reference by a straight line fitted by least absolute deviation, which the
 * bulk of the pixels decides. Siril's `linear_match` fits by least squares, which the noise of a faint
 * master pulls towards a flatter line, so that a weak channel comes out weaker still in a palette. The worker's
 * linearfit does it (server/worker/ops_linearfit.py).
 */
export const LINEAR_FIT = defineTool({
  id: "tool_app_linearfit",
  kind: "custom",
  version: 1,
  name: "Linear match (robust)",
  categories: ["Colour"],
  inputs: [
    { id: "in_image", label: "Image", kind: "file", mappable: true },
    { id: "in_reference", label: "Reference", kind: "file" },
  ],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    rejectLow: { type: "number", label: "Ignore pixels at or below", integer: false, min: 0, max: 1, decimals: 6, default: 0 },
    rejectHigh: { type: "number", label: "Ignore pixels at or above", integer: false, min: 0, max: 1, decimals: 6, default: 0.92 },
  },
});

/**
 * The sky of a colour image made grey: each channel less the median of its background in a region (the whole
 * image without one), plus the least of the three. Siril has no command for it, and its Pixel math can take a statistic only of a whole image of the
 * size of the one worked on. The worker's neutralize does it (server/worker/ops_linearfit.py).
 */
export const NEUTRALIZE = defineTool({
  id: "tool_app_neutralize",
  kind: "custom",
  version: 1,
  name: "Background neutralization",
  categories: ["Colour"],
  inputs: [{ id: "in_image", label: "Image (colour)", kind: "file", mappable: true }],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    left: { type: "number", label: "Region: left (px)", integer: true, min: 0, default: 0 },
    top: { type: "number", label: "Region: top (px)", integer: true, min: 0, default: 0 },
    width: { type: "number", label: "Region: width (px, 0 the whole image)", integer: true, min: 0, default: 0 },
    height: { type: "number", label: "Region: height (px, 0 the whole image)", integer: true, min: 0, default: 0 },
    low: { type: "number", label: "Background above", integer: false, min: 0, max: 1, decimals: 6, default: 0 },
    high: { type: "number", label: "Background below", integer: false, min: 0, max: 1, decimals: 6, default: 0.1 },
  },
});

/**
 * The image multiplied by one factor, so that a chosen level of its histogram (the brightest 0.1 % by default)
 * lands on a chosen value, within white. For the stars a star removal separated: their level follows the level of
 * the masters they came from (a channel the rest were fitted to, how the stack was normalised), so a stretch of
 * them with settings of its own (a symmetry point, a strength) gives big bright stars on one image and faint ones
 * on the next. Brought to one level first, the same stretch gives the same stars. The worker's levelled does it
 * (server/worker/ops_linearfit.py).
 */
export const BRING_TO_LEVEL = defineTool({
  id: "tool_app_level",
  kind: "custom",
  version: 1,
  name: "Bring to a level",
  categories: ["Stars"],
  inputs: [{ id: "in_image", label: "Image", kind: "file", mappable: true }],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    percentile: {
      type: "number",
      label: "The level of (% of the pixels below it)",
      integer: false,
      min: 50,
      max: 99.999,
      decimals: 3,
      default: 99.9,
    },
    level: { type: "number", label: "Brought to", integer: false, min: 0.000001, max: 1, decimals: 6, default: 0.0024 },
  },
});

/**
 * A starless linear image less a share of its own large scales (shared/src/tool/flatten.ts has the arithmetic,
 * server/worker/ops_flatten.py does it): a broad glow lowered, so that the stretch gives the lanes and filaments
 * inside it their contrast. Made for the starless image of a star removal: a blur of an image with its stars
 * spreads each bright star into a wide disc, which taken out leaves a dark hole round it.
 */
export const FLATTEN = defineTool({
  id: "tool_app_flatten",
  kind: "custom",
  version: 1,
  name: "Flatten large scales",
  categories: ["Background"],
  inputs: [{ id: "in_image", label: "Image (starless)", kind: "file", mappable: true }],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    share: { type: "number", label: "Share taken out", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 0.3 },
    sigma: { type: "number", label: "Large from (blur σ, px)", integer: true, min: 4, max: 2048, default: 128 },
  },
});

/**
 * A greyscale image given one colour, its brightness kept (shared/src/tool/colorize.ts has the arithmetic): a
 * single-channel image (an Hα stack) shown in a hue, without making three channels of it for a combination.
 * Of a colour image, its luminance is coloured.
 */
export const COLORIZE = defineTool({
  id: "tool_app_colorize",
  kind: "custom",
  version: 1,
  name: "Colourize",
  categories: ["Colour"],
  inputs: [{ id: "in_image", label: "Image (stretched)", kind: "file", mappable: true }],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    hue: { type: "number", label: "Hue (°)", integer: true, min: 0, max: 360, slider: {}, default: 210 },
    saturation: { type: "number", label: "Saturation", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 0.5 },
  },
});

/**
 * A blend's weight is any number; set by eye it is between none of an image and four times it, 1 being the
 * image as it came. The slider runs over that, and the box beside it takes the rest.
 */
const BLEND_WEIGHT = { min: 0, max: 4, detent: 1 } as const;

/** The images of a blend after A and B: there for as many as are in use (`progressive`, definition.ts), each with a weight. */
const BLEND_MORE = ["c", "d", "e", "f", "g", "h"] as const;
const blendInput = <const L extends string>(letter: L) =>
  ({ id: `in_${letter}`, label: letter.toUpperCase(), kind: "file", optional: true, progressive: true }) as const;
const blendWeight = (letter: string) =>
  ({ type: "number", label: `Weight ${letter.toUpperCase()}`, integer: false, slider: BLEND_WEIGHT, default: 1 }) as const;

/**
 * Two to eight registered images made one: a weighted sum (R = Hα + L before a combination), or each weighted
 * image screened onto the others, 1 − (1 − wa·A)(1 − wb·B)…, which puts the stars of a star remover back onto
 * the starless image (`screen`: what the stars are made with when they are "unscreened", and the usual
 * recombination either way). `mode` was gained after steps of it had been made; at "sum" it is what they did.
 */
export const BLEND = defineTool({
  id: "tool_app_blend",
  kind: "custom",
  version: 1,
  name: "Blend images",
  categories: ["Pixel math"],
  inputs: [{ id: "in_a", label: "A", kind: "file" }, { id: "in_b", label: "B", kind: "file" }, ...BLEND_MORE.map(blendInput)],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    wa: { type: "number", label: "Weight A", integer: false, slider: BLEND_WEIGHT, default: 1 },
    wb: { type: "number", label: "Weight B", integer: false, slider: BLEND_WEIGHT, default: 1 },
    wc: blendWeight("c"),
    wd: blendWeight("d"),
    we: blendWeight("e"),
    wf: blendWeight("f"),
    wg: blendWeight("g"),
    wh: blendWeight("h"),
    normalize: { type: "boolean", label: "Divide by the sum of the weights", default: true },
    mode: {
      type: "enum",
      label: "Blend",
      options: [
        { value: "sum", label: "Weighted sum" },
        { value: "screen", label: "Screen (stars back onto a starless image)" },
      ],
      default: "sum",
    },
  },
});

/**
 * Smaller stars, none removed: StarNet, run by Siril, or RC Astro's StarXTerminator (`separator`) splits the
 * image into a starless one and its stars, each star's profile is narrowed about its own peak (the peak is
 * kept), and the stars are screened back.
 */
export const REDUCE_STARS = defineTool({
  id: "tool_app_reducestars",
  kind: "custom",
  version: 1,
  name: "Reduce stars",
  categories: ["Stars"],
  inputs: [{ id: "in_image", label: "Image", kind: "file", mappable: true }],
  outputs: [
    { id: "out_image", label: "Image", kind: "file" },
    { id: "out_starless", label: "Starless", kind: "file" },
    { id: "out_stars", label: "Stars", kind: "file" },
    { id: "out_stars_reduced", label: "Reduced stars", kind: "file" },
  ],
  fields: {
    factor: { type: "number", label: "Star size factor", integer: false, min: 0, max: 1, slider: {}, default: 0.5 },
    // (above 1 it does what 1 does: the slider ends there)
    saturation: { type: "number", label: "Star saturation", integer: false, min: 0, slider: { min: 0, max: 1 }, default: 1 },
    starRadius: { type: "number", label: "Largest star radius (px)", integer: true, min: 1, default: 9 },
    separator: {
      type: "enum",
      label: "Separate the stars with",
      options: [
        { value: "starnet", label: "StarNet" },
        { value: "starxterminator", label: "StarXTerminator" },
      ],
      default: "starnet",
    },
    // (said to StarNet only: StarXTerminator takes an image of either kind as it is)
    linear: { type: "boolean", label: "Linear input", default: false },
  },
});

/** Whether a Reduce stars step with these settings has StarXTerminator, not StarNet, separate the stars. */
export const reducesWithStarX = (params: Readonly<Record<string, unknown>>): boolean => params["separator"] === "starxterminator";

/**
 * Subframe selection: every frame measured by the worker (server/worker/ops_subframes.py: FWHM, eccentricity,
 * stars, noise, PSF signal), the bad ones dropped by a rule, and the rest given on, as they are or with a weight
 * in their headers for the Stack step to weigh by. What decides is execution/subframes.ts; the measurements of
 * each frame are kept apart from the step's result (server/src/engine/subframes.ts), so a change of the rule, a
 * frame kept or dropped by hand, or one more frame in the set measures nothing again that was measured.
 */
export const SELECT_SUBFRAMES = defineTool({
  id: "tool_app_subframes",
  kind: "custom",
  version: 1,
  name: "Select subframes",
  categories: ["Preprocessing"],
  inputs: [{ id: "in_frames", label: "Frames", kind: "fileset" }],
  outputs: [
    { id: "out_files", label: "Approved", kind: "fileset" },
    { id: "out_rejected", label: "Rejected", kind: "fileset" },
    { id: "out_table", label: "Measurements", kind: "file", notImage: true },
  ],
  fields: {
    maxFwhm: {
      type: "number",
      label: "Drop if FWHM is more than this above the median (%; 0 = no limit)",
      integer: false,
      min: 0,
      default: 30,
    },
    maxEccentricity: {
      type: "number",
      label: "Drop if eccentricity is above (0 = no limit)",
      integer: false,
      min: 0,
      max: 1,
      default: 0.7,
    },
    minStars: {
      type: "number",
      label: "Drop if stars are more than this below the median (%; 0 = no limit)",
      integer: false,
      min: 0,
      max: 100,
      default: 50,
    },
    minPsfSignal: {
      type: "number",
      label: "Drop if PSF signal weight is more than this below the median (%; 0 = no limit)",
      integer: false,
      min: 0,
      max: 100,
      default: 50,
    },
    maxNoise: {
      type: "number",
      label: "Drop if noise is more than this above the median (%; 0 = no limit)",
      integer: false,
      min: 0,
      default: 0,
    },
    /** An expression over the measurements; also required where it is given (the limits above still apply). */
    approval: { type: "string", label: "Approval expression (empty = none)", default: "" },
    weighting: {
      type: "enum",
      label: "Weights",
      options: [
        { value: "none", label: "Not written: the stack weighs the frames itself" },
        { value: "keyword", label: "Written into the approved frames' headers, for the stack to weigh by" },
      ],
      default: "none",
    },
    weightExpression: { type: "string", label: "Weighting expression (empty = PSFSignalWeight)", default: "PSFSignalWeight" },
    // (STACKCNT is the one header number Siril's stack weighs frames by: Stack's "Weights of Select subframes")
    weightKeyword: { type: "string", label: "Weight keyword", default: "STACKCNT" },
    /** FWHM is measured in pixels; this makes it arcseconds where it is shown and in the expressions. */
    subframeScale: { type: "number", label: "Image scale (″/px; 0 = from XPIXSZ and FOCALLEN)", integer: false, min: 0, default: 0 },
    sensitivity: { type: "number", label: "Star detection sensitivity", integer: false, min: 0, max: 1, default: 0.5 },
    structureLayers: { type: "number", label: "Star detection structure layers", integer: true, min: 1, max: 8, default: 5 },
    /** Frames kept (or dropped) whatever the rule says: by content hash, or by name (execution/subframes.ts overrideOf). */
    overrides: {
      type: "table",
      label: "Kept or dropped by hand",
      columns: {
        name: { type: "string", label: "Frame", default: "" },
        hash: { type: "string", label: "Content hash", default: "" },
        keep: { type: "boolean", label: "Keep", default: true },
      },
      default: [],
    },
  },
});

/**
 * The PSF of an image, measured on its stars: the worker finds them and fits a profile to each of the brightest
 * that are alone and not saturated (server/worker/ops_stars.py, `measurepsf`), and what the fits say together
 * (the profile most of them have, the medians of their widths and the angle of their major axis) is drawn as a
 * small image, peak 1 in the middle, for the PSF port of Deconvolution. The status line says the FWHM found, and
 * the step's results hold it (execution/results.ts isPsfResults), which a BlurXTerminator step on the same image
 * offers as its PSF diameter. Measure a linear image, the one the deconvolution is run on (or a frame of it).
 */
export const MEASURE_PSF = defineTool({
  id: "tool_app_measurepsf",
  kind: "custom",
  // 2: the PSF measured comes with the step as its results (execution/results.ts isPsfResults), for the
  // BlurXTerminator step on the same image to offer; a run remembered from before has none, and is run again
  version: 2,
  name: "Measure PSF",
  categories: ["Sharpening"],
  inputs: [{ id: "in_image", label: "Image", kind: "file", mappable: true }],
  outputs: [{ id: "out_psf", label: "PSF", kind: "file" }],
  fields: {
    shape: {
      type: "enum",
      label: "Profile",
      options: [
        { value: "auto", label: "The one that fits best" },
        { value: "gaussian", label: "Gaussian" },
        { value: "moffat", label: "Moffat" },
      ],
      default: "auto",
    },
    maxStars: { type: "number", label: "Stars measured (the brightest unsaturated)", integer: true, min: 1, max: 2000, default: 100 },
    saturation: { type: "number", label: "Leave out stars brighter than", integer: false, min: 0.01, max: 1, decimals: 2, default: 0.9 },
    size: { type: "number", label: "PSF image size (px; 0 = as far as the profile reaches)", integer: true, min: 0, max: 255, default: 0 },
  },
});

/** An account of how the image connected to it was captured and processed, from the workflow and the frames' headers. */
export const WRITE_UP = defineTool({
  id: "tool_app_writeup",
  kind: "custom",
  // 2: an acronym among the rejection's words keeps its capitals ("ESD rejection")
  version: 2,
  name: "Write-up",
  categories: ["Output"],
  inputs: [{ id: "in_final", label: "Final", kind: "fileset" }],
  outputs: [{ id: "out_writeup", label: "Write-up", kind: "file", notImage: true }],
  fields: {
    title: { type: "string", label: "Title (empty = the workflow's title)", default: "" },
    telescope: { type: "string", label: "Telescope / optics", default: "" },
    mount: { type: "string", label: "Mount / tracking", default: "" },
    notes: { type: "string", label: "Closing notes", default: "" },
  },
});

const CHOICES = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"] as const;
/** A choice of a Coalesce step: the third and later are there for as many as are in use (`progressive`, definition.ts). */
const choice = <const K extends "file" | "fileset">(kind: K) =>
  CHOICES.map(
    (name, index) =>
      ({ id: `in_${index + 1}`, label: `${name} choice`, kind, optional: true, ...(index > 1 ? { progressive: true } : {}) }) as const,
  );

/**
 * The first of its inputs that has something, as SQL's COALESCE: the file on the first input, from the top,
 * that is connected and receives one. With it a workflow says "this file if there is one, or else that one";
 * inside a composite, an optional input falling back to something made inside. Nothing arriving anywhere gives
 * nothing (see docs/tools.md, "Empty inputs").
 */
export const COALESCE_FILE = defineTool({
  id: "tool_app_coalescefile",
  kind: "custom",
  version: 1,
  name: "Coalesce file",
  categories: ["Structure"],
  inputs: choice("file"),
  outputs: [{ id: "out_file", label: "File", kind: "file" }],
  fields: {},
});

/** The same for sets: the set on the first input that receives a set with anything in it, whole and alone (the sets are not merged). */
export const COALESCE_FILESET = defineTool({
  id: "tool_app_coalescefileset",
  kind: "custom",
  version: 1,
  name: "Coalesce file set",
  categories: ["Structure"],
  inputs: choice("fileset"),
  outputs: [{ id: "out_files", label: "Files", kind: "fileset" }],
  fields: {},
});

/**
 * A port of a composite step, seen from inside it: what arrives on the composite's input comes out of this
 * step, to as many interior steps as it is connected to. It does nothing itself. The port's kind (and whether
 * it is optional) follows from what it is connected to: see workflow/ports.ts. `progressive` makes the port one
 * of a run of which as many are in use as are needed (definition.ts): the composite step shows it once a line
 * ends on it or on the port before it, and with it whatever of its outputs can give something only then
 * (workflow/shown.ts).
 */
export const INPUT = defineTool({
  id: "tool_app_input",
  kind: "custom",
  version: 1,
  name: "Input",
  categories: ["Structure"],
  inputs: [],
  outputs: [{ id: "out_value", label: "Value", kind: "file" }],
  fields: {
    label: { type: "string", label: "Port name", default: "" },
    progressive: { type: "boolean", label: "Shown once the port above is in use", default: false },
  },
});

/**
 * The other side: what is connected to this step inside a composite leaves through the composite's output
 * port.
 */
export const OUTPUT = defineTool({
  id: "tool_app_output",
  kind: "custom",
  version: 1,
  name: "Output",
  categories: ["Structure"],
  inputs: [{ id: "in_value", label: "Value", kind: "file" }],
  outputs: [],
  fields: {
    label: { type: "string", label: "Port name", default: "" },
  },
});

/**
 * Inside a composite, the image the composite step itself shows once it has run. Not a port of the composite:
 * nothing leaves through it. A composite shows one image, so of several of these steps the first in layout
 * order counts; without one, a composite with a single Output step shows the image leaving through it. See
 * compositeDisplay in workflow/ports.ts. It takes a set too (what a step run over a set gives,
 * tool/definition.ts `mappable`), and shows the first image of it.
 *
 * `live`: while a setting the composite shows is being changed, the picture beside the composite is of this
 * image, worked out in the browser through the steps between the setting and here, where they all can be (the
 * editor's CompositeStep); otherwise it is the preview of the setting's own step. The setting was gained after
 * steps of it had been made, and at false does what they did. It changes nothing of what is generated.
 */
export const DISPLAY_IMAGE = defineTool({
  id: "tool_app_displayimage",
  kind: "custom",
  version: 1,
  name: "Image to display",
  categories: ["Structure"],
  inputs: [{ id: "in_image", label: "Image", kind: "file", mappable: true }],
  outputs: [],
  fields: {
    live: { type: "boolean", label: "Follow the composite's settings live", default: false },
  },
});

/**
 * Inside a composite, the status lines the composite step itself shows once it has run: the line of every
 * step connected here (the line a step reports about its run: "86 of 131 frames registered"; the files that
 * come along that connection are not used). Not a port of the composite either.
 */
export const DISPLAY_STATUS = defineTool({
  id: "tool_app_displaystatus",
  kind: "custom",
  version: 1,
  name: "Status to display",
  categories: ["Structure"],
  inputs: [{ id: "in_steps", label: "Steps", kind: "fileset" }],
  outputs: [],
  fields: {},
});

/**
 * A step that is a whole sub-workflow. Unlike the other tools it has no ports or fields of its own: a
 * composite step carries its content and layout in its params (CompositeParams in workflow/graph.ts), and
 * its ports are the Input and Output steps inside it.
 */
export const COMPOSITE = defineTool({
  id: "tool_app_composite",
  kind: "composite",
  name: "Composite",
  categories: ["Structure"],
});

/** The frames of a set, each with the bias, the dark and the flat taken out of it (Siril's `calibrate`). */
export const CALIBRATE = defineTool({
  id: "tool_app_calibrate",
  kind: "custom",
  version: 1,
  name: "Calibrate",
  categories: ["Preprocessing"],
  inputs: [
    { id: "in_frames", label: "Frames", kind: "fileset" },
    { id: "in_bias", label: "Master bias", kind: "file", optional: true },
    { id: "in_dark", label: "Master dark", kind: "file", optional: true },
    { id: "in_flat", label: "Master flat", kind: "file", optional: true },
  ],
  outputs: [{ id: "out_files", label: "Files", kind: "fileset" }],
  fields: {
    cosmetic: {
      type: "enum",
      label: "Cosmetic correction",
      options: [
        { value: "none", label: "None" },
        { value: "dark", label: "Hot and cold pixels of the master dark" },
      ],
      default: "dark",
    },
    coldSigma: { type: "number", label: "Cold pixels (sigma; 0 = none)", integer: false, min: 0, max: 20, decimals: 2, default: 3 },
    hotSigma: { type: "number", label: "Hot pixels (sigma; 0 = none)", integer: false, min: 0, max: 20, decimals: 2, default: 3 },
    darkOptimization: {
      type: "enum",
      label: "Dark scaling",
      options: [
        { value: "none", label: "None: the dark as it is" },
        { value: "auto", label: "Optimized (needs a master bias)" },
        { value: "exposure", label: "By exposure time" },
      ],
      default: "none",
    },
    biasLevel: { type: "string", label: "Bias level without a master bias (e.g. 64*$OFFSET)", default: "" },
    cfa: { type: "boolean", label: "Colour sensor (CFA) frames", default: false },
    equalizeCfa: { type: "boolean", label: "Equalize the flat's colour channels", default: false },
    debayer: { type: "boolean", label: "Debayer the calibrated frames", default: false },
    fixXtrans: { type: "boolean", label: "Fix X-Trans autofocus pattern", default: false },
  },
});

/** The frames of a set aligned on their stars, onto a reference frame (Siril's `register` and `seqapplyreg`). */
export const REGISTER = defineTool({
  id: "tool_app_register",
  kind: "custom",
  version: 1,
  name: "Register",
  categories: ["Preprocessing"],
  inputs: [
    { id: "in_frames", label: "Frames", kind: "fileset" },
    { id: "in_reference", label: "Reference", kind: "file", optional: true },
  ],
  outputs: [{ id: "out_files", label: "Files", kind: "fileset" }],
  fields: {
    transformation: {
      type: "enum",
      label: "Transformation",
      options: [
        { value: "homography", label: "Homography" },
        { value: "affine", label: "Affine" },
        { value: "similarity", label: "Similarity (shift, rotation, scale)" },
        { value: "shift", label: "Shift only" },
      ],
      default: "homography",
    },
    framing: {
      type: "enum",
      label: "Framing (without a reference)",
      options: [
        { value: "current", label: "As the reference frame" },
        { value: "min", label: "Common area of all frames" },
        { value: "cog", label: "Centre of gravity of the frames" },
      ],
      default: "current",
    },
    interpolation: {
      type: "enum",
      label: "Interpolation",
      options: [
        { value: "lanczos4", label: "Lanczos-4" },
        { value: "cubic", label: "Bicubic" },
        { value: "linear", label: "Bilinear" },
        { value: "area", label: "Area" },
        { value: "nearest", label: "Nearest neighbour" },
        { value: "none", label: "None (whole-pixel shift)" },
      ],
      default: "lanczos4",
    },
    clamping: { type: "boolean", label: "Clamp interpolation overshoot", default: true },
    minPairs: { type: "number", label: "Minimum star pairs", integer: true, min: 3, max: 2000, default: 10 },
    maxStars: { type: "number", label: "Maximum stars per frame", integer: true, min: 100, max: 2000, default: 500 },
    starSigma: { type: "number", label: "Star detection threshold (sigma)", integer: false, min: 0.05, max: 20, decimals: 2, default: 1 },
    starRoundness: { type: "number", label: "Minimum star roundness", integer: false, min: 0, max: 0.95, decimals: 2, default: 0.5 },
    starRadius: { type: "number", label: "Star search radius (px)", integer: true, min: 3, max: 50, default: 10 },
    starRelax: { type: "boolean", label: "Relaxed star checks", default: false },
    drizzle: { type: "boolean", label: "Drizzle", default: false },
    scale: { type: "number", label: "Output scale", integer: false, min: 0.1, max: 3, decimals: 2, default: 1 },
    pixelFraction: { type: "number", label: "Drizzle pixel fraction", integer: false, min: 0.1, max: 1, decimals: 2, default: 1 },
    drizzleKernel: {
      type: "enum",
      label: "Drizzle kernel",
      options: [
        { value: "square", label: "Square" },
        { value: "point", label: "Point" },
        { value: "turbo", label: "Turbo" },
        { value: "gaussian", label: "Gaussian" },
        { value: "lanczos2", label: "Lanczos-2" },
        { value: "lanczos3", label: "Lanczos-3" },
      ],
      default: "square",
    },
  },
});

/** A set of frames made one image (Siril's `stack`): a master bias, dark or flat, or the integration of registered lights. */
export const STACK = defineTool({
  id: "tool_app_stack",
  kind: "custom",
  version: 1,
  name: "Stack",
  categories: ["Preprocessing"],
  inputs: [{ id: "in_frames", label: "Frames", kind: "fileset" }],
  outputs: [
    { id: "out_image", label: "Image", kind: "file" },
    { id: "out_rejection_low", label: "Low rejection map", kind: "file" },
    { id: "out_rejection_high", label: "High rejection map", kind: "file" },
  ],
  fields: {
    method: {
      type: "enum",
      label: "Method",
      options: [
        { value: "rej", label: "Average with rejection" },
        { value: "med", label: "Median" },
        { value: "sum", label: "Sum" },
        { value: "min", label: "Minimum" },
        { value: "max", label: "Maximum" },
      ],
      default: "rej",
    },
    rejection: {
      type: "enum",
      label: "Rejection",
      options: [
        { value: "auto", label: "By the number of frames (percentile under 6, Winsorized, generalized ESD from 50)" },
        { value: "winsorized", label: "Winsorized sigma clipping" },
        { value: "sigma", label: "Sigma clipping" },
        { value: "mad", label: "MAD clipping" },
        { value: "median", label: "Median sigma clipping" },
        { value: "linear", label: "Linear fit clipping" },
        { value: "generalized", label: "Generalized extreme Studentized deviate (ESD)" },
        { value: "percentile", label: "Percentile clipping" },
        { value: "none", label: "None" },
      ],
      default: "auto",
    },
    sigmaLow: {
      type: "number",
      label: "Low limit (sigma; percentile: a fraction; ESD: share of outliers)",
      integer: false,
      min: 0,
      max: 20,
      decimals: 3,
      default: 3,
    },
    sigmaHigh: {
      type: "number",
      label: "High limit (sigma; percentile: a fraction; ESD: significance)",
      integer: false,
      min: 0,
      max: 20,
      decimals: 3,
      default: 3,
    },
    normalization: {
      type: "enum",
      label: "Normalization",
      options: [
        { value: "addscale", label: "Additive with scaling" },
        { value: "mulscale", label: "Multiplicative with scaling" },
        { value: "add", label: "Additive" },
        { value: "mul", label: "Multiplicative" },
        { value: "none", label: "None" },
      ],
      default: "addscale",
    },
    fastNormalization: { type: "boolean", label: "Faster normalization estimators", default: false },
    weighting: {
      type: "enum",
      label: "Weighting",
      options: [
        { value: "none", label: "None" },
        { value: "noise", label: "Background noise" },
        { value: "wfwhm", label: "Weighted FWHM (registered frames)" },
        { value: "nbstars", label: "Number of stars (registered frames)" },
        { value: "nbstack", label: "Weights of Select subframes (or the number of frames stacked into each)" },
      ],
      default: "none",
    },
    outputNormalization: { type: "boolean", label: "Normalize the result to 0–1", default: false },
    equalizeRgb: { type: "boolean", label: "Equalize the colour channels", default: false },
    feather: { type: "number", label: "Feather frame edges (px)", integer: true, min: 0, max: 2000, default: 0 },
    filterFwhm: { type: "string", label: "Keep by FWHM (3.5, 90% or 2k)", default: "" },
    filterWeightedFwhm: { type: "string", label: "Keep by weighted FWHM", default: "" },
    filterRoundness: { type: "string", label: "Keep by roundness", default: "" },
    filterBackground: { type: "string", label: "Keep by background", default: "" },
    filterStars: { type: "string", label: "Keep by number of stars", default: "" },
  },
});

/**
 * Registered frames given one sky: each frame fitted as a factor (its transparency) times a common image plus a
 * smooth surface (the glow it has and the others have not), and written with the surface taken off and divided
 * by the factor, so that the stack averages like with like and shows no seams where the frames' footprints end
 * (the app's own; the worker's ops_skymatch.py).
 */
export const SKY_MATCHING = defineTool({
  id: "tool_app_skymatch",
  kind: "custom",
  version: 1,
  name: "Sky matching",
  categories: ["Preprocessing"],
  inputs: [
    { id: "in_frames", label: "Frames", kind: "fileset" },
    { id: "in_reference", label: "Reference", kind: "file", optional: true },
  ],
  outputs: [{ id: "out_files", label: "Files", kind: "fileset" }],
  fields: {
    detail: { type: "number", label: "Sky detail (px)", integer: true, min: 64, max: 8192, default: 256 },
    transparency: { type: "boolean", label: "Match transparency", default: true },
    clip: { type: "number", label: "Outlier threshold (sigma)", integer: false, min: 1.5, max: 10, decimals: 1, default: 3 },
  },
});

const RC_OVERLAP = { type: "number", label: "Tile overlap", integer: false, min: 0, max: 0.5, decimals: 2, default: 0.2 } as const;
const RC_DEVICE = {
  type: "enum",
  label: "Compute device",
  options: [
    { value: "auto", label: "Automatic" },
    { value: "gpu", label: "Graphics processor" },
    { value: "cpu", label: "Processor" },
  ],
  default: "auto",
} as const;
const RC_INPUTS = [
  { id: "in_image", label: "Image", kind: "file", mappable: true },
  { id: "in_mask", label: "Mask", kind: "file", optional: true },
] as const;

/** RC Astro's BlurXTerminator, run through its command line tool (`rc-astro bxt`): deconvolution by a neural network. */
export const BLURX = defineTool({
  id: "tool_app_blurxterminator",
  kind: "custom",
  version: 1,
  name: "BlurXTerminator",
  categories: ["Sharpening"],
  inputs: RC_INPUTS,
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    correct_only: { type: "boolean", label: "Correct only", default: false },
    sharpen_stars: { type: "number", label: "Sharpen stars", integer: false, min: 0, max: 0.7, decimals: 2, slider: {}, default: 0.5 },
    adjust_star_halos: {
      type: "number",
      label: "Adjust star halos",
      integer: false,
      min: -0.5,
      max: 0.5,
      decimals: 2,
      slider: {},
      default: 0,
    },
    auto_nonstellar_psf: { type: "boolean", label: "Automatic PSF", default: true },
    nonstellar_diameter: {
      type: "number",
      label: "PSF diameter (px)",
      integer: false,
      min: 0,
      max: 8,
      decimals: 1,
      slider: {},
      default: 0,
    },
    sharpen_nonstellar: {
      type: "number",
      label: "Sharpen nonstellar",
      integer: false,
      min: 0,
      max: 1,
      decimals: 2,
      slider: {},
      default: 0.5,
    },
    lunar_planetary: { type: "boolean", label: "Lunar/planetary mode", default: false },
    overlap: RC_OVERLAP,
    device: RC_DEVICE,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** RC Astro's NoiseXTerminator (`rc-astro nxt`): noise reduction by a neural network. */
export const NOISEX = defineTool({
  id: "tool_app_noisexterminator",
  kind: "custom",
  version: 1,
  name: "NoiseXTerminator",
  categories: ["Noise reduction"],
  inputs: RC_INPUTS,
  outputs: [{ id: "out_image", label: "Image", kind: "file" }],
  fields: {
    denoise: { type: "number", label: "Denoise", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 0.9 },
    enable_color_separation: { type: "boolean", label: "Intensity/colour separation", default: false },
    enable_frequency_separation: { type: "boolean", label: "Frequency separation", default: false },
    denoise_intensity: {
      type: "number",
      label: "Denoise intensity",
      integer: false,
      min: 0,
      max: 1,
      decimals: 2,
      slider: {},
      default: 0.9,
    },
    denoise_color: { type: "number", label: "Denoise colour", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 0.9 },
    denoise_high_freq: { type: "number", label: "Denoise HF", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 0.9 },
    denoise_low_freq: { type: "number", label: "Denoise LF", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 0.9 },
    denoise_intensity_high_freq: {
      type: "number",
      label: "Denoise HF intensity",
      integer: false,
      min: 0,
      max: 1,
      decimals: 2,
      slider: {},
      default: 0.9,
    },
    denoise_intensity_low_freq: {
      type: "number",
      label: "Denoise LF intensity",
      integer: false,
      min: 0,
      max: 1,
      decimals: 2,
      slider: {},
      default: 0.9,
    },
    denoise_color_high_freq: {
      type: "number",
      label: "Denoise HF colour",
      integer: false,
      min: 0,
      max: 1,
      decimals: 2,
      slider: {},
      default: 0.9,
    },
    denoise_color_low_freq: {
      type: "number",
      label: "Denoise LF colour",
      integer: false,
      min: 0,
      max: 1,
      decimals: 2,
      slider: {},
      default: 0.9,
    },
    frequency_scale: { type: "number", label: "HF/LF scale (px)", integer: false, min: 1, max: 100, decimals: 1, default: 5 },
    iterations: { type: "number", label: "Iterations", integer: true, min: 1, max: 5, default: 2 },
    overlap: RC_OVERLAP,
    device: RC_DEVICE,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** RC Astro's StarXTerminator (`rc-astro sxt`): the image without its stars, and the stars. */
export const STARX = defineTool({
  id: "tool_app_starxterminator",
  kind: "custom",
  version: 1,
  name: "StarXTerminator",
  categories: ["Stars"],
  inputs: [{ id: "in_image", label: "Image", kind: "file", mappable: true }],
  outputs: [
    { id: "out_image", label: "Starless", kind: "file" },
    { id: "out_stars", label: "Stars", kind: "file" },
  ],
  fields: {
    unscreen: { type: "boolean", label: "Unscreen the stars", default: false },
    overlap: RC_OVERLAP,
    device: RC_DEVICE,
  },
});

/**
 * Curves, as Siril's Curves dialog has them (curves.ts): one curve through points, by a natural cubic spline or
 * straight lines, applied to the channels that are switched on. Siril's dialog has no command, so the step is
 * Siril's `pm` with the curve written out as an expression (curvesscript.ts).
 */
export const CURVES = defineTool({
  id: "tool_app_curves",
  kind: "custom",
  version: 2,
  name: "Curves",
  categories: ["Stretch"],
  inputs: [RC_INPUTS[0], STARS_INPUT, RC_INPUTS[1]],
  outputs: [{ id: "out_image", label: "Image", kind: "file" }, STARS_OUTPUT],
  fields: {
    points: {
      type: "table",
      label: "Curve points",
      columns: {
        x: { type: "number", label: "X", integer: false, min: 0, max: 1, decimals: 6, default: 0 },
        y: { type: "number", label: "Y", integer: false, min: 0, max: 1, decimals: 6, default: 0 },
      },
      default: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    },
    interpolation: {
      type: "enum",
      label: "Interpolation",
      options: [
        { value: "spline", label: "Cubic spline" },
        { value: "linear", label: "Linear" },
      ],
      default: "spline",
    },
    red: { type: "boolean", label: "Red", default: true },
    green: { type: "boolean", label: "Green", default: true },
    blue: { type: "boolean", label: "Blue", default: true },
    [STARS_LUMINANCE]: STARS_LUMINANCE_FIELD,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

export const CUSTOM_TOOLS = [
  FILES,
  JPEG,
  TIFF,
  SELECT,
  MATCH_CALIBRATION,
  PICK,
  CALIBRATE,
  REGISTER,
  SKY_MATCHING,
  STACK,
  AUTO_CROP,
  LIGHTNESS_MASK,
  BACKGROUND_MASK,
  BACKGROUND_MODEL,
  SURVEY_GRADIENT,
  LINEAR_FIT,
  NEUTRALIZE,
  BRING_TO_LEVEL,
  COLORIZE,
  FLATTEN,
  BLEND,
  REDUCE_STARS,
  SELECT_SUBFRAMES,
  MEASURE_PSF,
  BLURX,
  NOISEX,
  STARX,
  CURVES,
  WRITE_UP,
  COALESCE_FILE,
  COALESCE_FILESET,
  INPUT,
  OUTPUT,
  DISPLAY_IMAGE,
  DISPLAY_STATUS,
] as const;
