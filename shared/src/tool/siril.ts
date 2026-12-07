// The steps that are Siril commands on an image: one tool for each, with the settings its commands take.
// sirilscript.ts turns a step's settings into the lines Siril is given, and layouts.ts says how the longer
// lists of settings are shown. A tool's `command` is the Siril command it is for (the main one, where it runs
// several): what its layout and its help are filed under.
//
// The ports follow one convention. `in_image` is the image the commands are run on, and takes a set too (the
// step is then run on each of its images); what the commands leave loaded leaves on `out_image`. A tool that
// can be kept off part of the image has the mask port, last, and with it "Invert mask" (mask.ts): the engine
// blends the result with the image that arrived through the mask, and Siril never sees it.
//
// Where a step has an editor of its own that draws its result live (the stretches, Remove green noise, Crop, the
// combinations), the settings are Siril's arguments, named in words and holding Siril's own values, which that
// editor and its arithmetic read as they are (ghs.ts, resample.ts); sirilscript.ts writes them as the commands.
// Every range and default here was tried against Siril 1.4.4.
import { defineTool } from "./definition.ts";
import { INVERT_MASK, INVERT_MASK_FIELD, MASK_PORT } from "./mask.ts";
import { STARS_INPUT, STARS_LUMINANCE, STARS_LUMINANCE_FIELD, STARS_OUTPUT } from "./stretchstars.ts";

const IMAGE = { id: "in_image", label: "Image", kind: "file", mappable: true } as const;
const CFA_IMAGE = { id: "in_image", label: "CFA image", kind: "file", mappable: true } as const;
const MASK = { id: MASK_PORT, label: "Mask", kind: "file", optional: true } as const;
const RESULT = { id: "out_image", label: "Image", kind: "file" } as const;

/** What is done with a pixel that a stretch of its luminance takes above white in a channel (Siril's `-clipmode=`). */
const CLIP_MODE = {
  type: "enum",
  label: "Above white (clip mode)",
  options: [
    { value: "clip", label: "Clip each channel at white" },
    { value: "rescale", label: "Rescale the pixel" },
    { value: "rgbblend", label: "Blend with the stretch of each channel (RGB blend)" },
    { value: "globalrescale", label: "Rescale the whole image" },
  ],
  default: "rgbblend",
} as const;

/** The channels a stretch is applied to: Siril's `[channels]` argument (R, G, B, RG, RB or GB; all where it is not given). */
const CHANNELS = {
  type: "enum",
  label: "Channels",
  options: [
    { value: "all", label: "All" },
    { value: "R", label: "Red" },
    { value: "G", label: "Green" },
    { value: "B", label: "Blue" },
    { value: "RG", label: "Red and green" },
    { value: "RB", label: "Red and blue" },
    { value: "GB", label: "Green and blue" },
  ],
  default: "all",
} as const;

/** The interpolations Siril 1.4 takes for a rotation or a resampling. */
const INTERPOLATION = {
  type: "enum",
  label: "Interpolation",
  options: [
    { value: "lanczos4", label: "Lanczos-4" },
    { value: "cubic", label: "Bicubic" },
    { value: "linear", label: "Bilinear" },
    { value: "area", label: "Pixel area relation" },
    { value: "nearest", label: "Nearest neighbour" },
  ],
  default: "lanczos4",
} as const;

/** Bicubic and Lanczos-4 overshoot at sharp edges (dark rings round stars) unless they are clamped. */
const CLAMPING = { type: "boolean", label: "Clamp the interpolation (no dark rings round stars)", default: true } as const;

/** How much of a filter's result is taken, the rest being the image as it was. */
const MODULATION = { type: "number", label: "Amount", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 1 } as const;

/** The limit magnitude of the catalogue stars: found by Siril from the field of view, shifted, or given. */
const LIMIT_MAGNITUDE = {
  type: "string",
  label: "Limit magnitude (empty = automatic; +1 or -1 shifts it; 14 sets it)",
  default: "",
} as const;

/**
 * How far from the median of the sky a pixel may be and still count as background, the reference the colours
 * are balanced against: so many sigma below it, and so many above (Siril's `-bgtol=`, both given as they are here).
 */
const BACKGROUND_TOLERANCE = {
  backgroundToleranceLow: {
    type: "number",
    label: "Background reference: sigma below the sky",
    integer: false,
    min: 0.1,
    max: 10,
    decimals: 2,
    default: 2.8,
  },
  backgroundToleranceHigh: {
    type: "number",
    label: "Background reference: sigma above the sky",
    integer: false,
    min: 0.1,
    max: 10,
    decimals: 2,
    default: 2,
  },
} as const;

/** A weight of a channel in a combination: any number from 0, set by eye between none of the image and four times it. */
const weight = <const L extends string>(label: L) =>
  ({ type: "number", label, integer: false, min: 0, decimals: 3, slider: { min: 0, max: 4, detent: 1 }, default: 1 }) as const;

// ---- Stretch ----

/**
 * Siril's generalised hyperbolic stretch and its relatives: ght, modasinh, their inverses invght and
 * invmodasinh, and linstretch. The curve is that of ghs.ts, which the step's editor draws; each setting is one
 * of the commands' arguments (sirilscript.ts), but for the automatic ones, which are the app's own: they find
 * the symmetry point and strength, or the black point, from the image when the step is run.
 */
export const GHT = defineTool({
  id: "tool_siril_ght",
  kind: "siril",
  command: "ght",
  version: 1,
  name: "Generalised hyperbolic stretch",
  categories: ["Stretch"],
  inputs: [IMAGE, STARS_INPUT, MASK],
  outputs: [RESULT, STARS_OUTPUT],
  fields: {
    stretch: {
      type: "enum",
      label: "Stretch",
      options: [
        { value: "ght", label: "Generalised hyperbolic (ght)" },
        { value: "modasinh", label: "Modified arcsinh (modasinh)" },
        { value: "linstretch", label: "Linear: new black point (linstretch)" },
      ],
      default: "ght",
    },
    inverse: { type: "boolean", label: "Inverse (invght, invmodasinh: undoes the stretch)", default: false },
    autoStretch: { type: "boolean", label: "Automatic stretch (the sky to the target background)", default: false },
    targetBackground: { type: "number", label: "Target background", integer: false, min: 0.01, max: 0.9, decimals: 3, default: 0.25 },
    strength: { type: "number", label: "Stretch strength (D)", integer: false, min: 0, max: 10, decimals: 3, default: 0 },
    // (Siril's help says from −5; the command refuses anything below 0)
    intensity: { type: "number", label: "Intensity near the symmetry point (B)", integer: false, min: 0, max: 15, decimals: 3, default: 0 },
    symmetryPoint: { type: "number", label: "Symmetry point (SP)", integer: false, min: 0, max: 1, decimals: 6, default: 0 },
    shadowsLinearTo: {
      type: "number",
      label: "Shadows kept linear up to (LP)",
      integer: false,
      min: 0,
      max: 1,
      decimals: 6,
      default: 0,
    },
    highlightsLinearFrom: {
      type: "number",
      label: "Highlights kept linear from (HP)",
      integer: false,
      min: 0,
      max: 1,
      decimals: 6,
      default: 1,
    },
    autoBlackPoint: { type: "boolean", label: "Automatic black point", default: false },
    blackPointSigma: {
      type: "number",
      label: "Black point (sigma from the sky)",
      integer: false,
      min: -10,
      max: 0,
      decimals: 2,
      default: -2.8,
    },
    blackPoint: { type: "number", label: "Black point (BP)", integer: false, min: 0, max: 1, decimals: 6, default: 0 },
    channels: CHANNELS,
    colourModel: {
      type: "enum",
      label: "Colour model",
      options: [
        { value: "independent", label: "Each channel on its own" },
        { value: "human", label: "Luminance, weighted as the eye sees" },
        { value: "even", label: "Luminance, channels weighted evenly" },
        { value: "sat", label: "Saturation" },
      ],
      default: "independent",
    },
    clipMode: CLIP_MODE,
    [STARS_LUMINANCE]: STARS_LUMINANCE_FIELD,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/**
 * Siril's mtf: the shadows and highlights clipping points and the midtones balance between them, for the
 * channels chosen (mtf.ts, which the step's editor draws with).
 */
export const MTF = defineTool({
  id: "tool_siril_mtf",
  kind: "siril",
  command: "mtf",
  version: 1,
  name: "Histogram transformation",
  categories: ["Stretch"],
  inputs: [IMAGE, STARS_INPUT, MASK],
  outputs: [RESULT, STARS_OUTPUT],
  fields: {
    low: { type: "number", label: "Shadows (low)", integer: false, min: 0, max: 1, decimals: 8, default: 0 },
    mid: { type: "number", label: "Midtones balance (mid)", integer: false, min: 0, max: 1, decimals: 8, default: 0.5 },
    high: { type: "number", label: "Highlights (high)", integer: false, min: 0, max: 1, decimals: 8, default: 1 },
    channels: CHANNELS,
    [STARS_LUMINANCE]: STARS_LUMINANCE_FIELD,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** The stretch Siril's own display makes: black a few sigma under the histogram's peak, the peak to the target. */
export const AUTOSTRETCH = defineTool({
  id: "tool_siril_autostretch",
  kind: "siril",
  command: "autostretch",
  version: 1,
  name: "Auto stretch",
  categories: ["Stretch"],
  inputs: [IMAGE, STARS_INPUT, MASK],
  outputs: [RESULT, STARS_OUTPUT],
  fields: {
    // (each channel on its own changes the white balance: only for an image whose colours are not calibrated)
    linked: { type: "boolean", label: "One stretch for all channels", default: true },
    shadowsClip: {
      type: "number",
      label: "Shadows clipping (sigma from the peak)",
      integer: false,
      min: -10,
      max: 0,
      decimals: 2,
      default: -2.8,
    },
    targetBackground: {
      type: "number",
      label: "Target background",
      integer: false,
      min: 0,
      max: 1,
      decimals: 3,
      slider: {},
      default: 0.25,
    },
    [STARS_LUMINANCE]: STARS_LUMINANCE_FIELD,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/**
 * A generalised hyperbolic stretch whose symmetry point Siril finds: so many sigma from the median. The stretch
 * factor is on the scale of the other stretch, ln(D + 1); Siril's own argument is D.
 */
export const AUTOGHS = defineTool({
  id: "tool_siril_autoghs",
  kind: "siril",
  command: "autoghs",
  version: 1,
  name: "Auto generalised hyperbolic stretch",
  categories: ["Stretch"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    stretchFactor: { type: "number", label: "Stretch factor", integer: false, min: 0.001, max: 10, decimals: 3, default: 5 },
    shadowsClip: {
      type: "number",
      label: "Symmetry point (sigma from the median)",
      integer: false,
      min: -10,
      max: 10,
      decimals: 2,
      default: 0,
    },
    linked: { type: "boolean", label: "One symmetry point for all channels", default: true },
    localIntensity: { type: "number", label: "Local intensity", integer: false, min: -5, max: 15, decimals: 3, default: 13 },
    highlightProtection: { type: "number", label: "Highlight protection", integer: false, min: 0, max: 1, decimals: 6, default: 0.7 },
    shadowProtection: { type: "number", label: "Shadow protection", integer: false, min: 0, max: 1, decimals: 6, default: 0 },
    clipMode: CLIP_MODE,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/**
 * Siril's asinh: every channel of a pixel, after the black point o is taken away and the rest spread over the
 * whole range again ((v − o) / (1 − o), nothing below 0), multiplied by asinh(stretch · x) / (x · asinh(stretch)),
 * x being the mean of the channels so made (each weighing 0.3333) or their luminance, and the result cut off at
 * white.
 */
export const ASINH = defineTool({
  id: "tool_siril_asinh",
  kind: "siril",
  command: "asinh",
  version: 1,
  name: "Arcsinh stretch",
  categories: ["Stretch"],
  inputs: [IMAGE, STARS_INPUT, MASK],
  outputs: [RESULT, STARS_OUTPUT],
  fields: {
    stretch: { type: "number", label: "Stretch", integer: false, min: 1, max: 1000, decimals: 2, default: 1 },
    blackPoint: { type: "number", label: "Black point offset", integer: false, min: 0, max: 0.2, decimals: 6, default: 0 },
    // (Siril's -clipmode= is not offered: in 1.4.4 clip, rgbblend and globalrescale all give what no option
    // gives, the pixel cut off at white, and rescale returns the image unchanged)
    human: { type: "boolean", label: "Luminance weighted as the eye sees (-human)", default: false },
    [STARS_LUMINANCE]: STARS_LUMINANCE_FIELD,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

// ---- Background ----

/** A smooth model of the sky, fitted to samples Siril places itself, taken away from the image. */
export const SUBSKY = defineTool({
  id: "tool_siril_subsky",
  kind: "siril",
  command: "subsky",
  version: 1,
  name: "Background extraction",
  categories: ["Background"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    model: {
      type: "enum",
      label: "Model",
      options: [
        { value: "rbf", label: "Radial basis functions (RBF)" },
        { value: "polynomial", label: "Polynomial" },
      ],
      default: "rbf",
    },
    degree: { type: "number", label: "Polynomial degree", integer: true, min: 1, max: 4, default: 1 },
    smoothing: { type: "number", label: "Smoothing", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 0.5 },
    samples: { type: "number", label: "Samples per line", integer: true, min: 2, max: 200, default: 20 },
    tolerance: { type: "number", label: "Tolerance (MAD above the median)", integer: false, min: 0, max: 100, decimals: 2, default: 1 },
    dither: { type: "boolean", label: "Dither (against banding in faint gradients)", default: false },
  },
});

// ---- Colour ----

/** White balance from the catalogue colours of the stars in a plate-solved image. */
export const PCC = defineTool({
  id: "tool_siril_pcc",
  kind: "siril",
  command: "pcc",
  version: 1,
  name: "Photometric colour calibration",
  categories: ["Colour"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    catalogue: {
      type: "enum",
      label: "Star catalogue",
      options: [
        { value: "auto", label: "Siril's choice (NOMAD, or a local one)" },
        { value: "nomad", label: "NOMAD (online)" },
        { value: "apass", label: "APASS (online)" },
        { value: "gaia", label: "Gaia DR3 (online)" },
        { value: "localgaia", label: "Gaia DR3 (installed)" },
      ],
      default: "auto",
    },
    limitMagnitude: LIMIT_MAGNITUDE,
    ...BACKGROUND_TOLERANCE,
  },
});

/**
 * White balance from the spectra of the stars (Gaia DR3) through the sensor's and the filters' own curves. The
 * sensor, the filters and the white reference are named as Siril lists them (in Siril's console: `spcc_list
 * monosensor`, `redfilter`, `greenfilter`, `bluefilter`, `oscsensor`, `oscfilter`, `osclpf`, `whiteref`): a
 * name Siril does not know it passes over without a word.
 */
export const SPCC = defineTool({
  id: "tool_siril_spcc",
  kind: "siril",
  command: "spcc",
  version: 1,
  name: "Spectrophotometric colour calibration",
  categories: ["Colour"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    sensorType: {
      type: "enum",
      label: "Camera",
      options: [
        { value: "mono", label: "Mono sensor with filters" },
        { value: "osc", label: "One-shot colour" },
      ],
      default: "mono",
    },
    monoSensor: { type: "string", label: "Sensor (as Siril names it)", default: "Sony IMX411/455/461/533/571" },
    redFilter: { type: "string", label: "Red filter (as Siril names it)", default: "" },
    greenFilter: { type: "string", label: "Green filter (as Siril names it)", default: "" },
    blueFilter: { type: "string", label: "Blue filter (as Siril names it)", default: "" },
    oscSensor: { type: "string", label: "Sensor (as Siril names it)", default: "" },
    oscFilter: { type: "string", label: "Filter (as Siril names it)", default: "No filter" },
    oscLowPassFilter: { type: "string", label: "Low-pass filter of a DSLR (empty = the camera has none)", default: "" },
    whiteReference: { type: "string", label: "White reference", default: "Average Spiral Galaxy" },
    narrowband: { type: "boolean", label: "Narrowband filters", default: false },
    redWavelength: { type: "number", label: "Red: wavelength (nm)", integer: false, min: 300, max: 1100, decimals: 2, default: 656.28 },
    redBandwidth: { type: "number", label: "Red: bandwidth (nm)", integer: false, min: 0.1, max: 200, decimals: 2, default: 6 },
    greenWavelength: { type: "number", label: "Green: wavelength (nm)", integer: false, min: 300, max: 1100, decimals: 2, default: 500.7 },
    greenBandwidth: { type: "number", label: "Green: bandwidth (nm)", integer: false, min: 0.1, max: 200, decimals: 2, default: 6 },
    blueWavelength: { type: "number", label: "Blue: wavelength (nm)", integer: false, min: 300, max: 1100, decimals: 2, default: 500.7 },
    blueBandwidth: { type: "number", label: "Blue: bandwidth (nm)", integer: false, min: 0.1, max: 200, decimals: 2, default: 6 },
    catalogue: {
      type: "enum",
      label: "Gaia DR3 spectra",
      options: [
        { value: "auto", label: "Installed if there are, online otherwise" },
        { value: "gaia", label: "Online" },
        { value: "localgaia", label: "Installed" },
      ],
      default: "auto",
    },
    limitMagnitude: LIMIT_MAGNITUDE,
    ...BACKGROUND_TOLERANCE,
    atmosphericCorrection: { type: "boolean", label: "Correct for the atmosphere", default: false },
    observerHeight: { type: "number", label: "Height of the site (m above sea level)", integer: false, min: -500, max: 9000, default: 10 },
    pressure: {
      type: "number",
      label: "Atmospheric pressure at the site (hPa)",
      integer: false,
      min: 300,
      max: 1100,
      decimals: 2,
      default: 1013.25,
    },
  },
});

/**
 * Siril's rmgreen, its chromatic noise reduction: the green that neither red nor blue accounts for, taken out
 * (`rmgreen [-nopreserve] [type] [amount]`).
 */
export const RMGREEN = defineTool({
  id: "tool_siril_rmgreen",
  kind: "siril",
  command: "rmgreen",
  version: 1,
  name: "Remove green noise",
  categories: ["Colour"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    type: {
      type: "enum",
      label: "Protection type",
      options: [
        { value: "averageNeutral", label: "Average neutral" },
        { value: "maximumNeutral", label: "Maximum neutral" },
        { value: "maximumMask", label: "Maximum mask" },
        { value: "additiveMask", label: "Additive mask" },
      ],
      default: "averageNeutral",
    },
    amount: { type: "number", label: "Amount", integer: false, min: 0, max: 1, decimals: 2, slider: {}, default: 1 },
    preserveLightness: { type: "boolean", label: "Preserve lightness", default: true },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/**
 * Siril's satu: the HSL saturation of the pixels brighter than a threshold multiplied by 1 + amount, of one
 * range of hues or all of them (the step's live picture: web/src/app/workflow/steps/saturation/satu.ts).
 */
export const SATU = defineTool({
  id: "tool_siril_satu",
  kind: "siril",
  command: "satu",
  version: 1,
  name: "Saturation",
  categories: ["Colour"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    amount: {
      type: "number",
      label: "Amount (1 doubles the saturation, below 0 takes it away)",
      integer: false,
      min: -1,
      max: 5,
      decimals: 2,
      slider: { min: -1, max: 2, detent: 0 },
      default: 0.25,
    },
    backgroundFactor: {
      type: "number",
      label: "Background factor (× median + sigma of green; 0 = every pixel)",
      integer: false,
      min: 0,
      max: 10,
      decimals: 2,
      default: 1,
    },
    hueRange: {
      type: "enum",
      label: "Hue range",
      options: [
        { value: "all", label: "All" },
        { value: "pinkToOrange", label: "Pink to orange (346° to 20°)" },
        { value: "orangeToYellow", label: "Orange to yellow (21° to 60°)" },
        { value: "yellowToCyan", label: "Yellow to cyan (61° to 200°)" },
        { value: "cyan", label: "Cyan (170° to 200°)" },
        { value: "cyanToMagenta", label: "Cyan to magenta (201° to 280°)" },
        { value: "magentaToPink", label: "Magenta to pink (281° to 345°)" },
      ],
      default: "all",
    },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** The image brought to the levels of a reference by a straight line fitted between the two. */
export const LINEAR_MATCH = defineTool({
  id: "tool_siril_linear_match",
  kind: "siril",
  command: "linear_match",
  version: 1,
  name: "Linear match",
  categories: ["Colour"],
  inputs: [IMAGE, { id: "in_reference", label: "Reference", kind: "file" }],
  outputs: [RESULT],
  fields: {
    low: { type: "number", label: "Ignore reference pixels below", integer: false, min: 0, max: 1, decimals: 6, default: 0 },
    high: { type: "number", label: "Ignore reference pixels above", integer: false, min: 0, max: 1, decimals: 6, default: 0.92 },
  },
});

/** The purple fringes round stars, turned down. */
export const UNPURPLE = defineTool({
  id: "tool_siril_unpurple",
  kind: "siril",
  command: "unpurple",
  version: 1,
  name: "Remove purple fringing",
  categories: ["Colour"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    // (off: every purple pixel brighter than the threshold; on: only round the stars Siril detects)
    starMask: { type: "boolean", label: "Only round the stars", default: false },
    blue: { type: "number", label: "Blue kept in the purple", integer: false, min: 0, max: 1, decimals: 3, slider: {}, default: 0.14 },
    threshold: {
      type: "number",
      label: "Threshold (luminance; round the stars: their size)",
      integer: false,
      min: 0,
      max: 1,
      decimals: 3,
      slider: {},
      default: 0.1,
    },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** The negative of the image: every value v becomes 1 − v. */
export const NEG = defineTool({
  id: "tool_siril_neg",
  kind: "siril",
  command: "neg",
  version: 1,
  name: "Invert",
  categories: ["Colour"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: { [INVERT_MASK]: INVERT_MASK_FIELD },
});

const matrixElement = <const L extends string>(label: L, value: number) =>
  ({ type: "number", label, integer: false, min: -100, max: 100, decimals: 6, default: value }) as const;

/** Each channel a mix of the three: red becomes (m00 · r + m01 · g + m02 · b) ^ (1 / gamma), and so on for green and blue. */
export const CCM = defineTool({
  id: "tool_siril_ccm",
  kind: "siril",
  command: "ccm",
  version: 1,
  name: "Colour correction matrix",
  categories: ["Colour"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    m00: matrixElement("Red from red", 1),
    m01: matrixElement("Red from green", 0),
    m02: matrixElement("Red from blue", 0),
    m10: matrixElement("Green from red", 0),
    m11: matrixElement("Green from green", 1),
    m12: matrixElement("Green from blue", 0),
    m20: matrixElement("Blue from red", 0),
    m21: matrixElement("Blue from green", 0),
    m22: matrixElement("Blue from blue", 1),
    gamma: { type: "number", label: "Gamma", integer: false, min: 0.01, max: 10, decimals: 3, default: 1 },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

// ---- Pixel math ----

/**
 * The images of a Pixel math step, by the names Siril's PixelMath dialog gives them: I1 is the image the step
 * works on (`in_image`, which takes a set as every image tool's does), I2 … I10 arrive on ports of their own,
 * the third and later shown as they come into use.
 */
const PM_INPUTS = [
  { id: "in_image", label: "I1", kind: "file", mappable: true },
  { id: "in_i2", label: "I2", kind: "file", optional: true },
  ...([3, 4, 5, 6, 7, 8, 9, 10] as const).map(
    (n) => ({ id: `in_i${n}`, label: `I${n}`, kind: "file", optional: true, progressive: true }) as const,
  ),
  MASK,
] as const;

const pmExpression = <const L extends string>(label: L) => ({ type: "string", label, default: "" }) as const;

/**
 * Siril's PixelMath (`pm`): every pixel of the result worked out from an expression in Siril's own language, of
 * the images I1 … I10 (sirilpm.ts reads it, sirilscript.ts makes the commands: one `pm`, or with an expression
 * for each channel, or images of one channel and of three together, `split`, a `pm` for each channel and
 * `rgbcomp`). The parameters are put into the expressions as Siril's dialog puts them.
 */
export const PM = defineTool({
  id: "tool_siril_pm",
  kind: "siril",
  command: "pm",
  version: 1,
  name: "Pixel math",
  categories: ["Pixel math"],
  inputs: PM_INPUTS,
  outputs: [RESULT],
  fields: {
    // (a new step gives the image as it came: Siril has no image without an expression that names one)
    expression: { type: "string", label: "RGB/K expression", default: "I1" },
    singleExpression: { type: "boolean", label: "Use single RGB/K expression", default: true },
    expressionRed: pmExpression("Red expression"),
    expressionGreen: pmExpression("Green expression"),
    expressionBlue: pmExpression("Blue expression"),
    parameters: { type: "string", label: "Parameters", default: "" },
    rescale: { type: "boolean", label: "Rescale", default: false },
    rescaleLow: { type: "number", label: "Rescale low", integer: false, min: 0, max: 1, decimals: 4, default: 0 },
    rescaleHigh: { type: "number", label: "Rescale high", integer: false, min: 0, max: 1, decimals: 4, default: 1 },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

// ---- Channels ----

/**
 * Three images of one channel each, as the red, green and blue of one. A channel nothing arrives on is black
 * (sirilscript.ts `channelFiles`); at least one has to arrive.
 */
export const RGBCOMP = defineTool({
  id: "tool_siril_rgbcomp",
  kind: "siril",
  command: "rgbcomp",
  version: 1,
  name: "Channel combination",
  categories: ["Channels"],
  inputs: [
    { id: "in_r", label: "R", kind: "file", optional: true },
    { id: "in_g", label: "G", kind: "file", optional: true },
    { id: "in_b", label: "B", kind: "file", optional: true },
  ],
  outputs: [RESULT],
  fields: { kR: weight("Weight R"), kG: weight("Weight G"), kB: weight("Weight B") },
});

/**
 * A luminance image put on a colour image (Siril's `rgbcomp -lum=`): the colour is the image on "Colour image",
 * or else those on R, G and B, of which a channel nothing arrives on is black. The weights are of the images
 * that arrive on the channel ports.
 */
export const LRGB = defineTool({
  id: "tool_siril_lrgb",
  kind: "siril",
  command: "lrgb",
  version: 1,
  name: "LRGB combination",
  categories: ["Channels"],
  inputs: [
    { id: "in_l", label: "L", kind: "file" },
    { id: "in_rgb", label: "Colour image", kind: "file", optional: true },
    { id: "in_r", label: "R", kind: "file", optional: true },
    { id: "in_g", label: "G", kind: "file", optional: true },
    { id: "in_b", label: "B", kind: "file", optional: true },
  ],
  outputs: [RESULT],
  fields: { kL: weight("Weight L"), kR: weight("Weight R"), kG: weight("Weight G"), kB: weight("Weight B") },
});

/** A colour image as three images: its channels, or its hue, saturation and lightness, or its CIE L*a*b*. */
export const SPLIT = defineTool({
  id: "tool_siril_split",
  kind: "siril",
  command: "split",
  version: 1,
  name: "Channel extraction",
  categories: ["Channels"],
  inputs: [IMAGE],
  outputs: [
    { id: "out_r", label: "R (or H, L*)", kind: "file" },
    { id: "out_g", label: "G (or S, a*)", kind: "file" },
    { id: "out_b", label: "B (or L, V, b*)", kind: "file" },
  ],
  fields: {
    space: {
      type: "enum",
      label: "Colour space",
      options: [
        { value: "rgb", label: "RGB" },
        { value: "hsl", label: "HSL" },
        { value: "hsv", label: "HSV" },
        { value: "lab", label: "CIE L*a*b*" },
      ],
      default: "rgb",
    },
  },
});

/** The red pixels of a colour camera's raw frame behind a narrowband filter: the Hα, at half the size. */
export const EXTRACT_HA = defineTool({
  id: "tool_siril_extract_Ha",
  kind: "siril",
  command: "extract_Ha",
  version: 1,
  name: "Extract Hα (CFA)",
  categories: ["Channels"],
  inputs: [CFA_IMAGE],
  outputs: [{ id: "out_image", label: "Hα", kind: "file" }],
  fields: { upscale: { type: "boolean", label: "Upscale to the size of the sensor", default: false } },
});

/** Hα from the red pixels and OIII from the green and blue ones of a raw frame behind a dual-band filter. */
export const EXTRACT_HAOIII = defineTool({
  id: "tool_siril_extract_HaOIII",
  kind: "siril",
  command: "extract_HaOIII",
  version: 1,
  name: "Extract Hα and OIII (CFA)",
  categories: ["Channels"],
  inputs: [CFA_IMAGE],
  outputs: [
    { id: "out_ha", label: "Hα", kind: "file" },
    { id: "out_oiii", label: "OIII", kind: "file" },
  ],
  fields: {
    resample: {
      type: "enum",
      label: "Sizes",
      options: [
        { value: "ha", label: "Hα upscaled to the OIII" },
        { value: "oiii", label: "OIII reduced to the Hα" },
        { value: "none", label: "As extracted (OIII twice the size of Hα)" },
      ],
      default: "ha",
    },
  },
});

/** The green pixels of a colour camera's raw frame, averaged: one image at half the size. */
export const EXTRACT_GREEN = defineTool({
  id: "tool_siril_extract_Green",
  kind: "siril",
  command: "extract_Green",
  version: 1,
  name: "Extract green (CFA)",
  categories: ["Channels"],
  inputs: [CFA_IMAGE],
  outputs: [{ id: "out_image", label: "Green", kind: "file" }],
  fields: {},
});

/** The four pixels of the Bayer pattern of a raw frame as four images at half the size. */
export const SPLIT_CFA = defineTool({
  id: "tool_siril_split_cfa",
  kind: "siril",
  command: "split_cfa",
  version: 1,
  name: "Split CFA channels",
  categories: ["Channels"],
  inputs: [CFA_IMAGE],
  outputs: [
    { id: "out_cfa0", label: "CFA 0", kind: "file" },
    { id: "out_cfa1", label: "CFA 1", kind: "file" },
    { id: "out_cfa2", label: "CFA 2", kind: "file" },
    { id: "out_cfa3", label: "CFA 3", kind: "file" },
  ],
  fields: {},
});

/** The other way: four images put back as the pixels of a Bayer pattern. */
export const MERGE_CFA = defineTool({
  id: "tool_siril_merge_cfa",
  kind: "siril",
  command: "merge_cfa",
  version: 1,
  name: "Merge CFA channels",
  categories: ["Channels"],
  inputs: [
    { id: "in_cfa0", label: "CFA 0", kind: "file" },
    { id: "in_cfa1", label: "CFA 1", kind: "file" },
    { id: "in_cfa2", label: "CFA 2", kind: "file" },
    { id: "in_cfa3", label: "CFA 3", kind: "file" },
  ],
  outputs: [{ id: "out_image", label: "CFA image", kind: "file" }],
  fields: {
    bayerPattern: {
      type: "enum",
      label: "Bayer pattern",
      options: [
        { value: "RGGB", label: "RGGB" },
        { value: "BGGR", label: "BGGR" },
        { value: "GRBG", label: "GRBG" },
        { value: "GBRG", label: "GBRG" },
      ],
      default: "RGGB",
    },
  },
});

// ---- Noise reduction ----

/** Siril's non-local Bayesian denoising, with its boosters. */
export const DENOISE = defineTool({
  id: "tool_siril_denoise",
  kind: "siril",
  command: "denoise",
  version: 1,
  name: "Denoise (NL-Bayes)",
  categories: ["Noise reduction"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    modulation: MODULATION,
    method: {
      type: "enum",
      label: "Variant",
      options: [
        { value: "standard", label: "NL-Bayes alone" },
        { value: "da3d", label: "With DA3D as a last stage" },
        { value: "sos", label: "With SOS boosting" },
        { value: "vst", label: "Variance stabilised (single frames, photon noise)" },
      ],
      default: "standard",
    },
    sosIterations: { type: "number", label: "SOS iterations", integer: true, min: 1, max: 10, default: 3 },
    sosRho: {
      type: "number",
      label: "SOS: noisy image mixed in between iterations",
      integer: false,
      min: 0.01,
      max: 0.99,
      decimals: 2,
      default: 0.2,
    },
    independentChannels: { type: "boolean", label: "Each channel on its own (slower; against coloured blocks)", default: false },
    cosmetic: { type: "boolean", label: "Remove hot and cold pixels first", default: true },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** Every pixel replaced by the median of the square round it. */
export const FMEDIAN = defineTool({
  id: "tool_siril_fmedian",
  kind: "siril",
  command: "fmedian",
  version: 1,
  name: "Median filter",
  categories: ["Noise reduction"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    kernelSize: {
      type: "enum",
      label: "Size",
      options: [
        { value: "3", label: "3 × 3" },
        { value: "5", label: "5 × 5" },
        { value: "7", label: "7 × 7" },
        { value: "9", label: "9 × 9" },
        { value: "11", label: "11 × 11" },
        { value: "13", label: "13 × 13" },
        { value: "15", label: "15 × 15" },
      ],
      default: "3",
    },
    modulation: MODULATION,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/**
 * Siril's guided filter (`epf -guided`): smooths where neighbouring pixels differ by less than the sigma and
 * keeps what differs by more. Guided by the image itself, or by the one on "Guide image". (The bilateral filter
 * of the same command is left out: Siril 1.4.4 stops in the middle of it.)
 */
export const EPF = defineTool({
  id: "tool_siril_epf",
  kind: "siril",
  command: "epf",
  version: 1,
  name: "Edge-preserving filter",
  categories: ["Noise reduction"],
  inputs: [IMAGE, { id: "in_guide", label: "Guide image", kind: "file", optional: true }, MASK],
  outputs: [RESULT],
  fields: {
    diameter: { type: "number", label: "Diameter (px)", integer: true, min: 1, max: 20, default: 5 },
    // (in the range of the image, 0 to 1: the script turns it into Siril's own scale)
    intensitySigma: {
      type: "number",
      label: "Smooth differences below (sigma)",
      integer: false,
      min: 0.0001,
      max: 1,
      decimals: 4,
      default: 0.02,
    },
    modulation: MODULATION,
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** A Gaussian blur. */
export const GAUSS = defineTool({
  id: "tool_siril_gauss",
  kind: "siril",
  command: "gauss",
  version: 1,
  name: "Gaussian blur",
  categories: ["Noise reduction", "Filters"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    sigma: {
      type: "number",
      label: "Sigma (px)",
      integer: false,
      min: 0.1,
      max: 250,
      decimals: 2,
      slider: { min: 0.1, max: 20 },
      default: 2,
    },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

// ---- Sharpening ----

/**
 * Deconvolution: a PSF is made first (Siril's makepsf: from the stars of the image, estimated blind, drawn from
 * numbers, or the image on "PSF"), then the image is restored with it by one of three methods (rl, sb, wiener).
 */
export const RL = defineTool({
  id: "tool_siril_rl",
  kind: "siril",
  command: "rl",
  version: 1,
  name: "Deconvolution",
  categories: ["Sharpening"],
  inputs: [IMAGE, { id: "in_psf", label: "PSF", kind: "file", optional: true }, MASK],
  outputs: [RESULT],
  fields: {
    method: {
      type: "enum",
      label: "Method",
      options: [
        { value: "rl", label: "Richardson-Lucy" },
        { value: "sb", label: "Split Bregman" },
        { value: "wiener", label: "Wiener" },
      ],
      default: "rl",
    },
    iterations: { type: "number", label: "Iterations", integer: true, min: 1, max: 1000, default: 10 },
    sbIterations: { type: "number", label: "Iterations", integer: true, min: 1, max: 100, default: 1 },
    alpha: {
      type: "number",
      label: "Regularisation (alpha; lower regularises more)",
      integer: false,
      min: 0.000001,
      max: 100000,
      default: 3000,
    },
    regularisation: {
      type: "enum",
      label: "Regularisation",
      options: [
        { value: "tv", label: "Total variation" },
        { value: "fh", label: "Frobenius norm of the Hessian" },
        { value: "none", label: "None" },
      ],
      default: "tv",
    },
    multiplicative: { type: "boolean", label: "Multiplicative method (not gradient descent)", default: false },
    stepSize: { type: "number", label: "Gradient descent step", integer: false, min: 0.000001, max: 1, decimals: 6, default: 0.0005 },
    stop: {
      type: "number",
      label: "Stop when an iteration changes less than (0 = run them all)",
      integer: false,
      min: 0,
      max: 1,
      decimals: 6,
      default: 0,
    },
    psf: {
      type: "enum",
      label: "PSF",
      options: [
        { value: "stars", label: "From the stars of the image" },
        { value: "blind", label: "Blind estimate" },
        { value: "manual", label: "From numbers" },
      ],
      default: "stars",
    },
    psfSize: { type: "number", label: "PSF size (px, odd; 0 = Siril's own)", integer: true, min: 0, max: 255, default: 0 },
    symmetric: { type: "boolean", label: "Symmetric PSF", default: false },
    blindMethod: {
      type: "enum",
      label: "Blind method",
      options: [
        { value: "l0", label: "ℓ0 descent" },
        { value: "si", label: "Spectral irregularity (slow)" },
      ],
      default: "l0",
    },
    multiscale: { type: "boolean", label: "Multi-scale estimate", default: false },
    lambda: {
      type: "number",
      label: "Regularisation constant (lambda)",
      integer: false,
      min: 0.000001,
      max: 1,
      decimals: 6,
      default: 0.001,
    },
    profile: {
      type: "enum",
      label: "Profile",
      options: [
        { value: "gaussian", label: "Gaussian" },
        { value: "moffat", label: "Moffat" },
        { value: "disc", label: "Disc" },
        { value: "airy", label: "Airy disc" },
      ],
      default: "gaussian",
    },
    fwhm: { type: "number", label: "FWHM (px; of a disc, its diameter)", integer: false, min: 0.1, max: 100, decimals: 2, default: 3 },
    angle: { type: "number", label: "Angle (°)", integer: false, min: -180, max: 180, decimals: 1, default: 0 },
    ratio: { type: "number", label: "Aspect ratio", integer: false, min: 1, max: 5, decimals: 2, default: 1 },
    beta: { type: "number", label: "Moffat beta", integer: false, min: 0.1, max: 10, decimals: 2, default: 4.5 },
    aperture: { type: "number", label: "Telescope diameter (mm)", integer: false, min: 1, max: 5000, default: 100 },
    focalLength: { type: "number", label: "Focal length (mm; 0 = from the image)", integer: false, min: 0, max: 60000, default: 0 },
    wavelength: { type: "number", label: "Wavelength (nm)", integer: false, min: 100, max: 2000, default: 525 },
    pixelSize: {
      type: "number",
      label: "Pixel size (µm, 1 to 30; 0 = from the image)",
      integer: false,
      min: 0,
      max: 30,
      decimals: 2,
      default: 0,
    },
    obstruction: { type: "number", label: "Central obstruction (% of the aperture's area)", integer: false, min: 0, max: 99, default: 0 },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

const waveletLayer = <const L extends string>(label: L) =>
  ({ type: "number", label, integer: false, min: 0, max: 100, decimals: 2, slider: { min: 0, max: 10, detent: 1 }, default: 1 }) as const;

/**
 * The image taken apart into layers of detail, the finest first, each doubling the scale of the one before
 * (Siril's wavelet), and put together again with each layer multiplied (wrecons): above 1 sharpens that scale,
 * below 1 smooths it. What is larger than the last layer is kept as it is.
 */
export const WAVELET = defineTool({
  id: "tool_siril_wavelet",
  kind: "siril",
  command: "wavelet",
  version: 1,
  name: "Wavelet sharpening",
  categories: ["Sharpening"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    layers: { type: "number", label: "Layers", integer: true, min: 1, max: 6, default: 4 },
    algorithm: {
      type: "enum",
      label: "Algorithm",
      options: [
        { value: "bspline", label: "B-spline" },
        { value: "linear", label: "Linear" },
      ],
      default: "bspline",
    },
    layer1: waveletLayer("Layer 1 (finest)"),
    layer2: waveletLayer("Layer 2"),
    layer3: waveletLayer("Layer 3"),
    layer4: waveletLayer("Layer 4"),
    layer5: waveletLayer("Layer 5"),
    layer6: waveletLayer("Layer 6"),
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** The image plus the difference between it and a blurred copy of itself: out = in · (1 + amount) − blurred · amount. */
export const UNSHARP = defineTool({
  id: "tool_siril_unsharp",
  kind: "siril",
  command: "unsharp",
  version: 1,
  name: "Unsharp mask",
  categories: ["Sharpening"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    sigma: {
      type: "number",
      label: "Sigma (px)",
      integer: false,
      min: 0.1,
      max: 250,
      decimals: 2,
      slider: { min: 0.1, max: 10 },
      default: 2,
    },
    amount: { type: "number", label: "Amount", integer: false, min: 0, max: 10, decimals: 2, slider: { min: 0, max: 2 }, default: 0.5 },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

/** Contrast-limited adaptive histogram equalisation: local contrast, tile by tile. */
export const CLAHE = defineTool({
  id: "tool_siril_clahe",
  kind: "siril",
  command: "clahe",
  version: 1,
  name: "Local contrast (CLAHE)",
  categories: ["Sharpening"],
  inputs: [IMAGE, MASK],
  outputs: [RESULT],
  fields: {
    clipLimit: {
      type: "number",
      label: "Contrast limit",
      integer: false,
      min: 0.1,
      max: 40,
      decimals: 2,
      slider: { min: 0.1, max: 10 },
      default: 2,
    },
    tileSize: { type: "number", label: "Tiles across and down", integer: true, min: 1, max: 64, default: 8 },
    [INVERT_MASK]: INVERT_MASK_FIELD,
  },
});

// ---- Stars ----

/**
 * StarNet, run through StarNet.py, the script StarNet's authors keep for Siril (`pyscript StarNet.py`; Siril's
 * own `starnet` command is not made for StarNet 2.5 and later): the image without its stars, and the stars it
 * took out, each kind of stars image made only for a line that leaves its port. The settings are the script's
 * (its --linear, --stride, --upsample and highlight protection); the setting ids are those of the steps saved
 * before.
 */
export const STARNET = defineTool({
  id: "tool_siril_starnet",
  kind: "siril",
  command: "starnet",
  version: 1,
  name: "Star removal (StarNet)",
  categories: ["Stars"],
  inputs: [IMAGE],
  outputs: [
    { id: "out_image", label: "Starless", kind: "file" },
    { id: "out_stars", label: "Stars", kind: "file" },
    { id: "out_stars_screen", label: "Stars, to screen", kind: "file" },
  ],
  fields: {
    stretch: { type: "boolean", label: "Linear image (stretched for StarNet, and back after)", default: true },
    stride: {
      type: "number",
      label: "Stride (px, even; StarNet's authors default to 256)",
      integer: true,
      min: 64,
      max: 512,
      default: 512,
    },
    upscale: { type: "boolean", label: "Upsample ×2 (very tight stars; slower)", default: false },
    protectHighlights: { type: "boolean", label: "Protect highlights", default: true },
  },
});

/** Every star Siril detects drawn anew as a perfectly round one: an image of stars alone, for a starless image. */
export const SYNTHSTAR = defineTool({
  id: "tool_siril_synthstar",
  kind: "siril",
  command: "synthstar",
  version: 1,
  name: "Synthetic stars",
  categories: ["Stars"],
  inputs: [IMAGE],
  outputs: [{ id: "out_image", label: "Stars", kind: "file" }],
  fields: {},
});

/** The flat tops of saturated stars given back a profile, and the image scaled so that nothing is above 1. */
export const UNCLIPSTARS = defineTool({
  id: "tool_siril_unclipstars",
  kind: "siril",
  command: "unclipstars",
  version: 1,
  name: "Unclip stars",
  categories: ["Stars"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {},
});

// ---- Geometry ----

/** A margin below zero cuts that much away from its side; nothing can be added. */
const margin = <const L extends string>(label: L) => ({ type: "number", label, integer: false, max: 0, decimals: 6, default: 0 }) as const;

/** The image without its edges: a margin for each side, as a fraction of the image's size or in pixels. */
export const CROP = defineTool({
  id: "tool_siril_crop",
  kind: "siril",
  command: "crop",
  version: 1,
  name: "Crop",
  categories: ["Geometry"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    leftMargin: margin("Left margin"),
    topMargin: margin("Top margin"),
    rightMargin: margin("Right margin"),
    bottomMargin: margin("Bottom margin"),
    mode: {
      type: "enum",
      label: "Margins are",
      options: [
        { value: "RelativeMargins", label: "Fractions of the width and height" },
        { value: "AbsolutePixels", label: "Pixels" },
      ],
      default: "RelativeMargins",
    },
  },
});

/**
 * The image turned about its centre: the angle in radians, counter-clockwise. A quarter turn or a half turn
 * moves the pixels and interpolates nothing.
 */
export const ROTATE = defineTool({
  id: "tool_siril_rotate",
  kind: "siril",
  command: "rotate",
  version: 1,
  name: "Rotation",
  categories: ["Geometry"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    angle: {
      type: "number",
      label: "Angle (radians, counter-clockwise)",
      integer: false,
      min: -6.283186,
      max: 6.283186,
      decimals: 6,
      default: 0,
    },
    keepSize: { type: "boolean", label: "Keep the image's size (the corners are cut off)", default: false },
    interpolation: INTERPOLATION,
    clamping: CLAMPING,
  },
});

/** The image mirrored. */
export const MIRROR = defineTool({
  id: "tool_siril_mirror",
  kind: "siril",
  command: "mirror",
  version: 1,
  name: "Mirror",
  categories: ["Geometry"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    axis: {
      type: "enum",
      label: "Mirror",
      options: [
        { value: "horizontal", label: "Left to right" },
        { value: "vertical", label: "Top to bottom" },
        { value: "both", label: "Both (a half turn)" },
      ],
      default: "horizontal",
    },
  },
});

/**
 * The image at another size, its proportions always kept (Siril resamples both sides alike): by a factor, which
 * is `xSize` for both sides, or to a size in pixels of which one side is given and the other follows: the width
 * (`xSize`), the height (`ySize`), or the longest side (`xSize`). The ids and values are those the step's editor
 * had for a resampling of each side by itself (resample.ts); `ySize` is read only where the height is given.
 * Each side comes out rounded to the nearest pixel.
 */
export const RESAMPLE = defineTool({
  id: "tool_siril_resample",
  kind: "siril",
  command: "resample",
  version: 1,
  name: "Resample",
  categories: ["Geometry"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    mode: {
      type: "enum",
      label: "Resize",
      options: [
        { value: "RelativeDimensions", label: "By a factor" },
        { value: "AbsolutePixels", label: "To a size in pixels" },
      ],
      default: "RelativeDimensions",
    },
    absoluteMode: {
      type: "enum",
      label: "Size given",
      options: [
        { value: "ForceWidth", label: "Width (the height follows)" },
        { value: "ForceHeight", label: "Height (the width follows)" },
        { value: "ForceLongestSide", label: "Longest side" },
      ],
      default: "ForceWidth",
    },
    xSize: {
      type: "number",
      label: "Factor, or width or longest side (px)",
      integer: false,
      min: 0.001,
      max: 100000,
      decimals: 4,
      default: 1,
    },
    ySize: { type: "number", label: "Height (px)", integer: false, min: 0.001, max: 100000, decimals: 4, default: 1 },
    interpolation: INTERPOLATION,
    clamping: CLAMPING,
  },
});

/** Squares of pixels made one, as a camera bins: their mean, or their sum. */
export const BINXY = defineTool({
  id: "tool_siril_binxy",
  kind: "siril",
  command: "binxy",
  version: 1,
  name: "Binning",
  categories: ["Geometry"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    factor: { type: "number", label: "Pixels a side", integer: true, min: 2, max: 16, default: 2 },
    sum: { type: "boolean", label: "Sum the pixels (not their mean)", default: false },
  },
});

// ---- Cosmetic ----

/** Pixels far colder or hotter than their neighbours, found in the image itself and replaced. */
export const FIND_COSME = defineTool({
  id: "tool_siril_find_cosme",
  kind: "siril",
  command: "find_cosme",
  version: 1,
  name: "Cosmetic correction",
  categories: ["Cosmetic"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    coldSigma: { type: "number", label: "Cold pixels: sigma below", integer: false, min: 0.1, max: 100, decimals: 2, default: 3 },
    hotSigma: { type: "number", label: "Hot pixels: sigma above", integer: false, min: 0.1, max: 100, decimals: 2, default: 3 },
    cfa: { type: "boolean", label: "CFA image (a colour camera's raw frame)", default: false },
  },
});

/** The level of each row (or column) evened out. */
export const FIXBANDING = defineTool({
  id: "tool_siril_fixbanding",
  kind: "siril",
  command: "fixbanding",
  version: 1,
  name: "Remove banding",
  categories: ["Cosmetic"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    amount: { type: "number", label: "Amount", integer: false, min: 0, max: 4, decimals: 2, slider: {}, default: 1 },
    sigma: { type: "number", label: "Highlight protection (sigma)", integer: false, min: 0, max: 5, decimals: 2, slider: {}, default: 1 },
    vertical: { type: "boolean", label: "Vertical banding (columns)", default: false },
  },
});

// ---- Astrometry ----

/** The image with an astrometric solution: where in the sky each pixel is, found from its stars. */
export const PLATESOLVE = defineTool({
  id: "tool_siril_platesolve",
  kind: "siril",
  command: "platesolve",
  version: 1,
  name: "Plate solve",
  categories: ["Astrometry"],
  inputs: [IMAGE],
  outputs: [RESULT],
  fields: {
    force: { type: "boolean", label: "Solve again an image that has a solution", default: false },
    centre: { type: "string", label: "Centre (RA, Dec: 22:47:42, +58:10:07 or degrees; empty = from the image)", default: "" },
    focalLength: { type: "number", label: "Focal length (mm; 0 = from the image)", integer: false, min: 0, max: 100000, default: 0 },
    pixelSize: { type: "number", label: "Pixel size (µm; 0 = from the image)", integer: false, min: 0, max: 100, decimals: 2, default: 0 },
    catalogue: {
      type: "enum",
      label: "Star catalogue",
      options: [
        { value: "auto", label: "Siril's choice" },
        { value: "tycho2", label: "Tycho-2" },
        { value: "nomad", label: "NOMAD" },
        { value: "gaia", label: "Gaia DR3 (online)" },
        { value: "localgaia", label: "Gaia DR3 (installed)" },
        { value: "ppmxl", label: "PPMXL" },
        { value: "brightstars", label: "Bright stars" },
        { value: "apass", label: "APASS" },
      ],
      default: "auto",
    },
    limitMagnitude: LIMIT_MAGNITUDE,
    sipOrder: { type: "number", label: "Distortion: SIP order (0 = as set in Siril)", integer: true, min: 0, max: 5, default: 0 },
    searchRadius: {
      type: "number",
      label: "Search round the centre if not found (°; -1 = as set in Siril, 0 = do not)",
      integer: false,
      min: -1,
      max: 180,
      default: -1,
    },
    downscale: { type: "boolean", label: "Detect the stars on a reduced image (faster)", default: false },
    // (Siril turns an image it finds upside down, which no step after this one expects)
    noFlip: { type: "boolean", label: "Never flip the image", default: true },
    noCrop: { type: "boolean", label: "Wide field: use the whole image, not its centre", default: false },
    localAstrometryNet: { type: "boolean", label: "Solve with the astrometry.net installed here", default: false },
    blindPosition: { type: "boolean", label: "The position is unknown", default: false },
    blindResolution: { type: "boolean", label: "The image scale is unknown", default: false },
  },
});

export const SIRIL_TOOLS = [
  GHT,
  MTF,
  AUTOSTRETCH,
  AUTOGHS,
  ASINH,
  SUBSKY,
  PCC,
  SPCC,
  RMGREEN,
  SATU,
  LINEAR_MATCH,
  UNPURPLE,
  NEG,
  CCM,
  PM,
  RGBCOMP,
  LRGB,
  SPLIT,
  EXTRACT_HA,
  EXTRACT_HAOIII,
  EXTRACT_GREEN,
  SPLIT_CFA,
  MERGE_CFA,
  DENOISE,
  FMEDIAN,
  EPF,
  GAUSS,
  RL,
  WAVELET,
  UNSHARP,
  CLAHE,
  STARNET,
  SYNTHSTAR,
  UNCLIPSTARS,
  CROP,
  ROTATE,
  MIRROR,
  RESAMPLE,
  BINXY,
  FIND_COSME,
  FIXBANDING,
  PLATESOLVE,
] as const;
