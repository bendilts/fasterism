// The app's Flatten large scales (custom.ts): a starless linear image less a share of its own large scales.
// Nothing here runs anything; the worker does the same arithmetic on the file (server/worker/ops_flatten.py,
// held to this by server/test/pyworker.test.ts), and the editor draws the step's live picture with this.
//
//   out = image − share · (L − m)
//
// where L is the image's large scales and m their median, each channel alike. L is made the same way here and
// in the worker, so that the two agree to the rounding of 32-bit floats:
//
//   1. the image as block means of f × f pixels, f = max(1, ⌊sigma / BLOCKS_PER_SIGMA⌋), whole blocks only (the
//      pixels past the last whole block in a row or column are left out of the means);
//   2. those blurred by a Gaussian of sigma / f blocks (weights out to ⌊4 · sd + 0.5⌋, normalised; the edges
//      mirrored, a b c | c b a, as SciPy's mode "reflect" and the GPU engine's blur do);
//   3. L at a pixel: the blurred blocks, read bilinearly at its place on them (block i's value at its centre),
//      held at the outermost blocks' values beyond their centres.
//
// m is the median of the blurred blocks (of an even count, the mean of the two in the middle). A blur of the
// image as it is, stars and all, would spread every bright star into a disc as wide as the blur, and taking that
// out would leave a dark hole round it: the step is made for the starless image of a star removal.

/** Blocks across one sigma of the blur, at least. */
export const BLOCKS_PER_SIGMA = 16;

export interface FlattenSettings {
  /** The share of the large scales taken out: 0 nothing, 1 all of them. */
  readonly share: number;
  /** The blur's sigma, in pixels: what counts as large. */
  readonly sigma: number;
}

export const DEFAULT_FLATTEN: FlattenSettings = { share: 0.3, sigma: 128 };

const number = (value: unknown, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/** The settings of a step, from its params (what is missing or not a number at its default, brought within range). */
export function flattenSettingsOf(params: Readonly<Record<string, unknown>>): FlattenSettings {
  return {
    share: Math.min(1, Math.max(0, number(params["share"], DEFAULT_FLATTEN.share))),
    sigma: Math.min(2048, Math.max(4, Math.round(number(params["sigma"], DEFAULT_FLATTEN.sigma)))),
  };
}

/** The size of the blocks the large scales are made of, for a blur of `sigma` pixels. */
export function blockFactor(sigma: number): number {
  return Math.max(1, Math.floor(sigma / BLOCKS_PER_SIGMA));
}

/** The weights of a Gaussian of `sd`, from −r to r, r = ⌊4 · sd + 0.5⌋, adding up to 1 (SciPy's gaussian_filter1d's). */
export function gaussianWeights(sd: number): Float64Array {
  const radius = Math.floor(4 * sd + 0.5);
  const weights = new Float64Array(2 * radius + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp((-0.5 * i * i) / (sd * sd));
    weights[i + radius] = w;
    sum += w;
  }
  for (let i = 0; i < weights.length; i++) weights[i] = (weights[i] ?? 0) / sum;
  return weights;
}

/** The place a step beyond the ends of a line of `length` stands for: mirrored, a b c | c b a. */
function mirrored(at: number, length: number): number {
  if (length === 1) return 0;
  let i = at;
  while (i < 0 || i >= length) i = i < 0 ? -1 - i : 2 * length - 1 - i;
  return i;
}

/** The large scales of one channel: the blurred blocks, how many each way and how large, and their median. */
export interface LargeScales {
  readonly cols: number;
  readonly rows: number;
  readonly factor: number;
  /** The blurred blocks, row by row. */
  readonly values: Float32Array;
  readonly median: number;
}

/** The block means of a channel of `width` × `height` pixels, `factor` pixels each way (whole blocks only). */
export function blockMeans(
  channel: ArrayLike<number>,
  width: number,
  height: number,
  factor: number,
): { cols: number; rows: number; values: Float64Array } {
  const f = Math.min(factor, width, height);
  const cols = Math.max(1, Math.floor(width / f));
  const rows = Math.max(1, Math.floor(height / f));
  const values = new Float64Array(cols * rows);
  for (let y = 0; y < rows * f; y++) {
    const row = Math.floor(y / f) * cols;
    const at = y * width;
    for (let x = 0; x < cols * f; x++) values[row + Math.floor(x / f)] = (values[row + Math.floor(x / f)] ?? 0) + (channel[at + x] ?? 0);
  }
  const area = f * f;
  for (let i = 0; i < values.length; i++) values[i] = (values[i] ?? 0) / area;
  return { cols, rows, values };
}

/** The large scales of one channel of `width` × `height` pixels, for a blur of `sigma` pixels. */
export function largeScalesOf(channel: ArrayLike<number>, width: number, height: number, sigma: number): LargeScales {
  const factor = Math.min(blockFactor(sigma), width, height);
  return largeScalesOfBlocks(blockMeans(channel, width, height, factor), factor, sigma);
}

/** The large scales from block means already made (blockMeans, with blocks of `factor` pixels). */
export function largeScalesOfBlocks(
  blocks: { cols: number; rows: number; values: Float64Array },
  factor: number,
  sigma: number,
): LargeScales {
  const { cols, rows, values } = blocks;
  const weights = gaussianWeights(sigma / factor);
  const radius = (weights.length - 1) / 2;
  const across = new Float64Array(cols * rows);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += (weights[k + radius] ?? 0) * (values[y * cols + mirrored(x + k, cols)] ?? 0);
      across[y * cols + x] = sum;
    }
  const blurred = new Float32Array(cols * rows);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += (weights[k + radius] ?? 0) * (across[mirrored(y + k, rows) * cols + x] ?? 0);
      blurred[y * cols + x] = sum;
    }
  const sorted = Float32Array.from(blurred).sort();
  const middle = sorted.length >> 1;
  const median = sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return { cols, rows, factor, values: blurred, median };
}

/** L at the pixel x, y of the whole image: the blurred blocks read bilinearly there. */
export function largeAt(scales: LargeScales, x: number, y: number): number {
  const { cols, rows, factor, values } = scales;
  const gx = Math.min(cols - 1, Math.max(0, (x + 0.5) / factor - 0.5));
  const gy = Math.min(rows - 1, Math.max(0, (y + 0.5) / factor - 0.5));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(x0 + 1, cols - 1);
  const y1 = Math.min(y0 + 1, rows - 1);
  const fx = gx - x0;
  const fy = gy - y0;
  const top = (values[y0 * cols + x0] ?? 0) * (1 - fx) + (values[y0 * cols + x1] ?? 0) * fx;
  const bottom = (values[y1 * cols + x0] ?? 0) * (1 - fx) + (values[y1 * cols + x1] ?? 0) * fx;
  return top * (1 - fy) + bottom * fy;
}

/**
 * Where the pixels of an image drawn are in the whole image: a part of it (a live picture zoomed in) starts at
 * `left`, `top` and has every `step`-th pixel each way (live-images.ts `partOf`).
 */
export interface Placement {
  readonly left: number;
  readonly top: number;
  readonly step: number;
}

export const WHOLE_IMAGE: Placement = { left: 0, top: 0, step: 1 };

/** What the editor draws a Flatten large scales step's live picture with: the share, each channel's large scales, and where the pixels drawn are. */
export interface FlattenDrawing {
  /** What the large scales were made of (the image, the blur), for what is kept for a drawing: the blocks themselves are not written into it. */
  readonly key: string;
  readonly share: number;
  readonly scales: readonly LargeScales[];
  readonly place: Placement;
}

/** A band of an image flattened: rows `top` up to `top + rows` of `channels` (the drawn image's own rows) into `out`. */
export function flattenBand(
  channels: readonly Float32Array[],
  width: number,
  top: number,
  rows: number,
  scales: readonly LargeScales[],
  share: number,
  place: Placement,
  out: readonly Float32Array[],
): void {
  channels.forEach((channel, c) => {
    const own = scales[c] ?? scales[0];
    const into = out[c];
    if (!own || !into) return;
    for (let r = 0; r < rows; r++) {
      const y = place.top + (top + r) * place.step;
      for (let x = 0; x < width; x++) {
        const at = r * width + x;
        into[at] = (channel[at] ?? 0) - share * (largeAt(own, place.left + x * place.step, y) - own.median);
      }
    }
  });
}
