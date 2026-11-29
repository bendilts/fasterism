// An image by a few numbers that say whether a step has damaged it: how much of it is blown (at white), how
// much crushed (at black), how bright and what colour its sky is, and how bright its subject. A picture cannot
// say these, and a slider is easily dragged past the point where the highlights are gone for good.
//
// The same numbers and the same limits wherever they are said: under a live picture as a setting is dragged
// (web: steps/live-health.ts, from every pixel of the result), on the picture of what a step gave (the server's
// /api/pictures/<hash>/health, from what is kept beside the picture) and in the assistant's `measure`
// (server/src/assistant/measure.ts), which judges a stretch by them.
//
//   blown, crushed   the share of each channel's pixels at or above BLOWN, and at 0, counted at the image's full
//                    size. They mean the same for a linear image as for a stretched one.
//   sky, subject     the level of each channel in the darkest tenth and in the brightest twentieth of the blocks
//                    of the reduced image, a block being the median of its pixels (a star in it does not move
//                    it). Of a stretched image only: a linear one is dark by its nature.
//
// `healthFindings` puts them into words and says which are trouble. Blown and crushed are trouble when there is
// more than a trace (TRACE) and the step made it so: beside the image arriving at the step, more than there was.
// More than a trace that arrived so, or with nothing to hold it against, is only a note, and so is where the
// sky and the subject sit, which is partly taste.
import { isArray, isNullable, isNumber, isObject, type ValidatedType } from "../validator.ts";
import type { PictureHistogram, PictureStatistics, PictureValues } from "./values.ts";

/** From this level a pixel counts as blown: nothing above it can be told apart on a screen or in a JPEG. */
export const BLOWN = 0.99;
/** Below this a sample is at 0: what the histogram of an image counts at its level 0 (round(v × 65535) = 0). */
export const AT_ZERO = 0.5 / 65535;
/** A share of a channel's pixels up to this is a trace: blown star cores, a few dead pixels. More is said. */
export const TRACE = 0.001;
/** Where the sky of a stretched image usually sits: dark, and not black. */
export const SKY_RANGE: readonly [number, number] = [0.06, 0.12];
/** Where the bright part of the subject of a stretched image usually sits. */
export const SUBJECT_RANGE: readonly [number, number] = [0.3, 0.8];
/** A channel of the sky this far from the mean of the three, as a share of it, is a tint. */
export const TINT = 0.05;

/** How many blocks the map has across; down, as many as make them about square. */
const MAP_COLUMNS = 12;
/** The share of the blocks taken for the sky: the darkest. */
const SKY_SHARE = 0.1;
/** The share taken for the subject: the brightest. Fewer, as a small subject is only a few blocks. */
const SUBJECT_SHARE = 0.05;

export const isImageHealth = isObject({
  /** The share of each channel's pixels at 0 (below AT_ZERO), at the image's full size. */
  atZero: isArray(isNumber),
  /** The share of each channel's pixels at or above BLOWN, at the image's full size. */
  blown: isArray(isNumber),
  /** The level of each channel in the darkest tenth of the blocks; null of a linear image. */
  sky: isNullable(isArray(isNumber)),
  /** The level of each channel in the brightest twentieth of the blocks; null of a linear image. */
  subject: isNullable(isArray(isNumber)),
});
export type ImageHealth = ValidatedType<typeof isImageHealth>;

/** Where the health of the image the picture at `picture` (previewUrl) is of is to be had: isImageHealth. */
export function pictureHealthUrl(picture: string): string {
  return `${picture}/health`;
}

/** The level below which this share of a channel's pixels lies, to the width of one histogram level. */
export function levelBelow(counts: Uint32Array, share: number): number {
  let total = 0;
  for (const count of counts) total += count;
  let seen = 0;
  for (let bin = 0; bin < counts.length; bin++) {
    seen += counts[bin] ?? 0;
    if (seen >= share * total) return bin / Math.max(1, counts.length - 1);
  }
  return 1;
}

/** The share of a channel's pixels at or above `from`. */
export function shareFrom(counts: Uint32Array, from: number): number {
  let total = 0;
  let above = 0;
  const first = Math.round(from * (counts.length - 1));
  for (let bin = 0; bin < counts.length; bin++) {
    total += counts[bin] ?? 0;
    if (bin >= first) above += counts[bin] ?? 0;
  }
  return total === 0 ? 0 : above / total;
}

/** The share of a channel's pixels at level 0 of its histogram. */
export function shareAtZero(counts: Uint32Array): number {
  let total = 0;
  for (const count of counts) total += count;
  return total === 0 ? 0 : (counts[0] ?? 0) / total;
}

function median(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  const sorted = samples.sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** The blocks of an image: how many, and the median of each in each channel, row by row. */
export interface Blocks {
  readonly columns: number;
  readonly rows: number;
  readonly channels: number[][];
}

/**
 * The reduced image as a grid of blocks, each the median of its pixels (a star in a block does not move it): by
 * channel, row by row. `most`: of a block of more pixels than this, an even grid of about so many is taken (the
 * same ones every time), for a map that is made again with every movement of a slider. `across`: how many blocks
 * the grid has across (the map's twelve unless said); down, as many as make them about square.
 */
export function blockMedians(values: PictureValues, most = Infinity, across = MAP_COLUMNS): Blocks {
  const columns = Math.max(1, Math.min(across, values.width));
  const rows = Math.max(1, Math.min(values.height, Math.round((columns * values.height) / values.width)));
  const stride = Math.max(1, Math.floor(Math.sqrt((values.width * values.height) / (columns * rows) / most)));
  const channels = values.channels.map((channel) => {
    const grid: number[] = [];
    for (let row = 0; row < rows; row++) {
      const top = Math.floor((row * values.height) / rows);
      const bottom = Math.floor(((row + 1) * values.height) / rows);
      for (let column = 0; column < columns; column++) {
        const left = Math.floor((column * values.width) / columns);
        const right = Math.floor(((column + 1) * values.width) / columns);
        const samples = new Float32Array(Math.ceil((bottom - top) / stride) * Math.ceil((right - left) / stride));
        let next = 0;
        for (let y = top; y < bottom; y += stride) {
          for (let x = left; x < right; x += stride) samples[next++] = channel[y * values.width + x] ?? 0;
        }
        grid.push(median(samples));
      }
    }
    return grid;
  });
  return { columns, rows, channels };
}

/**
 * The sky and the subject of an image by its blocks: the level of each channel in the darkest tenth of them and
 * in the brightest twentieth (by the mean of their channels), each the median of those blocks.
 */
export function skyAndSubject(blocks: Blocks): { readonly sky: number[]; readonly subject: number[] } {
  const count = Math.max(1, blocks.channels.length);
  const total = blocks.columns * blocks.rows;
  const brightness = Array.from({ length: total }, (_, at) => blocks.channels.reduce((sum, grid) => sum + (grid[at] ?? 0), 0) / count);
  const order = brightness.map((_, at) => at).sort((a, b) => (brightness[a] ?? 0) - (brightness[b] ?? 0));
  const take = (share: number): number => Math.max(1, Math.round(total * share));
  const over = (which: readonly number[]): number[] =>
    blocks.channels.map((grid) => median(Float32Array.from(which, (at) => grid[at] ?? 0)));
  return { sky: over(order.slice(0, take(SKY_SHARE))), subject: over(order.slice(-take(SUBJECT_SHARE))) };
}

/**
 * The health of an image from what is counted of it at full size (the shares of each channel at 0 and blown) and
 * its values reduced as its picture is. `linear`: it is a linear image, of which the sky and the subject say nothing.
 */
export function healthOf(
  tally: { readonly atZero: readonly number[]; readonly blown: readonly number[] },
  values: PictureValues,
  linear: boolean,
  most = Infinity,
): ImageHealth {
  const levels = linear ? undefined : skyAndSubject(blockMedians(values, most));
  return { atZero: [...tally.atZero], blown: [...tally.blown], sky: levels?.sky ?? null, subject: levels?.subject ?? null };
}

/** The health of an image from what the engine keeps beside its picture (./values.ts). */
export function measuredHealth(kept: {
  readonly statistics: PictureStatistics;
  readonly histogram: PictureHistogram;
  readonly values: PictureValues;
}): ImageHealth {
  const { channels } = kept.histogram;
  return healthOf(
    { atZero: channels.map(shareAtZero), blown: channels.map((counts) => shareFrom(counts, BLOWN)) },
    kept.values,
    // (a picture that was given a screen stretch is of a linear image)
    kept.statistics.stretch !== null,
  );
}

/** One thing said of an image's health. */
export interface HealthFinding {
  readonly kind: "blown" | "crushed" | "sky" | "subject";
  /** `warning`: the step did damage. `note`: outside what is usual, or damage that arrived or that nothing says who did. `fine`: neither. */
  readonly level: "fine" | "note" | "warning";
  /** "Blown" */
  readonly label: string;
  /** "1.4 %", "0.09" */
  readonly value: string;
  /** What is said after the value, where there is something to say: "was 0.02 %", "bright", "B +8 %". */
  readonly said: string | undefined;
  /** All of it in a sentence or two, for a tooltip. */
  readonly title: string;
}

const NAMES: Readonly<Record<number, readonly string[]>> = { 1: ["K"], 3: ["R", "G", "B"] };
const namesOf = (count: number): readonly string[] => NAMES[count] ?? Array.from({ length: count }, (_, at) => `c${at}`);

/** A share as a percentage in as few digits as tell it: "0 %", "under 0.01 %", "0.31 %", "12.4 %". */
export function sharePercent(share: number): string {
  if (!(share > 0)) return "0 %";
  const percent = share * 100;
  return percent < 0.01 ? "under 0.01 %" : `${percent.toFixed(percent < 1 ? 2 : 1)} %`;
}

const mean = (levels: readonly number[]): number => levels.reduce((sum, value) => sum + value, 0) / Math.max(1, levels.length);
const worst = (shares: readonly number[]): number => shares.reduce((most, share) => Math.max(most, share), 0);
const byChannel = (shares: readonly number[]): string =>
  shares.length === 1 ? "" : ` ${shares.map((share, at) => `${namesOf(shares.length)[at] ?? ""} ${sharePercent(share)}`).join(", ")}.`;

/** Blown or crushed: the channel with most of it, against what arrived. */
function clipped(
  kind: "blown" | "crushed",
  shares: readonly number[],
  arriving: readonly number[] | undefined,
  label: string,
  what: string,
): HealthFinding {
  const share = worst(shares);
  const before = arriving === undefined ? undefined : worst(arriving);
  // (more than arrived, by more than the two counts could differ for the same image)
  const grown = before !== undefined && share > before * 1.1 + TRACE / 10;
  // (with nothing to hold it against, nobody is blamed: frames registered to one another have black borders)
  const level = share <= TRACE ? "fine" : grown ? "warning" : "note";
  const said = level === "fine" || before === undefined ? undefined : grown ? `was ${sharePercent(before)}` : "as it arrived";
  const verdict =
    level === "fine"
      ? before === undefined
        ? ""
        : ` Arriving: ${sharePercent(before)}.`
      : before === undefined
        ? " More than a trace."
        : grown
          ? ` More than a trace, and more than arrived (${sharePercent(before)}): this step did it.`
          : ` More than a trace, but no more than arrived (${sharePercent(before)}): an earlier step did it.`;
  return {
    kind,
    level,
    label,
    value: sharePercent(share),
    said,
    title: `${what}${shares.length === 1 ? "" : ", of the channel that has most"}: ${sharePercent(share)}.${byChannel(shares)}${verdict}`,
  };
}

const levelText = (value: number): string => value.toFixed(value < 0.1 ? 3 : 2);

/** The channel of the three furthest from their mean, as a share of it, if that is a tint. */
function tint(levels: readonly number[]): string | undefined {
  if (levels.length !== 3) return undefined;
  const middle = mean(levels);
  // (of a sky at black, a channel's share of the mean says nothing)
  if (!(middle > 0.01)) return undefined;
  const names = namesOf(3);
  const off = levels.map((value, at) => ({ name: names[at] ?? "", by: (value - middle) / middle }));
  const most = off.reduce((a, b) => (Math.abs(b.by) > Math.abs(a.by) ? b : a));
  return Math.abs(most.by) < TINT ? undefined : `${most.name} ${most.by >= 0 ? "+" : "−"}${Math.abs(most.by * 100).toFixed(0)} %`;
}

/** Several images' health as one to hold a result made of them all against: of blown and of crushed, the most any channel of any of them has. */
export function worstOf(images: readonly ImageHealth[]): ImageHealth | undefined {
  if (images.length === 0) return undefined;
  const [only] = images;
  if (only && images.length === 1) return only;
  return {
    atZero: [worst(images.map((image) => worst(image.atZero)))],
    blown: [worst(images.map((image) => worst(image.blown)))],
    sky: null,
    subject: null,
  };
}

/**
 * What there is to say of an image's health, in a fixed order: blown, crushed, and of a stretched image its sky
 * and its subject. `arriving`: the health of the image as it arrived at the step that made this one (of several,
 * `worstOf` them): what blown and crushed are held against, by the channel that has most of each, whatever
 * channels the two images have.
 */
export function healthFindings(health: ImageHealth, arriving?: ImageHealth): HealthFinding[] {
  // (where the sky and the subject were is said of an image of the same channels only)
  const comparable = arriving !== undefined && arriving.blown.length === health.blown.length ? arriving : undefined;
  const found: HealthFinding[] = [
    clipped(
      "blown",
      health.blown,
      arriving?.blown,
      "Blown",
      `Pixels at or above ${BLOWN}, where nothing can be told apart any more (stars count, so an image with its stars has some)`,
    ),
    clipped("crushed", health.atZero, arriving?.atZero, "Crushed", "Pixels at 0, black with nothing left in them"),
  ];
  const { sky, subject } = health;
  if (sky) {
    // (judged as it is said: a sky said to be at 0.060 is not called dark)
    const level = Number(levelText(mean(sky)));
    const tinted = tint(sky);
    const where = level > SKY_RANGE[1] ? "bright" : level < SKY_RANGE[0] ? "dark" : undefined;
    const said = [where, tinted].filter((part) => part !== undefined).join(", ");
    found.push({
      kind: "sky",
      level: said === "" ? "fine" : "note",
      label: "Sky",
      value: levelText(level),
      said: said === "" ? undefined : said,
      title:
        `The sky: the level of the darkest tenth of the image, ${levelText(level)}. Usually ${SKY_RANGE[0]} to ${SKY_RANGE[1]} in a finished image` +
        `${where === undefined ? "" : `, so this is ${where}`}.` +
        (tinted === undefined ? "" : ` Its colour is off neutral: ${tinted} of the mean of the three channels.`) +
        (comparable?.sky ? ` Arriving: ${levelText(mean(comparable.sky))}.` : ""),
    });
  }
  if (subject) {
    const level = Number(levelText(mean(subject)));
    const where = level > SUBJECT_RANGE[1] ? "bright" : level < SUBJECT_RANGE[0] ? "dim" : undefined;
    found.push({
      kind: "subject",
      level: where === undefined ? "fine" : "note",
      label: "Subject",
      value: levelText(level),
      said: where,
      title:
        `The subject: the level of the brightest twentieth of the image, stars left out, ${levelText(level)}. Usually ${SUBJECT_RANGE[0]} to ${SUBJECT_RANGE[1]} in a finished image` +
        `${where === undefined ? "" : `, so this is ${where}`}.` +
        (sky ? ` It stands ${levelText(Math.max(0, level - mean(sky)))} above the sky.` : "") +
        (comparable?.subject ? ` Arriving: ${levelText(mean(comparable.subject))}.` : ""),
    });
  }
  return found;
}
