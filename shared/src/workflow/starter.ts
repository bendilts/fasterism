// A workflow to start from, made from a folder of the user's frames: "Start from your frames" (docs/starting.md).
//
// Three shapes, in the order they arise:
//   FrameScan       what the server found in the folder and around it (GET /api/starter/scan): the lights by
//                   filter, the folders of flats that could serve them, the dark library, the pointing, and
//                   which of the programs of other makers the chain can use
//   StarterChoices  what the user chose in the wizard: which filters, which flats, what the subject is like,
//                   the palette
//   StarterPlan     what is to be built, every decision made: what the wizard shows before it builds, and what
//                   the server builds (POST /api/starter/build, server/src/starter.ts), step for step
//
// `starterPlan` makes the third of the first two, here, so that the wizard can say what it will build as the
// choices change, and the server need decide nothing. The chain it plans is the common part of every image of
// a mono camera, the first draft of the assistant's skill (.claude/skills/fasterism-workflows/SKILL.md, "The
// first draft"), built from the standard blocks, every setting at the blocks' and the tools' own values but
// for the few the draft sets: nothing tuned to one target's data or to a look.
import { kindOf, type FilterKind, type UserFilter } from "../filters.ts";
import {
  isArray,
  isBoolean,
  isEqual,
  isNullable,
  isNumber,
  isObject,
  isRecord,
  isSome,
  isString,
  type ValidatedType,
} from "../validator.ts";

/** South of this declination (in degrees) the narrowband survey has no plates: the survey gradient is not offered there. */
export const SURVEY_SOUTH_LIMIT = -16;
/** Camera angles further apart than this (degrees) are told as two. */
export const TURNED = 2;
/** How many channels Common crop takes. */
export const MOST_CHANNELS = 8;

/**
 * GET /api/starter/folders: the folders of the home directory that hold lights, the one written last first (where
 * a new session is), each with how many image files it holds and when the newest was written (ISO 8601).
 */
export const isLightFolders = isObject({
  folders: isArray(isObject({ folder: isString, files: isNumber, written: isString })),
});
export type LightFolders = ValidatedType<typeof isLightFolders>;

export const isFrameScan = isObject({
  /** The folder of the lights, inside the home directory, as a Files step's `path` takes it ("/" on every system). */
  folder: isString,
  /** How many image files are in it and in its folders, and of those how many headers were read. */
  files: isNumber,
  read: isNumber,
  /** Lights with a Bayer pattern in their header: a colour camera's, which the wizard does not build for. */
  colourLights: isNumber,
  /** The lights, by their FILTER ("" for none), the filter with the most frames first. */
  lights: isArray(
    isObject({
      filter: isString,
      frames: isNumber,
      /** Each exposure length (seconds) the lights of the filter have, with how many, the most frames first. */
      exposures: isArray(isObject({ seconds: isNumber, frames: isNumber })),
      /** The exposure lengths for which the dark library has no darks within the Channel block's tolerances. */
      unmatchedDarks: isArray(isNumber),
    }),
  ),
  /**
   * Folders of flats in the home directory that could serve these lights, the likeliest first: those inside the
   * folder, then by how near their night is to the lights' and whether the camera was turned the same way.
   */
  flats: isArray(
    isObject({
      folder: isString,
      /** The filters it has flats of. */
      filters: isArray(isString),
      frames: isNumber,
      /** The night (YYYY-MM-DD of DATE-OBS) of its first flat; null if the headers do not say. */
      date: isNullable(isString),
      /** Whether it is the folder of the lights or one inside it. */
      inside: isBoolean,
      /** The camera angle of its flats (degrees), where their headers or names say it. */
      angle: isNullable(isNumber),
    }),
  ),
  /** The dark and bias libraries the Channel blocks read (inside the home directory) and how many frames each has. */
  library: isObject({ darks: isString, darkFrames: isNumber, biases: isString, biasFrames: isNumber }),
  /** Where the lights were pointed, in degrees, if their headers say. */
  pointing: isNullable(isObject({ ra: isNumber, dec: isNumber })),
  /** The night of the first light (YYYY-MM-DD); null if the headers do not say. */
  date: isNullable(isString),
  /** The camera angle of most of the lights (degrees), where their headers or names say it. */
  angle: isNullable(isNumber),
  /** What the user should know before going on: two targets in one folder, a mount that was not tracking. */
  warnings: isArray(isString),
  /** The programs of other makers this machine has: StarNet (star removal) and RC Astro's command line tool. */
  tools: isObject({ starnet: isBoolean, rcAstro: isBoolean }),
});
export type FrameScan = ValidatedType<typeof isFrameScan>;

const isSubject = isSome(isEqual("fills"), isEqual("surrounded"));
const isSky = isSome(isEqual("dark"), isEqual("bright"));

export const isStarterChoices = isObject({
  /** The filters whose lights are used. */
  channels: isArray(isString),
  /** For each filter used, the folder of its flats ("" for none). */
  flats: isRecord(isString),
  /** Whether nebulosity fills the frame, or the subject is surrounded by sky and stars. */
  subject: isSubject,
  /** A dark sky, or one with light pollution or the moon in it. */
  sky: isSky,
  /** Which palette (`palettesFor`) the narrowband channels are combined in. */
  palette: isString,
  /** Whether RC Astro's tools do the sharpening and denoising (else Siril's own). */
  rcAstro: isBoolean,
});
export type StarterChoices = ValidatedType<typeof isStarterChoices>;

/**
 * What a channel is for: a narrowband line (one of a palette, or the one image), a broadband colour, the
 * luminance, or Hα added into red.
 */
const isRole = isSome(isEqual("line"), isEqual("red"), isEqual("green"), isEqual("blue"), isEqual("luminance"), isEqual("redFromHa"));
export type ChannelRole = ValidatedType<typeof isRole>;

export const isStarterPlan = isObject({
  /** The folder of the lights, inside the home directory. */
  lights: isString,
  /** The channels, the registration reference first: each a filter, what it is for, its label, the folder of its flats ("" none). */
  channels: isArray(isObject({ filter: isString, role: isRole, label: isString, flats: isString })),
  /**
   * What the colour comes from: one channel alone (`mono`, shown in a colour of its own where it is a line:
   * `hue`), narrowband lines in a palette (`palette`), or broadband R, G and B (`rgb`).
   */
  colour: isSome(isEqual("mono"), isEqual("palette"), isEqual("rgb")),
  /** Of a palette, the filters on red, green and blue, and its name ("SHO"). */
  palette: isNullable(isObject({ name: isString, r: isString, g: isString, b: isString })),
  /** Of a palette, the channel the others are matched to: the strongest. */
  matchTo: isNullable(isString),
  /** Of one line alone: the hue it is shown in (Colourize); null for a broadband channel, which stays grey. */
  hue: isNullable(isNumber),
  /**
   * How the gradient comes out: a plane (in the Linear blocks), a model of the sky of a starless copy
   * (Starless gradient removal, before them), or a survey's plates of the field (the survey Linear blocks).
   */
  gradient: isSome(isEqual("plane"), isEqual("starless"), isEqual("survey")),
  /** Whether the stars are taken out before the stretch and put back after it (StarNet). */
  starsApart: isBoolean,
  /** Whether green noise is taken out after the stretch (a palette of three lines, as SHO). */
  removeGreen: isBoolean,
  rcAstro: isBoolean,
  /** The dark and bias libraries, inside the home directory. */
  darks: isString,
  biases: isString,
});
export type StarterPlan = ValidatedType<typeof isStarterPlan>;

/** POST /api/starter/build: the workflow built of a plan, to be put on the (empty) canvas of the workflow open. */
export const isStarterBuildRequest = isObject({ plan: isStarterPlan });
export type StarterBuildRequest = ValidatedType<typeof isStarterBuildRequest>;

/** A palette that narrowband channels can be combined in: its name, and the filters on red, green and blue. */
export interface Palette {
  readonly name: string;
  readonly r: string;
  readonly g: string;
  readonly b: string;
  /** What it is, in words: "SII red, Hα green, OIII blue". */
  readonly description: string;
}

/** What kind of filter a name of the user's filters is; undefined for a name the settings do not have. */
export function filterKind(name: string, filters: readonly UserFilter[]): FilterKind | undefined {
  const filter = filters.find((one) => one.name === name);
  return filter === undefined ? undefined : kindOf(filter);
}

const LINES: readonly FilterKind[] = ["Ha", "OIII", "SII", "narrowband"];
const isLine = (kind: FilterKind | undefined): boolean => kind !== undefined && LINES.includes(kind);

/** What a filter is called on the canvas: Hα, OIII and SII by their lines, the rest by their names. */
export function channelLabel(name: string, filters: readonly UserFilter[]): string {
  const kind = filterKind(name, filters);
  return kind === "Ha" ? "Hα" : kind === "OIII" ? "OIII" : kind === "SII" ? "SII" : name;
}

/** The letter a line stands for in the name of a palette (S, H, O; another line by the first letter of its name). */
function letterOf(name: string, filters: readonly UserFilter[]): string {
  const kind = filterKind(name, filters);
  return kind === "Ha" ? "H" : kind === "OIII" ? "O" : kind === "SII" ? "S" : (name[0] ?? "?").toUpperCase();
}

const wavelengthOf = (name: string, filters: readonly UserFilter[]): number => filters.find((one) => one.name === name)?.wavelength ?? 0;

/** A palette in words, of the labels of what is on red, green and blue: "SII red, Hα green, OIII blue". */
function paletteInWords(r: string, g: string, b: string): string {
  return g === b ? `${r} red, ${g} green and blue` : r === g ? `${r} red and green, ${b} blue` : `${r} red, ${g} green, ${b} blue`;
}

/**
 * The palettes the narrowband filters among `channels` can be combined in, the usual one first: every one of
 * them uses every line it is given (a palette of fewer lines is had by choosing fewer filters). Three lines: each
 * on the colour nearest its own, the longest wavelength red (SII, Hα, OIII: SHO), and, where Hα is one of them,
 * Hα red with the other two on green and blue either way round (HSO, HOS). Of more than three, Hα, OIII and SII
 * where all are there, else the three longest. Two: Hα (or the longer line) red and the other on green and
 * blue. One or none: no palette.
 */
export function palettesFor(channels: readonly string[], filters: readonly UserFilter[]): Palette[] {
  const lines = channels.filter((name) => isLine(filterKind(name, filters)));
  const label = (name: string): string => channelLabel(name, filters);
  const palette = (r: string, g: string, b: string): Palette => ({
    name: [r, g, b].map((one) => letterOf(one, filters)).join(""),
    r,
    g,
    b,
    description: paletteInWords(label(r), label(g), label(b)),
  });
  const longestFirst = (names: readonly string[]): string[] =>
    [...names].sort((a, b) => wavelengthOf(b, filters) - wavelengthOf(a, filters));
  const ofKind = (kind: FilterKind): string | undefined => lines.find((name) => filterKind(name, filters) === kind);
  const [ha, oiii, sii] = [ofKind("Ha"), ofKind("OIII"), ofKind("SII")];
  const byWavelength = longestFirst(lines);
  if (byWavelength.length >= 3) {
    const three = ha !== undefined && oiii !== undefined && sii !== undefined ? longestFirst([ha, oiii, sii]) : byWavelength.slice(0, 3);
    const [r = "", g = "", b = ""] = three;
    const found = [palette(r, g, b)];
    if (ha !== undefined && three.includes(ha)) {
      const [longer = "", shorter = ""] = three.filter((name) => name !== ha);
      for (const other of [palette(ha, longer, shorter), palette(ha, shorter, longer)])
        if (!found.some((one) => one.name === other.name)) found.push(other);
    }
    return found;
  }
  if (byWavelength.length === 2) {
    const [longer = "", shorter = ""] = byWavelength;
    const red = ha ?? longer;
    const other = red === longer ? shorter : longer;
    return [palette(red, other, other)];
  }
  return [];
}

/**
 * The hue (degrees) of light of a wavelength (nm), as a colour wheel has it: red at 0, green at 120, blue at
 * 240. Between the anchors below it is interpolated in a straight line; past the ends it is the end's.
 */
export function hueOfWavelength(nm: number): number {
  const anchors: readonly (readonly [number, number])[] = [
    [450, 240],
    [490, 180],
    [510, 120],
    [570, 60],
    [590, 30],
    [620, 0],
  ];
  const first = anchors[0];
  const last = anchors.at(-1);
  if (first === undefined || last === undefined) return 0;
  if (nm <= first[0]) return first[1];
  if (nm >= last[0]) return last[1];
  for (let index = 1; index < anchors.length; index++) {
    const [x1, y1] = anchors[index - 1] ?? first;
    const [x2, y2] = anchors[index] ?? last;
    if (nm <= x2) return Math.round(y1 + ((nm - x1) / (x2 - x1)) * (y2 - y1));
  }
  return last[1];
}

/** What the wizard proposes before the user has chosen anything: every filter of the user's with lights, the likeliest flats. */
export function defaultChoices(scan: FrameScan, filters: readonly UserFilter[]): StarterChoices {
  const known = scan.lights.map(({ filter }) => filter).filter((name) => filterKind(name, filters) !== undefined);
  const kinds = known.map((name) => filterKind(name, filters));
  const broadColour = (["R", "G", "B"] as const).every((kind) => kinds.includes(kind));
  // luminance over a palette is the user's to ask for: with narrowband alone, L is left out
  const channels = broadColour || !kinds.some(isLine) ? known : known.filter((name) => filterKind(name, filters) !== "L");
  return {
    channels,
    flats: Object.fromEntries(known.map((name) => [name, scan.flats.find((folder) => folder.filters.includes(name))?.folder ?? ""])),
    subject: "surrounded",
    sky: "bright",
    palette: palettesFor(channels, filters)[0]?.name ?? "",
    rcAstro: scan.tools.rcAstro,
  };
}

/** A plan, or why there is none; and what the user should know of it either way. */
export interface PlanResult {
  readonly plan?: StarterPlan;
  /** Why nothing can be built of these choices. */
  readonly problems: readonly string[];
  /** What the plan leaves out or works around, in words. */
  readonly notes: readonly string[];
}

const listed = (names: readonly string[]): string =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

/**
 * The plan for these choices of a scanned folder. The filters chosen say what is made: R, G and B are broadband
 * colour, which Hα with them goes into the red of; two or three narrowband lines are a palette; L with either is
 * the luminance laid over it; one filter alone is an image of that one. Under the user's filters (the settings).
 */
export function starterPlan(scan: FrameScan, choices: StarterChoices, filters: readonly UserFilter[]): PlanResult {
  const problems: string[] = [];
  const notes: string[] = [];
  const label = (name: string): string => channelLabel(name, filters);
  if (scan.lights.length === 0)
    problems.push("There are no lights in this folder: no image file of it says it is a light frame (IMAGETYP).");
  if (scan.colourLights > 0)
    problems.push("These lights are a colour camera's (their headers have a Bayer pattern): the wizard builds for a mono camera only.");
  const present = new Set(scan.lights.map(({ filter }) => filter));
  const chosen = [...new Set(choices.channels)].filter((name) => present.has(name));
  const unknown = chosen.filter((name) => filterKind(name, filters) === undefined);
  if (unknown.length > 0)
    problems.push(
      `${listed(unknown.map((name) => (name === "" ? "(no filter)" : `"${name}"`)))}: not among your filters. Add it on the Settings page first.`,
    );
  const used = chosen.filter((name) => filterKind(name, filters) !== undefined);
  const anyKnown = scan.lights.some(({ filter }) => filterKind(filter, filters) !== undefined);
  if (scan.lights.length > 0 && !anyKnown && unknown.length === 0)
    problems.push(
      `None of the filters of these lights (${listed(scan.lights.map(({ filter }) => (filter === "" ? "no filter" : `"${filter}"`)))}) is among your filters. Add them on the Settings page, each named as the FILTER header has it.`,
    );
  if (used.length === 0 && problems.length === 0) problems.push("Choose at least one filter.");

  const ofKind = (kind: FilterKind): string | undefined => used.find((name) => filterKind(name, filters) === kind);
  const lines = used.filter((name) => isLine(filterKind(name, filters)));
  const [red, green, blue, lum, ha] = [ofKind("R"), ofKind("G"), ofKind("B"), ofKind("L"), ofKind("Ha")];
  const broad = used.filter((name) => !isLine(filterKind(name, filters)));

  let colour: StarterPlan["colour"] = "mono";
  let palette: StarterPlan["palette"] = null;
  const roles = new Map<string, ChannelRole>();
  if (red !== undefined && green !== undefined && blue !== undefined) {
    colour = "rgb";
    roles.set(red, "red").set(green, "green").set(blue, "blue");
    if (ha !== undefined) {
      if (scan.tools.starnet) roles.set(ha, "redFromHa");
      else notes.push("Hα is not added into red: that takes a starless Hα, and StarNet is not set up.");
    }
    const unused = lines.filter((name) => !roles.has(name));
    if (unused.length > 0) notes.push(`${listed(unused.map(label))} ${unused.length === 1 ? "is" : "are"} not used with broadband colour.`);
  } else if (lines.length >= 2) {
    const offered = palettesFor(used, filters);
    const picked = offered.find((one) => one.name === choices.palette) ?? offered[0];
    if (picked !== undefined) {
      colour = "palette";
      palette = { name: picked.name, r: picked.r, g: picked.g, b: picked.b };
      for (const name of new Set([picked.r, picked.g, picked.b])) roles.set(name, "line");
      const unused = lines.filter((name) => !roles.has(name));
      if (unused.length > 0)
        notes.push(`${listed(unused.map(label))} ${unused.length === 1 ? "is" : "are"} not in the ${picked.name} palette, and not used.`);
      const colours = broad.filter((name) => name !== lum);
      if (colours.length > 0)
        notes.push(
          `${listed(colours.map(label))} ${colours.length === 1 ? "is" : "are"} not used: broadband colour takes R, G and B, a filter of each.`,
        );
    }
  } else if (lines.length === 1) {
    roles.set(lines[0] ?? "", "line");
  } else if (broad.length === 1) {
    roles.set(broad[0] ?? "", "line");
  } else if (used.length > 0) {
    problems.push(
      `${listed(broad.map(label))}: broadband colour takes R, G and B, a filter of each. Choose those three, or one filter alone for a grey image.`,
    );
  }
  if (colour !== "mono" && lum !== undefined && !roles.has(lum)) roles.set(lum, "luminance");
  else if (colour === "mono" && used.length > 1 && roles.size === 1) {
    const unused = used.filter((name) => !roles.has(name));
    notes.push(`${listed(unused.map(label))} ${unused.length === 1 ? "is" : "are"} not used: an image of one line alone.`);
  }

  // the registration reference: Hα, else the luminance, else red, else the channel with the most frames
  const frames = (name: string): number => scan.lights.find(({ filter }) => filter === name)?.frames ?? 0;
  const order = [...roles.keys()].sort((a, b) => frames(b) - frames(a));
  // (with broadband colour the luminance or red: Hα is then only a part of red, and much fainter in stars)
  const reference = (colour === "rgb" ? [lum, red] : [ha, lum, red]).find((name) => name !== undefined && roles.has(name)) ?? order[0];
  const ordered = reference === undefined ? order : [reference, ...order.filter((name) => name !== reference)];
  if (ordered.length > MOST_CHANNELS) problems.push(`At most ${MOST_CHANNELS} filters can be combined.`);

  const lineChannels = ordered.filter((name) => roles.get(name) === "line");
  const matchTo =
    colour === "palette"
      ? ([ha].find((name) => name !== undefined && roles.has(name)) ?? [...lineChannels].sort((a, b) => frames(b) - frames(a))[0] ?? null)
      : null;
  const only = colour === "mono" ? ordered[0] : undefined;
  const hue = only !== undefined && isLine(filterKind(only, filters)) ? hueOfWavelength(wavelengthOf(only, filters)) : null;

  // the gradient: a plane where the sky surrounds the subject under a dark sky; the survey's plates where
  // nebulosity fills the frame (narrowband lines and the luminance, which the survey has plates of; broadband
  // colour has no survey block); else a model of the sky of a starless copy
  const dec = scan.pointing?.dec;
  const surveyable = colour !== "rgb" && dec !== undefined && dec >= SURVEY_SOUTH_LIMIT;
  let gradient: StarterPlan["gradient"];
  if (choices.subject === "fills" && surveyable) {
    gradient = "survey";
    notes.push("The survey gradient needs the network the first time it meets a field.");
  } else if (choices.subject === "surrounded" && choices.sky === "dark") gradient = "plane";
  else if (scan.tools.starnet) {
    gradient = "starless";
    if (choices.subject === "fills")
      notes.push(
        colour === "rgb"
          ? "Broadband colour has no survey block: the gradient is modelled on the sky between the nebulosity, which wants checking."
          : dec === undefined
            ? "The headers do not say where the lights were pointed, which the survey gradient needs: the gradient is modelled on the sky between the nebulosity instead."
            : "The field is south of the narrowband survey's plates: the gradient is modelled on the sky between the nebulosity instead.",
      );
  } else {
    gradient = "plane";
    notes.push("StarNet is not set up: the gradient is taken out as a plane, which leaves an uneven one in.");
  }
  // the stars apart for narrowband, whose stars a palette tints and a hard stretch swells; broadband keeps them in
  const narrowband = colour === "palette" || hue !== null;
  const starsApart = narrowband && scan.tools.starnet;
  if (narrowband && !scan.tools.starnet) notes.push("StarNet is not set up: the stars are stretched with the rest.");
  if (!choices.rcAstro) notes.push("Sharpening and denoising are Siril's own (Deconvolution and Denoise).");

  const turnedTold = new Set<string>();
  for (const name of ordered) {
    const flats = choices.flats[name] ?? "";
    if (flats === "") notes.push(`${label(name)} has no flats: its lights are calibrated without.`);
    else {
      const folder = scan.flats.find((one) => one.folder === flats);
      if (folder !== undefined && !folder.filters.includes(name)) notes.push(`${flats} has no flats of ${label(name)}.`);
      const angle = folder?.angle ?? null;
      if (angle !== null && scan.angle !== null && Math.abs(angle - scan.angle) > TURNED && !turnedTold.has(flats)) {
        turnedTold.add(flats);
        notes.push(
          `The flats of ${flats} were taken at a camera angle of ${angle}°, the lights at ${scan.angle}°: dust shadows on the sensor may not line up.`,
        );
      }
    }
    const unmatched = scan.lights.find(({ filter }) => filter === name)?.unmatchedDarks ?? [];
    if (unmatched.length > 0)
      notes.push(`No darks of ${listed(unmatched.map((seconds) => `${seconds} s`))} for ${label(name)} in ${scan.library.darks}.`);
    const exposures = scan.lights.find(({ filter }) => filter === name)?.exposures ?? [];
    if (exposures.length > 1)
      notes.push(`${label(name)} has subs of ${listed(exposures.map(({ seconds }) => `${seconds} s`))}: they are stacked together.`);
  }

  if (problems.length > 0) return { problems, notes };
  // green noise: where the strongest line is on green (SHO), which it then floods
  const removeGreen = palette !== null && new Set([palette.r, palette.g, palette.b]).size === 3 && palette.g === matchTo;
  return {
    plan: {
      lights: scan.folder,
      channels: ordered.map((name) => ({
        filter: name,
        role: roles.get(name) ?? "line",
        label: label(name),
        flats: choices.flats[name] ?? "",
      })),
      colour,
      palette,
      matchTo,
      hue,
      gradient,
      starsApart,
      removeGreen,
      rcAstro: choices.rcAstro,
      darks: scan.library.darks,
      biases: scan.library.biases,
    },
    problems,
    notes,
  };
}

/**
 * What the colour of the plan's image comes from, in a sentence: what the wizard says the filters chosen make,
 * where there is nothing to choose ("HOO: Hα red, OIII green and blue.").
 */
export function planColour(plan: StarterPlan): string {
  const labelOf = (filter: string): string => plan.channels.find((channel) => channel.filter === filter)?.label ?? filter;
  const ofRole = (role: ChannelRole): string | undefined => plan.channels.find((channel) => channel.role === role)?.label;
  const lum = ofRole("luminance");
  const haRed = ofRole("redFromHa");
  const over = lum === undefined ? "" : `, with ${lum} as the luminance`;
  if (plan.colour === "palette" && plan.palette !== null) {
    const { name, r, g, b } = plan.palette;
    return `${name}: ${paletteInWords(labelOf(r), labelOf(g), labelOf(b))}${over}.`;
  }
  if (plan.colour === "rgb")
    return `Broadband colour: ${listed([ofRole("red") ?? "", ofRole("green") ?? "", ofRole("blue") ?? ""])} as red, green and blue${over}${haRed === undefined ? "" : `${lum === undefined ? ", with" : " and"} ${haRed} added into red`}.`;
  const only = plan.channels[0]?.label ?? "";
  return plan.hue !== null ? `${only} alone, shown in a colour of its own.` : `${only} alone, in grey.`;
}

/** What the plan builds, stage by stage, in words: what the wizard shows before it builds. */
export function planOutline(plan: StarterPlan): string[] {
  const labels = (role?: ChannelRole): string[] =>
    plan.channels.filter((channel) => role === undefined || channel.role === role).map((channel) => channel.label);
  const reference = plan.channels[0]?.label ?? "";
  const lines: string[] = [];
  const flatFolders = [...new Set(plan.channels.map((channel) => channel.flats).filter((folder) => folder !== ""))];
  lines.push(
    `Calibrate, register and stack ${listed(labels())}${plan.channels.length > 1 ? `, all onto ${reference}'s frames` : ""}` +
      (flatFolders.length === 0 ? ", without flats" : `, with the flats of ${listed(flatFolders)}`) +
      `; crop the master${plan.channels.length > 1 ? "s" : ""} to what every sub covers.`,
  );
  const sharpen = plan.rcAstro ? "BlurXTerminator and NoiseXTerminator" : "Siril's Denoise and Deconvolution";
  const each = plan.channels.length > 1 ? " of each" : "";
  lines.push(
    plan.gradient === "plane"
      ? `Take a plane of gradient out${each}, then ${sharpen}.`
      : plan.gradient === "starless"
        ? `Model the gradient on the sky of a starless copy${each}${plan.channels.length > 1 ? ` (${reference}'s sky mask lent to the others)` : ""}, then a plane and ${sharpen}.`
        : `Take the gradient out${each} against a survey's plates of the field, then ${sharpen}.`,
  );
  const lum = plan.channels.find((channel) => channel.role === "luminance");
  const haRed = plan.channels.find((channel) => channel.role === "redFromHa");
  if (plan.colour === "palette" && plan.palette !== null) {
    const others = plan.channels
      .filter((channel) => channel.role === "line" && channel.filter !== plan.matchTo)
      .map((channel) => channel.label);
    const to = plan.channels.find((channel) => channel.filter === plan.matchTo)?.label ?? "";
    const labelOf = (filter: string): string => plan.channels.find((channel) => channel.filter === filter)?.label ?? filter;
    const { name, r, g, b } = plan.palette;
    lines.push(`Match ${listed(others)} to ${to}, and combine them as ${name}: ${paletteInWords(labelOf(r), labelOf(g), labelOf(b))}.`);
  } else if (plan.colour === "rgb")
    lines.push(
      `Combine ${listed(labels("red").concat(labels("green"), labels("blue")))}, plate solve and calibrate the colour against star spectra.`,
    );
  lines.push(
    (plan.starsApart ? "Stars out (StarNet), then a" : "A") +
      " black point, an automatic stretch and a contrast pass left for you to set" +
      (plan.removeGreen ? "; green noise out" : "") +
      (plan.hue !== null ? `; shown in a colour of ${plan.channels[0]?.label ?? ""}'s own` : "") +
      (plan.starsApart ? "; the stars back, stretched alike." : "."),
  );
  if (haRed !== undefined) lines.push(`${haRed.label}, stretched and starless, added into red.`);
  if (lum !== undefined) lines.push(`${lum.label}, stretched on its own, laid over the colour (LRGB).`);
  lines.push("Curves left straight for you, a JPEG and a write-up.");
  return lines;
}
