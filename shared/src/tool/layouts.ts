// The layout of the tools' settings (the Siril tools of siril.ts by the tool's command, the app's own of custom.ts
// by tool id, at the end): which settings come first, the
// headings for the rest, and what applies only with another setting's value or with a line to a port. layout.ts
// says what each part means and reads it.
//
// A tool is here when it has more settings than a step shows at once, or a setting that means something only
// with another one's value (the smoothing of a background model that has none, the numbers of a PSF that is
// measured). A condition is written only where Siril's own syntax makes the dependency plain: a setting shown
// when it does nothing costs a line, one missing when it matters costs a result.
// shared/test/sirilscript.test.ts checks every id below against the tools.
import type { Condition, ProcessControls, ProcessLayout } from "./layout.ts";

const is = (field: string, ...values: (string | number | boolean)[]): Condition => ({ field, is: values });
const not = (field: string, ...values: (string | number | boolean)[]): Condition => ({ field, not: values });
/** While a line ends on this input port of the step, or leaves this output port (or, `false`, while none does). */
const port = (id: string, connected = true): Condition => ({ port: id, connected });
/** The same conditions for several settings. */
const each = (ids: readonly string[], ...conditions: Condition[]): Record<string, readonly Condition[]> =>
  Object.fromEntries(ids.map((id) => [id, conditions]));

/** The interpolations Siril clamps: its switch means nothing with the others. */
const CLAMPED = is("interpolation", "cubic", "lanczos4");

/** A stretch's stars (stretchstars.ts): how they are stretched means something only while they arrive. */
const STARS_WHEN = { starsLuminance: port("in_stars") } as const;

/** Deconvolution: the PSF is made from the settings unless one arrives on the port. */
const NO_PSF_IMAGE = port("in_psf", false);
const MANUAL_PSF = [NO_PSF_IMAGE, is("psf", "manual")] as const;

/** Wavelet sharpening: the coefficient of a layer is there while there are that many layers. */
const waveletLayers = (): Record<string, Condition> =>
  Object.fromEntries([2, 3, 4, 5, 6].map((layer) => [`layer${layer}`, is("layers", ...[2, 3, 4, 5, 6].filter((count) => count >= layer))]));

export const PROCESS_LAYOUTS: Readonly<Record<string, ProcessLayout>> = {
  ght: {
    // (it follows "Automatic black point", and is in standard deviations of the sky; the others, to fit beside a slider)
    names: {
      blackPointSigma: "Black point σ",
      strength: "Strength (D)",
      intensity: "Intensity (B)",
      shadowsLinearTo: "Linear below (LP)",
      highlightsLinearFrom: "Linear above (HP)",
    },
    essential: [
      "stretch",
      "autoStretch",
      "targetBackground",
      "strength",
      "intensity",
      "symmetryPoint",
      "shadowsLinearTo",
      "highlightsLinearFrom",
      "autoBlackPoint",
      "blackPoint",
      "blackPointSigma",
      "colourModel",
      "channels",
      "clipMode",
      "starsLuminance",
    ],
    groups: { Curve: ["inverse"] },
    when: {
      ...STARS_WHEN,
      // (linstretch has no inverse)
      inverse: not("stretch", "linstretch"),
      ...each(["shadowsLinearTo", "highlightsLinearFrom"], not("stretch", "linstretch")),
      // the symmetry point and strength are set by hand, or found from the image when the step is run,
      // which an inverse stretch cannot do
      autoStretch: [not("stretch", "linstretch"), is("inverse", false)],
      targetBackground: [not("stretch", "linstretch"), is("autoStretch", true)],
      ...each(["strength", "symmetryPoint"], not("stretch", "linstretch"), is("autoStretch", false)),
      intensity: is("stretch", "ght"),
      autoBlackPoint: is("stretch", "linstretch"),
      // the black point is set by hand, or found from the image when the step is run
      blackPoint: [is("stretch", "linstretch"), is("autoBlackPoint", false)],
      blackPointSigma: [is("stretch", "linstretch"), is("autoBlackPoint", true)],
      // (the saturation is the whole pixel's: Siril takes every channel for it)
      channels: not("colourModel", "sat"),
      // (what is done above white is a question of a stretch of the luminance, which linstretch has not)
      clipMode: [is("colourModel", "human", "even"), not("stretch", "linstretch")],
    },
  },

  mtf: { essential: ["low", "mid", "high", "channels", "starsLuminance"], groups: {}, when: STARS_WHEN },
  autostretch: { essential: ["linked", "shadowsClip", "targetBackground", "starsLuminance"], groups: {}, when: STARS_WHEN },
  asinh: { essential: ["stretch", "blackPoint", "human", "starsLuminance"], groups: {}, when: STARS_WHEN },

  autoghs: {
    essential: ["stretchFactor", "shadowsClip", "linked"],
    groups: { Curve: ["localIntensity", "highlightProtection", "shadowProtection"], Colour: ["clipMode"] },
  },

  rmgreen: {
    essential: ["type", "amount", "preserveLightness"],
    groups: {},
  },

  subsky: {
    essential: ["model", "degree", "smoothing", "samples", "tolerance", "dither"],
    groups: {},
    when: { degree: is("model", "polynomial"), smoothing: is("model", "rbf") },
  },

  spcc: {
    essential: [
      "sensorType",
      "monoSensor",
      "redFilter",
      "greenFilter",
      "blueFilter",
      "oscSensor",
      "oscFilter",
      "oscLowPassFilter",
      "whiteReference",
      "narrowband",
      "redWavelength",
      "redBandwidth",
      "greenWavelength",
      "greenBandwidth",
      "blueWavelength",
      "blueBandwidth",
    ],
    groups: {
      "Stars and background": ["catalogue", "limitMagnitude", "backgroundToleranceLow", "backgroundToleranceHigh"],
      Atmosphere: ["atmosphericCorrection", "observerHeight", "pressure"],
    },
    when: {
      monoSensor: is("sensorType", "mono"),
      // (narrowband filters are said by their wavelengths, and the named ones are then passed over)
      ...each(["redFilter", "greenFilter", "blueFilter"], is("sensorType", "mono"), is("narrowband", false)),
      ...each(["oscSensor", "oscLowPassFilter"], is("sensorType", "osc")),
      oscFilter: [is("sensorType", "osc"), is("narrowband", false)],
      ...each(
        ["redWavelength", "redBandwidth", "greenWavelength", "greenBandwidth", "blueWavelength", "blueBandwidth"],
        is("narrowband", true),
      ),
      ...each(["observerHeight", "pressure"], is("atmosphericCorrection", true)),
    },
  },

  ccm: {
    essential: ["m00", "m01", "m02", "m10", "m11", "m12", "m20", "m21", "m22", "gamma"],
    groups: {},
  },

  lrgb: {
    essential: ["kL", "kR", "kG", "kB"],
    groups: {},
    // a weight is of the image on its port: the channels of a colour image are taken as they are
    when: { kR: port("in_r"), kG: port("in_g"), kB: port("in_b") },
  },

  denoise: {
    essential: ["modulation", "method", "sosIterations", "sosRho", "independentChannels", "cosmetic"],
    groups: {},
    when: each(["sosIterations", "sosRho"], is("method", "sos")),
  },

  // (the step's own body shows these, the expressions in boxes of their own: this is the order and what applies)
  pm: {
    essential: [
      "singleExpression",
      "expression",
      "expressionRed",
      "expressionGreen",
      "expressionBlue",
      "parameters",
      "rescale",
      "rescaleLow",
      "rescaleHigh",
    ],
    groups: {},
    when: {
      expression: is("singleExpression", true),
      ...each(["expressionRed", "expressionGreen", "expressionBlue"], is("singleExpression", false)),
      ...each(["rescaleLow", "rescaleHigh"], is("rescale", true)),
    },
  },
  rl: {
    essential: ["method", "iterations", "sbIterations", "alpha", "psf"],
    groups: {
      "Richardson-Lucy": ["regularisation", "multiplicative", "stepSize", "stop"],
      PSF: [
        "psfSize",
        "symmetric",
        "blindMethod",
        "multiscale",
        "lambda",
        "profile",
        "fwhm",
        "angle",
        "ratio",
        "beta",
        "aperture",
        "focalLength",
        "wavelength",
        "pixelSize",
        "obstruction",
      ],
    },
    when: {
      iterations: is("method", "rl"),
      sbIterations: is("method", "sb"),
      ...each(["regularisation", "multiplicative", "stop"], is("method", "rl")),
      stepSize: [is("method", "rl"), is("multiplicative", false)],
      ...each(["psf", "psfSize"], NO_PSF_IMAGE),
      symmetric: [NO_PSF_IMAGE, is("psf", "stars")],
      blindMethod: [NO_PSF_IMAGE, is("psf", "blind")],
      ...each(["multiscale", "lambda"], NO_PSF_IMAGE, is("psf", "blind"), is("blindMethod", "l0")),
      profile: MANUAL_PSF,
      fwhm: [...MANUAL_PSF, not("profile", "airy")],
      ...each(["angle", "ratio"], ...MANUAL_PSF, is("profile", "gaussian", "moffat")),
      beta: [...MANUAL_PSF, is("profile", "moffat")],
      ...each(["aperture", "focalLength", "wavelength", "pixelSize", "obstruction"], ...MANUAL_PSF, is("profile", "airy")),
    },
  },

  wavelet: {
    essential: ["layers", "layer1", "layer2", "layer3", "layer4", "layer5", "layer6", "algorithm"],
    groups: {},
    when: waveletLayers(),
  },

  rotate: {
    essential: ["angle", "keepSize", "interpolation", "clamping"],
    groups: {},
    when: { clamping: CLAMPED },
  },

  resample: {
    essential: ["mode", "absoluteMode", "xSize", "ySize", "interpolation", "clamping"],
    groups: {},
    when: {
      absoluteMode: is("mode", "AbsolutePixels"),
      ySize: [is("mode", "AbsolutePixels"), is("absoluteMode", "ForceHeight")],
      clamping: CLAMPED,
    },
  },

  platesolve: {
    essential: ["force", "centre", "focalLength", "pixelSize"],
    groups: {
      Catalogue: ["catalogue", "limitMagnitude", "noCrop"],
      Solving: ["sipOrder", "searchRadius", "downscale", "noFlip"],
      "astrometry.net": ["localAstrometryNet", "blindPosition", "blindResolution"],
    },
    when: {
      ...each(["catalogue", "limitMagnitude", "noCrop"], is("localAstrometryNet", false)),
      ...each(["blindPosition", "blindResolution"], is("localAstrometryNet", true)),
    },
  },
};

/**
 * What is said of single controls (layout.ts, `ProcessControls`) of the tools that have no layout: few enough
 * settings to be shown in the order the tool has them. A tool is here or in `PROCESS_LAYOUTS`, never both. The
 * Siril tools say their sliders in their own definitions (siril.ts), so there is nothing here yet.
 */
export const PROCESS_CONTROLS: Readonly<Record<string, ProcessControls>> = {};

/**
 * The layout of the app's own tools' settings (custom.ts), by tool id: the same, for the tools that are not one
 * command of Siril's.
 */
export const TOOL_LAYOUTS: Readonly<Record<string, ProcessLayout>> = {
  tool_app_curves: { essential: ["points", "interpolation", "red", "green", "blue", "starsLuminance"], groups: {}, when: STARS_WHEN },

  tool_app_surveygradient: {
    essential: ["survey", "filterWavelength", "filterBandwidth", "filterNarrowband", "scale", "flatten", "download"],
    groups: {},
    when: each(["filterWavelength", "filterBandwidth", "filterNarrowband"], is("survey", "filter")),
  },

  tool_app_backgroundmodel: {
    essential: ["model", "degree", "smoothing", "samples", "tolerance"],
    groups: {},
    when: { degree: is("model", "polynomial"), smoothing: is("model", "spline") },
  },

  tool_app_calibrate: {
    essential: ["cosmetic", "coldSigma", "hotSigma", "darkOptimization", "biasLevel"],
    groups: { "Colour sensor": ["cfa", "equalizeCfa", "debayer", "fixXtrans"] },
    when: {
      ...each(["coldSigma", "hotSigma"], is("cosmetic", "dark")),
      // (a level stands in for the master bias that is not there)
      biasLevel: port("in_bias", false),
      equalizeCfa: is("cfa", true),
    },
  },

  tool_app_register: {
    essential: ["transformation", "framing", "interpolation", "clamping"],
    groups: {
      "Star detection": ["minPairs", "maxStars", "starSigma", "starRoundness", "starRadius", "starRelax"],
      "Scale and drizzle": ["scale", "drizzle", "pixelFraction", "drizzleKernel"],
    },
    when: {
      // (with a reference, every frame is put on the reference's own frame)
      framing: port("in_reference", false),
      clamping: CLAMPED,
      ...each(["pixelFraction", "drizzleKernel"], is("drizzle", true)),
    },
  },

  tool_app_stack: {
    essential: ["method", "rejection", "sigmaLow", "sigmaHigh", "normalization", "weighting"],
    groups: {
      Normalization: ["fastNormalization"],
      Result: ["outputNormalization", "equalizeRgb", "feather"],
      "Frames kept (registered frames)": ["filterFwhm", "filterWeightedFwhm", "filterRoundness", "filterBackground", "filterStars"],
    },
    when: {
      rejection: is("method", "rej"),
      // (the automatic choice sets its own limits: server/worker/ops_preprocess.py)
      ...each(["sigmaLow", "sigmaHigh"], is("method", "rej"), not("rejection", "auto", "none")),
      fastNormalization: not("normalization", "none"),
      outputNormalization: is("method", "rej", "med"),
    },
  },

  // (Linear input is said to StarNet, which Siril stretches a linear image for)
  tool_app_reducestars: {
    essential: ["factor", "saturation", "starRadius", "separator", "linear"],
    groups: {},
    when: { linear: is("separator", "starnet") },
  },
  tool_app_blurxterminator: {
    essential: ["sharpen_stars", "adjust_star_halos", "auto_nonstellar_psf", "nonstellar_diameter", "sharpen_nonstellar", "correct_only"],
    groups: { Mode: ["lunar_planetary"], Running: ["overlap", "device"] },
    when: {
      // (shared/src/tool/rcastro.ts: correcting only takes none of the amounts, and the lunar mode none for stars)
      ...each(["sharpen_stars", "adjust_star_halos"], is("correct_only", false), is("lunar_planetary", false)),
      sharpen_nonstellar: is("correct_only", false),
      auto_nonstellar_psf: [is("correct_only", false), is("lunar_planetary", false)],
      nonstellar_diameter: is("correct_only", false),
      lunar_planetary: is("correct_only", false),
    },
  },

  tool_app_noisexterminator: {
    essential: [
      "denoise",
      "denoise_intensity",
      "denoise_color",
      "denoise_high_freq",
      "denoise_low_freq",
      "denoise_intensity_high_freq",
      "denoise_intensity_low_freq",
      "denoise_color_high_freq",
      "denoise_color_low_freq",
      "frequency_scale",
      "enable_color_separation",
      "enable_frequency_separation",
      "iterations",
    ],
    groups: { Running: ["overlap", "device"] },
    when: {
      // (one amount, or one for each part the two separations make: shared/src/tool/rcastro.ts)
      denoise: [is("enable_color_separation", false), is("enable_frequency_separation", false)],
      ...each(["denoise_intensity", "denoise_color"], is("enable_color_separation", true), is("enable_frequency_separation", false)),
      ...each(["denoise_high_freq", "denoise_low_freq"], is("enable_color_separation", false), is("enable_frequency_separation", true)),
      ...each(
        ["denoise_intensity_high_freq", "denoise_intensity_low_freq", "denoise_color_high_freq", "denoise_color_low_freq"],
        is("enable_color_separation", true),
        is("enable_frequency_separation", true),
      ),
      frequency_scale: is("enable_frequency_separation", true),
    },
  },
};
