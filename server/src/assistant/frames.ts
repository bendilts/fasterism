// What frames the user has, as text for an assistant that is to build a workflow for them: which folders of
// the home directory hold image files, and for one folder what those files are by their headers (lights, flats
// or darks, of which filter, how long, at what gain and temperature, of which object). The folders are named
// as a Files step names them: by their path inside the home directory.
import { stat } from "node:fs/promises";
import { basename, dirname, relative, sep } from "node:path";
import { mapLimited, readKeywords, type Keywords } from "../engine/files.ts";
import { listImages } from "../engine/runners.ts";

/** How many files' headers are read for one summary. A night is hundreds; more than this is a whole archive. */
export const MAX_FRAMES = 5000;
/** How many files are read at a time. */
const READ_AT_ONCE = 16;

/** How many folders the list of them shows unless all are asked for: the ones written last, which is where a new session is. */
export const FOLDERS_SHOWN = 40;

const ANY = /^/;

/** A path inside the home directory as a Files step's `path` takes it: with "/" on every system, "" for the home directory itself. */
function inHome(home: string, path: string): string {
  return relative(home, path).split(sep).join("/");
}

/**
 * The folders inside `directory` (and it) that hold image files directly, with how many and when the newest
 * was written, the one written last first: where the sessions are, and which one is new. A home directory
 * that has been worked in for a while holds hundreds, most of them old work, so only the FOLDERS_SHOWN written
 * last are listed unless `all`. Undefined if there is no such folder.
 */
export async function folderReport(home: string, directory: string, now = Date.now(), all = false): Promise<string | undefined> {
  const files = await listImages(directory, true, ANY);
  if (!files) return undefined;
  const folders = new Map<string, { count: number; newest: number }>();
  await mapLimited(files, READ_AT_ONCE, async (file) => {
    const written = await stat(file).then(
      (info) => info.mtimeMs,
      () => 0,
    );
    const folder = folders.get(dirname(file)) ?? { count: 0, newest: 0 };
    folders.set(dirname(file), { count: folder.count + 1, newest: Math.max(folder.newest, written) });
  });
  const ago = (time: number): string => {
    const hours = (now - time) / 3_600_000;
    return hours < 48 ? `${Math.max(0, Math.round(hours))} h ago` : `${Math.round(hours / 24)} days ago`;
  };
  const sorted = [...folders].sort(([a, one], [b, other]) => other.newest - one.newest || (a < b ? -1 : 1));
  const shown = all ? sorted : sorted.slice(0, FOLDERS_SHOWN);
  const lines = shown.map(([folder, { count, newest }]) => {
    const when = `${new Date(newest).toISOString().slice(0, 16).replace("T", " ")} UTC, ${ago(newest)}`;
    return `  ${JSON.stringify(inHome(home, folder))}: ${count} image file${count === 1 ? "" : "s"}, newest written ${when}`;
  });
  return [
    `home directory: ${home}`,
    `${folders.size} folder${folders.size === 1 ? "" : "s"} with image files, the one written last first (a Files step's "path" is the text in quotes):`,
    ...lines,
    ...(shown.length < sorted.length
      ? [
          `  and ${sorted.length - shown.length} folders written before those (frames --all lists every one; frames "<folder>" looks into one)`,
        ]
      : []),
  ].join("\n");
}

const text = (keywords: Keywords, ...names: string[]): string | undefined => {
  for (const name of names) {
    const value = keywords[name];
    if (value !== undefined && String(value).trim() !== "") return String(value).trim();
  }
  return undefined;
};

/** What kind of frame a file is, by the header keywords that calibration and the choice of blocks go by. */
function kind(keywords: Keywords): string {
  if (Object.keys(keywords).length === 0) return "no header keywords (not FITS, or unreadable)";
  const number = (digits: number, ...names: string[]): string | undefined => {
    const value = Number(text(keywords, ...names));
    return Number.isFinite(value) ? String(Number(value.toFixed(digits))) : undefined;
  };
  const exact = (...names: string[]): string | undefined => {
    const value = Number(text(keywords, ...names));
    return Number.isFinite(value) ? String(value) : undefined;
  };
  const part = (label: string, value: string | undefined, unit = ""): string[] => (value === undefined ? [] : [`${label}${value}${unit}`]);
  const filter = text(keywords, "FILTER");
  const object = text(keywords, "OBJECT");
  return [
    text(keywords, "IMAGETYP") ?? "no IMAGETYP",
    filter === undefined ? "no FILTER" : `filter ${JSON.stringify(filter)}`,
    // as the header has it, not rounded: a row of Select by header's "Other keywords" compares numbers by value
    ...part("", exact("EXPTIME", "EXPOSURE"), " s"),
    ...part("gain ", number(1, "GAIN")),
    ...part("offset ", number(1, "OFFSET")),
    ...part("bin ", number(0, "XBINNING")),
    ...part("", number(0, "CCD-TEMP", "SET-TEMP"), " °C"),
    ...part(
      "",
      text(keywords, "NAXIS1") && text(keywords, "NAXIS2") ? `${text(keywords, "NAXIS1")}x${text(keywords, "NAXIS2")}` : undefined,
      " px",
    ),
    ...part("colour sensor, Bayer pattern ", text(keywords, "BAYERPAT")),
    ...part("camera ", text(keywords, "INSTRUME")),
    ...part("object ", object === undefined ? undefined : JSON.stringify(object)),
  ].join(", ");
}

/** Where a sub was pointed, by its header: RA and DEC in degrees (RA, DEC; or OBJCTRA, OBJCTDEC as "h m s", "d m s"). */
export interface Pointing {
  readonly ra: number;
  readonly dec: number;
}

/** "23 21 14.2", "+61:20:25" or a number of degrees → the number (`hours`: the sexagesimal value is in hours). */
function sexagesimal(value: string | number | boolean | undefined, hours: boolean): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const parts = value
    .trim()
    .split(/[\s:hdm°'"]+/u)
    .filter((part) => part !== "");
  if (parts.length === 0) return undefined;
  const numbers = parts.map(Number);
  if (numbers.some((number) => !Number.isFinite(number))) return undefined;
  if (numbers.length === 1) return numbers[0];
  const sign = parts[0]?.startsWith("-") ? -1 : 1;
  const [whole = 0, minutes = 0, seconds = 0] = numbers.map(Math.abs);
  return sign * (whole + minutes / 60 + seconds / 3600) * (hours ? 15 : 1);
}

/** A sub's pointing by its header; undefined where the header has none. */
export function pointingOf(keywords: Keywords): Pointing | undefined {
  const ra = sexagesimal(keywords["RA"], false) ?? sexagesimal(keywords["OBJCTRA"], true);
  const dec = sexagesimal(keywords["DEC"], false) ?? sexagesimal(keywords["OBJCTDEC"], false);
  if (ra === undefined || dec === undefined || Math.abs(dec) > 90) return undefined;
  return { ra: ((ra % 360) + 360) % 360, dec };
}

/**
 * A sub's camera angle in degrees: the rotator's (ROTATOR, ROTATANG, ROTANGLE) or else the one capture software
 * writes into the file name ("…_57deg_0003.fit").
 */
export function cameraAngleOf(keywords: Keywords, file: string): number | undefined {
  for (const name of ["ROTATOR", "ROTATANG", "ROTANGLE"]) {
    const value = keywords[name];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  const named = /[_ -](\d+(?:\.\d+)?)deg(?=[_ .-])/i.exec(basename(file))?.[1];
  return named === undefined ? undefined : Number(named);
}

/** The distance between two pointings on the sky, in arcminutes. */
export function arcminutesApart(one: Pointing, other: Pointing): number {
  const radians = Math.PI / 180;
  const half = (degrees: number): number => Math.sin((degrees * radians) / 2) ** 2;
  const a = half(other.dec - one.dec) + Math.cos(one.dec * radians) * Math.cos(other.dec * radians) * half(other.ra - one.ra);
  return ((2 * Math.asin(Math.min(1, Math.sqrt(a)))) / radians) * 60;
}

/** The RA difference `to` − `from` in degrees, the short way round (350° to 2° is +12°). */
const raStep = (from: number, to: number): number => ((((to - from + 180) % 360) + 360) % 360) - 180;

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return sorted.length % 2 === 1 ? (sorted[Math.floor(middle)] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/** Where a group of subs was pointed: the median of their RAs (taken round the circle) and of their DECs. */
export function centreOf(pointings: readonly Pointing[]): Pointing {
  const first = pointings[0]?.ra ?? 0;
  const ra = first + median(pointings.map(({ ra }) => raStep(first, ra)));
  return { ra: ((ra % 360) + 360) % 360, dec: median(pointings.map(({ dec }) => dec)) };
}

/** A pointing as an observer writes it: "23h21m17s +61°20'". */
export function formatPointing({ ra, dec }: Pointing): string {
  const seconds = Math.round((ra / 15) * 3600) % 86_400;
  const arcminutes = Math.round(Math.abs(dec) * 60);
  const two = (value: number): string => String(value).padStart(2, "0");
  return (
    `RA ${two(Math.floor(seconds / 3600))}h${two(Math.floor(seconds / 60) % 60)}m${two(seconds % 60)}s ` +
    `DEC ${dec < 0 ? "-" : "+"}${two(Math.floor(arcminutes / 60))}°${two(arcminutes % 60)}'`
  );
}

/**
 * How fast an untracked mount's RA climbs, in degrees an hour: the sky turns 360° in a sidereal day, and a mount
 * that stands still points at an RA that grows by as much (its coordinates are those it reports as it stands).
 */
export const SIDEREAL_DEGREES_PER_HOUR = 360 / 23.9345;
/** A pointing that moves this far or more over a group of subs, steadily, is told as a drift: a few dithers are less. */
export const DRIFT_ARCMINUTES = 3;
/** How long a stretch of subs the RA's rate is measured over, in milliseconds. */
const UNTRACKED_WINDOW = 5 * 60_000;
/** Subs farther than this from the centre of their group are counted apart: a dither is less. */
export const OFF_CENTRE_ARCMINUTES = 2;

/** One light sub, as the pointing summary reads it. */
export interface PointedSub {
  readonly pointing?: Pointing;
  readonly angle?: number;
  /** DATE-OBS in milliseconds. */
  readonly time?: number;
}

const formatAngle = (degrees: number): string => `${Number(degrees.toFixed(1))}°`;
const clock = (time: number): string => new Date(time).toISOString().slice(11, 16);
const duration = (milliseconds: number): string => {
  const minutes = Math.round(milliseconds / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};
const arcminutes = (value: number): string => `${value < 10 ? value.toFixed(1) : Math.round(value)}'`;

/**
 * What the pointing and the camera angle of a group of subs (one filter, one object) say: where it was pointed,
 * how far the subs spread around that, how far the pointing went from the first sub to the last, and whether it
 * went steadily: a mount that stopped tracking reports an RA that climbs at the sidereal rate, and its subs are
 * trails, which registration then refuses as "Cannot perform star matching" (knowledge/fixes/session-frames.md).
 */
export function pointingSummary(subs: readonly PointedSub[]): string[] {
  const pointed = subs.filter((sub): sub is PointedSub & { pointing: Pointing } => sub.pointing !== undefined);
  const parts: string[] = [];
  const warnings: string[] = [];
  if (pointed.length > 0) {
    const centre = centreOf(pointed.map(({ pointing }) => pointing));
    const away = pointed.map((sub) => ({ sub, distance: arcminutesApart(centre, sub.pointing) }));
    const far = away.filter(({ distance }) => distance > OFF_CENTRE_ARCMINUTES);
    const widest = Math.max(...away.map(({ distance }) => distance));
    parts.push(
      `pointed at ${formatPointing(centre)}` +
        (far.length === 0
          ? `, every sub within ${arcminutes(widest)} of it`
          : `, ${pointed.length - far.length} sub${pointed.length - far.length === 1 ? "" : "s"} within ${OFF_CENTRE_ARCMINUTES}' of it and ${far.length} up to ${arcminutes(widest)} away`) +
        (pointed.length < subs.length ? ` (${subs.length - pointed.length} with no RA/DEC)` : ""),
    );
    const timed = pointed.filter((sub): sub is typeof sub & { time: number } => sub.time !== undefined).sort((a, b) => a.time - b.time);
    const first = timed[0];
    const last = timed.at(-1);
    if (first !== undefined && last !== undefined && timed.length >= 2) {
      const drift = arcminutesApart(first.pointing, last.pointing);
      // steadily: the distance from the first sub grows, or stays (a mount's RA and DEC are read now and then,
      // so subs one after another often repeat a pointing), nearly every time from one sub to the next
      let growing = 0;
      for (let index = 1; index < timed.length; index++) {
        const before = timed[index - 1];
        const now = timed[index];
        if (
          before !== undefined &&
          now !== undefined &&
          arcminutesApart(first.pointing, now.pointing) >= arcminutesApart(first.pointing, before.pointing) - 0.2
        )
          growing++;
      }
      const steady = drift >= DRIFT_ARCMINUTES && growing >= 0.8 * (timed.length - 1);
      parts.push(
        `drift ${arcminutes(drift)} from the first sub to the last, over ${duration(last.time - first.time)}${steady ? ", steadily" : ""}`,
      );
      // the subs taken while the RA climbed at about the sidereal rate, each measured over UNTRACKED_WINDOW or
      // more (as the RA is read now and then, from one sub to the next it often stands, then jumps): the mount
      // was standing still
      const untracked = new Set<number>();
      for (let index = 0; index < timed.length; index++) {
        const from = timed[index];
        if (from === undefined) continue;
        // (the last stretch, shorter, so that the subs at the end are measured too)
        const found = timed.findIndex((sub) => sub.time - from.time >= UNTRACKED_WINDOW);
        const end = found >= 0 ? found : timed.length - 1;
        const to = timed[end];
        if (to === undefined || to.time - from.time < UNTRACKED_WINDOW / 2) break;
        const hours = (to.time - from.time) / 3_600_000;
        if (hours > 1) continue;
        const rate = raStep(from.pointing.ra, to.pointing.ra) / hours;
        if (rate > 0.7 * SIDEREAL_DEGREES_PER_HOUR && rate < 1.3 * SIDEREAL_DEGREES_PER_HOUR)
          for (let inside = index; inside <= end; inside++) untracked.add(inside);
      }
      if (untracked.size >= 3) {
        const times = [...untracked].sort((a, b) => a - b).map((index) => timed[index]?.time ?? 0);
        warnings.push(
          `WARNING: the RA climbs at about the sidereal rate (${formatAngle(SIDEREAL_DEGREES_PER_HOUR)}/h) across ${untracked.size} subs, ` +
            `${clock(times[0] ?? 0)} to ${clock(times.at(-1) ?? 0)} UTC: the mount was not tracking, those subs are trails. Leave them out ` +
            `(knowledge/fixes/session-frames.md, "Subs taken without tracking")`,
        );
      } else if (steady)
        warnings.push(
          `WARNING: the pointing drifts steadily (${arcminutes(drift / Math.max(1, (last.time - first.time) / 60_000))} a minute): look at the subs' thumbnails for trails before stacking them`,
        );
    }
  } else parts.push("no RA/DEC in the headers");
  const angles = new Map<number, number>();
  for (const { angle } of subs) if (angle !== undefined) angles.set(angle, (angles.get(angle) ?? 0) + 1);
  if (angles.size === 1) parts.push(`camera angle ${formatAngle([...angles.keys()][0] ?? 0)}`);
  else if (angles.size > 1)
    parts.push(
      `camera angles ${[...angles]
        .sort(([a], [b]) => a - b)
        .map(([angle, count]) => `${formatAngle(angle)} (${count})`)
        .join(", ")}`,
    );
  return [parts.join("; "), ...warnings];
}

const isLight = (keywords: Keywords): boolean => /light|science/i.test(text(keywords, "IMAGETYP", "FRAMETYP") ?? "");

/**
 * The image files of a folder (and of the folders in it) by what their headers say they are: per folder, each
 * kind of frame once, with how many there are and the nights they were taken; and of the lights, per filter and
 * object, where they were pointed and at what camera angle (pointingSummary). Undefined if there is no such folder.
 */
export async function framesReport(home: string, directory: string): Promise<string | undefined> {
  const all = await listImages(directory, true, ANY);
  if (!all) return undefined;
  const files = all.slice(0, MAX_FRAMES);
  const read = await mapLimited(files, READ_AT_ONCE, async (file) => ({
    file,
    keywords: await readKeywords(file).catch((): Keywords => ({})),
  }));
  const folders = new Map<string, Map<string, { count: number; dates: Set<string> }>>();
  const lights = new Map<string, Map<string, { filter?: string; object?: string; subs: PointedSub[] }>>();
  for (const { file, keywords } of read) {
    if (isLight(keywords)) {
      const filter = text(keywords, "FILTER");
      const object = text(keywords, "OBJECT");
      const groups = lights.get(dirname(file)) ?? new Map<string, { filter?: string; object?: string; subs: PointedSub[] }>();
      lights.set(dirname(file), groups);
      const key = JSON.stringify([filter, object]);
      const group = groups.get(key) ?? {
        ...(filter === undefined ? {} : { filter }),
        ...(object === undefined ? {} : { object }),
        subs: [],
      };
      groups.set(key, group);
      const time = Date.parse(`${text(keywords, "DATE-OBS") ?? ""}${/[Z+]|-\d\d:\d\d$/.test(text(keywords, "DATE-OBS") ?? "") ? "" : "Z"}`);
      const pointing = pointingOf(keywords);
      const angle = cameraAngleOf(keywords, file);
      group.subs.push({
        ...(pointing === undefined ? {} : { pointing }),
        ...(angle === undefined ? {} : { angle }),
        ...(Number.isFinite(time) ? { time } : {}),
      });
    }
    const kinds = folders.get(dirname(file)) ?? new Map<string, { count: number; dates: Set<string> }>();
    folders.set(dirname(file), kinds);
    const group = kinds.get(kind(keywords)) ?? { count: 0, dates: new Set<string>() };
    kinds.set(kind(keywords), group);
    group.count++;
    const date = text(keywords, "DATE-OBS")?.slice(0, 10);
    if (date !== undefined) group.dates.add(date);
  }
  const lines: string[] = [`home directory: ${home}`];
  if (all.length > files.length)
    lines.push(`(only the first ${files.length} of ${all.length} files were read: ask for a folder further in)`);
  if (files.length === 0) lines.push(`no image files in ${JSON.stringify(inHome(home, directory))}`);
  for (const [folder, kinds] of [...folders].sort(([a], [b]) => (a < b ? -1 : 1))) {
    lines.push("", `${JSON.stringify(inHome(home, folder))}:`);
    for (const [what, { count, dates }] of [...kinds].sort(([, a], [, b]) => b.count - a.count)) {
      const days = [...dates].sort();
      const when =
        days.length === 0 ? "" : days.length === 1 ? `, taken ${days[0]}` : `, taken ${days[0]} to ${days.at(-1)} (${days.length} dates)`;
      lines.push(`  ${count} x ${what}${when}`);
    }
    const groups = [...(lights.get(folder)?.values() ?? [])].sort(
      (a, b) => (a.object ?? "").localeCompare(b.object ?? "") || (a.filter ?? "").localeCompare(b.filter ?? ""),
    );
    if (groups.length === 0) continue;
    lines.push("  where the lights were pointed (RA/DEC headers) and the camera angle, by object and filter:");
    for (const { filter, object, subs } of groups) {
      const [summary = "", ...warnings] = pointingSummary(subs);
      const name = `${object === undefined ? "no OBJECT" : `object ${JSON.stringify(object)}`}, ${filter === undefined ? "no FILTER" : `filter ${JSON.stringify(filter)}`}`;
      lines.push(
        `    ${name}, ${subs.length} sub${subs.length === 1 ? "" : "s"}: ${summary}`,
        ...warnings.map((warning) => `      ${warning}`),
      );
    }
    // lights of more than one OBJECT: two targets, or one whose OBJECT was left over from the last (the pointing
    // and the camera angle tell them apart: knowledge/fixes/session-frames.md)
    const objects = new Map<string, { pointings: Pointing[]; angles: Set<number> }>();
    for (const { object, subs } of groups) {
      const of = objects.get(object ?? "") ?? { pointings: [], angles: new Set<number>() };
      objects.set(object ?? "", of);
      for (const { pointing, angle } of subs) {
        if (pointing !== undefined) of.pointings.push(pointing);
        if (angle !== undefined) of.angles.add(angle);
      }
    }
    if (objects.size > 1) {
      const centres = [...objects].flatMap(([, { pointings }]) => (pointings.length > 0 ? [centreOf(pointings)] : []));
      const apart = Math.max(0, ...centres.flatMap((centre) => centres.map((other) => arcminutesApart(centre, other))));
      const each = [...objects]
        .map(([object, { angles }]) => {
          const shown = [...angles].sort((a, b) => a - b).map(formatAngle);
          return `${object === "" ? "no OBJECT" : JSON.stringify(object)}${shown.length === 0 ? "" : ` at ${shown.join(", ")}`}`;
        })
        .join("; ");
      lines.push(
        `    NOTE: lights of ${objects.size} objects in one folder (${each})` +
          (centres.length > 1 ? `, their centres up to ${arcminutes(apart)} apart` : "") +
          `. Another camera angle or a centre far off is another target: select each by its OBJECT (a "where" row of Select by header) and never stack them together; ` +
          `one centre and one angle under two names is one target (knowledge/fixes/session-frames.md)`,
      );
    }
  }
  return lines.join("\n");
}
