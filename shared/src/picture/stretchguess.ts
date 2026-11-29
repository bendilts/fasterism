// A first guess at the settings of a stretch: the automatic stretch's target background and intensity, and a
// contrast pass after it, found from the image arriving at the stretch so that the result meets the stretch
// check of the assistant's skill (knowledge/fixes/stretch.md): next to nothing blown or crushed that was not so
// already, the sky dark and not black, the subject's bright parts well up, and as much contrast in the subject as
// that leaves room for. Docs: docs/checks.md, "The stretch guess".
//
// Nothing is run. What the engine keeps beside the picture of the image arriving (./values.ts) is enough to say
// what a curve does to it: a curve rises everywhere, so the median of a block of pixels after it is the curve of
// the block's median before it, and the share of a channel's pixels that ends at or above a level is the share
// above the one value the curve takes there. So each candidate is judged on a few hundred block medians and two
// lookups in the histogram of the whole image, which makes trying thousands of them a matter of a moment.
//
// The automatic stretch is kept automatic: only its target background and intensity are chosen, and it goes on
// finding its symmetry point and strength from the image when it is run (ghs.ts autoStretchOf). The contrast pass
// gets numbers of its own, where one improves on none.
import { appliedTo, autoStretchOf, ghsTransfer, isLuminance, type ChannelSpread, type GhsSettings, type Transfer } from "../tool/ghs.ts";
import { AT_ZERO, BLOWN, blockMedians, SKY_RANGE, skyAndSubject, SUBJECT_RANGE, TRACE, type Blocks } from "./health.ts";
import type { PictureHistogram, PictureValues } from "./values.ts";

/** What is kept beside a picture that the guess needs: the reduced values, the histogram at full size, and the medians and MADs. */
export interface Arriving {
  readonly values: PictureValues;
  readonly histogram: PictureHistogram;
  readonly channels: ChannelSpread;
}

/** What a stretch would make of the image, by the numbers of the stretch check. */
export interface Predicted {
  /** Each channel's level in the darkest tenth and the brightest twentieth of the blocks (health.ts skyAndSubject). */
  readonly sky: readonly number[];
  readonly subject: readonly number[];
  /** The share of each channel at or above BLOWN, and at 0, at full size. */
  readonly blown: readonly number[];
  readonly crushed: readonly number[];
  /**
   * The subject's local contrast: how much the brightness of each of the brightest fine blocks (the brightest
   * SUBJECT_SHARE of them, as they arrive) differs from that of the blocks beside and below it, on average.
   * Structure that stands out makes it large; a flat or washed-out subject, small.
   */
  readonly contrast: number;
  /** The share of the fine blocks whose brightest channel is at or above BRIGHT: much of the frame that bright is a subject washed out, or a gradient blown up. */
  readonly bright: number;
}

/** The guess: the settings to give the two passes, and what they are expected to make of the image. */
export interface StretchGuess {
  readonly stretch: { readonly targetBackground: number; readonly intensity: number };
  /** The contrast pass's curve; undefined where no contrast pass improves on the stretch alone (it is then left doing nothing). */
  readonly contrast:
    | {
        readonly strength: number;
        readonly intensity: number;
        readonly symmetryPoint: number;
        readonly shadowsLinearTo: number;
        readonly highlightsLinearFrom: number;
      }
    | undefined;
  readonly predicted: Predicted;
}

/**
 * Where the sky is aimed: in the lower part of the range the stretch check calls dark and not black. Higher, a
 * master's noise and blotches in the background show; the author's own workflows sit at 0.02 to 0.09.
 */
const SKY_AIM = 0.07;
/** The share of the fine blocks, the brightest before the stretch, whose differences from their neighbours are the contrast. */
const SUBJECT_SHARE = 0.3;
/** A fine block at least this bright counts as bright (see `Predicted.bright`), and more than BRIGHT_SHARE of them is too much. */
const BRIGHT = 0.6;
const BRIGHT_SHARE = 0.1;
/** How much the contrast counts against the other targets. */
const CONTRAST_WEIGHT = 30;
/** The share of a colour image's reduced pixels, the brightest, whose blown is worked out pixel by pixel, and at most how many of them. */
const BRIGHTEST_SHARE = 0.03;
const BRIGHTEST_SAMPLES = 2000;
/** Where the brightest blocks are aimed: within the range the stretch check asks, short of its top. */
const SUBJECT_AIM = 0.65;
/** Where a stretch that a contrast pass is to follow is judged to aim the brightest parts, and how many such are tried with one. */
const ROOM_AIM = 0.5;
const ROOMY = 6;
/** How many blocks across the brightness is spread over, for the contrast: fine enough to see filaments in a frame. */
const FINE_ACROSS = 48;
/** What a contrast pass must gain over none to be given: a candidate that changes the score less is not worth the settings. */
const WORTH = 0.02;

const TARGETS = Array.from({ length: 23 }, (_, at) => Number((0.04 + at * 0.01).toFixed(2)));
// (within what the stretch guide asks for: a first pass's intensity up to 8, beyond which the midtones go flat and
// grey; a contrast pass about strength 1 and intensity 2 to 3, harder ones posterize)
const INTENSITIES = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const CONTRAST_STRENGTHS = [0.25, 0.5, 0.75, 1, 1.25, 1.5];
const CONTRAST_INTENSITIES = [0, 1, 2, 3, 4];
const CONTRAST_HIGHLIGHTS = [1, 0.95, 0.9];
/** Where in the brightness of the fine blocks after the stretch the contrast pass's symmetry point is tried. */
const CONTRAST_POINTS = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

/** The weights of a colour model's luminance (Siril's -human: Rec. 709; -even: a third each). */
const weightsOf = (model: string): readonly [number, number, number] =>
  model === "human" ? [0.2126, 0.7152, 0.0722] : [1 / 3, 1 / 3, 1 / 3];

/** A pass as it is applied to a pixel of so many channels: each channel through its curve, or the luminance and the channels scaled with it. */
function pixelPass(settings: GhsSettings, transfer: Transfer, channels: number): (pixel: number[]) => number[] {
  const { channels: stretched, model } = appliedTo(settings, channels);
  if (channels >= 3 && isLuminance(model)) {
    const [wr, wg, wb] = weightsOf(model);
    return (pixel) => {
      const y = wr * (pixel[0] ?? 0) + wg * (pixel[1] ?? 0) + wb * (pixel[2] ?? 0);
      const factor = y > 0 ? transfer(y) / y : 0;
      return pixel.map((value, at) => (stretched.includes(at) ? Math.min(1, value * factor) : value));
    };
  }
  return (pixel) => pixel.map((value, at) => (stretched.includes(at) ? transfer(value) : value));
}

/** The value a rising curve reaches `level` at, to a millionth (1 where it never does, and then nothing is above it). */
function levelReachedAt(curve: Transfer, level: number): number {
  if (curve(1) < level) return Infinity;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2;
    if (curve(middle) < level) low = middle;
    else high = middle;
  }
  return high;
}

/** Counts of a histogram added up from the bottom: cumulative[i] is the count of the levels up to i. */
function cumulative(counts: Uint32Array): Float64Array {
  const sums = new Float64Array(counts.length);
  let total = 0;
  for (let bin = 0; bin < counts.length; bin++) {
    total += counts[bin] ?? 0;
    sums[bin] = total;
  }
  return sums;
}

/** The image measured once, for every candidate: its blocks, coarse and fine, as pixels, and its histograms added up. */
interface Prepared {
  readonly channels: number;
  readonly coarse: Blocks;
  readonly coarsePixels: number[][];
  readonly finePixels: number[][];
  /** The pairs of neighbouring fine blocks, by index, of which one is in the subject: what the contrast is measured over. */
  readonly pairs: readonly (readonly [number, number])[];
  readonly sums: readonly Float64Array[];
  readonly bins: number;
  /**
   * Of a colour image, the brightest pixels of the reduced image (by their brightest channel; up to BRIGHTEST_SAMPLES
   * of them, spread over the brightest BRIGHTEST_SHARE), and the share of the image each stands for: what a luminance
   * colour model pushes past white, which no channel's histogram alone can say.
   */
  readonly brightest: readonly number[][];
  readonly brightestWeight: number;
  /** The shares at 0 and blown in the image arriving: what the stretch did not do. */
  readonly crushedBefore: readonly number[];
  readonly blownBefore: readonly number[];
}

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

const pixelsOf = (blocks: Blocks): number[][] =>
  Array.from({ length: blocks.columns * blocks.rows }, (_, at) => blocks.channels.map((grid) => grid[at] ?? 0));

function prepare(arriving: Arriving): Prepared {
  const coarse = blockMedians(arriving.values);
  const sums = arriving.histogram.channels.map(cumulative);
  const bins = arriving.histogram.bins;
  const shareAbove = (sum: Float64Array, from: number): number => {
    const total = sum[bins - 1] ?? 0;
    const first = Math.round(from * (bins - 1));
    return total === 0 ? 0 : (total - (first > 0 ? (sum[first - 1] ?? 0) : 0)) / total;
  };
  const fine = blockMedians(arriving.values, 4096, FINE_ACROSS);
  const finePixels = pixelsOf(fine);
  const brightness = finePixels.map((pixel) => mean(pixel));
  const cut = [...brightness].sort((a, b) => a - b)[Math.floor((1 - SUBJECT_SHARE) * (brightness.length - 1))] ?? 0;
  const pairs: [number, number][] = [];
  for (let row = 0; row < fine.rows; row++)
    for (let column = 0; column < fine.columns; column++) {
      const at = row * fine.columns + column;
      const neighbours = [column + 1 < fine.columns ? at + 1 : -1, row + 1 < fine.rows ? at + fine.columns : -1];
      for (const other of neighbours)
        if (other >= 0 && ((brightness[at] ?? 0) >= cut || (brightness[other] ?? 0) >= cut)) pairs.push([at, other]);
    }
  // (the brightest pixels of a colour image, each with all its channels)
  const { width, height, channels: planes } = arriving.values;
  const count = width * height;
  let brightest: number[][] = [];
  let brightestWeight = 0;
  if (planes.length >= 3 && count > 0) {
    const peak = Float32Array.from({ length: count }, (_, at) => Math.max(...planes.map((plane) => plane[at] ?? 0)));
    const cutAt = Float32Array.from(peak).sort()[Math.floor((1 - BRIGHTEST_SHARE) * (count - 1))] ?? 1;
    const indexes: number[] = [];
    for (let at = 0; at < count; at++) if ((peak[at] ?? 0) >= cutAt) indexes.push(at);
    const step = Math.max(1, Math.ceil(indexes.length / BRIGHTEST_SAMPLES));
    brightest = indexes.filter((_, at) => at % step === 0).map((at) => planes.map((plane) => plane[at] ?? 0));
    brightestWeight = indexes.length / Math.max(1, brightest.length) / count;
  }
  return {
    channels: arriving.values.channels.length,
    brightest,
    brightestWeight,
    coarse,
    coarsePixels: pixelsOf(coarse),
    finePixels,
    pairs,
    sums,
    bins,
    crushedBefore: sums.map((sum) => ((sum[bins - 1] ?? 0) === 0 ? 0 : (sum[0] ?? 0) / (sum[bins - 1] ?? 1))),
    blownBefore: sums.map((sum) => shareAbove(sum, BLOWN)),
  };
}

/** A pass to judge: its settings as it would be run (the automatic ones found), and its curve. */
interface Pass {
  readonly settings: GhsSettings;
  readonly transfer: Transfer;
}

const passOf = (settings: GhsSettings): Pass => ({ settings, transfer: ghsTransfer(settings) });

/** What `passes`, one after another, would make of the image. */
function predict(prepared: Prepared, passes: readonly Pass[]): Predicted {
  const { channels, bins, sums } = prepared;
  const appliers = passes.map((pass) => pixelPass(pass.settings, pass.transfer, channels));
  const through = (pixel: number[]): number[] => appliers.reduce((value, apply) => apply(value), pixel);
  const coarse = prepared.coarsePixels.map(through);
  const { sky, subject } = skyAndSubject({
    columns: prepared.coarse.columns,
    rows: prepared.coarse.rows,
    channels: Array.from({ length: channels }, (_, at) => coarse.map((pixel) => pixel[at] ?? 0)),
  });
  // (the shares by each channel's own curve: what the pixel of one channel at that level becomes)
  const curve: Transfer = (x) => passes.reduce((value, pass) => pass.transfer(value), x);
  const total = (sum: Float64Array): number => sum[bins - 1] ?? 0;
  const below = (sum: Float64Array, to: number): number => (to < 0 ? 0 : (sum[Math.min(bins - 1, Math.floor(to * (bins - 1)))] ?? 0));
  const blownFrom = levelReachedAt(curve, BLOWN);
  const zeroUpTo = levelReachedAt(curve, AT_ZERO);
  const alone = sums.map((sum) =>
    total(sum) === 0 || !Number.isFinite(blownFrom) ? 0 : (total(sum) - below(sum, blownFrom - 1 / (bins - 1))) / total(sum),
  );
  // (a luminance colour model scales every channel of a pixel by what the curve does to its luminance, so a pixel of
  // a strong colour has its brightest channel pushed past white sooner than that channel alone would be: counted on
  // the brightest pixels themselves, through the passes as they are applied)
  const together = prepared.brightest.map(through);
  const blown = alone.map((share, at) =>
    Math.max(share, together.filter((pixel) => (pixel[at] ?? 0) >= BLOWN).length * prepared.brightestWeight),
  );
  // (the lowest level of the histogram holds what is a hair above 0 as well as what is 0, and a stretch lifts the
  // first: only what lies wholly under where the curve leaves 0 is counted)
  const crushed = sums.map((sum) => (total(sum) === 0 ? 0 : below(sum, zeroUpTo - 1 / (bins - 1)) / total(sum)));
  const stretched = prepared.finePixels.map(through);
  const brightness = stretched.map((pixel) => mean(pixel));
  const contrast =
    prepared.pairs.length === 0
      ? 0
      : prepared.pairs.reduce((sum, [a, b]) => sum + Math.abs((brightness[a] ?? 0) - (brightness[b] ?? 0)), 0) / prepared.pairs.length;
  // (by a block's brightest channel: a strong colour looks as bright as that, not as the mean of the three)
  const bright = stretched.filter((pixel) => Math.max(...pixel) >= BRIGHT).length / Math.max(1, stretched.length);
  return { sky, subject, blown, crushed, contrast, bright };
}

/** How far a prediction is from what the stretch check asks, as a penalty to make small: the contrast counts for it. */
function score(prepared: Prepared, predicted: Predicted, aim = SUBJECT_AIM): number {
  const sky = mean(predicted.sky);
  const subject = Math.max(...predicted.subject);
  let penalty = ((sky - SKY_AIM) / (SKY_RANGE[1] - SKY_RANGE[0])) ** 2;
  if (sky < SKY_RANGE[0] || sky > SKY_RANGE[1]) penalty += 4 * ((sky < SKY_RANGE[0] ? SKY_RANGE[0] - sky : sky - SKY_RANGE[1]) / 0.02) ** 2;
  // (the brightest parts aimed a little under the top of their range, which leaves the highlights some room)
  penalty += ((subject - aim) / (SUBJECT_RANGE[1] - SUBJECT_RANGE[0])) ** 2;
  if (subject < SUBJECT_RANGE[0]) penalty += 2 * ((SUBJECT_RANGE[0] - subject) / 0.1) ** 2;
  if (subject > SUBJECT_RANGE[1]) penalty += 2 * ((subject - SUBJECT_RANGE[1]) / 0.05) ** 2;
  // damage the stretch did: beyond a trace and beyond what arrived, heavily; and any at all a little, so that of two
  // otherwise alike the one that whitens less is taken (the check's "fine" is not an allowance to spend)
  predicted.blown.forEach((share, at) => {
    const made = Math.max(0, share - (prepared.blownBefore[at] ?? 0));
    penalty += 2000 * Math.max(0, made - TRACE) + 300 * made;
  });
  predicted.crushed.forEach((share, at) => {
    penalty += 2000 * Math.max(0, share - Math.max(TRACE, prepared.crushedBefore[at] ?? 0));
  });
  if (predicted.bright > BRIGHT_SHARE) penalty += 4 * ((predicted.bright - BRIGHT_SHARE) / 0.1) ** 2;
  return penalty - CONTRAST_WEIGHT * predicted.contrast;
}

/** What the guess is asked for besides the settings: `contrastWanted`, a contrast pass even where one gains little. */
export interface GuessOptions {
  readonly contrastWanted?: boolean;
}

/**
 * The guess for a stretch that is `stretch` (an automatic ght or modasinh pass, whose colour model and channels
 * are kept) followed by `contrast` (a pass of its own after it, or none), on the image `arriving` at the stretch.
 *
 * With a contrast pass the two are found together: the stretch candidates that leave the brightest parts room
 * (judged as if aimed at ROOM_AIM, under the final aim) are each tried with every contrast pass, and the best pair
 * is taken where it beats the stretch alone by WORTH, or, with `contrastWanted`, whatever it gains. So the stretch
 * does not take the brights up as far as they are to go, and the contrast pass has the top of the range to work in.
 * Undefined where the stretch cannot be automatic (ghs.ts automaticProblem) or the image has no values.
 */
export function guessStretch(
  arriving: Arriving,
  stretch: GhsSettings,
  contrast: GhsSettings | undefined,
  options: GuessOptions = {},
): StretchGuess | undefined {
  if (arriving.values.channels.length === 0 || stretch.stretch === "linstretch") return undefined;
  const prepared = prepare(arriving);
  const automatic = (targetBackground: number, intensity: number): Pass | undefined => {
    const settings: GhsSettings = {
      ...stretch,
      inverse: false,
      autoStretch: true,
      targetBackground,
      intensity,
      shadowsLinearTo: 0,
      highlightsLinearFrom: 1,
    };
    const found = autoStretchOf(settings, arriving.channels);
    return found ? passOf({ ...settings, symmetryPoint: found.symmetryPoint, strength: found.strength }) : undefined;
  };

  const firsts: { score: number; targetBackground: number; intensity: number; pass: Pass; predicted: Predicted }[] = [];
  for (const targetBackground of TARGETS)
    for (const intensity of INTENSITIES) {
      const pass = automatic(targetBackground, intensity);
      if (!pass) continue;
      const predicted = predict(prepared, [pass]);
      firsts.push({ score: score(prepared, predicted), targetBackground, intensity, pass, predicted });
    }
  const best = [...firsts].sort((a, b) => a.score - b.score)[0];
  if (!best) return undefined;

  // the contrast pass, on what each roomy stretch gives: its symmetry point among the brighter blocks, where the subject is
  let chosen:
    { score: number; first: (typeof firsts)[number]; settings: NonNullable<StretchGuess["contrast"]>; predicted: Predicted } | undefined;
  if (contrast) {
    const roomy = [...firsts]
      .sort((a, b) => score(prepared, a.predicted, ROOM_AIM) - score(prepared, b.predicted, ROOM_AIM))
      .slice(0, ROOMY);
    for (const first of roomy.includes(best) ? roomy : [...roomy, best]) {
      const after = prepared.finePixels
        .map(pixelPass(first.pass.settings, first.pass.transfer, prepared.channels))
        .map((pixel) => mean(pixel))
        .sort((a, b) => a - b);
      const points = [
        ...new Set(CONTRAST_POINTS.map((share) => Number((after[Math.floor(share * (after.length - 1))] ?? 0).toFixed(4)))),
      ].filter((point) => point > 0 && point < 1);
      for (const symmetryPoint of points)
        for (const strength of CONTRAST_STRENGTHS)
          for (const intensity of CONTRAST_INTENSITIES)
            for (const highlightsLinearFrom of CONTRAST_HIGHLIGHTS) {
              if (highlightsLinearFrom <= symmetryPoint) continue;
              const settings = { strength, intensity, symmetryPoint, shadowsLinearTo: 0, highlightsLinearFrom };
              const pass = passOf({ ...contrast, inverse: false, stretch: "ght", autoStretch: false, ...settings });
              const predicted = predict(prepared, [first.pass, pass]);
              const judged = score(prepared, predicted);
              if (!chosen || judged < chosen.score) chosen = { score: judged, first, settings, predicted };
            }
    }
  }
  const taken = chosen !== undefined && (options.contrastWanted === true || chosen.score < best.score - WORTH) ? chosen : undefined;
  const first = taken?.first ?? best;
  return {
    stretch: { targetBackground: first.targetBackground, intensity: first.intensity },
    contrast: taken?.settings,
    predicted: taken?.predicted ?? best.predicted,
  };
}

/** What the stretch as it is set now would make of the image: to say what the guess changes. */
export function predictStretch(arriving: Arriving, passes: readonly GhsSettings[]): Predicted {
  const prepared = prepare(arriving);
  return predict(
    prepared,
    passes.map((settings) => {
      const found = settings.autoStretch && settings.stretch !== "linstretch" ? autoStretchOf(settings, arriving.channels) : undefined;
      return passOf(found ? { ...settings, symmetryPoint: found.symmetryPoint, strength: found.strength } : settings);
    }),
  );
}
