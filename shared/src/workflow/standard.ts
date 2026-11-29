// The standard workflows: ready-made composite steps for the stages nearly every image goes through (one
// filter's frames to a master, the masters cropped to what they share, a master made ready for stretching, the
// stretch), with the crop taken out of the Linear channel blocks into a block of its own (Common crop): it is
// the one thing every channel needs every other channel for, so inside each of them it took a line from every
// channel to every other.
//
// They stop at the automatic stretch on purpose. The non-linear work that wants fiddling by eye (a generalised
// hyperbolic stretch, curves, saturation, green noise removal, star reduction) is not packed into blocks: it
// goes on the top level of a workflow, as steps of its own, where each one's settings and preview are one click
// away.
//
// Each is written below as a short description (its ports, its interior steps with the settings that differ
// from the tools' defaults, and what feeds what) and turned into a composite step the first time the standard
// workflows are asked for (building, checking and laying out all of them takes a moment, which the page should
// not spend before it shows anything), and kept from then on.
// A description is data rather than a typed step: it is built against the tools this build has and then checked
// with isStepNode like any step from outside. One that this build cannot make (a tool or a setting it does not
// have) is listed by unavailableStandardWorkflows with the reasons: the tool search lists it, greyed out and
// with the reason, but it cannot be picked.
//
// Picking one puts a copy into the workflow: from then on it is an ordinary composite step.
import { FILTER_PARTS, type FilterPart } from "../filters.ts";
import { COMPOSITE, DISPLAY_IMAGE, DISPLAY_STATUS, INPUT, OUTPUT } from "../tool/custom.ts";
import { defaultParams } from "../tool/definition.ts";
import type { DeepReadonly } from "../tool/field.ts";
import { findTool, withTools } from "../tool/registry.ts";
import { isStepNode, type StepNode } from "./graph.ts";
import type { NodeId } from "./ids.ts";
import { keptSpans } from "./layout.ts";
import { expectedSpan } from "./span.ts";
import { tidied } from "./tidy.ts";

/** Where a value comes from inside a workflow: `name` for the input port of that name, `step.out_port` for an output of a step. */
type Source = string;

interface StepSpec {
  /** Unique within the workflow, and different from the names of its ports and from `display_image` and `display_status`. */
  id: string;
  tool: string;
  label: string;
  /** The settings that differ from the tool's defaults. */
  params?: Record<string, unknown>;
  /** What is connected to each input port. */
  inputs?: Record<string, Source[]>;
}

interface Spec {
  id: string;
  name: string;
  description: string;
  /** The input ports, top to bottom. `progressive`: shown on the block once the port above is in use (shown.ts). */
  inputs: { id: string; label: string; progressive?: boolean }[];
  /** The output ports, top to bottom. */
  outputs: { id: string; label: string; from: Source }[];
  /** What the block shows of its run: an image, and the status lines of the steps that these outputs belong to. */
  display: { image?: Source; status?: Source[] };
  /** In an order in which every step comes after the steps it reads. */
  steps: StepSpec[];
  /**
   * The settings shown on the block itself: each stands for one interior setting or several (`step.field`), which
   * then change together; or is a filter choice (`filter`), which sets each interior setting named from the part
   * it is listed under of the filter chosen.
   */
  promoted: PromotedSpec[];
}

/** `parameter`: the targets are a Pixel math step's `parameters`, and the setting is that parameter of it. */
type PromotedSpec = { label: string; of: string[]; parameter?: string } | { label: string; filter: Partial<Record<FilterPart, string[]>> };

const siril = (command: string): string => `tool_siril_${command}`;

// A stack of calibration frames: nothing to normalize but what the frame type needs, nothing weighted.
const MASTER = { method: "rej", rejection: "winsorized", sigmaLow: 3, sigmaHigh: 3, normalization: "none", weighting: "none" };
// Lights whose sky was matched frame by frame already (Sky matching): stacked as they are (Siril weighs
// by noise only what it normalizes itself), each by the weight Select subframes wrote into it, with the
// rejection that suits how many there are. The Channel block shows the rejection and its limits as settings.
const LIGHTS = { method: "rej", rejection: "auto", normalization: "none", weighting: "nbstack" };
const BEST_BY_STARS = { by: "stars", sample: 12 };

/**
 * One filter's lights and flats out of the session folders, calibrated with masters stacked from the matching
 * frames of the dark and bias libraries, their hot and cold pixels corrected from the master dark, and
 * measured, the bad subs dropped. Ends in the step `selected`.
 *
 * The darks are matched to the lights (and the flat darks to the flats) in exposure and temperature, and are
 * subtracted whole: no dark scaling, which wants a master bias to separate the thermal signal from.
 */
const CALIBRATION: StepSpec[] = [
  {
    id: "light_frames",
    tool: "tool_app_select",
    label: "Lights",
    params: { imageType: "Light", filter: "L" },
    inputs: { in_files: ["lights"] },
  },
  {
    id: "flat_frames",
    tool: "tool_app_select",
    label: "Flats",
    params: { imageType: "Flat", filter: "L" },
    inputs: { in_files: ["flats"] },
  },
  { id: "dark_library", tool: "tool_app_files", label: "Dark library", params: { path: "calibration/darks" } },
  { id: "bias_library", tool: "tool_app_files", label: "Bias library", params: { path: "calibration/biases" } },
  {
    id: "darks",
    tool: "tool_app_matchcalibration",
    label: "Darks",
    params: { imageType: "Dark", tempTol: 3 },
    inputs: { in_frames: ["light_frames.out_files"], in_library: ["dark_library.out_files"] },
  },
  { id: "master_dark", tool: "tool_app_stack", label: "Master dark", params: MASTER, inputs: { in_frames: ["darks.out_files"] } },
  {
    id: "flat_darks",
    tool: "tool_app_matchcalibration",
    label: "Flat darks or biases",
    params: { imageType: "Dark", tempTol: 3, exposureTol: 0.1, fallbackImageType: "Bias" },
    inputs: { in_frames: ["flat_frames.out_files"], in_library: ["dark_library.out_files", "bias_library.out_files"] },
  },
  {
    id: "master_flat_dark",
    tool: "tool_app_stack",
    label: "Master flat dark",
    params: MASTER,
    inputs: { in_frames: ["flat_darks.out_files"] },
  },
  {
    id: "calibrated_flats",
    tool: "tool_app_calibrate",
    label: "Calibrated flats",
    params: { cosmetic: "none" },
    inputs: { in_frames: ["flat_frames.out_files"], in_dark: ["master_flat_dark.out_image"] },
  },
  {
    id: "master_flat",
    tool: "tool_app_stack",
    label: "Master flat",
    params: { ...MASTER, normalization: "mul" },
    inputs: { in_frames: ["calibrated_flats.out_files"] },
  },
  {
    id: "calibrated",
    tool: "tool_app_calibrate",
    label: "Calibrated",
    // (hot and cold pixels found on the master dark and corrected in every light)
    params: { cosmetic: "dark", coldSigma: 3, hotSigma: 3 },
    inputs: { in_frames: ["light_frames.out_files"], in_dark: ["master_dark.out_image"], in_flat: ["master_flat.out_image"] },
  },
  {
    // at its own defaults: blurred, elongated, starless and clouded subs dropped by their distance from the
    // median sub, and the rest weighted
    id: "selected",
    tool: "tool_app_subframes",
    label: "Selected subs",
    // (each sub's weight, by how much signal its stars have for its noise and how sharp they are, written into
    // its header where Siril's stack reads the one weight it takes from a frame)
    params: { weighting: "keyword", weightKeyword: "STACKCNT" },
    inputs: { in_frames: ["calibrated.out_files"] },
  },
];

/**
 * What the channel registers onto: the frames given on 'Reference frames' or, with nothing connected there, its
 * own selected frames; and of those the sub with the most stars (the step `reference_sub`).
 */
const REFERENCE: StepSpec[] = [
  {
    id: "reference_set",
    tool: "tool_app_coalescefileset",
    label: "Reference frames, or else its own",
    inputs: { in_1: ["reference_frames"], in_2: ["selected.out_files"] },
  },
  {
    id: "reference_sub",
    tool: "tool_app_pick",
    label: "Reference sub",
    params: BEST_BY_STARS,
    inputs: { in_files: ["reference_set.out_files"] },
  },
];

/**
 * From registered frames (the step `registered`) to the master: every frame given one sky (that of the frame most
 * like all of them, which the step chooses), so that where the frames' footprints end the stack shows no seams; then
 * stacked.
 */
const INTEGRATION: StepSpec[] = [
  {
    id: "matched",
    tool: "tool_app_skymatch",
    label: "Sky matching",
    inputs: { in_frames: ["registered.out_files"] },
  },
  {
    id: "integrated",
    tool: "tool_app_stack",
    label: "Stacked",
    params: LIGHTS,
    inputs: { in_frames: ["matched.out_files"] },
  },
];

const CHANNEL_PORTS = {
  inputs: [
    { id: "lights", label: "Lights" },
    { id: "flats", label: "Flats" },
    { id: "reference_frames", label: "Reference frames" },
  ],
  outputs: [
    { id: "integrated_image", label: "Stacked", from: "integrated.out_image" },
    // (the subs that passed the selection: what the other channels register onto)
    { id: "cosmetic_frames", label: "Selected frames", from: "selected.out_files" },
  ],
  display: {
    image: "integrated.out_image",
    status: ["selected.out_files", "registered.out_files", "matched.out_files", "integrated.out_image"],
  },
  promoted: [
    { label: "Filter", filter: { name: ["light_frames.filter", "flat_frames.filter"] } },
    { label: "Dark temperature tolerance (°C)", of: ["darks.tempTol", "flat_darks.tempTol"] },
    { label: "Dark library folder", of: ["dark_library.path"] },
    { label: "Bias library folder", of: ["bias_library.path"] },
    { label: "Drop subs whose FWHM is above the median by more than (%)", of: ["selected.maxFwhm"] },
    { label: "Drop subs whose eccentricity is above", of: ["selected.maxEccentricity"] },
    { label: "Drop subs whose PSF signal is below the median by more than (%)", of: ["selected.minPsfSignal"] },
    // (the limits of an algorithm chosen here are set on the Stack step inside: they mean a different thing for each)
    { label: "Pixel rejection", of: ["integrated.rejection"] },
  ],
};

/**
 * How many channels the Common crop block has room for. A slot nothing is connected to costs nothing: its crop
 * has no image, so it does not run (docs/tools.md, "Empty inputs").
 */
const CROP_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8];

// The background as a plane: what light pollution and moonlight lay over a frame, and nothing finer. A model
// that follows the sky more closely (a higher degree, or a spline) takes faint nebulosity for background
// wherever it fills the frame, and leaves a dark ring round a bright subject, unless its samples are kept off
// the subject by a sky mask; it is a setting of the step, for the frames that need it. The app's Background
// model and not Siril's background extraction: Siril drops every sample brighter than the median of the frame by
// more than its tolerance, which on a strong gradient is the sky of the bright side, and its plane then leaves
// a third of the gradient behind (server/worker/ops_background.py).
const GENTLE_GRADIENT = { model: "polynomial", degree: 1 };
const BACKGROUND_MODEL = "tool_app_backgroundmodel";

/** A linear master with its background gradient taken out, then sharpened and denoised. */
const LINEAR_CHANNEL: StepSpec[] = [
  {
    id: "gradient",
    tool: BACKGROUND_MODEL,
    label: "Background model",
    params: GENTLE_GRADIENT,
    inputs: { in_image: ["image"] },
  },
  {
    id: "deconvolved",
    tool: "tool_app_blurxterminator",
    label: "BlurXTerminator",
    params: { sharpen_stars: 0.5, sharpen_nonstellar: 0.5 },
    inputs: { in_image: ["gradient.out_image"] },
  },
  {
    id: "denoised",
    tool: "tool_app_noisexterminator",
    label: "NoiseXTerminator",
    params: { denoise: 0.9 },
    inputs: { in_image: ["deconvolved.out_image"] },
  },
];

const GRADIENT_SETTINGS = [
  { label: "Background model", of: ["gradient.model"] },
  { label: "Background model: degree", of: ["gradient.degree"] },
];
const XTERMINATOR_SETTINGS = [
  { label: "BlurXTerminator: sharpen stars", of: ["deconvolved.sharpen_stars"] },
  { label: "BlurXTerminator: sharpen nonstellar", of: ["deconvolved.sharpen_nonstellar"] },
  { label: "NoiseXTerminator: denoise", of: ["denoised.denoise"] },
];

/**
 * Linear red, green and blue masters (cropped already) combined into one colour image and made ready for its
 * one stretch: plate-solved, its gradient taken out, colour-calibrated on the spectra of its stars, then
 * sharpened and denoised on the colour image, which is where RC Astro advises its tools.
 */
const LINEAR_COLOUR: StepSpec[] = [
  { id: "combined", tool: siril("rgbcomp"), label: "Combined", inputs: { in_r: ["red"], in_g: ["green"], in_b: ["blue"] } },
  { id: "solved", tool: siril("platesolve"), label: "Solved", inputs: { in_image: ["combined.out_image"] } },
  {
    id: "gradient",
    tool: BACKGROUND_MODEL,
    label: "Background model",
    params: GENTLE_GRADIENT,
    inputs: { in_image: ["solved.out_image"] },
  },
  // (its sensor is the one the app's settings name, which a new block takes: settings.ts, newStepUnder)
  { id: "calibrated", tool: siril("spcc"), label: "Colour calibrated", inputs: { in_image: ["gradient.out_image"] } },
  {
    id: "deconvolved",
    tool: "tool_app_blurxterminator",
    label: "BlurXTerminator",
    params: { sharpen_stars: 0.5, sharpen_nonstellar: 0.5 },
    inputs: { in_image: ["calibrated.out_image"] },
  },
  {
    id: "denoised",
    tool: "tool_app_noisexterminator",
    label: "NoiseXTerminator",
    params: { denoise: 0.9 },
    inputs: { in_image: ["deconvolved.out_image"] },
  },
];

/**
 * The same made ready with Siril's own tools, for who has no RC Astro licence (a block to put in place of the
 * other: nothing is ever swapped by itself). Denoised first and deconvolved after: on a noisy master, Siril's
 * Richardson-Lucy sharpens the noise into a texture of worms that denoising afterwards does not take out, while
 * on the denoised image the same ten iterations narrow the stars as much and leave the sky clean (measured on a
 * master of three subs). The PSF is made from the image's own stars, symmetric: the stars come out round, with
 * no dark crescent on one side.
 */
const SIRIL_LINEAR: (from: Source) => StepSpec[] = (from) => [
  { id: "denoised", tool: siril("denoise"), label: "Denoised", inputs: { in_image: [from] } },
  {
    id: "deconvolved",
    tool: siril("rl"),
    label: "Deconvolved",
    params: { symmetric: true },
    inputs: { in_image: ["denoised.out_image"] },
  },
];
const SIRIL_LINEAR_SETTINGS = [
  { label: "Denoise: strength", of: ["denoised.modulation"] },
  { label: "Deconvolution: iterations", of: ["deconvolved.iterations"] },
];

/**
 * The background gradient found against a sky survey (Survey gradient), for a master whose nebulosity fills so
 * much of the frame that no sample of the sky can say what the gradient does under it. A knot of its surface
 * every 768 px (with fewer than about six across the frame it leaves what flats left behind; finer, it starts
 * to take the subject's own large scales) and 10 % of the subject's large scales given to the gradient: the
 * middle of what brought converted workflows nearest their old results against a correction whose survey is
 * scaled by photometry (0 to 20 %, by target: knowledge/tools/tool_app_surveygradient.md). Against the Northern
 * Sky Narrowband Survey's Hα: of the line itself, and on every Hα field converted it kept more of the subject than
 * the DSS2 red plates, with edges as even; its OIII and SII serve those channels the same way. The block's Filter
 * says which, its Survey being "By the filter" (surveyOfFilter in shared/src/tool/custom.ts). South of −16° NSNS has nothing and the step says so: DSS2 there, and for OIII or SII the
 * gradient-corrected Hα of the same frames on Reference, which then stands for the survey.
 */
const SURVEY_LINEAR: StepSpec = {
  id: "gradient",
  tool: "tool_app_surveygradient",
  label: "Survey gradient",
  params: { survey: "filter", scale: 768, flatten: 10 },
  inputs: { in_image: ["image"], in_reference: ["reference"] },
};
const SURVEY_INPUTS = [
  { id: "image", label: "Image" },
  { id: "reference", label: "Reference (in place of the survey)" },
];
const SURVEY_SETTINGS = [
  // (the master's filter, whose NSNS line or DSS2 plates the survey is while Survey is "By the filter")
  {
    label: "Filter",
    filter: {
      wavelength: ["gradient.filterWavelength"],
      bandwidth: ["gradient.filterBandwidth"],
      narrowband: ["gradient.filterNarrowband"],
    },
  },
  { label: "Survey", of: ["gradient.survey"] },
  { label: "Gradient scale (px)", of: ["gradient.scale"] },
  { label: "Flatten the subject's large scales by (%)", of: ["gradient.flatten"] },
];

const STRETCH_SETTINGS = [
  { label: "Shadows clipping (sigma)", of: ["stretched.shadowsClip"] },
  { label: "Target background", of: ["stretched.targetBackground"] },
  { label: "One stretch for all channels", of: ["stretched.linked"] },
];

const SPECS: Spec[] = [
  {
    id: "channel",
    name: "Channel: calibrate, register, stack",
    description:
      "One filter's lights (and flats, when the session has them) to one linear master. Inside: the lights and flats of the " +
      "filter picked out of the session folders; the matching darks from the dark library and the flats' dark-flats (else the " +
      "biases), stacked into masters; flats calibrated and stacked; lights calibrated (the matched darks subtracted whole, hot " +
      "and cold pixels corrected from the master dark), measured, with blurred, elongated and clouded subs dropped (the limits " +
      "are settings of the block), registered on their stars by Siril, given one sky (that of the sub whose sky is the most like all of theirs) " +
      "so that the edges of the subs leave no seams, and stacked by Siril, each weighted by what was measured of it, with the pixel rejection that suits the number " +
      "of subs (a setting of the block, with its limits). 'Reference frames' takes the Selected frames (the subs that passed) of the channel every channel should " +
      "register onto: the sub with the most stars among them is the reference, so all channels land on one pixel grid. Left " +
      "unconnected, the block registers onto its own best sub: the master channel connects nothing there, and the other " +
      "channels take its Selected frames.",
    ...CHANNEL_PORTS,
    steps: [
      ...CALIBRATION,
      ...REFERENCE,
      {
        id: "registered",
        tool: "tool_app_register",
        label: "Registered",
        // Siril's star detection at its defaults takes only round stars (short axis at least half the long one),
        // and stars a little drawn out by the mount are common: subs whose stars Select subframes measured at an
        // eccentricity of 0.7–0.9 had too few stars for Siril to match, and the step failed. Relaxed checks and a
        // roundness of 0.2 registered them all, and changed nothing for round stars.
        params: { starRelax: true, starRoundness: 0.2 },
        inputs: { in_frames: ["selected.out_files"], in_reference: ["reference_sub.out_image"] },
      },
      ...INTEGRATION,
    ],
  },
  {
    id: "common_crop",
    name: "Common crop",
    description:
      "The masters of up to eight channels, each cropped to the area that all of them cover, so that they still fit on one " +
      "another afterwards: the borders that registration left without data in any one of them are cut from every one. Each " +
      "'Image' comes out as the 'Cropped' of the same number, and the block shows the ones in use and one more. The masters have to be " +
      "registered to the same frame (the Channel blocks' 'Reference frames'). With 'Only what every sub covers' off, each " +
      "is cut to wherever any of its subs reaches instead: more of the frame, noisier at the edges. Then a crop of the block's own, the same for " +
      "every image: set its margins on the block, or draw it on the picture that opens beside the block when one of them is " +
      "used; none at first. It goes between the Channel blocks and the Linear channel blocks.",
    // (the block shows the images in use and one more, each with its "Cropped": shown.ts)
    inputs: CROP_SLOTS.map((slot) => ({ id: `image_${slot}`, label: `Image ${slot}`, ...(slot > 1 ? { progressive: true } : {}) })),
    outputs: CROP_SLOTS.map((slot) => ({ id: `cropped_${slot}`, label: `Cropped ${slot}`, from: `trim_${slot}.out_image` })),
    // every crop comes out the same size, so one status line says it: what the automatic crop cut
    display: { image: "trim_1.out_image", status: ["crop_1.out_image"] },
    steps: [
      ...CROP_SLOTS.map((slot) => ({
        id: `crop_${slot}`,
        tool: "tool_app_autocrop",
        label: `Cropped ${slot}`,
        inputs: { in_image: [`image_${slot}`], in_others: CROP_SLOTS.filter((other) => other !== slot).map((other) => `image_${other}`) },
      })),
      // the crop chosen by hand, after the automatic one: the same margins for all, so that the images still fit on
      // one another (each comes out of its Auto crop the same size), set by one control each on the block; a crop
      // drawn on the picture of the first is made to all of them (edit.ts, insideCompositeTogether)
      ...CROP_SLOTS.map((slot) => ({
        id: `trim_${slot}`,
        tool: siril("crop"),
        label: `Crop ${slot}`,
        inputs: { in_image: [`crop_${slot}.out_image`] },
      })),
    ],
    promoted: [
      { label: "Only what every sub covers", of: CROP_SLOTS.map((slot) => `crop_${slot}.everySub`) },
      { label: "Minimum coverage of a row or column", of: CROP_SLOTS.map((slot) => `crop_${slot}.coverage`) },
      { label: "Extra margin (px)", of: CROP_SLOTS.map((slot) => `crop_${slot}.margin`) },
      { label: "Crop: left margin", of: CROP_SLOTS.map((slot) => `trim_${slot}.leftMargin`) },
      { label: "Crop: top margin", of: CROP_SLOTS.map((slot) => `trim_${slot}.topMargin`) },
      { label: "Crop: right margin", of: CROP_SLOTS.map((slot) => `trim_${slot}.rightMargin`) },
      { label: "Crop: bottom margin", of: CROP_SLOTS.map((slot) => `trim_${slot}.bottomMargin`) },
      { label: "Crop: margins are", of: CROP_SLOTS.map((slot) => `trim_${slot}.mode`) },
    ],
  },
  {
    id: "starless_gradient",
    name: "Starless gradient removal",
    description:
      "A linear master (cropped already) with its gradient taken out, the background modelled where no star is in the way: " +
      "StarNet makes a starless copy; Background mask finds its sky (or the sky mask given, from another channel's block, " +
      "is used); Background model fits a spline to samples of that sky alone and flattens the copy; and Pixel math takes " +
      "what that removed from the copy out of the original, stars and all. For light pollution and what flats leave " +
      "(brighter or darker corners), additive gradients. It goes after the crop, before the Linear channel blocks.",
    inputs: [
      { id: "image", label: "Image" },
      { id: "given_mask", label: "Sky mask" },
    ],
    outputs: [
      { id: "corrected", label: "Corrected", from: "subtracted.out_image" },
      { id: "sky", label: "Sky mask", from: "region.out_file" },
    ],
    display: { image: "subtracted.out_image", status: ["starless.out_image", "mask.out_image", "flattened.out_image"] },
    steps: [
      { id: "starless", tool: siril("starnet"), label: "Starless copy", inputs: { in_image: ["image"] } },
      { id: "mask", tool: "tool_app_backgroundmask", label: "Sky mask", inputs: { in_image: ["starless.out_image"] } },
      // (a channel whose own sky mask finds too little of the subject, a faint SII, is given that of a stronger one)
      {
        id: "region",
        tool: "tool_app_coalescefile",
        label: "Sky mask given, or else its own",
        inputs: { in_1: ["given_mask"], in_2: ["mask.out_image"] },
      },
      {
        id: "flattened",
        tool: BACKGROUND_MODEL,
        label: "Starless copy, flattened",
        // (a spline, as the samples are kept off the subject by the sky mask: it takes out what the flats left,
        // brighter or darker corners, as well as light pollution, which a plane cannot. A tolerance of 6: the mask
        // has kept the subject out, and at 3 the samples of a corner the flats left bright, which the spline is to
        // follow, were left out as standing off the rest, leaving Cocoon's SII 9e-5 bright there)
        params: { model: "spline", tolerance: 6 },
        inputs: { in_image: ["starless.out_image"], in_sky: ["region.out_file"] },
      },
      {
        id: "subtracted",
        tool: siril("pm"),
        label: "Gradient taken out of the original",
        // (I2 is the starless copy, I3 the same flattened: their difference is the gradient)
        params: { expression: "I1 - I2 + I3" },
        inputs: { in_image: ["image"], in_i2: ["starless.out_image"], in_i3: ["flattened.out_image"] },
      },
    ],
    promoted: [
      { label: "Subject threshold (σ)", of: ["mask.threshold"] },
      { label: "Margin round the subject (px)", of: ["mask.margin"] },
      { label: "Background model", of: ["flattened.model"] },
      { label: "Background model: smoothing", of: ["flattened.smoothing"] },
      { label: "Background model: degree", of: ["flattened.degree"] },
      { label: "Samples per row", of: ["flattened.samples"] },
      { label: "Sample tolerance (σ)", of: ["flattened.tolerance"] },
    ],
  },
  {
    id: "linear_channel",
    name: "Linear channel (RC Astro)",
    description:
      "A linear mono master (cropped already) made ready for its stretch: its background gradient taken out (Background " +
      "model, a plane), sharpened with BlurXTerminator and denoised with NoiseXTerminator (RC Astro's tools, " +
      "which need their command line tool installed and licensed). Without them, Linear channel (Siril) does the same with " +
      "Siril's own tools.",
    inputs: [{ id: "image", label: "Image" }],
    outputs: [{ id: "linear", label: "Linear", from: "denoised.out_image" }],
    display: { image: "denoised.out_image", status: ["gradient.out_image"] },
    steps: LINEAR_CHANNEL,
    promoted: [...GRADIENT_SETTINGS, ...XTERMINATOR_SETTINGS],
  },
  {
    id: "linear_channel_siril",
    name: "Linear channel (Siril)",
    description:
      "A linear mono master (cropped already) made ready for its stretch without RC Astro's tools: its background " +
      "gradient taken out (Background model, a plane), denoised by Siril's NL-Bayes denoising and then sharpened by its " +
      "Richardson-Lucy deconvolution, with a PSF made from the image's own stars. In place of Linear channel (RC Astro) " +
      "where RC Astro's tools are not to be had; it sharpens much less than BlurXTerminator.",
    inputs: [{ id: "image", label: "Image" }],
    outputs: [{ id: "linear", label: "Linear", from: "deconvolved.out_image" }],
    display: { image: "deconvolved.out_image", status: ["gradient.out_image"] },
    steps: [...LINEAR_CHANNEL.slice(0, 1), ...SIRIL_LINEAR("gradient.out_image")],
    promoted: [...GRADIENT_SETTINGS, ...SIRIL_LINEAR_SETTINGS],
  },
  {
    id: "linear_channel_survey",
    name: "Linear channel, survey gradient (RC Astro)",
    description:
      "A linear mono master (cropped already) made ready for its stretch where its nebulosity fills the frame: its gradient " +
      "found against a sky survey of the same field (Survey gradient, fetched once from CDS; the image is plate-solved first if " +
      "it has no solution), then sharpened with BlurXTerminator and denoised with NoiseXTerminator. Choose the master's " +
      "'Filter', and 'Survey' (By the filter) follows it: a narrowband filter's own line of the Northern Sky Narrowband " +
      "Survey (NSNS Hα, OIII or SII, north of −16°), a broadband one the DSS2 plates of its colour; NSNS Hα while no filter " +
      "is chosen. Give each channel's block the same Flatten, and a faint SII a Gradient scale of 1024. South of −16°, set " +
      "'Survey' to DSS2 red, and give an OIII or SII master the Linear of the Hα block on 'Reference', which then stands " +
      "for the survey (and its Flatten about 30). Where the field is not in the survey, " +
      "cannot be solved or there is no connection, the step fails and says so: Linear channel (RC Astro), whose Background " +
      "model works from samples of the sky, is the other way.",
    inputs: SURVEY_INPUTS,
    outputs: [{ id: "linear", label: "Linear", from: "denoised.out_image" }],
    display: { image: "denoised.out_image", status: ["gradient.out_image"] },
    steps: [SURVEY_LINEAR, ...LINEAR_CHANNEL.slice(1)],
    promoted: [...SURVEY_SETTINGS, ...XTERMINATOR_SETTINGS],
  },
  {
    id: "linear_channel_survey_siril",
    name: "Linear channel, survey gradient (Siril)",
    description:
      "Linear channel, survey gradient (RC Astro) without RC Astro's tools: the gradient found against a sky survey (or the " +
      "image on 'Reference'), then denoised by Siril's NL-Bayes denoising and sharpened by its Richardson-Lucy deconvolution, " +
      "with a PSF made from the image's own stars.",
    inputs: SURVEY_INPUTS,
    outputs: [{ id: "linear", label: "Linear", from: "deconvolved.out_image" }],
    display: { image: "deconvolved.out_image", status: ["gradient.out_image"] },
    steps: [SURVEY_LINEAR, ...SIRIL_LINEAR("gradient.out_image")],
    promoted: [...SURVEY_SETTINGS, ...SIRIL_LINEAR_SETTINGS],
  },
  {
    id: "linear_colour",
    name: "Linear colour (RC Astro)",
    description:
      "Linear red, green and blue masters (cropped already) combined into one colour image and made ready for its stretch: " +
      "plate-solved, its gradient taken out, its colour calibrated on the spectra of its stars (Siril's spectrophotometric " +
      "colour calibration, which needs the plate solution, the Gaia catalogue installed or a connection to it, and the " +
      "sensor and the three filters named as Siril's database has them: the sensor in the app's settings, each filter by a " +
      "filter choice of the block), sharpened with BlurXTerminator and denoised with NoiseXTerminator. Without RC Astro's " +
      "tools, Linear colour (Siril) does the same with Siril's own.",
    inputs: [
      { id: "red", label: "Red" },
      { id: "green", label: "Green" },
      { id: "blue", label: "Blue" },
    ],
    outputs: [{ id: "linear", label: "Linear", from: "denoised.out_image" }],
    // (Plate solve says nothing on its line of status: the calibration says what it found)
    display: { image: "denoised.out_image", status: ["calibrated.out_image"] },
    steps: LINEAR_COLOUR,
    promoted: [
      { label: "Red filter", filter: { spccName: ["calibrated.redFilter"] } },
      { label: "Green filter", filter: { spccName: ["calibrated.greenFilter"] } },
      { label: "Blue filter", filter: { spccName: ["calibrated.blueFilter"] } },
      { label: "White reference", of: ["calibrated.whiteReference"] },
      ...GRADIENT_SETTINGS,
      ...XTERMINATOR_SETTINGS,
    ],
  },
  {
    id: "linear_colour_siril",
    name: "Linear colour (Siril)",
    description:
      "Linear red, green and blue masters (cropped already) combined into one colour image and made ready for its stretch " +
      "without RC Astro's tools: plate-solved, its gradient taken out, its colour calibrated on the spectra of its stars " +
      "(as in Linear colour (RC Astro)), then denoised by Siril's NL-Bayes denoising and sharpened by its Richardson-Lucy " +
      "deconvolution, with a PSF made from the image's own stars. In place of Linear colour (RC Astro) where RC Astro's " +
      "tools are not to be had; it sharpens much less than BlurXTerminator.",
    inputs: [
      { id: "red", label: "Red" },
      { id: "green", label: "Green" },
      { id: "blue", label: "Blue" },
    ],
    outputs: [{ id: "linear", label: "Linear", from: "deconvolved.out_image" }],
    display: { image: "deconvolved.out_image", status: ["calibrated.out_image"] },
    steps: [...LINEAR_COLOUR.slice(0, 4), ...SIRIL_LINEAR("calibrated.out_image")],
    promoted: [
      { label: "Red filter", filter: { spccName: ["calibrated.redFilter"] } },
      { label: "Green filter", filter: { spccName: ["calibrated.greenFilter"] } },
      { label: "Blue filter", filter: { spccName: ["calibrated.blueFilter"] } },
      { label: "White reference", of: ["calibrated.whiteReference"] },
      ...GRADIENT_SETTINGS,
      ...SIRIL_LINEAR_SETTINGS,
    ],
  },
  {
    id: "noise_stars",
    name: "Remove noise stars",
    description:
      "Takes out of one or two linear narrowband masters (matched to the reference already) the specks that look like " +
      "stars and are not: bright points of one channel that the reference (Hα) and the other channel have nothing at. " +
      "A faint channel's noise and hot pixels the calibration left come out of a hard stretch as a field of small stars " +
      "of the channel's colour. Each image's fine detail is what stands above a 5 × 5 median of it; a point of a " +
      "channel's detail above the lone star threshold, with none of the reference's or the other channel's bright detail " +
      "within about a pixel, is a lone star, and it and the pixels round it take the median's value. Real stars, which " +
      "every channel has, stay. It goes after the Linear blocks (their sharpening and denoising, BlurXTerminator, " +
      "NoiseXTerminator or deconvolution, are what turn a faint channel's noise into bright false stars) and after the " +
      "matching, before the channel combination; the reference itself is not changed.",
    inputs: [
      { id: "reference", label: "Reference (Hα)" },
      { id: "channel_1", label: "Channel 1" },
      { id: "channel_2", label: "Channel 2", progressive: true },
    ],
    outputs: [
      { id: "cleaned_1", label: "Channel 1 cleaned", from: "clean_1.out_image" },
      { id: "cleaned_2", label: "Channel 2 cleaned", from: "clean_2.out_image" },
    ],
    display: { image: "clean_1.out_image" },
    steps: [
      ...(
        [
          ["r", "reference", "Reference"],
          ["1", "channel_1", "Channel 1"],
          ["2", "channel_2", "Channel 2"],
        ] as const
      ).flatMap(([key, input, name]): StepSpec[] => [
        {
          id: `median_${key}`,
          tool: siril("fmedian"),
          label: `${name} median 5×5`,
          params: { kernelSize: "5" },
          inputs: { in_image: [input] },
        },
        {
          id: `fine_${key}`,
          tool: siril("pm"),
          label: `${name} fine detail`,
          // (what stands above the median, about a level of 0.5 so that what is below it is kept too)
          params: { expression: "min(max(I1-I2+0.5,0),1)" },
          inputs: { in_image: [input], in_i2: [`median_${key}.out_image`] },
        },
        {
          id: `bright_${key}`,
          tool: siril("pm"),
          label: `${name} bright detail`,
          params: { expression: "iif(I1-med(I1)>=u*1.4826*mad(I1),1,0)", parameters: "u=3" },
          inputs: { in_image: [`fine_${key}.out_image`] },
        },
        {
          id: `near_${key}`,
          tool: siril("gauss"),
          label: `${name} bright detail, spread`,
          params: { sigma: 0.5 },
          inputs: { in_image: [`bright_${key}.out_image`] },
        },
      ]),
      // (without a second channel, nothing bright of it: a blank image of the reference's size stands in)
      { id: "blank", tool: siril("pm"), label: "Nothing bright", params: { expression: "0*I1" }, inputs: { in_image: ["reference"] } },
      {
        id: "other_2",
        tool: "tool_app_coalescefile",
        label: "Channel 2's bright detail, or nothing",
        inputs: { in_1: ["near_2.out_image"], in_2: ["blank.out_image"] },
      },
      ...(
        [
          ["1", "channel_1", "Channel 1", "other_2.out_file"],
          ["2", "channel_2", "Channel 2", "near_1.out_image"],
        ] as const
      ).flatMap(([key, input, name, other]): StepSpec[] => [
        {
          id: `lone_${key}`,
          tool: siril("pm"),
          label: `${name} lone stars`,
          // (bright detail of this channel where neither the reference nor the other channel has any near)
          params: { expression: "iif(I1-med(I1)>t*1.4826*mad(I1)&&I2<d&&I3<d,1,0)", parameters: "t=3, d=0.002" },
          inputs: { in_image: [`fine_${key}.out_image`], in_i2: ["near_r.out_image"], in_i3: [other] },
        },
        // (widened twice by a pixel, so that the speck's edges go with it)
        {
          id: `spread_${key}_1`,
          tool: siril("gauss"),
          label: `${name} lone stars, spread`,
          params: { sigma: 0.5 },
          inputs: { in_image: [`lone_${key}.out_image`] },
        },
        {
          id: `widened_${key}_1`,
          tool: siril("pm"),
          label: `${name} lone stars, widened`,
          params: { expression: "iif(I1>d,1,0)", parameters: "d=0.002" },
          inputs: { in_image: [`spread_${key}_1.out_image`] },
        },
        {
          id: `spread_${key}_2`,
          tool: siril("gauss"),
          label: `${name} lone stars, spread again`,
          params: { sigma: 0.5 },
          inputs: { in_image: [`widened_${key}_1.out_image`] },
        },
        {
          id: `widened_${key}_2`,
          tool: siril("pm"),
          label: `${name} lone stars, widened again`,
          params: { expression: "iif(I1>d,1,0)", parameters: "d=0.002" },
          inputs: { in_image: [`spread_${key}_2.out_image`] },
        },
        {
          id: `clean_${key}`,
          tool: siril("pm"),
          label: `${name} without lone stars`,
          // (the median where the lone stars are, the image elsewhere: through the step's mask, which the worker blends
          // the result with the image arriving by. On the mask, and not as an image of the expression, what the lone
          // stars were found by, the reference and the other channel, is beside the image: the result carries this
          // channel's filter alone, workflow/carried.ts)
          params: { expression: "I2" },
          inputs: { in_image: [input], in_i2: [`median_${key}.out_image`], in_mask: [`widened_${key}_2.out_image`] },
        },
      ]),
    ],
    promoted: [
      {
        label: "Bright detail (σ above the detail's median)",
        of: ["bright_r.parameters", "bright_1.parameters", "bright_2.parameters"],
        parameter: "u",
      },
      { label: "Lone star threshold (σ)", of: ["lone_1.parameters", "lone_2.parameters"], parameter: "t" },
    ],
  },
  {
    id: "auto_stretch",
    name: "Auto stretch",
    description:
      "Siril's autostretch: a midtones transfer worked out from the image itself, its black point a few sigma under the " +
      "histogram's peak and the peak brought to a target background.",
    inputs: [{ id: "image", label: "Image" }],
    outputs: [{ id: "stretched_image", label: "Stretched", from: "stretched.out_image" }],
    display: { image: "stretched.out_image" },
    steps: [{ id: "stretched", tool: "tool_siril_autostretch", label: "Stretched", inputs: { in_image: ["image"] } }],
    promoted: STRETCH_SETTINGS,
  },
];

/**
 * The composite step a description stands for, as plain data yet to be checked. Its layout here is only where
 * the real one starts from (which is what "Clean up" makes of it, see below): the input ports in the first
 * column, every step one column past the last step it reads, the output ports in a column of their own at the
 * end, and under them the steps for what the block shows; within a column, in the order written, which is the
 * order the ports keep.
 */
function build(spec: Spec): { step: unknown; errors: string[]; missingTools: string[] } {
  const errors: string[] = [];
  const missingTools: string[] = [];
  const nodes: Record<string, unknown> = {};
  const edges: Record<string, unknown> = {};
  /** Node id → column, counted from 0. */
  const columnOf = new Map<string, number>();
  const inputIds = new Set(spec.inputs.map((input) => input.id));

  const connect = (source: Source, to: { node: string; port: string }): number => {
    const [id = "", port] = source.split(".");
    const from = port === undefined ? { node: `node_${id}`, port: INPUT.outputs[0].id } : { node: `node_${id}`, port };
    if (port === undefined && !inputIds.has(id)) errors.push(`${to.node} reads "${source}", which is not an input of ${spec.name}`);
    edges[`edge_${Object.keys(edges).length + 1}`] = { from, to };
    return columnOf.get(from.node) ?? 0;
  };

  for (const input of spec.inputs) {
    nodes[`node_${input.id}`] = { tool: INPUT.id, params: { label: input.label, progressive: input.progressive === true } };
    columnOf.set(`node_${input.id}`, 0);
  }
  for (const step of spec.steps) {
    const node = `node_${step.id}`;
    const tool = findTool(step.tool);
    if (!tool || tool.kind === "composite") {
      errors.push(`${step.label} needs the tool ${step.tool}, which the app does not have`);
      const name = step.tool.startsWith("tool_siril_") ? step.tool.slice("tool_siril_".length) : step.tool;
      if (!missingTools.includes(name)) missingTools.push(name);
      continue;
    }
    // A setting the tool does not have would be dropped without a word (validators ignore extra keys).
    for (const field of Object.keys(step.params ?? {})) {
      if (!Object.hasOwn(tool.fields, field)) errors.push(`${step.label} sets "${field}", which is not a setting of ${tool.name}`);
    }
    nodes[node] = { tool: tool.id, label: step.label, params: { ...defaultParams(tool), ...step.params } };
    let column = 0;
    for (const [port, sources] of Object.entries(step.inputs ?? {})) {
      for (const source of sources) column = Math.max(column, connect(source, { node, port }));
    }
    columnOf.set(node, column + 1);
  }
  const last = Math.max(0, ...columnOf.values()) + 1;
  for (const output of spec.outputs) {
    const node = `node_${output.id}`;
    nodes[node] = { tool: OUTPUT.id, params: { label: output.label } };
    connect(output.from, { node, port: OUTPUT.inputs[0].id });
    columnOf.set(node, last);
  }
  // what the block shows of its run
  if (spec.display.image !== undefined) {
    const node = "node_display_image";
    nodes[node] = { tool: DISPLAY_IMAGE.id, params: { live: false } };
    connect(spec.display.image, { node, port: DISPLAY_IMAGE.inputs[0].id });
    columnOf.set(node, last);
  }
  if (spec.display.status !== undefined && spec.display.status.length > 0) {
    const node = "node_display_status";
    nodes[node] = { tool: DISPLAY_STATUS.id, params: {} };
    for (const source of spec.display.status) connect(source, { node, port: DISPLAY_STATUS.inputs[0].id });
    columnOf.set(node, last);
  }

  const cells: Record<string, Record<string, string>> = {};
  for (const [node, column] of columnOf) {
    const inColumn = (cells[`col_${column + 1}`] ??= {});
    inColumn[`row_${Object.keys(inColumn).length + 1}`] = node;
  }
  const rowCount = Math.max(0, ...Object.values(cells).map((inColumn) => Object.keys(inColumn).length));
  const layout = {
    columns: Array.from({ length: last + 1 }, (_, index) => `col_${index + 1}`),
    rows: Array.from({ length: rowCount }, (_, index) => `row_${index + 1}`),
    cells,
  };
  const targetOf = (target: string): { node: string; field: string } => {
    const [step = "", field = ""] = target.split(".");
    return { node: `node_${step}`, field };
  };
  const promoted = spec.promoted.map((shown) => ({
    label: shown.label,
    targets:
      "of" in shown
        ? shown.of.map((target) => ({ ...targetOf(target), ...(shown.parameter === undefined ? {} : { parameter: shown.parameter }) }))
        : FILTER_PARTS.flatMap((part) => (shown.filter[part] ?? []).map((target) => ({ ...targetOf(target), of: part }))),
  }));
  return { step: { tool: COMPOSITE.id, label: spec.name, params: { graph: { nodes, edges }, layout, promoted } }, errors, missingTools };
}

export interface StandardWorkflow {
  /** Stable, for lists and tests: `standard_channel`. */
  readonly id: string;
  readonly name: string;
  /** What it does, in a few sentences. */
  readonly description: string;
  /** The composite step to put into a workflow. It is read-only and may be shared: edits copy what they change. */
  readonly step: DeepReadonly<StepNode>;
}

export interface UnavailableStandardWorkflow {
  readonly id: string;
  readonly name: string;
  /** Why it cannot be made: a tool it is written for that the app does not have, or a setting that is not one of its tool. */
  readonly errors: readonly string[];
  /** The tools among those it lacks, by name (a Siril one without its `tool_siril_` prefix: `subsky`), each once; empty when what it lacks is something else, such as a setting. */
  readonly missingTools: readonly string[];
}

/** Every standard workflow, built against the tools there are, once (`withTools`). */
const all = withTools((): { available: readonly StandardWorkflow[]; unavailable: readonly UnavailableStandardWorkflow[] } => {
  const available: StandardWorkflow[] = [];
  const unavailable: UnavailableStandardWorkflow[] = [];
  for (const spec of SPECS) {
    const id = `standard_${spec.id}`;
    const { step, errors, missingTools } = build(spec);
    if (errors.length === 0) errors.push(...isStepNode.getErrors(step, spec.name));
    if (errors.length === 0 && isStepNode(step)) {
      // laid out as "Clean up" in the editor would lay it out
      // (each step as tall as a new one of its kind, and laid out with that)
      const spanned =
        step.tool === COMPOSITE.id
          ? {
              ...step.params.layout,
              ...keptSpans(
                Object.entries(step.params.graph.nodes).map(([node, inside]) => [
                  node as NodeId,
                  expectedSpan(inside, { graph: step.params.graph, id: node }),
                ]),
              ),
            }
          : undefined;
      const tidy =
        step.tool === COMPOSITE.id && spanned
          ? { ...step, params: { ...step.params, layout: tidied({ graph: step.params.graph, layout: spanned }) } }
          : step;
      available.push({ id, name: spec.name, description: spec.description, step: tidy });
    } else unavailable.push({ id, name: spec.name, errors, missingTools });
  }
  return { available, unavailable };
});

/** The standard workflows that can be made with the tools there are, in the order they are used on the way from frames to a picture. The same list, and the same steps, every time. */
export function standardWorkflows(): readonly StandardWorkflow[] {
  return all().available;
}

/** The ones it cannot. */
export function unavailableStandardWorkflows(): readonly UnavailableStandardWorkflow[] {
  return all().unavailable;
}
