// The lines Siril is given for a step of a Siril tool (siril.ts): `sirilScript` makes them from the step's
// settings and from what is known of the images that arrive. Nothing here runs anything or reads a file.
//
// How the lines are run (the worker's "siril"): in a directory of its own the image on `in_image` is
// `image.fit` and every other image that arrives is `<port id>.fit` (or the name the script gives it, `staged`);
// `image` is loaded (unless the script says `load: false`), the lines are run, and what is then loaded is saved as `result.fit` (unless the script names
// the file its commands wrote, `result`). Files the commands leave beside it go out on other ports (`extras`).
// A mask is no business of the script: the worker blends the result with the image through it afterwards.
// Nor is a part of the effect that Siril has no argument for: the script says what share of the result is kept
// (`weight`), and the worker blends by it, multiplied with the mask where one is connected.
//
// Everything is as Siril 1.4.4 was found to take it, which is not always as its help says: an angle of
// rotation from 0 to 360 and never 0, the centre of a plate solution before any option, `rmgreen` leaving the
// image alone unless its amount is said, the lower tolerance of `-bgtol=` without its sign, a local intensity
// of `ght` from 0 and not from −5, `wavelet` counting what is left over as a layer. Where Siril cannot do what
// the settings ask, `sirilScript` throws an Error that says what to change.
//
// A script that has nothing to do has no lines: the image is then loaded and saved as it is.
//
// Which way up: a crop's top and the sense of a rotation are those of the image as Siril shows it, and the
// worker sees to it that this is the way the app shows it too (it turns the image over for these commands).
import type { ChannelStatistics } from "../picture/values.ts";
import { isBoolean, isNumber, isString } from "../validator.ts";
import type { SirilTool } from "./definition.ts";
import { fieldValidator, type FieldDefinition } from "./field.ts";
import {
  appliedTo,
  automaticProblem,
  automaticSummary,
  blackPointIsAutomatic,
  ghsSettingsOf,
  isLuminance,
  resolvedGhs,
  stretchIsAutomatic,
  type Applied,
  type GhsSettings,
} from "./ghs.ts";
import { commandExpression, expressionsOf, parseParameters, PM_IMAGES, pmImage, withParameters, type PmSettings } from "./sirilpm.ts";
import { namedImages, pmError, type PmImageInfo } from "./sirilpm-evaluate.ts";
import { isIdentityLevels, levelsProblem, mtfSettingsOf, stretchedChannels } from "./mtf.ts";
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
} from "./siril.ts";
import { STARS_IN, starsLuminanceOf, starsProblem, stretchesStars } from "./stretchstars.ts";

export type { ChannelStatistics };

export interface ScriptContext {
  /** The input ports on which an image arrives; its file is `<port id>.fit` (`in_image` is `image.fit`). */
  readonly connected: ReadonlySet<string>;
  /** The size of the image on in_image; absent only when the script is built for display. */
  readonly image?: { readonly width: number; readonly height: number; readonly channels: number };
  /** Per-channel statistics of the image on in_image at full size, given only to tools that ask (needsStatistics). */
  readonly statistics?: readonly ChannelStatistics[];
  /** The size of the image on each other input port that has one, where it is known (the images of Pixel math). */
  readonly others?: Readonly<Record<string, { readonly width: number; readonly height: number; readonly channels: number }>>;
  /** The output ports a line leaves (`FlatStep.read`), for a tool that makes an extra output only for one; none where absent. */
  readonly read?: ReadonlySet<string>;
}

/**
 * A script of Siril's own (Python) that the lines run with `pyscript`. Siril goes on with the next line after a
 * script that failed, and the image is then as it was: so the worker tells by what the script says, and by the
 * files it should have written (the `extras`), whether it did its work, and otherwise fails the step with the
 * script's own words (server/worker/pyscripts.py).
 */
export interface PyScript {
  /** Its file, as `pyscript` is given it: Siril finds it among its scripts. */
  readonly name: string;
  /** What its lines begin with: `StarNet: `. */
  readonly speaker: string;
  /** What it says once its work is done (any one of them is enough). */
  readonly done: readonly string[];
  /** The program the script runs and the app's Siril configuration may name, given to it by the worker as `--exe=<path>`. */
  readonly program?: "starnet";
}

export interface SirilScript {
  /** Run after `load image`. A line that starts with `#` is a remark, which Siril passes over. */
  readonly lines: readonly string[];
  /** Nothing is loaded first: the tool has no in_image. */
  readonly load?: false;
  /** The file (with .fit) the commands write as out_image; without it, what is loaded at the end is saved as `result.fit`. */
  readonly result?: string;
  /** The names (without .fit) the images of these input ports are put in the directory under, in place of `image` and `<port>`. */
  readonly staged?: readonly { readonly port: string; readonly name: string }[];
  /** Other files the commands leave in the directory, by the output port each leaves on; `required`: a step without it has failed. */
  readonly extras?: readonly { readonly port: string; readonly file: string; readonly required?: true }[];
  /** The script of Siril's own the lines run, if they run one. */
  readonly pyscript?: PyScript;
  /** What the commands were worked out from the image, in words, for the step's line of status (an automatic stretch). */
  readonly message?: string;
  /**
   * The share of the result that is kept, above 0 and below 1, the image that arrived making up the rest: a blend
   * the worker does after the commands, as through a mask of that one level, multiplied with the step's mask
   * where one is connected (server/worker/masking.py). Absent, the result is kept whole. For an effect Siril
   * applies in full whatever it is told (rmgreen's neutral types).
   */
  readonly weight?: number;
  /**
   * The stars on in_stars are to be given the curve the image is given, and leave on out_stars
   * (shared/src/tool/stretchstars.ts): the worker runs the same lines again on the image and on the image with
   * the stars screened onto it, and unscreens the one from the other (server/worker/stretchstars.py).
   * `luminance`: their colour is kept. `replay: "mtf"`: the lines find their curve in the image (Siril's
   * autostretch), so the second run is given, as `mtf`, the numbers Siril said it applied the first time.
   */
  readonly stars?: { readonly luminance: boolean; readonly replay?: "mtf" };
}

type Params = Readonly<Record<string, unknown>>;
type Builder = (settings: Settings, context: ScriptContext, params: Params) => SirilScript;

// ---- Reading settings, writing arguments ----

/** The settings of a step by id, each at its default where the step holds none or something its field does not take. */
interface Settings {
  number(id: string): number;
  flag(id: string): boolean;
  text(id: string): string;
}

function settingsOf(tool: SirilTool, params: Params): Settings {
  const fields: Readonly<Record<string, FieldDefinition>> = tool.fields;
  const value = (id: string): unknown => {
    const field = Object.hasOwn(fields, id) ? fields[id] : undefined;
    if (field === undefined) throw new Error(`${tool.name} has no setting "${id}"`);
    const held: unknown = Object.hasOwn(params, id) ? params[id] : undefined;
    return held !== undefined && fieldValidator(field)(held) ? held : field.default;
  };
  const wrong = (id: string, kind: string): Error => new Error(`The setting "${id}" of ${tool.name} is not ${kind}`);
  return {
    number: (id) => {
      const held = value(id);
      if (!isNumber(held) || !Number.isFinite(held)) throw wrong(id, "a number");
      return held;
    },
    flag: (id) => {
      const held = value(id);
      if (!isBoolean(held)) throw wrong(id, "a switch");
      return held;
    },
    text: (id) => {
      const held = value(id);
      if (!isString(held)) throw wrong(id, "a text");
      return held;
    },
  };
}

/** A number as an argument of a Siril command: as many decimals as it has, up to twelve, and never an exponent. */
export function sirilNumber(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`${value} is not a number Siril can be given`);
  const fixed = value.toFixed(12);
  const trimmed = fixed.replace(/0+$/, "").replace(/\.$/, "");
  return trimmed === "-0" ? "0" : trimmed;
}
const n = sirilNumber;

/** An argument that holds a name as Siril's own lists have it: quoted whole, since such names have spaces in them. */
function named(option: string, name: string): string[] {
  const text = name.trim();
  if (text === "") return [];
  if (/["\r\n]/.test(text))
    throw new Error(`A name given to Siril cannot hold a quotation mark or a line break (got ${JSON.stringify(text)})`);
  return [`"-${option}=${text}"`];
}

const joined = (...parts: readonly (string | false | undefined)[]): string =>
  parts.filter((part): part is string => typeof part === "string" && part !== "").join(" ");

/** Whether the image is a colour one; taken to be where nothing is known of it (a script built for display). */
const isColour = (context: ScriptContext): boolean => context.image === undefined || context.image.channels >= 3;

function colourOnly(name: string, context: ScriptContext): void {
  if (!isColour(context)) throw new Error(`${name} needs a colour image, and this one has a single channel`);
}

function needsLine(context: ScriptContext, port: string, what: string): void {
  if (!context.connected.has(port)) throw new Error(`Nothing arrives on ${what}: connect an image to it`);
}

/** The limit magnitude as Siril takes it: a magnitude, or a shift of the one it works out. */
function limitMagnitude(text: string): string[] {
  const value = text.trim();
  if (value === "") return [];
  if (!/^[+-]?\d+(\.\d+)?$/.test(value)) {
    throw new Error(`The limit magnitude is a number like 14, or a shift like +1 or -1.5 (got ${JSON.stringify(value)})`);
  }
  return [`-limitmag=${value}`];
}

/** Siril's `-bgtol=lower,upper`: both as so many sigma, the lower one without its sign (2.8,2 is from −2.8 to +2). */
function backgroundTolerance(settings: Settings): string {
  return `-bgtol=${n(settings.number("backgroundToleranceLow"))},${n(settings.number("backgroundToleranceHigh"))}`;
}

// ---- Stretch ----

/** Siril's -clipmode=, from a setting that holds one of its values (rgbblend, Siril's own default, otherwise). */
const clipMode = (value: string): string =>
  `-clipmode=${["clip", "rescale", "rgbblend", "globalrescale"].includes(value) ? value : "rgbblend"}`;

/** Siril's stretch strength (`-D=`) ends here. */
const LARGEST_STRENGTH = 10;

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The channels argument of Siril's stretches: none for all of them. */
const channelsArgument = (applied: Applied): string | undefined =>
  applied.channels.length === 3 || applied.channels.length === 0 ? undefined : applied.channels.map((index) => "RGB"[index]).join("");

/**
 * The colour model and the channels as arguments of ght and modasinh, as Siril applies them (`appliedTo` in
 * ghs.ts): nothing for a greyscale image, to which the curve is applied as it is.
 */
function colourArguments(settings: GhsSettings, colour: boolean): string {
  if (!colour) return "";
  const applied = appliedTo(settings, 3);
  const model = applied.model;
  return joined(isLuminance(model) && clipMode(settings.clipMode), `-${model}`, channelsArgument(applied));
}

/** linstretch: the black point, of the channels chosen or of the saturation. */
function linearStretch(settings: GhsSettings, colour: boolean): string[] {
  const black = settings.blackPoint;
  if (black === 0) return [];
  if (black >= 1) throw new Error("A black point of 1 leaves nothing of the image: set it below 1");
  if (!colour) return [`linstretch -BP=${n(black)}`];
  const applied = appliedTo(settings, 3);
  return [joined(`linstretch -BP=${n(black)}`, applied.model === "sat" && "-sat", channelsArgument(applied))];
}

const ght: Builder = (settings, context, params) => {
  const script = stretch(settings, context, params);
  // (what an automatic stretch found in the image: nobody sees it otherwise)
  const found = context.statistics === undefined ? undefined : automaticSummary(ghsSettingsOf(params), context.statistics);
  return found === undefined ? script : { ...script, message: found };
};

const stretch: Builder = (_settings, context, params) => {
  const asked = ghsSettingsOf(params);
  const colour = isColour(context);
  const automatic = blackPointIsAutomatic(asked) || stretchIsAutomatic(asked);
  let settings = asked;
  if (automatic) {
    const problem = automaticProblem(asked, context.image?.channels ?? 1);
    if (problem !== undefined) throw new Error(capitalised(problem));
    if (context.statistics === undefined) {
      if (context.image !== undefined)
        throw new Error("The automatic settings of this stretch go by the statistics of the image, which were not given");
      return {
        lines: [
          blackPointIsAutomatic(asked)
            ? "# linstretch: the black point is found from the image when the step is run"
            : "# the symmetry point and the strength are found from the image when the step is run",
        ],
      };
    }
    settings = resolvedGhs(asked, context.statistics);
  }
  if (settings.stretch === "linstretch") return { lines: linearStretch(settings, colour) };
  // (Siril refuses -D=0: no stretch is no command)
  if (settings.strength === 0) return { lines: [] };
  if (settings.strength > LARGEST_STRENGTH) {
    throw new Error(
      automatic
        ? `The sky is too dark for one stretch to take it to the target background: it would need a strength of ${n(settings.strength)}, and Siril's ends at ${LARGEST_STRENGTH}. Lower the target background, or stretch in two steps`
        : `Siril's stretch strength ends at ${LARGEST_STRENGTH} (got ${n(settings.strength)}): stretch in two steps`,
    );
  }
  const generalised = settings.stretch === "ght";
  const curve = joined(
    `-D=${n(settings.strength)}`,
    generalised && `-B=${n(settings.intensity)}`,
    `-LP=${n(settings.shadowsLinearTo)}`,
    `-SP=${n(settings.symmetryPoint)}`,
    `-HP=${n(settings.highlightsLinearFrom)}`,
  );
  return { lines: [joined(settings.inverse ? `inv${settings.stretch}` : settings.stretch, curve, colourArguments(settings, colour))] };
};

const mtf: Builder = (_settings, context, params) => {
  const settings = mtfSettingsOf(params);
  // (of a greyscale image Siril stretches its one channel only where R is among the channels)
  if (isIdentityLevels(settings) || stretchedChannels(settings.channels, context.image?.channels ?? 3).length === 0) return { lines: [] };
  const problem = levelsProblem(settings);
  if (problem !== undefined) throw new Error(capitalised(problem));
  const { low, mid, high, channels } = settings;
  return { lines: [joined(`mtf ${n(low)} ${n(mid)} ${n(high)}`, channels !== "all" && channels)] };
};

const autostretch: Builder = (settings) => ({
  lines: [
    joined("autostretch", settings.flag("linked") && "-linked", n(settings.number("shadowsClip")), n(settings.number("targetBackground"))),
  ],
});

const autoghs: Builder = (settings) => ({
  lines: [
    joined(
      "autoghs",
      settings.flag("linked") && "-linked",
      n(settings.number("shadowsClip")),
      // (Siril's argument is D itself; the setting is ln(D + 1), as the stretch factor of the other stretch)
      n(Math.expm1(settings.number("stretchFactor"))),
      `-b=${n(settings.number("localIntensity"))}`,
      `-hp=${n(settings.number("highlightProtection"))}`,
      `-lp=${n(settings.number("shadowProtection"))}`,
      clipMode(settings.text("clipMode")),
    ),
  ],
});

// (Siril's -clipmode= is left alone: in 1.4.4 `rescale` returns the image unchanged, and the others all clip)
const asinh: Builder = (settings) => ({
  lines: [joined("asinh", settings.flag("human") && "-human", n(settings.number("stretch")), n(settings.number("blackPoint")))],
});

// ---- Background ----

const subsky: Builder = (settings) => {
  const rbf = settings.text("model") === "rbf";
  return {
    lines: [
      joined(
        "subsky",
        rbf ? "-rbf" : n(settings.number("degree")),
        settings.flag("dither") && "-dither",
        `-samples=${n(settings.number("samples"))}`,
        `-tolerance=${n(settings.number("tolerance"))}`,
        rbf && `-smooth=${n(settings.number("smoothing"))}`,
      ),
    ],
  };
};

// ---- Colour ----

const pcc: Builder = (settings, context) => {
  colourOnly("Photometric colour calibration", context);
  const catalogue = settings.text("catalogue");
  return {
    lines: [
      joined(
        "pcc",
        ...limitMagnitude(settings.text("limitMagnitude")),
        catalogue !== "auto" && `-catalog=${catalogue}`,
        backgroundTolerance(settings),
      ),
    ],
  };
};

/** A name the calibration cannot do without: Siril goes on without the curve of what is not named, and says nothing. */
function required(option: string, name: string, what: string): string[] {
  if (name.trim() === "") {
    throw new Error(
      `Spectrophotometric colour calibration needs ${what}, named as Siril lists it (in Siril's console: spcc_list monosensor, redfilter, greenfilter, bluefilter, oscsensor, oscfilter, osclpf)`,
    );
  }
  return named(option, name);
}

/**
 * Whether Siril takes the names of a mono sensor and its filters, or those of a colour camera, is a setting of
 * its own (`photometry.is_mono`) and not what its command is given, and the low-pass filter of a DSLR counts
 * only with another (`photometry.is_dslr`): the script sets both, each time, before the command.
 */
const spcc: Builder = (settings, context) => {
  colourOnly("Spectrophotometric colour calibration", context);
  const mono = settings.text("sensorType") === "mono";
  const narrowband = settings.flag("narrowband");
  const lowPass = settings.text("oscLowPassFilter");
  // (narrowband filters are said by their wavelengths, and the named ones are then passed over)
  const filter = (option: string, name: string, what: string): string[] => (narrowband ? [] : required(option, name, what));
  const equipment = mono
    ? [
        ...required("monosensor", settings.text("monoSensor"), "the sensor"),
        ...filter("rfilter", settings.text("redFilter"), "the red filter"),
        ...filter("gfilter", settings.text("greenFilter"), "the green filter"),
        ...filter("bfilter", settings.text("blueFilter"), "the blue filter"),
      ]
    : [
        ...required("oscsensor", settings.text("oscSensor"), "the sensor"),
        ...(narrowband ? [] : named("oscfilter", settings.text("oscFilter"))),
        ...named("osclpf", lowPass),
      ];
  const bands = narrowband
    ? [
        "-narrowband",
        `-rwl=${n(settings.number("redWavelength"))}`,
        `-rbw=${n(settings.number("redBandwidth"))}`,
        `-gwl=${n(settings.number("greenWavelength"))}`,
        `-gbw=${n(settings.number("greenBandwidth"))}`,
        `-bwl=${n(settings.number("blueWavelength"))}`,
        `-bbw=${n(settings.number("blueBandwidth"))}`,
      ]
    : [];
  // (the pressure is the one at the site: Siril 1.4.4 refuses the `-slp=` its help offers for the one at sea level)
  const atmosphere = settings.flag("atmosphericCorrection")
    ? ["-atmos", `-obsheight=${n(settings.number("observerHeight"))}`, `-pressure=${n(settings.number("pressure"))}`]
    : [];
  const catalogue = settings.text("catalogue");
  return {
    lines: [
      `set photometry.is_mono=${mono}`,
      ...(mono ? [] : [`set photometry.is_dslr=${lowPass.trim() !== ""}`]),
      joined(
        "spcc",
        ...limitMagnitude(settings.text("limitMagnitude")),
        catalogue !== "auto" && `-catalog=${catalogue}`,
        ...equipment,
        ...named("whiteref", settings.text("whiteReference")),
        ...bands,
        backgroundTolerance(settings),
        ...atmosphere,
      ),
    ],
  };
};

/** Siril's numbers for the protection types of rmgreen. */
const PROTECTION_TYPES: Readonly<Record<string, number>> = { averageNeutral: 0, maximumNeutral: 1, maximumMask: 2, additiveMask: 3 };

const rmgreen: Builder = (settings, context) => {
  colourOnly("Remove green noise", context);
  const type = PROTECTION_TYPES[settings.text("type")] ?? 0;
  const command = joined("rmgreen", !settings.flag("preserveLightness") && "-nopreserve", String(type));
  const amount = settings.number("amount");
  if (amount === 0) return { lines: [] };
  // (Siril 1.4.4 applies the neutral types in full whatever amount is said: part of the effect is the result
  // blended with the image that arrived, by the worker)
  if (type < 2) return amount < 1 ? { lines: [command], weight: amount } : { lines: [command] };
  // (the amount is always said: left out, Siril 1.4.4 takes it to be 0 for the mask types)
  return { lines: [`${command} ${n(amount)}`] };
};

const HUE_RANGES: Readonly<Record<string, number>> = {
  pinkToOrange: 0,
  orangeToYellow: 1,
  yellowToCyan: 2,
  cyan: 3,
  cyanToMagenta: 4,
  magentaToPink: 5,
  all: 6,
};

const satu: Builder = (settings, context) => {
  colourOnly("Saturation", context);
  const amount = settings.number("amount");
  if (amount === 0) return { lines: [] };
  return { lines: [`satu ${n(amount)} ${n(settings.number("backgroundFactor"))} ${HUE_RANGES[settings.text("hueRange")] ?? 6}`] };
};

const linearMatch: Builder = (settings, context) => {
  needsLine(context, "in_reference", "Reference");
  const low = settings.number("low");
  const high = settings.number("high");
  if (!(high > low)) throw new Error("Linear match: the upper limit of the reference pixels must be above the lower one");
  return { lines: [`linear_match in_reference ${n(low)} ${n(high)}`] };
};

const unpurple: Builder = (settings, context) => {
  colourOnly("Remove purple fringing", context);
  return {
    lines: [
      joined(
        "unpurple",
        settings.flag("starMask") && "-starmask",
        `-blue=${n(settings.number("blue"))}`,
        `-thresh=${n(settings.number("threshold"))}`,
      ),
    ],
  };
};

const neg: Builder = () => ({ lines: ["neg"] });

const ccm: Builder = (settings, context) => {
  colourOnly("Colour correction matrix", context);
  const elements = ["m00", "m01", "m02", "m10", "m11", "m12", "m20", "m21", "m22"].map((id) => n(settings.number(id)));
  return { lines: [joined("ccm", ...elements, n(settings.number("gamma")))] };
};

// ---- Channels ----

/**
 * The file a combination takes for a channel: the image as it arrived, or with a weight other than 1 a copy
 * multiplied by it (and cut off at white, as the editor's picture of the combination is), made by `lines`.
 */
function weighted(port: string, factor: number, lines: string[]): string {
  if (factor === 1) return port;
  const name = `weighted_${port.slice("in_".length)}`;
  // (Siril's fmul takes no 0: a weight of 0 is the image less itself, as a channel with no image is)
  lines.push(`load ${port}`, factor === 0 ? `isub ${port}` : `fmul ${n(factor)}`);
  if (factor > 1) lines.push("limit -clip");
  lines.push(`save ${name}`);
  return name;
}

const CHANNEL_PORTS = [
  { port: "in_r", weight: "kR", label: "R" },
  { port: "in_g", weight: "kG", label: "G" },
  { port: "in_b", weight: "kB", label: "B" },
] as const;

/** The file that stands for a channel nothing arrives on: black, of the size of the images that do. */
const BLACK = "black";

/**
 * The files of R, G and B for a combination: each image that arrives, weighted, and for a channel nothing
 * arrives on a black image of the size of the first that does (that image less itself: Siril's `fmul` takes no
 * 0), so that two
 * channels, or one, make a colour image whose other channels are empty. `present` are the channels with a line:
 * at least one.
 */
function channelFiles(settings: Parameters<Builder>[0], present: readonly (typeof CHANNEL_PORTS)[number][], lines: string[]): string[] {
  const [first] = present;
  if (first && present.length < CHANNEL_PORTS.length) lines.push(`load ${first.port}`, `isub ${first.port}`, `save ${BLACK}`);
  return CHANNEL_PORTS.map((channel) =>
    present.includes(channel) ? weighted(channel.port, settings.number(channel.weight), lines) : BLACK,
  );
}

const rgbcomp: Builder = (settings, context) => {
  const present = CHANNEL_PORTS.filter(({ port }) => context.connected.has(port));
  if (present.length === 0) throw new Error("Nothing arrives on R, G or B: connect an image to at least one of them");
  const lines: string[] = [];
  const files = channelFiles(settings, present, lines);
  lines.push(`rgbcomp ${files.join(" ")} -out=result`);
  return { lines, load: false, result: "result.fit" };
};

const lrgb: Builder = (settings, context) => {
  needsLine(context, "in_l", "L");
  const colourImage = context.connected.has("in_rgb");
  const channels = CHANNEL_PORTS.filter(({ port }) => context.connected.has(port));
  if (colourImage && channels.length > 0) {
    throw new Error(
      "LRGB combination takes its colour from the colour image or from R, G and B, not from both: disconnect one or the other",
    );
  }
  if (!colourImage && channels.length === 0) {
    throw new Error("LRGB combination needs its colour: connect a colour image, or an image to at least one of R, G and B");
  }
  const lines: string[] = [];
  const luminance = weighted("in_l", settings.number("kL"), lines);
  const colour = colourImage ? "in_rgb" : channelFiles(settings, channels, lines).join(" ");
  lines.push(`rgbcomp -lum=${luminance} ${colour} -out=result`);
  return { lines, load: false, result: "result.fit" };
};

const split: Builder = (settings, context) => {
  colourOnly("Channel extraction", context);
  const space = settings.text("space");
  return {
    lines: [joined("split channel_r channel_g channel_b", space !== "rgb" && `-${space}`)],
    extras: [
      { port: "out_r", file: "channel_r.fit" },
      { port: "out_g", file: "channel_g.fit" },
      { port: "out_b", file: "channel_b.fit" },
    ],
  };
};

// (the files of the next four are named by Siril, after the image that is loaded: `image`)
const extractHa: Builder = (settings) => ({
  lines: [joined("extract_Ha", settings.flag("upscale") && "-upscale")],
  result: "Ha_image.fit",
});

const extractHaOiii: Builder = (settings) => {
  const resample = settings.text("resample");
  return {
    lines: [joined("extract_HaOIII", resample !== "none" && `-resample=${resample}`)],
    extras: [
      { port: "out_ha", file: "Ha_image.fit" },
      { port: "out_oiii", file: "OIII_image.fit" },
    ],
  };
};

const extractGreen: Builder = () => ({ lines: ["extract_Green"], result: "Green_image.fit" });

const splitCfa: Builder = () => ({
  lines: ["split_cfa"],
  extras: [0, 1, 2, 3].map((index) => ({ port: `out_cfa${index}`, file: `CFA${index}_image.fit` })),
});

const mergeCfa: Builder = (settings, context) => {
  const ports = [0, 1, 2, 3].map((index) => `in_cfa${index}`);
  ports.forEach((port, index) => needsLine(context, port, `CFA ${index}`));
  return { lines: [`merge_cfa ${ports.join(" ")} ${settings.text("bayerPattern")}`], load: false };
};

// ---- Pixel math ----

const RGB = ["r", "g", "b"] as const;

/**
 * Siril's `pm`, with the expressions as the step's editor checked them (sirilpm.ts): the spaces taken out, the
 * parameters put in, and each image named as a file, `$I1$`, the image on in_image staged as I1.fit and the one on
 * in_i<n> as I<n>.fit. One `pm` where there is one expression and the images it names are all of one channel or
 * all of three (Siril refuses them mixed). Otherwise, an expression for each channel or images of one channel
 * and of three together: each colour image named is split into its channels (`split I2 I2_r I2_g I2_b`), each
 * channel of the result is a `pm` of its own that names a channel's file of each colour image and an image of
 * one channel as it is, and `rgbcomp` puts the three together; with "Rescale" that colour result is rescaled by
 * one more `pm`, so that its least and greatest samples are those of all three channels, as Siril's dialog has
 * them. Throws what the editor says is wrong.
 */
const pm: Builder = (held, context) => {
  const settings: PmSettings = {
    expression: held.text("expression"),
    singleExpression: held.flag("singleExpression"),
    expressionRed: held.text("expressionRed"),
    expressionGreen: held.text("expressionGreen"),
    expressionBlue: held.text("expressionBlue"),
    parameters: held.text("parameters"),
    rescale: held.flag("rescale"),
    rescaleLow: held.number("rescaleLow"),
    rescaleHigh: held.number("rescaleHigh"),
  };
  // (the image the step works on is there where its size is known, whatever `connected` says)
  const connected = new Set(
    PM_IMAGES.filter((image) => context.connected.has(image.port) || (image.port === "in_image" && context.image !== undefined)).map(
      (image) => image.name,
    ),
  );
  const sizes: Record<string, PmImageInfo> = {};
  for (const image of PM_IMAGES) {
    const size = image.port === "in_image" ? context.image : context.others?.[image.port];
    if (size && connected.has(image.name)) sizes[image.name] = size;
  }
  const error = pmError(settings, { connected, images: sizes });
  if (error !== undefined) throw new Error(error);
  const { parameters } = parseParameters(settings.parameters);
  const texts = expressionsOf(settings).map(({ source }) => withParameters(source, parameters).text);
  const named = namedImages(settings);
  const staged = named.flatMap((name) => {
    const port = pmImage(name)?.port;
    return port === undefined ? [] : [{ port, name }];
  });
  const counts = named.map((name) => sizes[name]?.channels);
  const colour = (name: string): boolean => (sizes[name]?.channels ?? 1) >= 3;
  const rescale = settings.rescale ? ` -rescale ${n(settings.rescaleLow)} ${n(settings.rescaleHigh)}` : "";
  const [single] = texts;
  if (settings.singleExpression && single !== undefined && counts.every((count) => count === counts[0])) {
    return { lines: [`pm "${commandExpression(single, (name) => name)}"${rescale}`], load: false, staged };
  }
  const lines: string[] = [];
  for (const name of named.filter(colour)) lines.push(`load ${name}`, `split ${RGB.map((c) => `${name}_${c}`).join(" ")}`);
  RGB.forEach((c, channel) => {
    const text = settings.singleExpression ? single : texts[channel];
    lines.push(`pm "${commandExpression(text ?? "", (name) => (colour(name) ? `${name}_${c}` : name))}"`, `save pm_${c}`);
  });
  lines.push(`rgbcomp ${RGB.map((c) => `pm_${c}`).join(" ")} -out=pm_rgb`);
  if (rescale === "") return { lines, load: false, staged, result: "pm_rgb.fit" };
  lines.push("load pm_rgb", `pm "$pm_rgb$"${rescale}`);
  return { lines, load: false, staged };
};

// ---- Noise reduction ----

const denoise: Builder = (settings) => {
  const method = settings.text("method");
  return {
    lines: [
      joined(
        "denoise",
        !settings.flag("cosmetic") && "-nocosmetic",
        `-mod=${n(settings.number("modulation"))}`,
        method === "vst" && "-vst",
        method === "da3d" && "-da3d",
        method === "sos" && `-sos=${n(settings.number("sosIterations"))} -rho=${n(settings.number("sosRho"))}`,
        settings.flag("independentChannels") && "-indep",
      ),
    ],
  };
};

const fmedian: Builder = (settings) => ({ lines: [`fmedian ${settings.text("kernelSize")} ${n(settings.number("modulation"))}`] });

/**
 * What Siril 1.4.4's guided filter divides its sigma by: 65535 for an image of one channel and 255 for a colour
 * one (seen: the same smoothing of the same noise at 5000 and at 20). The setting is in the image's own range.
 */
const EPF_SIGMA_SCALE = { mono: 65535, colour: 255 } as const;

const epf: Builder = (settings, context) => {
  const scale = context.image !== undefined && context.image.channels >= 3 ? EPF_SIGMA_SCALE.colour : EPF_SIGMA_SCALE.mono;
  // (none of the filter's result is the image as it arrived, and Siril refuses an amount of 0)
  if (settings.number("modulation") === 0) return { lines: [] };
  return {
    lines: [
      joined(
        "epf -guided",
        `-d=${n(settings.number("diameter"))}`,
        `-si=${n(Number((settings.number("intensitySigma") * scale).toFixed(4)))}`,
        `-mod=${n(settings.number("modulation"))}`,
        context.connected.has("in_guide") && "-guideimage=in_guide",
      ),
    ],
  };
};

const gauss: Builder = (settings) => ({ lines: [`gauss ${n(settings.number("sigma"))}`] });

// ---- Sharpening ----

/** The makepsf line: the PSF on the port if one arrives, or else the one the settings describe. */
function psfLine(settings: Settings, context: ScriptContext): string {
  if (context.connected.has("in_psf")) return "makepsf load in_psf";
  const size = settings.number("psfSize");
  if (size > 0 && size % 2 === 0) throw new Error(`The PSF size must be odd (got ${size}): Siril centres the PSF on a pixel`);
  const sized = size > 0 && `-ks=${n(size)}`;
  switch (settings.text("psf")) {
    case "blind": {
      const l0 = settings.text("blindMethod") === "l0";
      return joined(
        "makepsf blind",
        l0 ? "-l0" : "-si",
        l0 && settings.flag("multiscale") && "-multiscale",
        l0 && `-lambda=${n(settings.number("lambda"))}`,
        sized,
      );
    }
    case "manual": {
      const fwhm = `-fwhm=${n(settings.number("fwhm"))}`;
      const shape = `-angle=${n(settings.number("angle"))} -ratio=${n(settings.number("ratio"))}`;
      const focalLength = settings.number("focalLength");
      const pixelSize = settings.number("pixelSize");
      if (pixelSize > 0 && pixelSize < 1)
        throw new Error(`Siril takes a pixel size from 1 to 30 µm for an Airy disc (got ${n(pixelSize)})`);
      switch (settings.text("profile")) {
        case "moffat":
          return joined("makepsf manual -moffat", fwhm, shape, `-beta=${n(settings.number("beta"))}`, sized);
        case "disc":
          return joined("makepsf manual -disc", fwhm, sized);
        case "airy":
          return joined(
            "makepsf manual -airy",
            `-dia=${n(settings.number("aperture"))}`,
            focalLength > 0 && `-fl=${n(focalLength)}`,
            `-wl=${n(settings.number("wavelength"))}`,
            pixelSize > 0 && `-pixelsize=${n(pixelSize)}`,
            `-obstruct=${n(settings.number("obstruction"))}`,
            sized,
          );
        default:
          return joined("makepsf manual -gaussian", fwhm, shape, sized);
      }
    }
    default:
      return joined("makepsf stars", settings.flag("symmetric") && "-sym", sized);
  }
}

const rl: Builder = (settings, context) => {
  const alpha = `-alpha=${n(settings.number("alpha"))}`;
  const lines = [psfLine(settings, context)];
  switch (settings.text("method")) {
    case "sb":
      lines.push(joined("sb", alpha, `-iters=${n(settings.number("sbIterations"))}`));
      break;
    case "wiener":
      lines.push(joined("wiener", alpha));
      break;
    default: {
      const regularisation = settings.text("regularisation");
      const multiplicative = settings.flag("multiplicative");
      const stop = settings.number("stop");
      lines.push(
        joined(
          "rl",
          alpha,
          `-iters=${n(settings.number("iterations"))}`,
          stop > 0 && `-stop=${n(stop)}`,
          !multiplicative && `-gdstep=${n(settings.number("stepSize"))}`,
          regularisation !== "none" && `-${regularisation}`,
          multiplicative && "-mul",
        ),
      );
    }
  }
  return { lines };
};

const wavelet: Builder = (settings) => {
  const layers = settings.number("layers");
  const coefficients = Array.from({ length: layers }, (_, index) => settings.number(`layer${index + 1}`));
  if (coefficients.every((coefficient) => coefficient === 1)) return { lines: [] };
  // Siril counts what is left over (everything larger than the last layer) as a plane too: one plane more, kept at 1.
  return {
    lines: [`wavelet ${layers + 1} ${settings.text("algorithm") === "linear" ? 1 : 2}`, `wrecons ${coefficients.map(n).join(" ")} 1`],
  };
};

const unsharp: Builder = (settings) => ({ lines: [`unsharp ${n(settings.number("sigma"))} ${n(settings.number("amount"))}`] });

const clahe: Builder = (settings) => ({ lines: [`clahe ${n(settings.number("clipLimit"))} ${n(settings.number("tileSize"))}`] });

// ---- Stars ----

/** The stars images StarNet.py makes when it is asked for them (`--masks`), by the port each leaves on, and the file it writes for an image loaded from `image.fit`. */
const STARNET_STARS = [
  // the image less the starless one: added back, it gives the image again
  { port: "out_stars", kind: "subtract", file: "subtract_mask_image.fit" },
  // what screened onto the starless image gives the image again: (image − starless) / (1 − starless)
  { port: "out_stars_screen", kind: "descreen", file: "descreen_mask_image.fit" },
] as const;

/** How the worker tells that StarNet.py did its work (`StarNet: Working: Done!` is StarNet's own, passed on; the FILTER card is set once the starless image is in place). */
export const STARNET_PYSCRIPT: PyScript = {
  name: "StarNet.py",
  speaker: "StarNet: ",
  done: ["Working: Done", "update_key FILTER"],
  program: "starnet",
};

export interface StarnetOptions {
  readonly linear: boolean;
  /** In pixels: even, from 2 to 512. */
  readonly stride: number;
  readonly upsample: boolean;
  readonly protectHighlights: boolean;
  /** The ports of STARNET_STARS to make an image for. */
  readonly stars: readonly string[];
}

/**
 * StarNet as StarNet.py, the script StarNet's authors keep for Siril, runs it on the loaded image, which it
 * leaves starless (`pyscript StarNet.py`, every option said, so that nothing saved in the script's own window
 * decides). The stars images asked for are written beside the image, named after it (`image`). Reduce stars
 * runs the same (server/worker/ops_stars.py).
 */
export function starnetScript(options: StarnetOptions): SirilScript {
  const { stride } = options;
  if (!Number.isInteger(stride) || stride < 2 || stride > 512 || stride % 2 !== 0)
    throw new Error(`StarNet's stride is an even number of pixels from 2 to 512 (got ${stride})`);
  const stars = STARNET_STARS.filter((made) => options.stars.includes(made.port));
  return {
    lines: [
      joined(
        `pyscript ${STARNET_PYSCRIPT.name}`,
        options.linear ? "--linear" : "--no-linear",
        `--stride=${n(stride)}`,
        options.upsample ? "--upsample" : "--no-upsample",
        options.protectHighlights ? "--protect-highlights" : "--disable-highlights-protection",
        `--masks=${stars.map((made) => made.kind).join(",")}`,
      ),
    ],
    extras: stars.map((made) => ({ port: made.port, file: made.file, required: true })),
    pyscript: STARNET_PYSCRIPT,
  };
}

// (the script leaves the starless image loaded, and each stars image asked for beside it, made only for a line from its port)
const starnet: Builder = (settings, context) =>
  starnetScript({
    linear: settings.flag("stretch"),
    stride: settings.number("stride"),
    upsample: settings.flag("upscale"),
    protectHighlights: settings.flag("protectHighlights"),
    stars: STARNET_STARS.flatMap((made) => (context.read?.has(made.port) === true ? [made.port] : [])),
  });

const synthstar: Builder = () => ({ lines: ["synthstar"] });

const unclipstars: Builder = () => ({ lines: ["unclipstars"] });

// ---- Geometry ----

const MARGINS = [
  { id: "leftMargin", side: "left" },
  { id: "topMargin", side: "top" },
  { id: "rightMargin", side: "right" },
  { id: "bottomMargin", side: "bottom" },
] as const;

/**
 * The rectangle a crop keeps, as the editor's picture of the step has it (its crop.ts): a margin below zero
 * cuts so much away, as a fraction of the width or height or in pixels, rounded to whole pixels, and what is
 * kept is at least a pixel each way.
 */
const crop: Builder = (settings, context, params) => {
  const margins = MARGINS.map(({ id, side }) => {
    // (read as the step holds it: a margin above zero is one the field refuses, and must be said, not dropped)
    const held: unknown = Object.hasOwn(params, id) ? params[id] : 0;
    const value = isNumber(held) && Number.isFinite(held) ? held : 0;
    if (value > 0) throw new Error(`Siril's crop cannot add pixels: the ${side} margin must be 0 or below (got ${n(value)})`);
    return value;
  });
  if (margins.every((value) => value === 0)) return { lines: [] };
  const { image } = context;
  if (image === undefined) return { lines: ["# crop: the rectangle is worked out from the size of the image when the step is run"] };
  const relative = settings.text("mode") === "RelativeMargins";
  const { width, height } = image;
  const cut = (value: number, side: number, most: number): number =>
    Math.min(most, Math.max(0, Math.round(-value * (relative ? side : 1))));
  const [leftMargin = 0, topMargin = 0, rightMargin = 0, bottomMargin = 0] = margins;
  const left = cut(leftMargin, width, width - 1);
  const top = cut(topMargin, height, height - 1);
  const right = width - cut(rightMargin, width, width - left - 1);
  const bottom = height - cut(bottomMargin, height, height - top - 1);
  if (left === 0 && top === 0 && right === width && bottom === height) return { lines: [] };
  return { lines: [`crop ${left} ${top} ${right - left} ${bottom - top}`] };
};

/** Bicubic and Lanczos-4 are the interpolations Siril clamps. */
const interpolationArguments = (settings: Settings): string => {
  const interpolation = settings.text("interpolation");
  const clamped = interpolation === "cubic" || interpolation === "lanczos4";
  return joined(`-interp=${interpolation}`, clamped && !settings.flag("clamping") && "-noclamp");
};

/**
 * Siril turns clockwise by an angle of 0 to 360 degrees, and refuses 0; the setting is in radians and
 * counter-clockwise. A quarter turn with the canvas grown, and a half turn, move pixels and interpolate nothing.
 */
const rotate: Builder = (settings) => {
  const turns = (-settings.number("angle") * 180) / Math.PI;
  const degrees = Number((((turns % 360) + 360) % 360).toFixed(6)) % 360;
  if (degrees === 0) return { lines: [] };
  if (degrees === 180) return { lines: ["rotatePi"] };
  return { lines: [joined(`rotate ${n(degrees)}`, !settings.flag("keepSize") && "-nocrop", interpolationArguments(settings))] };
};

const mirror: Builder = (settings) => {
  const axis = settings.text("axis");
  // (Siril names a mirror by the axis the image is flipped about: mirrorx turns it top to bottom)
  return { lines: [axis === "vertical" ? "mirrorx" : axis === "both" ? "rotatePi" : "mirrory"] };
};

/** Siril resamples by a factor above 0.2 and up to 5, and to a size of 10 pixels or more. */
const RESAMPLE_FACTOR = { above: 0.2, upTo: 5 } as const;
const SMALLEST_RESAMPLED = 10;

const resample: Builder = (settings, context) => {
  const interpolation = interpolationArguments(settings);
  const sized = (option: string, size: number): SirilScript => {
    const pixels = Math.round(size);
    if (pixels < SMALLEST_RESAMPLED) throw new Error(`Siril resamples to ${SMALLEST_RESAMPLED} pixels or more (got ${pixels})`);
    return { lines: [joined(`resample ${option}=${pixels}`, interpolation)] };
  };
  if (settings.text("mode") === "RelativeDimensions") {
    const factor = settings.number("xSize");
    if (factor === 1) return { lines: [] };
    if (factor > RESAMPLE_FACTOR.above && factor <= RESAMPLE_FACTOR.upTo)
      return { lines: [joined(`resample ${n(factor)}`, interpolation)] };
    // beyond the factors Siril takes, the same is said as the width it comes to (which has no such limit)
    if (context.image !== undefined) return sized("-width", factor * context.image.width);
    return { lines: [joined(`resample ${n(factor)}`, interpolation)] };
  }
  const given = settings.text("absoluteMode");
  if (given === "ForceHeight") return sized("-height", settings.number("ySize"));
  return sized(given === "ForceLongestSide" ? "-maxdim" : "-width", settings.number("xSize"));
};

const binxy: Builder = (settings) => ({ lines: [joined(`binxy ${n(settings.number("factor"))}`, settings.flag("sum") && "-sum")] });

// ---- Cosmetic ----

const findCosme: Builder = (settings) => ({
  lines: [`${settings.flag("cfa") ? "find_cosme_cfa" : "find_cosme"} ${n(settings.number("coldSigma"))} ${n(settings.number("hotSigma"))}`],
});

const fixbanding: Builder = (settings) => ({
  lines: [joined(`fixbanding ${n(settings.number("amount"))} ${n(settings.number("sigma"))}`, settings.flag("vertical") && "-vertical")],
});

// ---- Astrometry ----

/** The centre as Siril takes it: right ascension and declination with a comma between, and before any option. */
function centreArgument(text: string): string[] {
  const centre = text.trim();
  if (centre === "") return [];
  const parts = centre.split(/[\s,]+/).filter((part) => part !== "");
  const [rightAscension, declination] = parts;
  if (
    parts.length !== 2 ||
    rightAscension === undefined ||
    declination === undefined ||
    !parts.every((part) => /^[+-]?[0-9.:]+$/.test(part))
  ) {
    throw new Error(
      `The centre is a right ascension and a declination, as 22:47:42, +58:10:07 or in degrees as 341.93, 58.17 (got ${JSON.stringify(centre)})`,
    );
  }
  return [`${rightAscension},${declination}`];
}

const platesolve: Builder = (settings) => {
  const focalLength = settings.number("focalLength");
  const pixelSize = settings.number("pixelSize");
  const order = settings.number("sipOrder");
  const radius = settings.number("searchRadius");
  const catalogue = settings.text("catalogue");
  const local = settings.flag("localAstrometryNet");
  return {
    lines: [
      joined(
        "platesolve",
        ...centreArgument(settings.text("centre")),
        settings.flag("force") && "-force",
        focalLength > 0 && `-focal=${n(focalLength)}`,
        pixelSize > 0 && `-pixelsize=${n(pixelSize)}`,
        settings.flag("noFlip") && "-noflip",
        settings.flag("downscale") && "-downscale",
        order > 0 && `-order=${n(order)}`,
        radius >= 0 && `-radius=${n(radius)}`,
        ...(local ? [] : limitMagnitude(settings.text("limitMagnitude"))),
        !local && catalogue !== "auto" && `-catalog=${catalogue}`,
        !local && settings.flag("noCrop") && "-nocrop",
        local && "-localasnet",
        local && settings.flag("blindPosition") && "-blindpos",
        local && settings.flag("blindResolution") && "-blindres",
      ),
    ],
  };
};

// ---- Every tool ----

const BUILDERS: Readonly<Record<string, Builder>> = {
  [GHT.id]: ght,
  [MTF.id]: mtf,
  [AUTOSTRETCH.id]: autostretch,
  [AUTOGHS.id]: autoghs,
  [ASINH.id]: asinh,
  [SUBSKY.id]: subsky,
  [PCC.id]: pcc,
  [SPCC.id]: spcc,
  [RMGREEN.id]: rmgreen,
  [SATU.id]: satu,
  [LINEAR_MATCH.id]: linearMatch,
  [UNPURPLE.id]: unpurple,
  [NEG.id]: neg,
  [CCM.id]: ccm,
  [RGBCOMP.id]: rgbcomp,
  [LRGB.id]: lrgb,
  [SPLIT.id]: split,
  [EXTRACT_HA.id]: extractHa,
  [EXTRACT_HAOIII.id]: extractHaOiii,
  [EXTRACT_GREEN.id]: extractGreen,
  [SPLIT_CFA.id]: splitCfa,
  [MERGE_CFA.id]: mergeCfa,
  [DENOISE.id]: denoise,
  [FMEDIAN.id]: fmedian,
  [EPF.id]: epf,
  [GAUSS.id]: gauss,
  [RL.id]: rl,
  [WAVELET.id]: wavelet,
  [UNSHARP.id]: unsharp,
  [CLAHE.id]: clahe,
  [STARNET.id]: starnet,
  [SYNTHSTAR.id]: synthstar,
  [UNCLIPSTARS.id]: unclipstars,
  [CROP.id]: crop,
  [ROTATE.id]: rotate,
  [MIRROR.id]: mirror,
  [RESAMPLE.id]: resample,
  [BINXY.id]: binxy,
  [FIND_COSME.id]: findCosme,
  [FIXBANDING.id]: fixbanding,
  [PLATESOLVE.id]: platesolve,
  [PM.id]: pm,
};

/**
 * The commands of a step of `tool` with these settings, for the images `context` describes. Throws an Error
 * that says what to change where Siril cannot do what the settings ask, or where an image the commands need
 * does not arrive.
 */
export function sirilScript(tool: SirilTool, params: Readonly<Record<string, unknown>>, context: ScriptContext): SirilScript {
  const builder = Object.hasOwn(BUILDERS, tool.id) ? BUILDERS[tool.id] : undefined;
  if (builder === undefined) throw new Error(`No Siril commands are known for ${tool.name} (${tool.id})`);
  return withStars(tool.id, builder(settingsOf(tool, params), context, params), params, context);
}

/**
 * A stretch's script, with what it does with the stars on in_stars where a line brings them
 * (shared/src/tool/stretchstars.ts). Throws where the stars cannot be given the image's curve.
 */
export function withStars(
  toolId: string,
  script: SirilScript,
  params: Readonly<Record<string, unknown>>,
  context: ScriptContext,
): SirilScript {
  if (!stretchesStars(toolId) || !context.connected.has(STARS_IN)) return script;
  const problem = starsProblem(toolId, params);
  if (problem !== undefined) throw new Error(problem);
  return { ...script, stars: { luminance: starsLuminanceOf(params), ...(toolId === AUTOSTRETCH.id ? { replay: "mtf" as const } : {}) } };
}

/**
 * Whether the commands of a step with these settings go by the statistics of the image (`ScriptContext.statistics`):
 * the stretch whose black point, or symmetry point and stretch factor, are found from the image.
 */
export function needsStatistics(tool: SirilTool, params: Readonly<Record<string, unknown>>): boolean {
  if (tool.id !== GHT.id) return false;
  const settings = ghsSettingsOf(params);
  return blackPointIsAutomatic(settings) || stretchIsAutomatic(settings);
}
