// "Start from your frames" (docs/starting.md): what is in a folder of lights and around it (scanFrames), and the
// workflow a plan of the wizard's is built into (buildStarter). The plan itself, every decision of it, is made in
// shared/src/workflow/starter.ts; here it is turned into the assistant's operations (assistant/operations.ts),
// which are the editor's own edits, so that what is built is what the editor could have built step by step.
import { stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import type { UserFilter } from "@fasterism/shared/filters";
import type { Settings } from "@fasterism/shared/settings";
import { TURNED, type FrameScan, type LightFolders, type StarterPlan } from "@fasterism/shared/workflow/starter";
import { emptyWorkflow, type ReadonlyWorkflow } from "@fasterism/shared/workflow/workflow";
import { applyOperations, type Operation } from "./assistant/operations.ts";
import {
  cameraAngleOf,
  centreOf,
  arcminutesApart,
  pointingOf,
  pointingSummary,
  type Pointing,
  type PointedSub,
} from "./assistant/frames.ts";
import { mapLimited, readKeywords, type Keywords } from "./engine/files.ts";
import { listImages } from "./engine/runners.ts";

/** Where the Channel block looks for darks and biases unless told otherwise (shared/src/workflow/standard.ts). */
export const DARK_LIBRARY = "calibration/darks";
export const BIAS_LIBRARY = "calibration/biases";
/** How many frames of the folder are read at most. */
const MOST_READ = 5000;
/** How many headers of each folder elsewhere are read to tell whether it is a folder of flats, and of which filters. */
const SAMPLED_PER_FOLDER = 40;
const READ_AT_ONCE = 16;
/** The tolerances the Channel block matches darks to lights with: a share of the exposure, and degrees. */
const EXPOSURE_TOLERANCE = 0.05;
const TEMPERATURE_TOLERANCE = 3;
/** Lights of two OBJECTs this far apart (arcminutes) are two targets. */
const TWO_TARGETS = 30;
const FITS = new Set([".fit", ".fits", ".fts"]);
const ANY = /^/;

/** A pointing to a ten-thousandth of a degree: all that deciding on a survey needs, without the arithmetic's last digits. */
const rounded = ({ ra, dec }: Pointing): Pointing => ({ ra: Math.round(ra * 1e4) / 1e4, dec: Math.round(dec * 1e4) / 1e4 });

/** A folder that cannot be scanned: outside the home directory, or not there. */
export class ScanError extends Error {
  override readonly name = "ScanError";
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const text = (keywords: Keywords, ...names: string[]): string | undefined => {
  for (const name of names) {
    const value = keywords[name];
    if (value !== undefined && String(value).trim() !== "") return String(value).trim();
  }
  return undefined;
};
const number = (keywords: Keywords, ...names: string[]): number | undefined => {
  const value = Number(text(keywords, ...names));
  return Number.isFinite(value) && text(keywords, ...names) !== undefined ? value : undefined;
};
type FrameType = "light" | "flat" | "dark" | "bias" | "other";
function frameType(keywords: Keywords): FrameType {
  const type = (text(keywords, "IMAGETYP", "FRAMETYP") ?? "").toLowerCase();
  if (/flat/.test(type)) return "flat";
  if (/dark/.test(type)) return "dark";
  if (/bias|offset/.test(type)) return "bias";
  if (/light|science/.test(type)) return "light";
  return "other";
}

/** A path inside the home directory as a Files step takes it: "/" on every system, "" for the home directory. */
const inHome = (home: string, path: string): string => relative(home, path).split(sep).join("/");
const isInside = (home: string, path: string): boolean => {
  const from = relative(home, path);
  return from === "" || (!from.startsWith("..") && !isAbsolute(from));
};

/** At most `count` of `items`, spread evenly over them. */
function spread<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  return Array.from({ length: count }, (_, index) => items[Math.floor((index * items.length) / count)]).filter(
    (item): item is T => item !== undefined,
  );
}
const median = (values: readonly number[]): number | undefined => {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
const commonest = (values: readonly number[]): number | undefined => {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0];
};
const nightOf = (keywords: Keywords): string | undefined => {
  const date = text(keywords, "DATE-OBS")?.slice(0, 10);
  return date !== undefined && /^\d{4}-\d\d-\d\d$/.test(date) ? date : undefined;
};
const days = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const shortSeconds = (seconds: number): number => Number(seconds.toFixed(seconds < 10 ? 2 : 1));

interface Read {
  readonly file: string;
  readonly keywords: Keywords;
}
const readAll = (files: readonly string[]): Promise<Read[]> =>
  mapLimited(files, READ_AT_ONCE, async (file) => ({ file, keywords: await readKeywords(file).catch((): Keywords => ({})) }));

/**
 * What is in `folder` (absolute, or inside the home directory) and what around it serves its lights: the lights
 * by filter, the folders of flats in the home directory that could calibrate them, whether the dark library
 * has darks for their exposures, where they were pointed, and what the user should know first.
 */
export async function scanFrames(home: string, folder: string, tools: FrameScan["tools"]): Promise<FrameScan> {
  const directory = resolve(home, folder);
  if (!isInside(home, directory)) throw new ScanError(403, "The folder is not inside the home directory.");
  const all = await listImages(directory, true, ANY);
  if (all === undefined) throw new ScanError(404, `There is no folder ${inHome(home, directory) || "(the home directory)"}.`);
  const fits = all.filter((file) => FITS.has(extname(file).toLowerCase()));
  const read = await readAll(spread(fits, MOST_READ));

  const lights = read.filter(({ keywords }) => frameType(keywords) === "light");
  const byFilter = new Map<string, Read[]>();
  for (const light of lights) {
    const filter = text(light.keywords, "FILTER") ?? "";
    byFilter.set(filter, [...(byFilter.get(filter) ?? []), light]);
  }
  const angle = commonest(lights.flatMap(({ file, keywords }) => cameraAngleOf(keywords, file) ?? []));
  const nights = lights.flatMap(({ keywords }) => nightOf(keywords) ?? []).sort();
  const date = nights[0];
  const pointings = lights.flatMap(({ keywords }) => pointingOf(keywords) ?? []);

  // the dark library: darks within the Channel block's tolerances of each exposure, temperature and gain
  const darks = (
    await readAll((await listImages(resolve(home, DARK_LIBRARY), true, ANY))?.filter((file) => FITS.has(extname(file).toLowerCase())) ?? [])
  )
    .filter(({ keywords }) => frameType(keywords) === "dark")
    .map(({ keywords }) => ({
      seconds: number(keywords, "EXPTIME", "EXPOSURE"),
      temperature: number(keywords, "CCD-TEMP", "SET-TEMP"),
      gain: number(keywords, "GAIN"),
    }));
  const biasFrames = (
    await readAll((await listImages(resolve(home, BIAS_LIBRARY), true, ANY))?.filter((file) => FITS.has(extname(file).toLowerCase())) ?? [])
  ).filter(({ keywords }) => frameType(keywords) === "bias").length;

  const lightGroups = [...byFilter]
    .map(([filter, subs]) => {
      const exposures = new Map<number, Read[]>();
      for (const sub of subs) {
        const seconds = number(sub.keywords, "EXPTIME", "EXPOSURE");
        if (seconds === undefined) continue;
        const key = [...exposures.keys()].find((known) => Math.abs(known - seconds) <= EXPOSURE_TOLERANCE * known) ?? seconds;
        exposures.set(key, [...(exposures.get(key) ?? []), sub]);
      }
      const unmatchedDarks = [...exposures]
        .filter(([seconds, group]) => {
          const temperature = median(group.flatMap(({ keywords }) => number(keywords, "CCD-TEMP", "SET-TEMP") ?? []));
          const gain = commonest(group.flatMap(({ keywords }) => number(keywords, "GAIN") ?? []));
          return !darks.some(
            (dark) =>
              dark.seconds !== undefined &&
              Math.abs(dark.seconds - seconds) <= EXPOSURE_TOLERANCE * seconds &&
              (temperature === undefined ||
                dark.temperature === undefined ||
                Math.abs(dark.temperature - temperature) <= TEMPERATURE_TOLERANCE) &&
              (gain === undefined || dark.gain === undefined || dark.gain === gain),
          );
        })
        .map(([seconds]) => shortSeconds(seconds));
      return {
        filter,
        frames: subs.length,
        exposures: [...exposures]
          .map(([seconds, group]) => ({ seconds: shortSeconds(seconds), frames: group.length }))
          .sort((a, b) => b.frames - a.frames),
        unmatchedDarks,
      };
    })
    .sort((a, b) => b.frames - a.frames);

  const turned = (other: number | null): boolean => angle !== undefined && other !== null && Math.abs(angle - other) > TURNED;
  // folders of flats: in the home directory, each read in part (a folder of flats is flats throughout)
  const libraries = [resolve(home, DARK_LIBRARY), resolve(home, BIAS_LIBRARY)];
  const everywhere = ((await listImages(home, true, ANY)) ?? []).filter(
    (file) => FITS.has(extname(file).toLowerCase()) && !libraries.some((library) => isInside(library, file)),
  );
  const folders = new Map<string, string[]>();
  for (const file of everywhere) folders.set(dirname(file), [...(folders.get(dirname(file)) ?? []), file]);
  const flats = (
    await mapLimited([...folders], 4, async ([path, files]) => {
      const sample = isInside(directory, path)
        ? read.filter(({ file }) => dirname(file) === path)
        : await readAll(spread(files, SAMPLED_PER_FOLDER));
      const flatsRead = sample.filter(({ keywords }) => frameType(keywords) === "flat");
      if (flatsRead.length === 0) return [];
      const filters = [...new Set(flatsRead.flatMap(({ keywords }) => text(keywords, "FILTER") ?? []))].sort();
      const night = flatsRead.flatMap(({ keywords }) => nightOf(keywords) ?? []).sort()[0];
      const flatAngle = commonest(flatsRead.flatMap(({ file, keywords }) => cameraAngleOf(keywords, file) ?? []));
      return [
        {
          folder: inHome(home, path),
          filters,
          frames: Math.round((files.length * flatsRead.length) / sample.length),
          date: night ?? null,
          inside: isInside(directory, path),
          angle: flatAngle ?? null,
        },
      ];
    })
  )
    .flat()
    .sort(
      (a, b) =>
        Number(b.inside) - Number(a.inside) ||
        (date === undefined ? 0 : (a.date === null ? Infinity : days(a.date, date)) - (b.date === null ? Infinity : days(b.date, date))) ||
        Number(turned(a.angle)) - Number(turned(b.angle)) ||
        (a.folder < b.folder ? -1 : 1),
    );

  return {
    folder: inHome(home, directory),
    files: all.length,
    read: read.length,
    colourLights: lights.filter(({ keywords }) => text(keywords, "BAYERPAT") !== undefined).length,
    lights: lightGroups,
    flats,
    library: { darks: DARK_LIBRARY, darkFrames: darks.length, biases: BIAS_LIBRARY, biasFrames },
    pointing: pointings.length === 0 ? null : rounded(centreOf(pointings)),
    date: date ?? null,
    angle: angle ?? null,
    warnings: scanWarnings(lights),
    tools,
  };
}

/** How many folders of lights `lightFolders` lists. */
export const FOLDERS_LISTED = 12;

/**
 * The folders of the home directory whose image files are lights (by the header of the first FITS file in it),
 * the one written last first: the FOLDERS_LISTED newest. The libraries of darks and biases are left out.
 */
export async function lightFolders(home: string): Promise<LightFolders> {
  const libraries = [resolve(home, DARK_LIBRARY), resolve(home, BIAS_LIBRARY)];
  const files = ((await listImages(home, true, ANY)) ?? []).filter((file) => !libraries.some((library) => isInside(library, file)));
  const folders = new Map<string, string[]>();
  for (const file of files) folders.set(dirname(file), [...(folders.get(dirname(file)) ?? []), file]);
  const listed = await mapLimited([...folders], READ_AT_ONCE, async ([folder, inside]) => {
    const first = inside.find((file) => FITS.has(extname(file).toLowerCase()));
    if (first === undefined || frameType(await readKeywords(first).catch((): Keywords => ({}))) !== "light") return [];
    const written = Math.max(
      ...(await mapLimited(inside, READ_AT_ONCE, (file) =>
        stat(file).then(
          (info) => info.mtimeMs,
          () => 0,
        ),
      )),
    );
    return [{ folder: inHome(home, folder), files: inside.length, written }];
  });
  return {
    folders: listed
      .flat()
      .sort((a, b) => b.written - a.written || (a.folder < b.folder ? -1 : 1))
      .slice(0, FOLDERS_LISTED)
      .map(({ folder, files: count, written }) => ({ folder, files: count, written: new Date(written).toISOString() })),
  };
}

/** What the lights' headers say that the user should know before anything is built of them. */
function scanWarnings(lights: readonly Read[]): string[] {
  const warnings: string[] = [];
  if (lights.length === 0) return ["No lights here: no image file of this folder says it is a light frame (IMAGETYP)."];
  // two targets: lights of more than one OBJECT whose pointings are far apart (one name left over from the last
  // target, pointed where the other is, is one target; a camera turned between them is registered away)
  const objects = new Map<string, { pointings: Pointing[]; count: number }>();
  for (const { keywords } of lights) {
    const name = text(keywords, "OBJECT") ?? "";
    const of = objects.get(name) ?? { pointings: [], count: 0 };
    objects.set(name, of);
    of.count++;
    const pointing = pointingOf(keywords);
    if (pointing !== undefined) of.pointings.push(pointing);
  }
  const centres = [...objects.values()].flatMap(({ pointings }) => (pointings.length > 0 ? [centreOf(pointings)] : []));
  const apart = Math.max(0, ...centres.flatMap((centre) => centres.map((other) => arcminutesApart(centre, other))));
  if (apart > TWO_TARGETS)
    warnings.push(
      `These lights are of ${objects.size} targets (${[...objects]
        .map(([name, { count }]) => `${name === "" ? "no OBJECT" : `"${name}"`}: ${count}`)
        .join(
          ", ",
        )}), ${apart < 120 ? `${Math.round(apart)}′` : `${Math.round(apart / 60)}°`} apart: they would be stacked together. Choose the folder of one target.`,
    );
  // a mount that was not tracking: its RA climbs at the sidereal rate, and the subs are trails
  const byFilter = new Map<string, PointedSub[]>();
  for (const { file, keywords } of lights) {
    const filter = text(keywords, "FILTER") ?? "";
    const time = Date.parse(`${text(keywords, "DATE-OBS") ?? ""}${/[Z+]|-\d\d:\d\d$/.test(text(keywords, "DATE-OBS") ?? "") ? "" : "Z"}`);
    const pointing = pointingOf(keywords);
    const angle = cameraAngleOf(keywords, file);
    byFilter.set(filter, [
      ...(byFilter.get(filter) ?? []),
      {
        ...(pointing === undefined ? {} : { pointing }),
        ...(angle === undefined ? {} : { angle }),
        ...(Number.isFinite(time) ? { time } : {}),
      },
    ]);
  }
  // (a slow drift, which pointingSummary tells an assistant of too, is what a dithered or guided night does)
  for (const [filter, subs] of byFilter)
    for (const line of pointingSummary(subs)
      .slice(1)
      .filter((one) => one.includes("sidereal rate")))
      warnings.push(
        `${filter === "" ? "Lights without a filter" : `The ${filter} lights`}: ${line
          .replace(/^WARNING:\s*/, "")
          .replace(/\s*\(knowledge\/[^)]*\)/g, "")
          .replace(/Leave them out\.?$/, "Move them out of the folder before stacking.")
          .replace(/^the /, "")}.`.replace(/\.\.$/, "."),
      );
  return warnings;
}

// ---- building

type Add = Extract<Operation, { op: "add" }>;
type FrameColour = NonNullable<Extract<Operation, { op: "frame" }>["colour"]>;

/** The colour of a channel's frame: its line's or band's own, as the user's frames have them. */
function laneColour(channel: StarterPlan["channels"][number]): FrameColour {
  if (channel.label === "Hα") return channel.role === "redFromHa" ? "orange" : "green";
  if (channel.label === "OIII") return "blue";
  if (channel.label === "SII") return "red";
  switch (channel.role) {
    case "red":
      return "red";
    case "green":
      return "green";
    case "blue":
      return "blue";
    case "luminance":
      return "yellow";
    default:
      return "orange";
  }
}

/** The fewest last parts of a folder's path that tell it from the others ("2026-10-28/Flat" where every one is ".../Flat"). */
function distinctTail(folder: string, all: readonly string[]): string {
  const parts = folder.split("/");
  for (let count = 1; count < parts.length; count++) {
    const tail = parts.slice(-count).join("/");
    if (all.every((other) => other === folder || !`/${other}`.endsWith(`/${tail}`))) return tail;
  }
  return folder;
}

/** Adds the expression of what is excess Hα over its own sky to red, in a stretched colour image (I1), from a stretched starless Hα (I2). */
const HA_INTO_RED = "min(max(I1+k*max(0,I2-med(I2)-1.4826*mad(I2)),0),1)";

/** The operations that build a plan's workflow on an empty canvas, laid out and framed. */
export function starterOperations(plan: StarterPlan): Operation[] {
  const ops: Operation[] = [];
  /** Steps in a frame of their own: the first, framed, and the rest put into the frame. */
  const framed = (ref: string, title: string, colour: FrameColour, steps: readonly Omit<Add, "op">[]): void => {
    steps.forEach((step, index) => {
      ops.push({ op: "add", ...step, ...(index > 0 ? { frame: `$${ref}` } : {}) });
      if (index === 0) ops.push({ op: "frame", steps: [`$${step.ref ?? ""}`], title, colour, ref });
    });
  };
  const wire = (from: string, to: string): void => {
    ops.push({ op: "connect", from, to });
  };
  const siril = !plan.rcAstro;
  const stretch = (ref: string, colourModel?: string): Omit<Add, "op">[] => [
    { tool: "tool_siril_ght", ref: `${ref}_black`, label: "Black point", params: { stretch: "linstretch", autoBlackPoint: true } },
    {
      tool: "tool_siril_ght",
      ref: `${ref}_stretch`,
      label: "Stretch",
      params: { autoStretch: true, intensity: 8, targetBackground: 0.12, ...(colourModel === undefined ? {} : { colourModel }) },
    },
  ];

  // the frames, calibrated, registered onto the first channel's, stacked, and cropped to what all cover
  const flatFolders = [...new Set(plan.channels.map(({ flats }) => flats).filter((folder) => folder !== ""))];
  const flatRef = (folder: string): string => `flats_${flatFolders.indexOf(folder)}`;
  framed("calibrate", "Calibrate, stack, crop", "grey", [
    { tool: "tool_app_files", ref: "lights", label: "Lights", params: { path: plan.lights } },
    ...flatFolders.map((folder) => ({
      tool: "tool_app_files",
      ref: flatRef(folder),
      label: flatFolders.length === 1 ? "Flats" : `Flats (${distinctTail(folder, flatFolders)})`,
      params: { path: folder },
    })),
    ...plan.channels.map((channel, index) => ({
      tool: "standard_channel",
      ref: `channel_${index}`,
      label: `${channel.label} channel`,
      params: { Filter: channel.filter, "Dark library folder": plan.darks, "Bias library folder": plan.biases },
    })),
    { tool: "standard_common_crop", ref: "crop", label: "Common crop" },
  ]);
  plan.channels.forEach((channel, index) => {
    wire("$lights.out_files", `$channel_${index}.in_lights`);
    if (channel.flats !== "") wire(`$${flatRef(channel.flats)}.out_files`, `$channel_${index}.in_flats`);
    if (index > 0) wire("$channel_0.out_cosmetic_frames", `$channel_${index}.in_reference_frames`);
    wire(`$channel_${index}.out_integrated_image`, `$crop.in_image_${index + 1}`);
  });

  // each channel's lane: its gradient, its linear work, and what it needs to be combined
  const starless = plan.gradient === "starless";
  const linearTool =
    plan.gradient === "survey"
      ? siril
        ? "standard_linear_channel_survey_siril"
        : "standard_linear_channel_survey"
      : siril
        ? "standard_linear_channel_siril"
        : "standard_linear_channel";
  /** What each channel gives on, by its index. */
  const linear: string[] = [];
  plan.channels.forEach((channel, index) => {
    const cropped = `$crop.out_cropped_${index + 1}`;
    const steps: Omit<Add, "op">[] = [];
    if (starless) steps.push({ tool: "standard_starless_gradient", ref: `gradient_${index}`, label: `${channel.label} gradient` });
    const broadColour = channel.role === "red" || channel.role === "green" || channel.role === "blue";
    if (!broadColour)
      steps.push({
        tool: linearTool,
        ref: `linear_${index}`,
        label: `${channel.label} linear`,
        ...(plan.gradient === "survey" ? { params: { Filter: channel.filter } } : {}),
      });
    const matched = plan.colour === "palette" && channel.role === "line" && channel.filter !== plan.matchTo;
    if (matched) {
      const to = plan.channels.find(({ filter }) => filter === plan.matchTo)?.label ?? "";
      steps.push({ tool: "tool_app_linearfit", ref: `match_${index}`, label: `${channel.label} matched to ${to}` });
    }
    if (channel.role === "luminance") steps.push(...stretch(`lum_${index}`));
    if (channel.role === "redFromHa") {
      steps.push(...stretch(`ha_${index}`));
      steps.push({
        tool: "tool_siril_starnet",
        ref: `ha_${index}_starless`,
        label: `${channel.label} starless`,
        params: { stretch: false },
      });
    }
    if (steps.length > 0) {
      const title = broadColour
        ? `${channel.label} gradient`
        : channel.role === "luminance"
          ? `${channel.label}: linear and stretch`
          : channel.role === "redFromHa"
            ? `${channel.label} for red`
            : `${channel.label} linear`;
      framed(`lane_${index}`, title, laneColour(channel), steps);
    }
    let at = cropped;
    if (starless) {
      wire(at, `$gradient_${index}.in_image`);
      if (index > 0) wire("$gradient_0.out_sky", `$gradient_${index}.in_given_mask`);
      at = `$gradient_${index}.out_corrected`;
    }
    if (!broadColour) {
      wire(at, `$linear_${index}.in_image`);
      at = `$linear_${index}.out_linear`;
    }
    linear[index] = at;
    if (channel.role === "luminance" || channel.role === "redFromHa") {
      const ref = channel.role === "luminance" ? `lum_${index}` : `ha_${index}`;
      wire(at, `$${ref}_black.in_image`);
      wire(`$${ref}_black.out_image`, `$${ref}_stretch.in_image`);
      if (channel.role === "redFromHa") wire(`$${ref}_stretch.out_image`, `$${ref}_starless.in_image`);
    }
  });
  plan.channels.forEach((channel, index) => {
    if (plan.colour !== "palette" || channel.role !== "line" || channel.filter === plan.matchTo) return;
    const to = plan.channels.findIndex(({ filter }) => filter === plan.matchTo);
    wire(linear[index] ?? "", `$match_${index}.in_image`);
    wire(linear[to] ?? "", `$match_${index}.in_reference`);
    linear[index] = `$match_${index}.out_image`;
  });
  const of = (filter: string): string => linear[plan.channels.findIndex((channel) => channel.filter === filter)] ?? "";
  const indexOf = (role: StarterPlan["channels"][number]["role"]): number => plan.channels.findIndex((channel) => channel.role === role);

  // the colour image, still linear
  let image: string;
  if (plan.colour === "palette" && plan.palette !== null) {
    framed("combine", `Combine ${plan.palette.name}`, "yellow", [
      { tool: "tool_siril_rgbcomp", ref: "combined", label: plan.palette.name },
    ]);
    wire(of(plan.palette.r), "$combined.in_r");
    wire(of(plan.palette.g), "$combined.in_g");
    wire(of(plan.palette.b), "$combined.in_b");
    image = "$combined.out_image";
  } else if (plan.colour === "rgb") {
    const filterOf = (role: "red" | "green" | "blue"): string => plan.channels[indexOf(role)]?.filter ?? "";
    framed("combine", "Colour", "yellow", [
      {
        tool: siril ? "standard_linear_colour_siril" : "standard_linear_colour",
        ref: "colour",
        label: "Linear colour",
        params: { "Red filter": filterOf("red"), "Green filter": filterOf("green"), "Blue filter": filterOf("blue") },
      },
    ]);
    wire(linear[indexOf("red")] ?? "", "$colour.in_red");
    wire(linear[indexOf("green")] ?? "", "$colour.in_green");
    wire(linear[indexOf("blue")] ?? "", "$colour.in_blue");
    image = "$colour.out_linear";
  } else image = linear[0] ?? "";

  // the stars apart, the stretch, and what colours the stretched image
  const colourModel = plan.colour === "palette" ? "even" : plan.colour === "rgb" ? "human" : undefined;
  framed("stretch", plan.starsApart ? "Stars apart and stretch" : "Stretch", "purple", [
    ...(plan.starsApart ? [{ tool: "tool_siril_starnet", ref: "starless", label: "Stars out" }] : []),
    ...stretch("main", colourModel),
    { tool: "tool_siril_ght", ref: "main_contrast", label: "Contrast" },
    ...(plan.removeGreen ? [{ tool: "tool_siril_rmgreen", ref: "green", label: "Green noise out" }] : []),
    ...(plan.hue !== null
      ? [
          {
            tool: "tool_app_colorize",
            ref: "colourize",
            label: `In the colour of ${plan.channels[0]?.label ?? ""}`,
            params: { hue: plan.hue },
          },
        ]
      : []),
  ]);
  if (plan.starsApart) {
    wire(image, "$starless.in_image");
    wire("$starless.out_image", "$main_black.in_image");
    wire("$starless.out_stars_screen", "$main_black.in_stars");
    wire("$main_black.out_stars", "$main_stretch.in_stars");
    wire("$main_stretch.out_stars", "$main_contrast.in_stars");
  } else wire(image, "$main_black.in_image");
  wire("$main_black.out_image", "$main_stretch.in_image");
  wire("$main_stretch.out_image", "$main_contrast.in_image");
  let at = "$main_contrast.out_image";
  if (plan.removeGreen) {
    wire(at, "$green.in_image");
    at = "$green.out_image";
  }
  if (plan.hue !== null) {
    wire(at, "$colourize.in_image");
    at = "$colourize.out_image";
  }

  // the stars back, what else goes into the colour, and the finish
  const ha = indexOf("redFromHa");
  const lum = indexOf("luminance");
  framed("finish", "Finish and export", "teal", [
    ...(plan.starsApart ? [{ tool: "tool_app_blend", ref: "stars_back", label: "Stars back", params: { mode: "screen" } }] : []),
    ...(ha >= 0
      ? [
          {
            tool: "tool_siril_pm",
            ref: "ha_red",
            label: `${plan.channels[ha]?.label ?? ""} into red`,
            params: {
              singleExpression: false,
              expressionRed: HA_INTO_RED,
              expressionGreen: "I1",
              expressionBlue: "I1",
              parameters: "k=0.4",
            },
          },
        ]
      : []),
    ...(lum >= 0 ? [{ tool: "tool_siril_lrgb", ref: "lrgb", label: "LRGB" }] : []),
    { tool: "tool_app_curves", ref: "curves", label: "Curves" },
    { tool: "tool_app_jpeg", ref: "jpeg", label: "JPEG" },
    { tool: "tool_app_writeup", ref: "writeup", label: "Write-up" },
  ]);
  if (plan.starsApart) {
    wire(at, "$stars_back.in_a");
    wire("$main_contrast.out_stars", "$stars_back.in_b");
    at = "$stars_back.out_image";
  }
  if (ha >= 0) {
    wire(at, "$ha_red.in_image");
    wire(`$ha_${ha}_starless.out_image`, "$ha_red.in_i2");
    at = "$ha_red.out_image";
  }
  if (lum >= 0) {
    wire(`$lum_${lum}_stretch.out_image`, "$lrgb.in_l");
    wire(at, "$lrgb.in_rgb");
    at = "$lrgb.out_image";
  }
  wire(at, "$curves.in_image");
  wire("$curves.out_image", "$jpeg.in_image");
  wire("$jpeg.out_image", "$writeup.in_final");
  ops.push({ op: "tidy" });
  return ops;
}

/** The workflow of a plan: built on an empty canvas under the app's settings, as the editor would have added each step. */
export function buildStarter(plan: StarterPlan, settings: Settings, filters: readonly UserFilter[] = settings.filters): ReadonlyWorkflow {
  return applyOperations(emptyWorkflow(), starterOperations(plan), { filters, settings }).workflow;
}
