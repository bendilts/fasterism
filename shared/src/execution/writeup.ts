// The write-up: a terse account, without parameter numbers, of how an image was captured and what was done to
// it, for a forum post. It is made from the workflow itself (the steps upstream of the image, in order) and
// from the FITS keywords of the frames those steps gave, so it is always true to the run that made the picture.
//
// What it gives: the text as Markdown, the same as
// plain HTML (for pasting into an editor that keeps headings and lists), and the facts both were made from.
//
// The heading is the title, with the frames' OBJECT after it when that is a catalogue number the title does not
// say ("Wizard Nebula (NGC 7380)"). Capture comes next: the nights (each by the date of its evening, from the
// site's longitude), per filter the frames that were actually used (subframe selection and registration drop
// some: "36 × 120 s of Hα (1 h 12 min) — 36 of 40 subs kept"), the total, the calibration frames (flat darks
// with the flats). Then the equipment, from the headers (with the image scale) and from the step's settings for
// what no header carries. Then the processing, one line for each branch of the graph: what every channel took,
// said once ("Each channel: calibration with a master dark and flat, …, integration with Winsorized sigma
// clipping"), what each channel took after that on its own ("Hα: plate solving, background extraction (RBF
// model), …, star removal (StarNet)"), what channels combined took ("RGB: RGB combination, photometric colour
// calibration, …"), and last the image of all of them ("Combined: Hα added to the red channel (pixel math),
// LRGB combination, …"). A combined image split into a starless one and its stars, both worked on, has a line
// for each ("Starless: …", "Stars: …") and one for what follows putting them back together ("Starless + stars:
// stars added back (screen blend), …"). A part is one line, whatever channels join it on the way (a luminance
// combined with the starless colour image). Stars that the stretches of the starless image carry along on
// their Stars ports stay the stars' part: their line says "stretched with the starless image" once. Stars
// taken from a star removal without its starless image are a part too, with the steps only they are made by
// (a sharpened copy of one channel, stretches of their own), wherever that is ("Stars (from Hα): …"); put back
// onto an image that was never "Starless", what follows is "Combined + stars". Stars given to a stretch that
// nothing takes on are not carried at all, and their star removal is a removal.
//
// A step is known by its tool (`step.tool.id`), a Siril command's and the app's own alike, and said in a few
// words that are true of what it does with the settings it has and the files that reach it: which masters a
// calibration was given, what a subframe selection drops frames by, how a stack rejects (left to choose, by how
// many frames it gets) and what it weighs by (the weights of the subframe selection before it, if that wrote
// them), which model a background extraction fits, what a stretch stretches. Steps of the generalised
// hyperbolic stretch tool one after the other are one stretch in passes, and said once (`stretchesPhrase`); a
// gradient correction against a sky survey does not say which survey, which differs by the filter: so channels
// that took the same steps are one line. Channels taken apart only for a Pixel math step's expressions are part
// of that step. A step with a mask says what the
// mask is ("curves (red, blue) under a lightness mask"). A step of a Siril command whose settings give Siril
// nothing to run (a rotation by no angle, a stretch of factor 0: sirilscript.ts) changes nothing and is not
// said, and neither is a Curves step whose curve is the straight line, nor a step that only shows the picture
// another way up (a mirroring, a rotation by quarter turns). A tool that has no words of its own here is said by
// its name.
//
// A composite made of Pixel math alone (a user's own, "Remove noise stars"), or of Pixel math and the steps that
// only make what its expressions read (`EXPRESSION_HELPERS`), is said once for each image that leaves it, by its name, in the line of the channel that image was made from; a Pixel math step of its own
// that the workflow gave a name is said by that name.
//
// Left out of the processing, because they are bookkeeping and not processing: where the frames come from and
// how they are chosen, masks, stretch parameters and a measured PSF, the JPEG and the TIFF, and everything that
// only makes a reference frame, a mask, a PSF or parameters for another step (the starless copy a gradient
// removal by Pixel math is modelled on, and the background extraction of that copy, are said in its one phrase;
// the masks inside a composite of Pixel math), and a channel matched to itself. The stacking of the calibration
// masters is counted as calibration frames, not listed as steps.
import { BLEND_SLOTS } from "../tool/blend.ts";
import { canonicalJson } from "../delta.ts";
import {
  AUTO_CROP,
  BACKGROUND_MASK,
  BACKGROUND_MODEL,
  SURVEY_GRADIENT,
  BLEND,
  BLURX,
  CALIBRATE,
  COALESCE_FILE,
  COALESCE_FILESET,
  CURVES,
  FILES,
  JPEG,
  LIGHTNESS_MASK,
  LINEAR_FIT,
  MATCH_CALIBRATION,
  NEUTRALIZE,
  MEASURE_PSF,
  NOISEX,
  PICK,
  REDUCE_STARS,
  reducesWithStarX,
  REGISTER,
  SELECT,
  SELECT_SUBFRAMES,
  SKY_MATCHING,
  STACK,
  STARX,
  TIFF,
  WRITE_UP,
} from "../tool/custom.ts";
import { appliedTo, blackPointIsAutomatic, ghsSettingsOf, isLuminance, stretchIsAutomatic, type GhsSettings } from "../tool/ghs.ts";
import { curvesSettingsOf, isIdentityCurve } from "../tool/curves.ts";
import { PM_IMAGES } from "../tool/sirilpm.ts";
import { MASK_PORT, maskInverted } from "../tool/mask.ts";
import {
  ASINH,
  AUTOGHS,
  AUTOSTRETCH,
  BINXY,
  CCM,
  CLAHE,
  CROP,
  DENOISE,
  EPF,
  EXTRACT_GREEN,
  EXTRACT_HA,
  EXTRACT_HAOIII,
  FIND_COSME,
  FIXBANDING,
  FMEDIAN,
  GAUSS,
  GHT,
  LINEAR_MATCH,
  LRGB,
  MERGE_CFA,
  MIRROR,
  MTF,
  NEG,
  PCC,
  PLATESOLVE,
  PM,
  RESAMPLE,
  RGBCOMP,
  RL,
  RMGREEN,
  ROTATE,
  SATU,
  SPCC,
  SPLIT,
  SPLIT_CFA,
  STARNET,
  SUBSKY,
  SYNTHSTAR,
  UNCLIPSTARS,
  UNPURPLE,
  UNSHARP,
  WAVELET,
} from "../tool/siril.ts";
import { sirilScript } from "../tool/sirilscript.ts";
import { isArray, isBoolean, isNumber, isObject, isOption, isRecord, isSome, isString, type ValidatedType } from "../validator.ts";
import type { FlatSource, FlatStep } from "./plan.ts";
import type { StepResults } from "./results.ts";

const isKeywordValue = isSome(isString, isNumber, isBoolean);

/** The header keywords of one frame. */
export type Keywords = Readonly<Record<string, string | number | boolean | undefined>>;

const isChannelFacts = isObject({
  filter: isString,
  /** The frames used: those that were stacked. */
  frames: isNumber,
  /** The frames captured, when that is more than were used. */
  rawFrames: isOption(isNumber),
  /** How many frames of each exposure ("120 s"). */
  exposures: isRecord(isNumber),
  seconds: isNumber,
  gain: isOption(isKeywordValue),
  offset: isOption(isKeywordValue),
  temp: isOption(isKeywordValue),
  binning: isOption(isKeywordValue),
  nights: isArray(isString),
});
export type ChannelFacts = ValidatedType<typeof isChannelFacts>;

const isWriteupFacts = isObject({
  object: isOption(isString),
  camera: isOption(isString),
  focalLength: isOption(isKeywordValue),
  pixelSize: isOption(isKeywordValue),
  channels: isArray(isChannelFacts),
  totalSeconds: isNumber,
  nights: isArray(isString),
  calibration: isObject({ darks: isNumber, flats: isNumber, biases: isNumber, flatDarks: isNumber }),
  /**
   * The processing, one line each: what every channel took (which ones in `channel`), what one branch took after
   * that (a channel, or channels already combined: "RGB"), and last the combined image (`channel` empty, and so
   * are its parts after a star separation). `label` is what the line starts with ("Each channel", "Hα", "RGB",
   * "Combined", "Starless", "Stars", "Starless + stars"); absent in a write-up made before it.
   */
  steps: isArray(isObject({ channel: isArray(isString), phrases: isArray(isString), label: isOption(isString) })),
});
export type WriteupFacts = ValidatedType<typeof isWriteupFacts>;

/** What a Write-up step gives, and what is in the file on its output. */
export const isWriteup = isObject({ markdown: isString, html: isString, facts: isWriteupFacts });
export type Writeup = ValidatedType<typeof isWriteup>;

/** The name of the file a Write-up step gives. */
export const WRITEUP_FILE_NAME = "writeup.json";

export interface WriteupInput {
  /** The steps of the workflow, composites taken apart (`flatten`): at least everything upstream of `targets`. */
  readonly steps: ReadonlyMap<string, FlatStep>;
  /** What is described: the outputs connected to the Write-up step (the finished image, or the JPEG of it). */
  readonly targets: readonly FlatSource[];
  /** The keywords of every file a step gave on one of its outputs; none if it gave nothing there. */
  readonly gave: (source: FlatSource) => Promise<readonly Keywords[]>;
  /**
   * What the run of a step measured (results.ts), by the step's id, where the caller has it. A stack's says how
   * many of the frames that arrived it stacked: its own filters (by FWHM, by roundness) leave frames out, which
   * nothing else tells of. Without it, every frame that reached a stack counts as stacked.
   */
  readonly reported?: ((step: string) => StepResults | undefined | Promise<StepResults | undefined>) | undefined;
  /** The free text for what no header carries; an empty one is left out. */
  readonly settings: { readonly title: string; readonly telescope: string; readonly mount: string; readonly notes: string };
  /** "Siril + Fasterism 0.0.1" */
  readonly software?: string | undefined;
  /** The workflow's title: the heading when the settings give none (before the frames' OBJECT). */
  readonly workflowTitle?: string | undefined;
}

const FILTER_NAMES: Readonly<Record<string, string>> = {
  H: "Hα",
  HA: "Hα",
  HALPHA: "Hα",
  O: "OIII",
  O3: "OIII",
  OIII: "OIII",
  S: "SII",
  S2: "SII",
  SII: "SII",
  L: "L",
  LUM: "L",
  R: "R",
  G: "G",
  B: "B",
};

/** A filter as a post names it: "H" and "Ha" are Hα; a name that is not known stays as it is. */
export function filterName(filter: unknown): string {
  const text = typeof filter === "string" || typeof filter === "number" ? String(filter).trim() : "";
  const key = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (Object.hasOwn(FILTER_NAMES, key) ? FILTER_NAMES[key] : undefined) ?? (text || "unfiltered");
}

/** A length of time for prose: "1 h 12 min", "45 min", "30 s". */
export function duration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours && minutes) return `${hours} h ${String(minutes).padStart(2, "0")} min`;
  if (hours) return `${hours} h`;
  if (minutes) return `${minutes} min`;
  return `${Math.round(seconds)} s`;
}

const exposureOf = (frame: Keywords): number => Number(frame["EXPTIME"] ?? frame["EXPOSURE"] ?? 0);
const exposureText = (seconds: number): string =>
  `${Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1).replace(/\.0$/, "")} s`;

/** A header number for prose: at most one decimal (-10.3000001907349 → -10.3). */
function rounded(value: string | number | boolean): string {
  const number = Number(value);
  const numeric = typeof value === "number" || (typeof value === "string" && value.trim() !== "" && !Number.isNaN(number));
  return numeric ? String(Math.round(number * 10) / 10) : String(value);
}

/**
 * Inputs that bring help, not identity: a reference (to register onto, to normalize or match against), the
 * other channels of a common crop, a mask, stretch parameters, the PSF of a deconvolution, the guide of a filter.
 */
const AUX_PORTS = new Set(["in_reference", "in_others", MASK_PORT, "in_psf", "in_guide"]);

/** Calibrate's inputs that bring a calibration master, and what each master is of. */
const MASTERS = [
  { port: "in_bias", of: "bias" },
  { port: "in_dark", of: "dark" },
  { port: "in_flat", of: "flat" },
] as const;
type MasterPort = (typeof MASTERS)[number]["port"];

/** Whether an input of a step only helps: what arrives there is not what the step's image is made from. */
const helps = (step: FlatStep, port: string): boolean =>
  AUX_PORTS.has(port) || (step.tool.id === CALIBRATE.id && MASTERS.some((master) => master.port === port));

/** Where the frames of a set arrive, on every step that takes a set of frames (Calibrate, Register, Stack). */
const FRAMES_PORT = "in_frames";

/** Filters in the order a post lists them. */
const FILTER_ORDER = ["L", "R", "G", "B", "Hα", "OIII", "SII"];
const filterRank = (filter: string): number => {
  const index = FILTER_ORDER.indexOf(filter);
  return index < 0 ? FILTER_ORDER.length : index;
};
const byFilter = (a: string, b: string): number => filterRank(a) - filterRank(b) || a.localeCompare(b);

/**
 * What a composite of Pixel math may hold besides Pixel math and still be said by its name: the steps that only
 * make what its expressions read (a blurred copy, the channels apart, a mask).
 */
const EXPRESSION_HELPERS = new Set<string>([SPLIT.id, GAUSS.id, FMEDIAN.id, NEG.id, LIGHTNESS_MASK.id, BACKGROUND_MASK.id]);

/** Steps that are not processing: where frames come from, how they are chosen, and what only helps another step. */
const BOOKKEEPING = new Set<string>([
  FILES.id,
  SELECT.id,
  MATCH_CALIBRATION.id,
  PICK.id,
  MEASURE_PSF.id,
  LIGHTNESS_MASK.id,
  BACKGROUND_MASK.id,
  JPEG.id,
  TIFF.id,
  COALESCE_FILE.id,
  COALESCE_FILESET.id,
  WRITE_UP.id,
]);

/**
 * The tools that take the stars out of an image: the output its starless image leaves on (the stars leave on
 * `STARS_PORT` of each), and what finds the stars.
 */
const STAR_REMOVERS: Readonly<Record<string, { readonly starless: string; readonly by: string }>> = {
  [STARNET.id]: { starless: "out_image", by: "StarNet" },
  [STARX.id]: { starless: "out_image", by: "StarXTerminator" },
  [REDUCE_STARS.id]: { starless: "out_starless", by: "StarNet" },
};
const STARS_PORT = "out_stars";
/** Where Reduce stars gives the stars it made smaller, apart from the starless image. */
const REDUCED_STARS_PORT = "out_stars_reduced";
/**
 * Whether the output is one the stars of a star removal leave on: StarNet's are added back, or screened
 * (`out_stars_screen`); those of Reduce stars as they were split off, or made smaller (`out_stars_reduced`).
 */
const isStars = (port: string): boolean => port === STARS_PORT || port === "out_stars_screen" || port === REDUCED_STARS_PORT;
const takesStars = (taken: ReadonlySet<string>): boolean => [...taken].some(isStars);
/**
 * Where a stretch takes the stars that were separated from its image; they leave on `STARS_PORT`, given its
 * curve (stretchstars.ts).
 */
const STARS_INPUT = "in_stars";
/** What the stars' line says of the stretches that carried them. */
const STRETCHED_ALONG = "stretched with the starless image";
const starRemover = (step: FlatStep): { readonly starless: string; readonly by: string } | undefined =>
  Object.hasOwn(STAR_REMOVERS, step.tool.id) ? STAR_REMOVERS[step.tool.id] : undefined;

/** The step, if it is one of that tool. */
const ofTool = (step: FlatStep | undefined, tool: { readonly id: string }): FlatStep | undefined =>
  step?.tool.id === tool.id ? step : undefined;
const isCombiner = (step: FlatStep): boolean => step.tool.id === RGBCOMP.id || step.tool.id === LRGB.id || step.tool.id === BLEND.id;

const sourcesOn = (step: FlatStep, port: string): readonly FlatSource[] =>
  (Object.hasOwn(step.inputs, port) ? step.inputs[port] : undefined) ?? [];

/** The tools whose steps are all said alike, whatever their settings. */
const SAID: Readonly<Record<string, string>> = {
  [SKY_MATCHING.id]: "sky matching",
  [MTF.id]: "histogram stretch",
  [AUTOSTRETCH.id]: "automatic histogram stretch",
  [AUTOGHS.id]: "automatic generalised hyperbolic stretch",
  [ASINH.id]: "arcsinh stretch",
  [PCC.id]: "photometric colour calibration",
  [SPCC.id]: "spectrophotometric colour calibration",
  [RMGREEN.id]: "green removal",
  [UNPURPLE.id]: "purple fringe removal",
  [NEG.id]: "inversion",
  [CCM.id]: "colour correction matrix",
  [EXTRACT_HA.id]: "Hα extraction (CFA)",
  [EXTRACT_HAOIII.id]: "Hα and OIII extraction (CFA)",
  [EXTRACT_GREEN.id]: "green extraction (CFA)",
  [SPLIT_CFA.id]: "CFA channel split",
  [MERGE_CFA.id]: "CFA channel merge",
  [DENOISE.id]: "noise reduction (NL-Bayes)",
  [FMEDIAN.id]: "median filter",
  [EPF.id]: "edge-preserving smoothing",
  [GAUSS.id]: "Gaussian blur",
  [UNSHARP.id]: "unsharp mask",
  [CLAHE.id]: "local contrast enhancement (CLAHE)",
  [SYNTHSTAR.id]: "synthetic stars",
  [UNCLIPSTARS.id]: "star unclipping",
  [CROP.id]: "crop",
  [RESAMPLE.id]: "resampling",
  [BINXY.id]: "binning",
  [FIND_COSME.id]: "cosmetic correction (hot and cold pixels)",
  [FIXBANDING.id]: "banding removal",
  [PLATESOLVE.id]: "plate solving",
  [NOISEX.id]: "noise reduction (NoiseXTerminator)",
};

/** The channels a Curves step may be applied to, as a post names them. */
const CURVE_CHANNEL_NAMES = ["red", "green", "blue"] as const;

/** What Select subframes drops frames by, by the setting that holds the limit of each (0 is no limit). */
const SUBFRAME_LIMITS: readonly (readonly [string, string])[] = [
  ["maxFwhm", "FWHM"],
  ["maxEccentricity", "eccentricity"],
  ["minStars", "star count"],
  ["minPsfSignal", "PSF signal"],
  ["maxNoise", "noise"],
];

/**
 * Stack's pixel rejections as a post names them; absent: none. Its "auto" is one of them by the number of
 * frames (`chosenRejection`).
 */
const REJECTIONS: Readonly<Record<string, string | undefined>> = {
  none: undefined,
  winsorized: "Winsorized sigma clipping",
  sigma: "sigma clipping",
  mad: "MAD clipping",
  median: "median sigma clipping",
  linear: "linear fit clipping",
  generalized: "ESD rejection",
  percentile: "percentile clipping",
};

/**
 * The rejection a stack set to "auto" takes, as the Stack tool says it: by how many frames arrive, percentile
 * clipping of fewer than 6 (a clipping by sigma can reject nothing of so few), the generalized ESD test from
 * 50 on, Winsorized sigma clipping between. With no frame there yet, it is not known which.
 */
function chosenRejection(frames: number): string {
  if (frames <= 0) return "pixel rejection";
  return (frames < 6 ? REJECTIONS["percentile"] : frames >= 50 ? REJECTIONS["generalized"] : REJECTIONS["winsorized"]) ?? "pixel rejection";
}

/** What Stack weighs the frames by, where it is something measured of each frame. */
const WEIGHTINGS: Readonly<Record<string, string>> = { noise: "noise", wfwhm: "FWHM", nbstars: "star count" };

/**
 * The one number in a frame's header that Siril's stack weighs by (Stack's `nbstack`): how many frames were
 * stacked into it, unless a Select subframes step before the stack wrote its weights there.
 */
const HEADER_WEIGHT = "STACKCNT";

/** Stack's ways of making one image of a set that reject nothing and weigh nothing. */
const STACK_METHODS: Readonly<Record<string, string>> = {
  med: "median integration",
  sum: "sum integration",
  min: "minimum integration",
  max: "maximum integration",
};

/** What Stack leaves whole frames out by, by the setting that holds the limit of each (empty is no limit). */
const STACK_FILTERS: readonly (readonly [string, string])[] = [
  ["filterFwhm", "FWHM"],
  ["filterWeightedFwhm", "weighted FWHM"],
  ["filterRoundness", "roundness"],
  ["filterBackground", "background"],
  ["filterStars", "star count"],
  ["filterQuality", "quality"],
];

/** The curves of the generalised hyperbolic stretch step, by its stretch (linstretch is no curve). */
const STRETCH_CURVES: Readonly<Record<string, string>> = {
  ght: "generalised hyperbolic stretch",
  modasinh: "modified arcsinh stretch",
};

const CHANNEL_NAMES = ["red", "green", "blue"] as const;

/** What such a stretch is of when it is not of every channel alike: " of the red and green channels", " of the luminance". */
function stretchedOf(settings: GhsSettings): string {
  const applied = appliedTo(settings, 3);
  if (applied.model === "sat") return " of the saturation";
  const names = applied.channels.map((index) => CHANNEL_NAMES[index] ?? "");
  const channels = applied.channels.length < 3 ? ` the ${names.join(" and ")} channel${names.length > 1 ? "s" : ""}` : "";
  if (isLuminance(applied.model)) return ` of the luminance${channels === "" ? "" : ` of${channels}`}`;
  return channels === "" ? "" : ` of${channels}`;
}

/** A name a user gave, or a tool's, inside a sentence: "Remove noise stars" → "remove noise stars"; "SII lone stars" stays. */
function inProse(name: string): string {
  const text = name.trim();
  return /^[A-Z][a-z]+\b/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

const joinedWithAnd = (items: readonly string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}` : (items[0] ?? "");

const CATALOGUES: Readonly<Record<string, string>> = {
  NGC: "NGC ",
  IC: "IC ",
  M: "M",
  UGC: "UGC ",
  PGC: "PGC ",
  LDN: "LDN ",
  LBN: "LBN ",
  ABELL: "Abell ",
  ARP: "Arp ",
  VDB: "vdB ",
  SH2: "Sh2-",
  CR: "Cr ",
  MEL: "Mel ",
  CED: "Ced ",
};

/** A catalogue designation as it is written ("ngc7380" → "NGC 7380", "sh2_155" → "Sh2-155"); undefined for anything else. */
export function designation(object: string): string | undefined {
  const match = /^([a-z]+2?)[\s_-]*(\d+[a-z]?)$/i.exec(object.trim());
  const prefix = match ? CATALOGUES[(match[1] ?? "").toUpperCase()] : undefined;
  return match && prefix !== undefined ? `${prefix}${(match[2] ?? "").toUpperCase()}` : undefined;
}

const HOUR = 3_600_000;

/** A header time ("2026-10-07T05:03:23.376567") in milliseconds, read as UTC. */
function headerTime(value: unknown): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(value ?? "").trim());
  if (!match) return undefined;
  const [, year, month, day, hours, minutes, seconds] = match.map(Number);
  return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hours ?? 0, minutes ?? 0, seconds ?? 0);
}

/**
 * The night a frame was taken in, by the date of its evening: the local time (from the site's longitude, else
 * DATE-LOC) half a day earlier. A frame at 05:00 UTC from Utah is of the night of the day before. Without
 * either, the UTC date of DATE-OBS.
 */
export function nightOf(frame: Keywords): string {
  const utc = headerTime(frame["DATE-OBS"]);
  const longitude = typeof frame["SITELONG"] === "number" ? frame["SITELONG"] : Number.NaN;
  const local = utc !== undefined && Number.isFinite(longitude) ? utc + (longitude / 15) * HOUR : headerTime(frame["DATE-LOC"]);
  return local !== undefined ? new Date(local - 12 * HOUR).toISOString().slice(0, 10) : String(frame["DATE-OBS"] ?? "").slice(0, 10);
}

/**
 * A gradient removal done by Pixel math: the step is given a copy of the image and the same copy after a
 * background extraction, and takes what the extraction took out of the copy out of the image, stars and all.
 */
interface Gradient {
  /** The model the background extraction fitted: "RBF", "spline" or "polynomial" (extractionModel). */
  readonly model: string;
  /** What the model is of: "a starless copy", "the image", "a copy". */
  readonly of: string;
  /** The inputs that bring the copy and the copy flattened: how it was done, not what the image is made from. */
  readonly ports: readonly string[];
}

/** The model a background extraction fitted, for prose: Siril's "RBF" or "polynomial", the app's "spline" or "polynomial". */
function extractionModel(step: FlatStep): string {
  const params: Readonly<Record<string, unknown>> = step.node.params;
  if (params["model"] === "polynomial") return "polynomial";
  return step.tool.id === BACKGROUND_MODEL.id ? "spline" : "RBF";
}

/** What a mask is, for prose ("star mask", "lightness mask", "sky mask", "mask"), and whether what made it turned it round. */
interface Mask {
  readonly name: string;
  readonly inverted: boolean;
}

interface Wiring {
  /** Whether a file arrives on an input for one file of a step (connected, and what is connected gave one). */
  has(step: FlatStep, port: string): boolean;
  /** The filters a step's image descends from. */
  channelOf(id: string): string[];
  /** The gradient removal a Pixel math step is, if that is what it does. */
  gradientOf(step: FlatStep): Gradient | undefined;
  /** The mask on a step's Mask input. */
  maskOn(step: FlatStep): Mask;
  /**
   * For a step inside a composite of Pixel math (alone, or with `EXPRESSION_HELPERS`): the composite's name if the step's image leaves it (it is
   * said as that), null if it only helps inside it (it is not said). Undefined for any other step.
   */
  expressionComposite(step: FlatStep): string | null | undefined;
  /** The outputs of a step that the image described is made from (not those that only make a mask or a reference). */
  taken(step: FlatStep): ReadonlySet<string>;
  /** How many frames arrive at a stack; none while nothing before it has been generated. */
  framesOn(step: FlatStep): number;
  /**
   * The weighting expression of the Select subframes step that wrote its weights into the frames arriving at a
   * stack, where Siril's stack reads a frame's weight; undefined if none did.
   */
  weightsOn(step: FlatStep): string | undefined;
  /** Whether a stack that says what it weighs by takes the weights this Select subframes step wrote. */
  weighs(step: FlatStep): boolean;
  /** Whether a step puts a starless image and its stars back together. */
  rejoins(step: FlatStep): boolean;
  /** Whether all that is taken on from a step is read by Pixel math steps, as the images of their expressions. */
  forExpressions(step: FlatStep): boolean;
}

/** " under an inverted lightness mask"; an inverted star mask is the stars protected. Nothing without a mask. */
function underMask(step: FlatStep, wiring: Wiring): string {
  if (!wiring.has(step, MASK_PORT)) return "";
  const mask = wiring.maskOn(step);
  // (turned round where it was made and again where it is used is the mask as it was)
  const inverted = maskInverted(step.node.params) !== mask.inverted;
  if (inverted && mask.name === "star mask") return ", stars protected by a star mask";
  return ` under ${inverted ? "an inverted" : "a"} ${mask.name}`;
}

const COLOUR_CHANNELS = ["red", "green", "blue"];

/** Filters as one name: the broadband ones run together ("LRGB"), the others after them ("RGB + Hα"). */
function laneName(filters: readonly string[]): string {
  const sorted = [...filters].sort(byFilter);
  const broadband = sorted.filter((filter) => ["L", "R", "G", "B"].includes(filter)).join("");
  return [broadband, ...sorted.filter((filter) => !["L", "R", "G", "B"].includes(filter))].filter(Boolean).join(" + ") || "Image";
}

/** The images of a Pixel math step besides the one it works on: I2 … I10, each on a port of its own. */
const OTHER_IMAGES = PM_IMAGES.filter((image) => image.port !== "in_image");

/** What a Pixel math step did, when its lines or its expressions say so plainly. */
function pixelMathPhrase(step: FlatStep, wiring: Wiring): string {
  const params: Readonly<Record<string, unknown>> = step.node.params;
  if (wiring.rejoins(step)) return "stars added back (pixel math)";
  const gradient = wiring.gradientOf(step);
  if (gradient) return `gradient removal (${gradient.model} model of ${gradient.of})`;
  const [image] = sourcesOn(step, "in_image");
  const own = image ? wiring.channelOf(image.step) : [];
  // the other images of its expressions (I2 … I10) that are of channels the image is not of
  const bringing = OTHER_IMAGES.filter(
    ({ port }) =>
      wiring.has(step, port) &&
      sourcesOn(step, port).some((source) => wiring.channelOf(source.step).some((filter) => !own.includes(filter))),
  );
  const brought = [
    ...new Set(bringing.flatMap(({ port }) => sourcesOn(step, port).flatMap((source) => wiring.channelOf(source.step)))),
  ].filter((filter) => !own.includes(filter));
  // what Pixel math did is best said by the name its step was given, if it was given one
  const label = step.node.label?.trim();
  if (brought.length === 0) return label && label !== step.tool.name ? `${inProse(label)} (pixel math)` : "pixel math";
  // one expression a channel, and only those that use such an image change anything: "Hα added to the red channel"
  if (params["singleExpression"] === false) {
    const expressions = ["expressionRed", "expressionGreen", "expressionBlue"].map((field) =>
      String(params[field] ?? "").replace(/\s/g, ""),
    );
    const names = (expression: string): readonly string[] => expression.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? [];
    // (a channel that is I1 is the image's own channel, as it came)
    const changed = COLOUR_CHANNELS.filter((_, index) => expressions[index] !== "I1");
    const uses = COLOUR_CHANNELS.filter((_, index) => bringing.some(({ name }) => names(expressions[index] ?? "").includes(name)));
    if (changed.length > 0 && changed.every((channel) => uses.includes(channel)))
      return `${laneName(brought)} added to the ${changed.join(" and ")} channel${changed.length > 1 ? "s" : ""} (pixel math)`;
  }
  return `pixel math with ${laneName(brought)}`;
}

/** A calibration: what the frames were calibrated with, and what was done to them in the same pass. */
function calibrationPhrases(step: FlatStep, wiring: Wiring): string[] {
  const params: Readonly<Record<string, unknown>> = step.node.params;
  // a master that is connected but whose frames never existed (a session without flats) is no master
  const masters = MASTERS.filter(({ port }) => wiring.has(step, port)).map((master) => master.of);
  // (a bias level in the place of a master bias: a synthetic bias)
  const synthetic = !wiring.has(step, "in_bias") && String(params["biasLevel"] ?? "").trim() !== "";
  const given = [synthetic ? "a synthetic bias" : "", masters.length > 0 ? `a master ${joinedWithAnd(masters)}` : ""].filter(Boolean);
  const phrases = [given.length > 0 ? `calibration with ${joinedWithAnd(given)}` : "calibration"];
  // the pixels that are hot or cold in the master dark, corrected in every frame (a sigma of 0 finds none of its kind)
  if (params["cosmetic"] === "dark" && wiring.has(step, "in_dark")) {
    const found = [Number(params["hotSigma"] ?? 3) > 0 ? "hot" : "", Number(params["coldSigma"] ?? 3) > 0 ? "cold" : ""].filter(Boolean);
    if (found.length > 0) phrases.push(`cosmetic correction (${found.join(" and ")} pixels)`);
  }
  if (params["debayer"] === true) phrases.push("debayering");
  return phrases;
}

/**
 * A stack: how it makes one image of the frames, what it rejects, what it weighs them by and what it leaves out.
 * `frames`: how many arrive. `selection`: the weighting expression of the subframe selection whose weights the
 * frames carry, if one wrote any.
 */
function integrationPhrase(params: Readonly<Record<string, unknown>>, frames: number, selection: string | undefined): string {
  const method = String(params["method"] ?? "rej");
  const filters = STACK_FILTERS.filter(([field]) => String(params[field] ?? "").trim() !== "").map(([, name]) => name);
  const filtered = filters.length > 0 ? ` (frames filtered by ${joinedWithAnd(filters)})` : "";
  if (method !== "rej") return `${(Object.hasOwn(STACK_METHODS, method) ? STACK_METHODS[method] : undefined) ?? "integration"}${filtered}`;
  // (a rejection not known here: by the name it has)
  const algorithm = String(params["rejection"] ?? "auto");
  const rejection =
    algorithm === "auto"
      ? chosenRejection(frames)
      : Object.hasOwn(REJECTIONS, algorithm)
        ? REJECTIONS[algorithm]
        : `${algorithm} rejection`;
  const mode = String(params["weighting"] ?? "none");
  let weights = Object.hasOwn(WEIGHTINGS, mode) ? WEIGHTINGS[mode] : undefined;
  // (Siril weighs by noise only frames it normalizes itself: of frames stacked as they are, each counts the same)
  if (mode === "noise" && params["normalization"] === "none") weights = undefined;
  // the number in each frame's header: the weight a subframe selection gave it (the signal of its stars, unless
  // the selection has an expression of its own), or else how many frames it is itself a stack of
  if (mode === "nbstack")
    weights =
      selection === undefined
        ? "the number of frames stacked into each"
        : selection === "" || selection === "PSFSignalWeight"
          ? "PSF signal"
          : "the subframe selection's weights";
  const how = rejection ? `integration with ${rejection}` : "integration";
  return `${how}${weights ? `${rejection ? "," : ""} weighted by ${weights}` : ""}${filtered}`;
}

/** A step of the generalised hyperbolic stretch tool: which of its curves, found how, and what it is put through. */
function stretchPhrase(settings: GhsSettings): string {
  const of = stretchedOf(settings);
  if (settings.stretch === "linstretch") {
    // no curve: black is moved, and the values above it spread out
    return `${blackPointIsAutomatic(settings) ? "automatic " : ""}black point adjustment${of}`;
  }
  const curve = (Object.hasOwn(STRETCH_CURVES, settings.stretch) ? STRETCH_CURVES[settings.stretch] : undefined) ?? "stretch";
  return `${stretchIsAutomatic(settings) ? "automatic " : settings.inverse ? "inverse " : ""}${curve}${of}`;
}

/**
 * Steps of the generalised hyperbolic stretch tool one after the other (a black point, a stretch, a contrast
 * pass) are one stretch done in passes, and said once: by the curve, where any of them has one (the modified
 * arcsinh only where that is the curve of all that have one), and of what they stretch where that is the same
 * for all. How each pass found its settings is not said.
 */
function stretchesPhrase(run: readonly GhsSettings[]): string {
  const [first, ...more] = run;
  if (first === undefined) return "stretch";
  if (more.length === 0) return stretchPhrase(first);
  const ofs = new Set(run.map(stretchedOf));
  const of = ofs.size === 1 ? stretchedOf(first) : "";
  const curves = new Set(run.filter((settings) => settings.stretch !== "linstretch").map((settings) => settings.stretch));
  if (curves.size === 0) return `black point adjustment${of}`;
  const [curve] = curves;
  const name = curves.size === 1 && curve !== undefined && Object.hasOwn(STRETCH_CURVES, curve) ? STRETCH_CURVES[curve] : undefined;
  return `${name ?? STRETCH_CURVES["ght"] ?? "stretch"}${of}`;
}

/**
 * Whether a step of a Siril command leaves the image as it was: with these settings there is nothing for Siril
 * to run (a rotation by no angle, a stretch of factor 0, a wavelet with every layer at 1).
 */
function idle(step: FlatStep, wiring: Wiring): boolean {
  if (step.tool.kind !== "siril") return false;
  try {
    const connected = new Set<string>(step.tool.inputs.filter((port) => wiring.has(step, port.id)).map((port) => port.id));
    return sirilScript(step.tool, step.node.params, { connected }).lines.length === 0;
  } catch {
    // (settings Siril cannot take, or an image that does not arrive: the step says so itself when it is run)
    return false;
  }
}

/** What a step did, in a few words; undefined for a step that is not processing, or that changes nothing. */
function phraseOf(step: FlatStep, wiring: Wiring): string | undefined {
  if (BOOKKEEPING.has(step.tool.id) || idle(step, wiring)) return undefined;
  // (inside a composite said by its name, only the step whose image leaves it is said)
  if (wiring.expressionComposite(step) === null) return undefined;
  const params: Readonly<Record<string, unknown>> = step.node.params;
  const has = (port: string): boolean => wiring.has(step, port);
  /** The channels of what arrives on an input, as one name ("Hα", "RGB"); empty if it is of none that is known. */
  const channelsOn = (port: string): string => {
    const filters = [...new Set(sourcesOn(step, port).flatMap((source) => wiring.channelOf(source.step)))];
    return filters.length > 0 ? laneName(filters) : "";
  };

  switch (step.tool.id) {
    case REGISTER.id:
      return params["drizzle"] === true ? "star alignment with drizzle" : "star alignment";
    case STACK.id:
      return integrationPhrase(params, wiring.framesOn(step), wiring.weightsOn(step));
    case SELECT_SUBFRAMES.id: {
      const by = SUBFRAME_LIMITS.filter(([field]) => Number(params[field] ?? 0) > 0).map(([, name]) => name);
      if (String(params["approval"] ?? "").trim() !== "") by.push("approval expression");
      // (the frames it keeps given a weight each, in their headers, for a stack to weigh them by)
      // (said by the stack that weighs by them, where one does: "weighted by PSF signal")
      const what = params["weighting"] === "keyword" && !wiring.weighs(step) ? "subframe selection and weighting" : "subframe selection";
      return by.length > 0 ? `${what} (${by.join(", ")})` : what;
    }
    case AUTO_CROP.id:
      // (cropped to what the other channels cover too: the common area)
      return has("in_others") ? "crop to the area all channels cover" : "crop of the uncovered borders";
    case GHT.id:
      return stretchPhrase(ghsSettingsOf(params));
    case SUBSKY.id:
    case BACKGROUND_MODEL.id:
      return `background extraction (${extractionModel(step)} model)`;
    case SURVEY_GRADIENT.id:
      // (an image of the same field on Reference stands for the survey)
      if (has("in_reference")) {
        const reference = channelsOn("in_reference");
        return `gradient correction against ${reference ? `the ${reference} image` : "another image of the field"}`;
      }
      // (which survey is not said: it differs by the filter, and the channels' lines are one where they say the same)
      return "gradient correction against a sky survey";
    case NEUTRALIZE.id:
      return "background neutralization";
    case MIRROR.id:
      // (which way up the picture is shown is not processing)
      return undefined;
    case ROTATE.id: {
      // a quarter turn or a half turn only shows the picture another way up, as a mirroring does
      const quarters = Number(params["angle"] ?? 0) / (Math.PI / 2);
      return Math.abs(quarters - Math.round(quarters)) < 1e-4 ? undefined : "rotation";
    }
    case SATU.id:
      return Number(params["amount"] ?? 0) < 0 ? "desaturation" : "saturation boost";
    case CURVES.id: {
      // the channels the curve is applied to, where it is not all of them; a straight line changes nothing
      const settings = curvesSettingsOf(params);
      const on = CURVE_CHANNEL_NAMES.filter((_, channel) => [settings.red, settings.green, settings.blue][channel]);
      if (isIdentityCurve(settings.points) || on.length === 0) return undefined;
      return on.length === CURVE_CHANNEL_NAMES.length ? "curves" : `curves (${on.join(", ")})`;
    }
    case LINEAR_MATCH.id:
    case LINEAR_FIT.id: {
      const [reference] = sourcesOn(step, "in_reference");
      const channels = reference ? wiring.channelOf(reference.step) : [];
      // a channel matched to itself (the reference channel through the same steps as the others) changes nothing
      if (channels.length > 0 && canonicalJson([...channels].sort()) === canonicalJson([...wiring.channelOf(step.id)].sort()))
        return undefined;
      const what = step.tool.id === LINEAR_FIT.id ? "linear fit" : "linear match";
      return `${what}${channels.length > 0 ? ` to ${laneName(channels)}` : ""}`;
    }
    case RGBCOMP.id:
    case LRGB.id: {
      const on = (port: string): string => (has(port) ? channelsOn(port) : "");
      const [l, r, g, b] = [on("in_l"), on("in_r"), on("in_g"), on("in_b")];
      // a luminance laid onto a colour image made before
      const rgb = has("in_rgb") || (r === "R" && g === "G" && b === "B");
      if (rgb) return !l ? "RGB combination" : l === "L" ? "LRGB combination" : `LRGB combination with ${l} as L`;
      // a palette with a name says which filter went where by itself
      if (!l && r === "SII" && g === "Hα" && b === "OIII") return "SHO combination (Hubble palette)";
      if (!l && r === "Hα" && g === "OIII" && b === "OIII") return "HOO combination";
      const ports = step.tool.inputs.filter((port) => ["in_l", "in_r", "in_g", "in_b"].includes(port.id) && has(port.id));
      const map = ports.map((port) => `${channelsOn(port.id) || "?"}→${port.label}`);
      return map.length > 0 ? `channel combination (${map.join(", ")})` : "channel combination";
    }
    case SPLIT.id: {
      // (channels taken apart only for the expressions of a Pixel math step are part of that step)
      if (wiring.forExpressions(step)) return undefined;
      const space = params["space"] === "hsl" ? "HSL" : params["space"] === "hsv" ? "HSV" : params["space"] === "lab" ? "CIE L*a*b*" : "";
      return `channel extraction${space ? ` (${space})` : ""}`;
    }
    case RL.id:
      return `deconvolution (${params["method"] === "sb" ? "Split Bregman" : params["method"] === "wiener" ? "Wiener" : "Richardson-Lucy"})`;
    case BLURX.id:
      // ("Correct only" mends the shapes of the stars and sharpens nothing)
      return params["correct_only"] === true ? "aberration correction (BlurXTerminator)" : "deconvolution (BlurXTerminator)";
    case WAVELET.id: {
      // a layer above 1 sharpens its scale; with none above, the layers below 1 only smooth
      const layers = Number(params["layers"] ?? 4);
      const sharpens = Array.from({ length: layers }, (_, index) => Number(params[`layer${index + 1}`] ?? 1)).some((layer) => layer > 1);
      return sharpens ? "wavelet sharpening" : "wavelet smoothing";
    }
    case STARNET.id:
    case STARX.id: {
      // its starless image and its stars both taken on, or the stars alone, or (the usual) the starless image
      const taken = wiring.taken(step);
      const what = !takesStars(taken) ? "removal" : taken.has(starRemover(step)?.starless ?? "") ? "separation" : "extraction";
      return `star ${what} (${starRemover(step)?.by ?? step.tool.name})`;
    }
    case REDUCE_STARS.id: {
      // (a saturation of 1 or more leaves the stars' colour as it is)
      const saturation = Number(params["saturation"] ?? 1);
      const colour = saturation <= 0 ? "white stars" : saturation < 1 ? "stars desaturated" : "";
      const taken = wiring.taken(step);
      const by = reducesWithStarX(params) ? "StarXTerminator" : "StarNet";
      // its starless image and its stars taken on apart: the stars as they were split off (not shrunk), in the colour asked for
      // (or made smaller, where they are taken from Reduced stars)
      if (!taken.has("out_image") && takesStars(taken)) {
        const smaller = taken.has(REDUCED_STARS_PORT) && Number(params["factor"] ?? 0.5) < 1 ? "stars reduced" : "";
        const how = [smaller, colour].filter((said) => said !== "").join(", ");
        return `star ${taken.has("out_starless") ? "separation" : "extraction"} (${by}${how ? `, ${how}` : ""})`;
      }
      if (!taken.has("out_image") && taken.has("out_starless")) return `star removal (${by})`;
      // or its image, with the stars screened back smaller
      return Number(params["factor"] ?? 0.5) < 1
        ? `star reduction (${by}${colour ? `, ${colour}` : ""})`
        : colour
          ? `${colour} (${by})`
          : `star separation and recombination (${by})`;
    }
    case BLEND.id: {
      const blend = params["mode"] === "screen" ? "screen blend" : "weighted blend";
      if (wiring.rejoins(step)) return `stars added back (${blend})`;
      // what is blended, when the images are of different channels ("screen blend of Hα and OIII")
      const sides = BLEND_SLOTS.map((slot) => `in_${slot}`)
        .filter(has)
        .map((port) => channelsOn(port) || "image");
      return new Set(sides).size > 1 ? `${blend} of ${joinedWithAnd(sides)}` : blend;
    }
    case PM.id: {
      const composite = wiring.expressionComposite(step);
      if (composite === null) return undefined;
      return composite !== undefined ? `${inProse(composite)} (pixel math)` : pixelMathPhrase(step, wiring);
    }
    default:
      return (Object.hasOwn(SAID, step.tool.id) ? SAID[step.tool.id] : undefined) ?? inProse(step.tool.name);
  }
}

/** Everything a step did, each thing in a few words (a calibration is several); none for a step that is not processing. */
function phrasesOf(step: FlatStep, wiring: Wiring): string[] {
  if (step.tool.id === CALIBRATE.id) return calibrationPhrases(step, wiring);
  const phrase = phraseOf(step, wiring);
  if (phrase === undefined) return [];
  // (the masks inside a composite of Pixel math are part of what the composite's name says)
  return [wiring.expressionComposite(step) === undefined ? `${phrase}${underMask(step, wiring)}` : phrase];
}

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The write-up as Markdown, with the facts it was made from. */
async function describe(input: WriteupInput): Promise<{ markdown: string; facts: WriteupFacts }> {
  const { steps, settings } = input;

  // what each output gave is asked for once
  const asked = new Map<string, Promise<readonly Keywords[]>>();
  const gave = (source: FlatSource): Promise<readonly Keywords[]> => {
    const key = `${source.step}\n${source.port}`;
    let answer = asked.get(key);
    if (!answer) asked.set(key, (answer = input.gave(source)));
    return answer;
  };
  const gaveAll = async (sources: readonly FlatSource[]): Promise<Keywords[]> => (await Promise.all(sources.map(gave))).flat();

  // --- everything upstream of what is described, every step after the steps it reads
  const order: FlatStep[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const step = steps.get(id);
    if (!step) return;
    for (const port of step.tool.inputs) for (const source of sourcesOn(step, port.id)) visit(source.step);
    order.push(step);
  };
  for (const target of input.targets) visit(target.step);

  // --- the calibration masters and everything that goes into them: calibration material, not the image's processing
  const masterProducers: { id: string; port: MasterPort }[] = [];
  for (const step of order) {
    if (step.tool.id !== CALIBRATE.id) continue;
    for (const { port } of MASTERS) {
      for (const source of sourcesOn(step, port))
        if (!masterProducers.some((known) => known.id === source.step)) masterProducers.push({ id: source.step, port });
    }
  }
  const masterSteps = new Set<string>();
  const sweep = (id: string): void => {
    if (masterSteps.has(id)) return;
    masterSteps.add(id);
    for (const sources of Object.values(steps.get(id)?.inputs ?? {})) for (const source of sources) sweep(source.step);
  };
  for (const { id } of masterProducers) sweep(id);

  // --- the image's own steps: reached from what is described without passing through an input that only helps
  // (what makes a reference frame, a mask or stretch parameters is not something done to the image)
  // The copies a Pixel math step takes a gradient out with are help too: the step is the gradient removal, and
  // the starless copy and the background extraction of that copy are how it was done, not more steps.
  const gradientOf = (step: FlatStep): Gradient | undefined => {
    if (step.tool.id !== PM.id) return undefined;
    const others = OTHER_IMAGES.flatMap(({ port }) => {
      const [source, ...more] = sourcesOn(step, port);
      return source && more.length === 0 ? [{ port, source }] : [];
    });
    for (const flattened of others) {
      const extracting = steps.get(flattened.source.step);
      const extraction = ofTool(extracting, SUBSKY) ?? ofTool(extracting, BACKGROUND_MODEL);
      const [of, ...more] = extraction ? sourcesOn(extraction, "in_image") : [];
      if (!extraction || !of || more.length > 0) continue;
      // the image the extraction flattened arrives here as well: what the two differ by is the gradient
      const copy = others.find((other) => other.source.step === of.step && other.source.port === of.port);
      if (!copy) continue;
      const from = steps.get(of.step);
      const [image] = sourcesOn(step, "in_image");
      return {
        model: extractionModel(extraction),
        of:
          from && starRemover(from)?.starless === of.port
            ? "a starless copy"
            : image?.step === of.step && image.port === of.port
              ? "the image"
              : "a copy",
        ports: [copy.port, flattened.port],
      };
    }
    return undefined;
  };

  // A composite of Pixel math alone (a user's own: "Remove noise stars") is said as one step, by its name, for
  // each image that leaves it. Such an image is of the channel it was made from (I1, followed back out of the
  // composite): the other channels it reads (I2 … I10) only make what it uses, a mask or a layer of detail, and
  // the steps that make those are not said. One that makes colour (an expression a channel) is of every channel
  // it reads, as any Pixel math step is.
  const parentOf = (step: FlatStep): string => step.path.slice(0, -1).join("/");
  const byComposite = new Map<string, FlatStep[]>();
  for (const step of steps.values()) {
    if (step.path.length < 2) continue;
    byComposite.set(parentOf(step), [...(byComposite.get(parentOf(step)) ?? []), step]);
  }
  const isExpression = (step: FlatStep): boolean => step.tool.id === PM.id;
  const expressionOnly = new Set(
    [...byComposite]
      .filter(([, inner]) => inner.some(isExpression) && inner.every((step) => isExpression(step) || EXPRESSION_HELPERS.has(step.tool.id)))
      .map(([parent]) => parent),
  );
  const inExpressions = (step: FlatStep): boolean => step.path.length > 1 && expressionOnly.has(parentOf(step));
  const leaving = new Set(input.targets.map((target) => target.step));
  for (const step of steps.values()) {
    for (const sources of Object.values(step.inputs)) {
      for (const source of sources) {
        const from = steps.get(source.step);
        if (from && inExpressions(from) && parentOf(from) !== parentOf(step)) leaving.add(from.id);
      }
    }
  }
  // (what leaves such a composite is what an expression made: one that a helper's image leaves is taken apart)
  for (const [parent, inner] of byComposite)
    if (inner.some((step) => leaving.has(step.id) && !isExpression(step))) expressionOnly.delete(parent);
  const identityOnly = (step: FlatStep): boolean => {
    const params: Readonly<Record<string, unknown>> = step.node.params;
    return inExpressions(step) && isExpression(step) && params["singleExpression"] !== false;
  };
  // (a step's name is the composites' names, then its own: " › " between them)
  const expressionComposite = (step: FlatStep): string | null | undefined =>
    !inExpressions(step) ? undefined : leaving.has(step.id) ? (step.label.split(" › ").at(-2) ?? step.tool.name) : null;

  // what a step's image is made from: its inputs but those that only help (a reference frame, a mask, stretch
  // parameters, a calibration master, the copies a Pixel math step takes a gradient out with)
  const madeFrom = (step: FlatStep): FlatSource[] => {
    if (identityOnly(step)) return [...sourcesOn(step, "in_image")];
    const gradient = gradientOf(step);
    return step.tool.inputs
      .filter((port) => !helps(step, port.id) && !gradient?.ports.includes(port.id))
      .flatMap((port) => sourcesOn(step, port.id));
  };
  const own = new Set<string>();
  const follow = (id: string): void => {
    if (own.has(id) || masterSteps.has(id)) return;
    own.add(id);
    const step = steps.get(id);
    if (step) for (const source of madeFrom(step)) follow(source.step);
  };
  for (const target of input.targets) follow(target.step);

  // --- the outputs of each step that the image is made from, and what the step makes those of. A stretch that
  // carries stars along (stretchstars.ts) makes its image of the image and its Stars output of the stars: stars
  // nothing takes on are not carried, and where only the stars are taken on, the image is how their curve was
  // found, not what they are made of. So it is worked out from what is described back to the frames.
  const read = new Map<string, Set<string>>();
  const reads = (source: FlatSource): void => {
    read.set(source.step, (read.get(source.step) ?? new Set()).add(source.port));
  };
  input.targets.forEach(reads);
  const taking = new Map<string, readonly FlatSource[]>();
  const readers = new Map<string, FlatStep[]>(); // by step: the steps that make something of what it gave
  // (the stars of a star removal, taken on without its starless image, and the steps that only they are made by,
  // up to where the frames are stacked or channels combined: the stars' own steps, on whatever channel)
  const starsOwn = new Set<string>();
  const others = new Set<string>(input.targets.map((target) => target.step)); // steps that something else is made from too
  for (const step of order.filter((candidate) => own.has(candidate.id)).reverse()) {
    const ports = read.get(step.id);
    if (!ports) continue;
    const all = madeFrom(step);
    const stars = sourcesOn(step, STARS_INPUT);
    const used =
      stars.length === 0
        ? all
        : !ports.has(STARS_PORT)
          ? all.filter((source) => !stars.includes(source))
          : ports.size === 1
            ? [...stars]
            : all;
    taking.set(step.id, used);
    used.forEach(reads);
    for (const source of used) readers.set(source.step, [...(readers.get(source.step) ?? []), step]);
    const extracted = starRemover(step) !== undefined && [...ports].every(isStars);
    const onlyForStars = !others.has(step.id) && step.tool.id !== STACK.id && !isCombiner(step);
    if (extracted || onlyForStars) starsOwn.add(step.id);
    else for (const source of used) others.add(source.step);
  }
  const main = order.filter((step) => own.has(step.id) && read.has(step.id));

  // --- which inputs for one file receive one (of the helpers too: what the mask on a step is chosen from)
  const arriving = new Set<string>();
  for (const step of order) {
    if (masterSteps.has(step.id)) continue;
    for (const port of step.tool.inputs) {
      // (and the other channels a crop is made to fit)
      const asked = port.kind === "file" || port.id === "in_others";
      if (asked && (await gaveAll(sourcesOn(step, port.id))).length > 0) arriving.add(`${step.id}\n${port.id}`);
    }
  }

  // --- the light frames: the sets that are calibrated, or registered where nothing calibrates them (the frames
  // of the first step of the two on the way: what comes after it are the same frames further on)
  const lightSets: FlatSource[] = [];
  const addLights = (source: FlatSource): void => {
    if (!lightSets.some((known) => known.step === source.step)) lightSets.push(source);
  };
  const underway = new Set<string>(); // the steps at or after one that takes the lights
  for (const step of main) {
    const after = madeFrom(step).some((source) => underway.has(source.step));
    const takesLights = step.tool.id === CALIBRATE.id || step.tool.id === REGISTER.id;
    if (takesLights && !after) sourcesOn(step, FRAMES_PORT).forEach(addLights);
    if (takesLights || after) underway.add(step.id);
  }

  const filterOfSet = new Map<string, string>();
  const channels = new Map<string, ChannelFacts>();
  let object: string | undefined;
  let camera: string | undefined;
  let focalLength: string | number | boolean | undefined;
  let pixelSize: string | number | boolean | undefined;
  const count = (channel: ChannelFacts, frame: Keywords): void => {
    const exposure = exposureOf(frame);
    if (!exposure) return;
    channel.exposures[exposureText(exposure)] = (channel.exposures[exposureText(exposure)] ?? 0) + 1;
    channel.seconds += exposure;
  };
  for (const set of lightSets) {
    const frames = await gave(set);
    const filters = [...new Set(frames.map((frame) => filterName(frame["FILTER"])))];
    // (nothing arrived: the filter the frames were to be selected by)
    const selected: Readonly<Record<string, unknown>> = steps.get(set.step)?.node.params ?? {};
    const filter =
      filters.length > 0 ? filters.join("+") : filterName(steps.get(set.step)?.tool.id === SELECT.id ? selected["filter"] : undefined);
    filterOfSet.set(set.step, filter);
    const channel: ChannelFacts = channels.get(filter) ?? {
      filter,
      frames: 0,
      rawFrames: undefined,
      exposures: {},
      seconds: 0,
      gain: undefined,
      offset: undefined,
      temp: undefined,
      binning: undefined,
      nights: [],
    };
    for (const frame of frames) {
      channel.frames++;
      count(channel, frame);
      channel.gain ??= frame["GAIN"];
      channel.offset ??= frame["OFFSET"];
      channel.temp ??= frame["CCD-TEMP"] ?? frame["SET-TEMP"];
      channel.binning ??= frame["XBINNING"];
      const night = nightOf(frame);
      if (night && !channel.nights.includes(night)) channel.nights.push(night);
      object ??= frame["OBJECT"] ? String(frame["OBJECT"]) : undefined;
      camera ??= frame["INSTRUME"] ? String(frame["INSTRUME"]) : undefined;
      focalLength ??= frame["FOCALLEN"];
      pixelSize ??= frame["XPIXSZ"];
    }
    channels.set(filter, channel);
  }

  // the filters a step descends from: those of the light sets upstream of it, inputs that only help left out
  const descent = new Map<string, string[]>();
  const channelOf = (id: string): string[] => {
    const known = descent.get(id);
    if (known) return known;
    descent.set(id, []); // (a valid workflow has no loops; this only keeps a broken one from hanging)
    let filters: string[] = [];
    const own = filterOfSet.get(id);
    const step = steps.get(id);
    if (own !== undefined) filters = [own];
    else if (step) {
      const found = new Set<string>();
      for (const [port, sources] of Object.entries(step.inputs)) {
        if (helps(step, port) || (identityOnly(step) && port !== "in_image")) continue;
        for (const source of sources) for (const filter of channelOf(source.step)) found.add(filter);
      }
      filters = [...found];
    }
    descent.set(id, filters);
    return filters;
  };
  const has = (step: FlatStep, port: string): boolean => arriving.has(`${step.id}\n${port}`);

  // what a mask is, from what made it: back through the steps that only reshape it (a curve on the stars) to
  // the one that found it; a Coalesce file step is the choice that arrived, and an Invert step on the way, or a
  // Lightness mask made inverted, turns it round
  const maskFrom = (source: FlatSource | undefined, depth: number): Mask => {
    const step = source && depth < 8 ? steps.get(source.step) : undefined;
    if (!source || !step) return { name: "mask", inverted: false };
    const params: Readonly<Record<string, unknown>> = step.node.params;
    if ((starRemover(step) && isStars(source.port)) || step.tool.id === SYNTHSTAR.id) return { name: "star mask", inverted: false };
    if (step.tool.id === LIGHTNESS_MASK.id) return { name: "lightness mask", inverted: params["invert"] === true };
    if (step.tool.id === BACKGROUND_MASK.id) return { name: "sky mask", inverted: false };
    if (step.tool.id === COALESCE_FILE.id) {
      const chosen = step.tool.inputs.find((port) => has(step, port.id));
      return maskFrom(chosen ? sourcesOn(step, chosen.id)[0] : undefined, depth + 1);
    }
    const before = maskFrom(sourcesOn(step, "in_image")[0], depth + 1);
    return step.tool.id === NEG.id ? { name: before.name, inverted: !before.inverted } : before;
  };

  // --- the combined image split into a starless one and its stars, each worked on apart and then put back
  // together: a line for each part, and one for what follows (a separation whose stars are only a mask, or are
  // left, splits nothing)
  const combinedSteps = new Set<string>();
  for (const step of order) {
    if (isCombiner(step) || Object.values(step.inputs).some((sources) => sources.some((source) => combinedSteps.has(source.step))))
      combinedSteps.add(step.id);
  }
  const separates = (step: FlatStep): boolean => {
    const starless = starRemover(step)?.starless;
    const ports = read.get(step.id);
    return starless !== undefined && combinedSteps.has(step.id) && ports !== undefined && ports.has(starless) && takesStars(ports);
  };
  type Part = "Starless" | "Stars" | undefined;
  /** Where a combined step is: in which part of a separation, and after how many of them were put back together. */
  const placed = new Map<string, { part: Part; segment: number; rejoins: boolean }>();
  /**
   * The part what leaves an output is of. The Stars output of a stretch is the stars that arrived on its Stars
   * input, so of their part, whatever the image it stretches is.
   */
  const partOf = (source: FlatSource, depth: number): Part => {
    const from = steps.get(source.step);
    // (the stars of a star removal are the stars, whether or not its starless image is worked on too)
    if (from && starRemover(from) && isStars(source.port)) return "Stars";
    if (from && separates(from)) return source.port === starRemover(from)?.starless ? "Starless" : undefined;
    const [stars] = from && source.port === STARS_PORT ? sourcesOn(from, STARS_INPUT) : [];
    if (stars) return depth < 32 ? partOf(stars, depth + 1) : undefined;
    return placed.get(source.step)?.part;
  };
  for (const step of main) {
    const used = taking.get(step.id) ?? [];
    // (the stars a stretch carries along are not what its image is made of: they stay stars, `partOf`; a
    // stretch nothing but the stars is taken on from is made of them)
    const carried = new Set(sourcesOn(step, STARS_INPUT));
    const image = used.filter((source) => !carried.has(source));
    const sources = image.length > 0 ? image : used;
    const parts = new Set<Part>(sources.map((source) => partOf(source, 0)));
    const stars = starsOwn.has(step.id) || (parts.size === 1 && parts.has("Stars"));
    // before any combination only the stars are a part: a channel's starless image is the channel still
    if (stars || !combinedSteps.has(step.id)) {
      if (stars)
        placed.set(step.id, {
          part: "Stars",
          segment: Math.max(0, ...sources.map((source) => placed.get(source.step)?.segment ?? 0)),
          rejoins: false,
        });
      continue;
    }
    const segment = Math.max(0, ...sources.map((source) => placed.get(source.step)?.segment ?? 0));
    // the stars put back onto what they were taken out of, or onto an image that never had its own
    const rejoins = parts.has("Stars") && parts.size > 1;
    parts.delete(undefined);
    placed.set(step.id, { part: rejoins ? undefined : [...parts][0], segment: segment + (rejoins ? 1 : 0), rejoins });
  }

  // the weights in the headers of the frames that reach a stack: those of the last subframe selection before
  // it that wrote any where Siril reads them (a stack on the way gives one image, whose header counts the frames
  // it is made of)
  const weighing = (stack: FlatStep): FlatStep | undefined => {
    const looked = new Set<string>();
    const before = (id: string): FlatStep | undefined => {
      const step = looked.has(id) ? undefined : steps.get(id);
      looked.add(id);
      if (!step || step.tool.id === STACK.id) return undefined;
      const params: Readonly<Record<string, unknown>> = step.node.params;
      if (
        step.tool.id === SELECT_SUBFRAMES.id &&
        params["weighting"] === "keyword" &&
        String(params["weightKeyword"] ?? "")
          .trim()
          .toUpperCase() === HEADER_WEIGHT
      )
        return step;
      for (const source of madeFrom(step)) {
        const found = before(source.step);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    for (const source of sourcesOn(stack, FRAMES_PORT)) {
      const found = before(source.step);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const weightsOn = (stack: FlatStep): string | undefined => {
    const params: Readonly<Record<string, unknown>> | undefined = weighing(stack)?.node.params;
    return params && String(params["weightExpression"] ?? "").trim();
  };
  // the selections whose weights a stack says it weighs by (`integrationPhrase`: an average with rejection, by the header's number)
  const weighed = new Set<string>();
  for (const step of main) {
    const params: Readonly<Record<string, unknown>> = step.node.params;
    if (step.tool.id !== STACK.id || String(params["method"] ?? "rej") !== "rej" || params["weighting"] !== "nbstack") continue;
    const selection = weighing(step);
    if (selection) weighed.add(selection.id);
  }

  // --- the frames that reach each stack of the image's own
  const reaching = new Map<string, Keywords[]>();
  for (const step of main) if (step.tool.id === STACK.id) reaching.set(step.id, await gaveAll(sourcesOn(step, FRAMES_PORT)));

  const nothingTaken: ReadonlySet<string> = new Set();
  const wiring: Wiring = {
    has,
    channelOf,
    gradientOf,
    maskOn: (step) => maskFrom(sourcesOn(step, MASK_PORT)[0], 0),
    expressionComposite,
    taken: (step) => read.get(step.id) ?? nothingTaken,
    framesOn: (step) => reaching.get(step.id)?.length ?? 0,
    weightsOn,
    weighs: (step) => weighed.has(step.id),
    rejoins: (step) => placed.get(step.id)?.rejoins === true,
    forExpressions: (step) => {
      const by = readers.get(step.id) ?? [];
      return by.length > 0 && by.every((reader) => reader.tool.id === PM.id);
    },
  };

  // --- what was actually kept: the frames that reach each channel's stack (subframe selection and registration
  // drop frames), less those the stack left out itself, where its run says how many it stacked. The number
  // captured is remembered, so that the post can say "36 of 40 subs kept".
  for (const step of main) {
    if (step.tool.id !== STACK.id) continue;
    const [filter, ...more] = channelOf(step.id);
    const channel = filter === undefined || more.length > 0 ? undefined : channels.get(filter);
    if (!channel) continue;
    const arrived = reaching.get(step.id) ?? [];
    const results = await input.reported?.(step.id);
    const stacked = results?.kind === "integration" ? results.stacked : arrived.length;
    // (which frames a stack left out it does not say: how many is enough where they are all of one exposure)
    const alike = new Set(arrived.map(exposureOf)).size === 1;
    const kept = stacked > 0 && stacked < arrived.length && alike ? arrived.slice(0, stacked) : arrived;
    if (kept.length === 0 || kept.length >= channel.frames) continue;
    channel.rawFrames = channel.frames;
    channel.frames = kept.length;
    channel.exposures = {};
    channel.seconds = 0;
    for (const frame of kept) count(channel, frame);
  }

  // --- the calibration frames: the sets stacked into the masters, by what the frames say they are, each set
  // counted once (every channel matches the same darks again)
  const calibration = { darks: 0, flats: 0, biases: 0, flatDarks: 0 };
  const flatsPerFilter = new Map<string, number>();
  const counted = new Set<string>();
  const countSet = async (set: FlatSource, fallback: "darks" | "flats" | "biases"): Promise<void> => {
    const frames = await gave(set);
    const [first] = frames;
    if (!first) return;
    const signature = JSON.stringify(frames.map((frame) => [frame["DATE-OBS"], frame["EXPTIME"], frame["IMAGETYP"], frame["FILTER"]]));
    if (counted.has(signature)) return;
    counted.add(signature);
    const types = frames.map((frame) => String(frame["IMAGETYP"] ?? "").toLowerCase());
    let kind: keyof typeof calibration = fallback;
    if (types.every((type) => type.startsWith("bias"))) kind = "biases";
    else if (types.every((type) => type.startsWith("flat"))) kind = "flats";
    else if (types.every((type) => type.startsWith("dark")) && fallback === "flats") kind = "flatDarks";
    calibration[kind] += frames.length;
    if (kind === "flats") {
      const filter = filterName(first["FILTER"]);
      flatsPerFilter.set(filter, (flatsPerFilter.get(filter) ?? 0) + frames.length);
    }
  };
  // Only the masters the lights were calibrated with are counted from here: a master that calibrated the flats
  // (of flat darks, or of a bias) is counted with the flats, as what they were calibrated with. The flats come
  // last, so that darks the lights were calibrated with too are counted as darks.
  const lightMasters = masterProducers
    .filter(({ id }) =>
      order.some(
        (step) =>
          !masterSteps.has(step.id) &&
          step.tool.id === CALIBRATE.id &&
          MASTERS.some(({ port }) => sourcesOn(step, port).some((source) => source.step === id)),
      ),
    )
    .sort((a, b) => Number(a.port === "in_flat") - Number(b.port === "in_flat"));
  for (const { id, port } of lightMasters) {
    const master = ofTool(steps.get(id), STACK);
    if (!master) continue;
    // which input it serves says what its frames are when they do not
    const fallback = port === "in_flat" ? "flats" : port === "in_bias" ? "biases" : "darks";
    for (const source of sourcesOn(master, FRAMES_PORT)) {
      const from = ofTool(steps.get(source.step), CALIBRATE);
      if (!from) {
        await countSet(source, fallback);
        continue;
      }
      // calibrated flats: the flats, and what they were calibrated with (dark-flats, or the bias standing in for them)
      for (const flats of sourcesOn(from, FRAMES_PORT)) await countSet(flats, "flats");
      for (const masterPort of ["in_dark", "in_bias"] as const) {
        const [producer] = sourcesOn(from, masterPort);
        const stacked = producer ? ofTool(steps.get(producer.step), STACK) : undefined;
        if (!stacked) continue;
        for (const frames of sourcesOn(stacked, FRAMES_PORT)) await countSet(frames, masterPort === "in_bias" ? "biases" : "flats");
      }
    }
  }

  // --- the steps: per channel up to the combination, then the combined image (a combination fed by one filter
  // on every port, a tinted mono image, still starts the combined part).
  // Each step joins the line of the channels it descends from: one channel's own, until a combination, and
  // after one the line of the channels combined ("RGB", then "RGB + Hα", then all of them), its parts apart
  const perChannel = new Map<string, string[]>();
  const branches = new Map<string, { channel: string[]; phrases: string[]; part: Part; segment: number }>();
  // (a part of a separation, and what follows putting the parts back together, is one line whatever channels
  // join it on the way: two lines are never called the same)
  const branchOf = (filters: string[], part: Part, segment: number): { phrases: string[] } => {
    const key = part !== undefined || segment > 0 ? `\n${segment}\n${part ?? ""}` : [...filters, segment, ""].join("\n");
    const branch = branches.get(key) ?? { channel: filters, phrases: [], part, segment };
    branches.set(key, branch);
    return branch;
  };
  /** By line: the stretches its last phrase says, while that is a run of them. */
  const stretchRuns = new Map<string[], GhsSettings[]>();
  for (const step of main) {
    const phrases = phrasesOf(step, wiring);
    if (phrases.length === 0) continue;
    const filters = channelOf(step.id).sort(byFilter);
    const [filter, ...more] = filters;
    const at = placed.get(step.id);
    let list: string[];
    if (filter !== undefined && more.length === 0 && !combinedSteps.has(step.id) && at?.part === undefined) {
      list = perChannel.get(filter) ?? [];
      perChannel.set(filter, list);
    } else {
      const { part, segment } = at ?? { part: undefined, segment: 0 };
      list = branchOf(filters, part, segment).phrases;
    }
    // stretches one after the other are said once (`stretchesPhrase`); one under a mask is said by itself
    const stretch = step.tool.id === GHT.id && !wiring.has(step, MASK_PORT) ? ghsSettingsOf(step.node.params) : undefined;
    const run = stretch ? stretchRuns.get(list) : undefined;
    if (stretch && run) {
      run.push(stretch);
      list[list.length - 1] = stretchesPhrase(run);
    } else {
      for (const phrase of phrases) if (list.at(-1) !== phrase) list.push(phrase);
      if (stretch) stretchRuns.set(list, [stretch]);
      else stretchRuns.delete(list);
    }
    // the stars it carries along, where they are a part of their own: said once in their line, however many
    // stretches pass them on (a stretch of the stars' own line is said there by itself)
    const [stars] = at?.part !== "Stars" && wiring.taken(step).has(STARS_PORT) ? sourcesOn(step, STARS_INPUT) : [];
    if (stars && partOf(stars, 0) === "Stars") {
      const carried = branchOf(filters, "Stars", placed.get(stars.step)?.segment ?? 0).phrases;
      if (carried.at(-1) !== STRETCHED_ALONG) carried.push(STRETCHED_ALONG);
    }
  }
  // what every channel took: the longest chain is the spine, the others are merged into it in order, and the
  // steps they all take before the first that not all of them do are said once
  const allChannels = [...perChannel.keys()].sort(byFilter);
  const merged: { phrase: string; channels: string[] }[] = [];
  const spine = [...allChannels].sort((a, b) => (perChannel.get(b)?.length ?? 0) - (perChannel.get(a)?.length ?? 0))[0];
  if (spine !== undefined) for (const phrase of perChannel.get(spine) ?? []) merged.push({ phrase, channels: [spine] });
  for (const channel of allChannels) {
    if (channel === spine) continue;
    let from = 0;
    for (const phrase of perChannel.get(channel) ?? []) {
      const at = merged.findIndex((entry, index) => index >= from && entry.phrase === phrase);
      if (at >= 0) {
        merged[at]?.channels.push(channel);
        from = at + 1;
      } else {
        merged.splice(from, 0, { phrase, channels: [channel] });
        from++;
      }
    }
  }
  const groups: WriteupFacts["steps"] = [];
  const common = allChannels.length > 1 ? merged.findIndex((entry) => entry.channels.length < allChannels.length) : 0;
  const shared = merged.slice(0, common < 0 ? merged.length : common).map((entry) => entry.phrase);
  if (shared.length > 0) groups.push({ channel: allChannels, phrases: shared, label: "Each channel" });
  // then what each channel took on its own; channels that took the same are one line ("OIII, SII")
  const alone: { channel: string[]; phrases: string[] }[] = [];
  for (const channel of allChannels) {
    const rest = (perChannel.get(channel) ?? []).slice(shared.length);
    if (rest.length === 0) continue;
    const same = alone.find((line) => canonicalJson(line.phrases) === canonicalJson(rest));
    if (same) same.channel.push(channel);
    else alone.push({ channel: [channel], phrases: rest });
  }
  for (const line of alone) groups.push({ ...line, label: line.channel.join(", ") });
  // then the combined ones, the image of every channel last; a line of one step (the combination itself) is
  // said with the next. A separated image's parts are lines of their own ("Starless", "Stars"), and what
  // follows putting them back together is "Starless + stars".
  const imageChannels = new Set([...allChannels, ...channels.keys()]);
  const joined = [...branches.values()];
  let carried: string[] = [];
  for (const [index, branch] of joined.entries()) {
    const phrases = [...carried, ...branch.phrases];
    const last = index === joined.length - 1;
    const next = joined[index + 1];
    if (!last && phrases.length === 1 && !branch.part && !next?.part && next?.segment === branch.segment) {
      carried = phrases;
      continue;
    }
    carried = [];
    const whole =
      last ||
      branch.part !== undefined ||
      branch.segment > 0 ||
      (branch.channel.length >= imageChannels.size && branch.channel.every((filter) => imageChannels.has(filter)));
    // (stars taken from some of the channels say which; put back onto an image that was never "Starless", they join the combined one)
    const some = branch.channel.length > 0 && branch.channel.length < imageChannels.size;
    const label =
      branch.part === "Stars" && some
        ? `Stars (from ${laneName(branch.channel)})`
        : (branch.part ??
          (branch.segment > 0
            ? joined.some((other) => other.part === "Starless")
              ? "Starless + stars"
              : "Combined + stars"
            : groups.length > 0
              ? "Combined"
              : undefined));
    groups.push(whole ? { channel: [], phrases, label } : { channel: branch.channel, phrases, label: laneName(branch.channel) });
  }

  // --- the text
  const listed = [...channels.values()].sort((a, b) => byFilter(a.filter, b.filter));
  const totalSeconds = listed.reduce((sum, channel) => sum + channel.seconds, 0);
  const nights = [...new Set(listed.flatMap((channel) => channel.nights))].sort();
  const lines: string[] = [];
  // the heading, with the object's catalogue designation when it does not say it already ("Wizard Nebula (NGC 7380)")
  const catalogued = object !== undefined ? designation(object) : undefined;
  const heading = settings.title.trim() || input.workflowTitle?.trim() || catalogued || object || "Untitled";
  const squashed = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const named = catalogued === undefined || [catalogued, object ?? ""].some((name) => squashed(heading).includes(squashed(name)));
  lines.push(`**${named ? heading : `${heading} (${catalogued})`}**`, "");

  // (many nights are said as how many, from the first to the last)
  const when = nights.length > 3 ? `${nights.length} nights, ${nights[0] ?? ""} to ${nights.at(-1) ?? ""}` : nights.join(", ");
  lines.push(`**Capture${when ? ` (${when})` : ""}:**`);
  for (const channel of listed) {
    const exposures = Object.entries(channel.exposures)
      .map(([exposure, frames]) => `${frames} × ${exposure}`)
      .join(" + ");
    const kept =
      channel.rawFrames !== undefined && channel.rawFrames > channel.frames ? ` — ${channel.frames} of ${channel.rawFrames} subs kept` : "";
    const what = exposures ? `${exposures} of ${channel.filter}` : `${channel.frames} frames of ${channel.filter}`;
    lines.push(`- ${what}${channel.seconds ? ` (${duration(channel.seconds)})` : ""}${kept}`);
  }
  if (listed.length > 1 && totalSeconds) lines.push(`- Total integration: ${duration(totalSeconds)}`);
  const frames: string[] = [];
  if (calibration.darks) frames.push(`${calibration.darks} darks`);
  if (calibration.biases) frames.push(`${calibration.biases} biases`);
  if (calibration.flats) {
    const each = [...flatsPerFilter.values()];
    const same = each.length > 1 && each.every((flats) => flats === each[0]);
    frames.push(
      `${same ? `${each[0]} flats per filter` : `${calibration.flats} flats`}${calibration.flatDarks > 0 ? ` with ${calibration.flatDarks} flat darks` : ""}`,
    );
  }
  lines.push(`- Calibration: ${frames.length > 0 ? frames.join(", ") : "none"}`);

  const [first] = listed;
  const sensor = [
    camera,
    first?.gain !== undefined ? `gain ${rounded(first.gain)}` : "",
    first?.offset !== undefined ? `offset ${rounded(first.offset)}` : "",
    first?.temp !== undefined ? `sensor at ${rounded(first.temp).replace("-", "−")} °C` : "",
    first?.binning && Number(first.binning) !== 1 ? `bin ${first.binning}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const gear: string[] = [];
  if (settings.telescope.trim()) gear.push(settings.telescope.trim());
  // the image scale the frames were taken at (XPIXSZ is of the binned pixel)
  const scale = Number(focalLength) > 0 && Number(pixelSize) > 0 ? (206.265 * Number(pixelSize)) / Number(focalLength) : undefined;
  if (focalLength) gear.push(`${rounded(focalLength)} mm focal length${scale ? ` (${scale.toFixed(2)}″/px)` : ""}`);
  if (sensor) gear.push(sensor);
  if (settings.mount.trim()) gear.push(settings.mount.trim());
  if (gear.length > 0) lines.push("", `**Equipment:** ${gear.join("; ")}`);

  lines.push("", `**Processing${input.software ? ` (${input.software})` : ""}:**`);
  for (const group of groups) {
    const phrases = group.phrases.join(", ");
    lines.push(`- ${group.label ? `${group.label}: ${phrases}` : capitalized(phrases)}`);
  }
  if (settings.notes.trim()) lines.push("", settings.notes.trim());

  return {
    markdown: lines.filter((line, index) => !(line === "" && lines[index - 1] === "")).join("\n"),
    facts: { object, camera, focalLength, pixelSize, channels: listed, totalSeconds, nights, calibration, steps: groups },
  };
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

/**
 * The write-up as plain HTML, for pasting into an editor that then keeps its headings and lists. Only the
 * Markdown this module writes is understood: a bold title line, `**Label:** text` lines, `- ` bullets, `N. `
 * numbered steps, plain lines, blank lines between blocks. Everything is escaped first; no attributes, no styles.
 */
export function writeupHtml(markdown: string): string {
  const escaped = (text: string): string => text.replace(/[&<>"]/g, (character) => HTML_ESCAPES[character] ?? character);
  const inline = (text: string): string => escaped(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  const out: string[] = [];
  let list: "ul" | "ol" | undefined;
  const close = (): void => {
    if (list) out.push(`</${list}>`);
    list = undefined;
  };
  for (const raw of markdown.split("\n")) {
    const line = raw.trimEnd();
    if (!line) {
      close();
      continue;
    }
    const item = /^- (.*)$/.exec(line) ?? /^\d+\. (.*)$/.exec(line);
    if (item) {
      const kind = line.startsWith("- ") ? "ul" : "ol";
      if (list !== kind) {
        close();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline(item[1] ?? "")}</li>`);
      continue;
    }
    close();
    if (/^\*\*[^*]+\*\*$/.test(line) && out.length === 0) out.push(`<h3>${escaped(line.slice(2, -2))}</h3>`);
    else out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join("\n");
}

/** The write-up of what is connected to a Write-up step: the text as Markdown and as HTML, and the facts it was made from. */
export async function writeup(input: WriteupInput): Promise<Writeup> {
  const { markdown, facts } = await describe(input);
  return { markdown, html: writeupHtml(markdown), facts };
}
