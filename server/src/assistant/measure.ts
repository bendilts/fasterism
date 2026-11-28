// What an image a step gave measures, as text for an assistant that is to judge it by numbers: whether a
// stretch blew the highlights or crushed the blacks, what colour the sky is, how far the subject stands above
// it, and how even the background is. A picture cannot say these: a linear image is stretched for it, each
// picture by itself, so that two pictures of the same gradient look alike or different by accident.
//
// Everything is read from what the engine keeps beside every picture (shared/src/picture/values.ts): the
// statistics and the histogram of the image at its full size, and its real values reduced as the small
// picture is. Nothing is run, and nothing of the image file is read here.
//
// The levels and the blocks are those of shared/src/picture/health.ts, which the editor says the same by under
// its pictures.
import { BLOWN, blockMedians, levelBelow, shareAtZero, shareFrom, skyAndSubject } from "@fasterism/shared/picture/health";
import type { ChannelStatistics, PictureHistogram, PictureValues } from "@fasterism/shared/picture/values";

export { blockMedians, levelBelow, shareFrom };

/** What is kept beside one picture. */
export interface Measurable {
  readonly statistics: readonly ChannelStatistics[];
  readonly histogram: PictureHistogram;
  readonly values: PictureValues;
}

/** MAD to standard deviation, for a normal distribution. */
const SIGMA = 1.4826;

const NAMES: Readonly<Record<number, readonly string[]>> = { 1: ["K"], 3: ["R", "G", "B"] };

/** A level in [0,1] in as few digits as tell it: linear images sit near 0.0001, stretched ones near 0.1. */
function level(value: number): string {
  if (value === 0) return "0";
  const size = Math.abs(value);
  return size < 0.0001 ? value.toExponential(2) : size < 0.1 ? value.toPrecision(3) : value.toFixed(4);
}

const percent = (share: number): string => `${(share * 100).toFixed(share > 0 && share < 0.0001 ? 4 : 2)} %`;

/** One line of a table: a name, then a cell for each channel. */
const row = (name: string, cells: readonly string[], note = ""): string =>
  `  ${name.padEnd(12)}${cells.map((cell) => cell.padStart(11)).join("")}${note === "" ? "" : `   ${note}`}`;

/** How one channel's level stands to the mean of the three, for a colour cast: "B 4.1 % above the others' mean". */
function cast(levels: readonly number[], names: readonly string[]): string {
  if (levels.length !== 3) return "";
  const mean = (levels[0]! + levels[1]! + levels[2]!) / 3; // sound: three levels, just checked
  if (!(mean > 0)) return "";
  const parts = levels.map((value, at) => ({ name: names[at] ?? "", off: (value - mean) / mean }));
  const worst = parts.reduce((a, b) => (Math.abs(b.off) > Math.abs(a.off) ? b : a));
  return `${parts.map(({ name, off }) => `${name} ${off >= 0 ? "+" : "−"}${Math.abs(off * 100).toFixed(1)} %`).join(", ")} of their mean${
    Math.abs(worst.off) < 0.02 ? " (neutral)" : ""
  }`;
}

/**
 * The measurements of one image as text: per channel its levels, how much of it is black and how much blown;
 * the sky and the subject by the darkest and the brightest blocks of the reduced image, the colour of each and
 * how far apart they are; and a map of the blocks less the sky, in units of the noise, which is where a
 * gradient or a blotch shows.
 */
export function measureReport({ statistics, histogram, values }: Measurable): string {
  const count = statistics.length;
  const names = NAMES[count] ?? statistics.map((_, at) => `c${at}`);
  const counts = (at: number): Uint32Array => histogram.channels[at] ?? new Uint32Array(1);
  const each = (cell: (channel: ChannelStatistics, at: number) => string): string[] => statistics.map(cell);
  const noise = statistics.map((channel) => channel.mad * SIGMA);

  const lines = [
    `${count === 1 ? "1 channel (grey)" : `${count} channels`}. Levels are of the image itself, from 0 to 1, at its full size:`,
    row("", names),
    row(
      "minimum",
      each((channel) => level(channel.minimum)),
    ),
    row(
      "1 %",
      each((_, at) => level(levelBelow(counts(at), 0.01))),
      "(1 % of the pixels are below this)",
    ),
    row(
      "median",
      each((channel) => level(channel.median)),
    ),
    row(
      "99 %",
      each((_, at) => level(levelBelow(counts(at), 0.99))),
    ),
    row(
      "99.9 %",
      each((_, at) => level(levelBelow(counts(at), 0.999))),
    ),
    row(
      "maximum",
      each((channel) => level(channel.maximum)),
    ),
    row(
      "at 0",
      each((_, at) => percent(shareAtZero(counts(at)))),
      "(black: crushed if more than a trace)",
    ),
    row(
      `>= ${BLOWN}`,
      each((_, at) => percent(shareFrom(counts(at), BLOWN))),
      "(blown: stars count too, so compare with the starless image)",
    ),
    row("noise", noise.map(level), `(${SIGMA} × MAD of the whole channel)`),
  ];

  const blocks = blockMedians(values);
  const { sky, subject } = skyAndSubject(blocks);
  const mean = (levels: readonly number[]): number => levels.reduce((sum, value) => sum + value, 0) / Math.max(1, levels.length);
  const colour = (levels: readonly number[]): string => (count === 3 ? `   colour: ${cast(levels, names)}` : "");

  lines.push(
    "",
    `The picture reduced to ${values.width} × ${values.height}, in ${blocks.columns} × ${blocks.rows} blocks (each the median of its pixels, so stars drop out):`,
    row("", names),
    row("darkest 10 %", sky.map(level), `(the sky, if a tenth of the frame is sky)${colour(sky)}`),
    row("brightest 5 %", subject.map(level), `(the subject)${colour(subject)}`),
    `  the subject is ${level(mean(subject) - mean(sky))} above the sky${mean(sky) > 0 ? `, ${(mean(subject) / mean(sky)).toFixed(1)} times it` : ""}`,
  );
  names.forEach((name, at) => {
    const sigma = noise[at] ?? 0;
    if (!(sigma > 0)) return;
    const grid = blocks.channels[at] ?? [];
    const off = grid.map((value) => (value - (sky[at] ?? 0)) / sigma);
    const sorted = [...off].sort((a, b) => a - b);
    // of the darker half only: the subject is no unevenness of the background
    const half = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
    lines.push(
      "",
      `${name}: each block less the sky, in units of the noise (the darker half of the blocks spans ${((half.at(-1) ?? 0) - (half[0] ?? 0)).toFixed(2)}):`,
    );
    for (let line = 0; line < blocks.rows; line++) {
      lines.push(
        `  ${off
          .slice(line * blocks.columns, (line + 1) * blocks.columns)
          .map((value) => value.toFixed(Math.abs(value) < 100 ? 1 : 0).padStart(7))
          .join("")}`,
      );
    }
  });
  return lines.join("\n");
}
