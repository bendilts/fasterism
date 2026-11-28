// The results of a run (shared/src/execution/results.ts) in words and as a table, for the step body to show:
// a few lines that say what matters for judging the run, and the figures of every frame, which the body folds
// away (a stack is often a hundred frames).
import type {
  AutoCropResults,
  ColourCalibrationResults,
  IntegrationResults,
  PsfResults,
  RegistrationResults,
  RejectedShare,
  SkyMatchResults,
  StepResults,
} from '@fasterism/shared/execution/results';
import { selectionMessage, type SubframeResults } from '@fasterism/shared/execution/subframes';

export interface ResultLine {
  readonly text: string;
  /** Something that looks wrong: said as a warning. */
  readonly warning: boolean;
}

export interface ResultTable {
  /** What the rows are, for assistive technology and as the fold's heading. */
  readonly caption: string;
  readonly columns: readonly string[];
  /** One per frame; `failed` marks a frame that did not make it. */
  readonly rows: readonly { readonly cells: readonly string[]; readonly failed: boolean }[];
}

export interface DescribedResults {
  readonly lines: readonly ResultLine[];
  readonly table: ResultTable | undefined;
}

const line = (text: string, warning = false): ResultLine => ({ text, warning });
const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** A share as a percentage, with as many decimals as a small share needs: 0.00807 → "0.81%", 0.00032 → "0.032%". */
export function percent(fraction: number): string {
  const value = fraction * 100;
  if (value === 0) return '0%';
  return `${value.toFixed(value < 0.1 ? 3 : value < 10 ? 2 : 1)}%`;
}

/** A number of a few significant digits, as the results are best compared: 0.726823 → "0.727", 4.6781e-4 → "4.68e-4". */
export function figure(value: number, digits = 3): string {
  if (value === 0) return '0';
  if (Math.abs(value) < 0.01) {
    const [mantissa, exponent] = value.toExponential(digits - 1).split('e');
    return `${mantissa}e${Number(exponent)}`;
  }
  return String(Number(value.toPrecision(digits)));
}

/** The names of the channels of an image with this many: none for one, R G B for three. */
export function channelNames(count: number): readonly string[] {
  return count === 3 ? ['R', 'G', 'B'] : count === 1 ? [''] : Array.from({ length: count }, (_, index) => `${index}`);
}

/** Several channels' values in one cell: "0.807" or "0.81 / 0.79 / 0.80". */
const perChannel = (values: readonly string[]): string => values.join(' / ');

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

/** The frame with the least and the most of something, as "from a (name) to b (name)". */
function range<T extends { readonly name: string }>(
  frames: readonly T[],
  value: (frame: T) => number,
  show: (value: number) => string,
): string {
  const sorted = [...frames].sort((a, b) => value(a) - value(b));
  const [low, high] = [sorted[0], sorted.at(-1)];
  if (!low || !high) return '';
  if (value(low) === value(high)) return show(value(low));
  return `from ${show(value(low))} (${low.name}) to ${show(value(high))} (${high.name})`;
}

function sides(shares: readonly RejectedShare[]): string {
  const names = channelNames(shares.length);
  return shares
    .map((share, index) => `${names[index] ? `${names[index]} ` : ''}${percent(share.low)} low, ${percent(share.high)} high`)
    .join('; ');
}

/** By channel, named: "R 0.546, G 0.75, B 1". */
const named = (values: readonly number[], show: (value: number) => string): string => {
  const names = channelNames(values.length);
  return values.map((value, index) => `${names[index] ? `${names[index]} ` : ''}${show(value)}`).join(', ');
};

/** A stack: how many frames went into it, how much of them was rejected, and the noise of what it gave. */
function integration(results: IntegrationResults): DescribedResults {
  const lines: ResultLine[] = [];
  const left = results.total - results.stacked;
  lines.push(
    line(
      left > 0
        ? `${results.stacked} of ${plural(results.total, 'frame')} stacked: ${left} left out by what the step keeps frames by.`
        : `${plural(results.stacked, 'frame')} stacked.`,
    ),
  );
  if (results.rejected.length > 0) {
    lines.push(line(`Rejected ${sides(results.rejected)}.`));
    if (results.rejected.every((share) => share.low === 0 && share.high === 0))
      lines.push(
        line(
          `Nothing was rejected: ${results.rejection ?? 'the rejection'} did not work on these frames (too few of them for it, or thresholds too loose).`,
          true,
        ),
      );
  } else if (results.rejection === null) lines.push(line('No pixel rejection.'));
  if (results.noise && results.noise.length > 0)
    lines.push(line(`Background noise of the result: ${named(results.noise, (sigma) => figure(sigma))}.`));
  return { lines, table: undefined };
}

/** A number of a frame that may not have been measured. */
const measured = (value: number | null, show: (value: number) => string): string => (value === null ? '–' : show(value));

/** A registration: which frames could be aligned, the frame they were aligned to, and how sharp each is. */
function registration(results: RegistrationResults): DescribedResults {
  const failed = results.frames.filter((frame) => !frame.registered);
  const done = results.frames.filter((frame) => frame.registered);
  const lines: ResultLine[] = [line(`${done.length} of ${plural(results.frames.length, 'frame')} registered.`)];
  if (failed.length > 0) {
    const names = failed.slice(0, 5).map((frame) => frame.name);
    lines.push(line(`Not registered: ${names.join(', ')}${failed.length > 5 ? `, and ${failed.length - 5} more` : ''}.`, true));
  }
  if (results.reference !== null) lines.push(line(`Aligned to ${results.reference}.`));
  const sharp = done.flatMap((frame) => (frame.fwhm === null ? [] : [{ name: frame.name, fwhm: frame.fwhm }]));
  if (sharp.length > 1)
    lines.push(
      line(
        `FWHM ${range(
          sharp,
          (frame) => frame.fwhm,
          (fwhm) => `${fwhm.toFixed(2)} px`,
        )}.`,
      ),
    );
  if (results.frames.length === 0) return { lines, table: undefined };
  return {
    lines,
    table: {
      caption: `The ${plural(results.frames.length, 'frame')} given`,
      columns: ['Frame', 'FWHM', 'Roundness', 'Stars', 'Background', 'Registered'],
      rows: results.frames.map((frame) => ({
        cells: [
          frame.name === results.reference ? `${frame.name} (reference)` : frame.name,
          measured(frame.fwhm, (fwhm) => `${fwhm.toFixed(2)} px`),
          measured(frame.roundness, (roundness) => roundness.toFixed(2)),
          measured(frame.stars, String),
          measured(frame.background, (level) => figure(level)),
          frame.registered ? 'yes' : 'no',
        ],
        failed: !frame.registered,
      })),
    },
  };
}

/** Above this, a frame's residual says that something is left that the sky surface does not follow. */
export const UNEXPLAINED_RESIDUAL = 1.5;

/** A sky matching: whose sky the frames were given, how bright each showed the sky against the others, and what was taken off it. */
function skyMatch(results: SkyMatchResults): DescribedResults {
  const leftOut = results.leftOut ?? [];
  const measured = results.frames.filter((frame) => frame.transparency.every((factor) => factor !== null));
  const factor = (frame: SkyMatchResults['frames'][number]): number => mean(frame.transparency.map((value) => value ?? 1));
  const lines: ResultLine[] = [
    line(
      `${plural(results.frames.length, 'frame')} given the sky of ${results.reference}` +
        (results.chosen ? ' (the most like all of theirs)' : ' (the reference given)') +
        (measured.length > 0 ? `; transparency ${range(measured, factor, figure)}.` : '.'),
    ),
  ];
  if (leftOut.length > 0) {
    const names = leftOut.slice(0, 5).map((frame) => `${frame.name} (${frame.reason})`);
    lines.push(
      line(`Not matched, and not given: ${names.join(', ')}${leftOut.length > 5 ? `, and ${leftOut.length - 5} more` : ''}.`, true),
    );
  }
  const unmeasured = results.frames.filter((frame) => frame.transparency.some((value) => value === null));
  if (unmeasured.length > 0 && measured.length > 0)
    lines.push(
      line(
        `${plural(unmeasured.length, 'frame')} showed too little above the noise to measure the transparency by: ${unmeasured.length === 1 ? 'its' : 'their'} sky was matched alone.`,
      ),
    );
  const rough = results.frames.filter((frame) => frame.residual.some((value) => value !== null && value > UNEXPLAINED_RESIDUAL));
  if (rough.length > 0)
    lines.push(
      line(
        `More is left than noise after the fit of ${rough.length === 1 ? rough[0]?.name : plural(rough.length, 'frame')}: passing cloud, a glow finer than the sky detail, or a frame that does not belong to the set.`,
        true,
      ),
    );
  if (results.frames.length === 0 && leftOut.length === 0) return { lines, table: undefined };
  return {
    lines,
    table: {
      caption: `The ${plural(results.frames.length + leftOut.length, 'frame')} given`,
      columns: ['Frame', 'Transparency', 'Sky taken off', 'Residual'],
      rows: [
        ...results.frames.map((frame) => ({
          cells: [
            frame.reference ? `${frame.name} (reference)` : frame.name,
            perChannel(frame.transparency.map((value) => (value === null ? '–' : figure(value, 4)))),
            perChannel(frame.skyLow.map((low, index) => `${figure(low)} to ${figure(frame.skyHigh[index] ?? low)}`)),
            perChannel(frame.residual.map((value) => (value === null ? '–' : value.toFixed(2)))),
          ],
          failed: false,
        })),
        ...leftOut.map((frame) => ({ cells: [frame.name, frame.reason, '', ''], failed: true })),
      ],
    },
  };
}

/** A colour calibration: the factors red, green and blue were multiplied by, and the stars they were found from. */
function colourCalibration(results: ColourCalibrationResults): DescribedResults {
  const lines: ResultLine[] = [line(`White balance: ${named(results.whiteBalance, (factor) => figure(factor, 4))}.`)];
  if (results.stars !== null) {
    lines.push(line(`Measured on ${plural(results.stars, 'star')}.`));
    if (results.stars < 20) lines.push(line('Few stars to fit the balance on: it may not be reliable.', true));
  }
  return { lines, table: undefined };
}

/** A measured PSF in a few words: "FWHM 3.1 px (3.4 × 2.8 px, Moffat, 30 stars)". */
export function psfFigures(results: PsfResults): string {
  const profile = results.model === 'gaussian' ? 'Gaussian' : 'Moffat';
  return `FWHM ${results.fwhm.toFixed(1)} px (${results.along.toFixed(1)} × ${results.across.toFixed(1)} px, ${profile}, ${plural(results.stars, 'star')})`;
}

/** The Measure PSF step. */
function psf(results: PsfResults): DescribedResults {
  return { lines: [line(`Measured PSF: ${psfFigures(results)}.`)], table: undefined };
}

/** Auto crop: the rectangle it kept (its body draws it on the picture of the image arriving: steps/autocrop/). */
function autoCrop(results: AutoCropResults): DescribedResults {
  const { width, height, left, top, right, bottom } = results;
  const trimmed = left > 0 || top > 0 || right < width || bottom < height;
  return {
    lines: [
      line(
        trimmed
          ? `Kept ${right - left} × ${bottom - top} px of ${width} × ${height}, from ${left}, ${top}: trimmed ${left} left, ${top} top, ${width - right} right, ${height - bottom} bottom.`
          : `Kept the whole image, ${width} × ${height} px: every row and column is covered.`,
      ),
    ],
    table: undefined,
  };
}

/** The Select subframes step (its own body shows the measurements as a sortable table: steps/subframes/). */
function subframes(results: SubframeResults): DescribedResults {
  return {
    lines: [line(`${selectionMessage(results)}.`)],
    table: {
      caption: `The ${plural(results.frames.length, 'frame')} measured`,
      columns: ['Frame', 'FWHM (px)', 'Eccentricity', 'Stars', 'PSF signal', 'Weight', 'Approved'],
      rows: results.frames.map((row) => ({
        cells: [
          row.name,
          row.measures ? figure(row.measures.FWHM) : '–',
          row.measures ? figure(row.measures.Eccentricity) : '–',
          row.measures ? String(row.measures.Stars) : '–',
          row.measures ? figure(row.measures.PSFSignalWeight) : '–',
          row.weight === null ? '–' : figure(row.weight),
          row.approved ? 'yes' : 'no',
        ],
        failed: !row.approved,
      })),
    },
  };
}

/** The results of a run in a few lines and, where there are frames to list, a table of them. */
export function describeResults(results: StepResults): DescribedResults {
  switch (results.kind) {
    case 'integration':
      return integration(results);
    case 'registration':
      return registration(results);
    case 'skymatch':
      return skyMatch(results);
    case 'colour-calibration':
      return colourCalibration(results);
    case 'psf':
      return psf(results);
    case 'subframes':
      return subframes(results);
    case 'autocrop':
      return autoCrop(results);
  }
}
