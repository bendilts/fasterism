// How many "noise stars" a linear narrowband channel has: bright points of its own that the reference channel (Hα,
// which it was matched to) has nothing at. A faint channel's noise, and hot pixels the calibration left, are sharpened
// by BlurXTerminator, NoiseXTerminator or deconvolution into specks the size of a star, and a hard stretch shows them
// as a field of small stars of the channel's colour. Real stars are in every channel, so a point the reference lacks
// is not one. The standard block Remove noise stars takes them out (../workflow/standard.ts); this counts them, for
// the check that offers it (../execution/checks.ts). Docs: docs/checks.md, "Noise stars".
//
// It needs the pixels at the image's own size (a speck of a pixel or two is averaged away in the 800-pixel values
// kept beside a picture), so it is given a few tiles of both images at full size, the same rectangles of each (the
// channels of a combination are on one grid). In each, the fine detail is what stands above a 5 × 5 median; a peak
// is a pixel of the channel's detail at least PEAK times its noise, the highest of its 3 × 3 neighbours and
// compact (its detail two pixels out at most COMPACT of its own); it is
// lone where no pixel of the reference's detail within RADIUS of it reaches NEAR times the reference's noise.
import type { PictureValues } from "./values.ts";

/** A peak stands this many times the noise of the detail above its median. */
export const PEAK = 5;
/** The reference has something there where its detail reaches this many times its noise. */
export const NEAR = 3;
/** A peak counts only where the mean of its detail two pixels out is no more than this share of its own: a point, not a ridge. */
export const COMPACT = 0.3;
/** How far from a peak (pixels, each way) the reference is looked at. */
export const RADIUS = 2;

export interface NoiseStars {
  /** The peaks of the channel in the tiles, and of those the lone ones. */
  readonly peaks: number;
  readonly lone: number;
  /** How many pixels the tiles had. */
  readonly pixels: number;
}

/** The detail of one channel of a tile above its 5 × 5 median, and the noise of that detail (1.4826 × its MAD). */
function detailOf(values: PictureValues): { readonly detail: Float32Array; readonly noise: number } {
  const { width, height } = values;
  const channel = values.channels[0] ?? new Float32Array(0);
  const detail = new Float32Array(width * height);
  const window = new Float32Array(25);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let count = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const row = Math.min(height - 1, Math.max(0, y + dy)) * width;
        for (let dx = -2; dx <= 2; dx++) window[count++] = channel[row + Math.min(width - 1, Math.max(0, x + dx))] ?? 0;
      }
      window.sort();
      detail[y * width + x] = (channel[y * width + x] ?? 0) - (window[12] ?? 0);
    }
  const sorted = Float32Array.from(detail).sort();
  const median = sorted[sorted.length >> 1] ?? 0;
  const deviations = sorted.map((value) => Math.abs(value - median)).sort();
  return { detail, noise: 1.4826 * (deviations[deviations.length >> 1] ?? 0) };
}

/** The noise stars of `channel` against `reference`, two tiles of the same rectangle of each, at full size. */
export function noiseStarsIn(channel: PictureValues, reference: PictureValues): NoiseStars {
  const { width, height } = channel;
  if (reference.width !== width || reference.height !== height || width < 5 || height < 5) return { peaks: 0, lone: 0, pixels: 0 };
  const own = detailOf(channel);
  const theirs = detailOf(reference);
  if (!(own.noise > 0)) return { peaks: 0, lone: 0, pixels: width * height };
  let peaks = 0;
  let lone = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const at = y * width + x;
      const value = own.detail[at] ?? 0;
      if (value < PEAK * own.noise) continue;
      let highest = true;
      for (let dy = -1; dy <= 1 && highest; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if ((dx !== 0 || dy !== 0) && (own.detail[at + dy * width + dx] ?? 0) > value) {
            highest = false;
            break;
          }
      if (!highest) continue;
      // (compact, as a star or a speck is: the ring two pixels out well down; a filament's ridge is not)
      let ring = 0;
      let counted = 0;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== 2) continue;
          const row = y + dy;
          const column = x + dx;
          if (row < 0 || row >= height || column < 0 || column >= width) continue;
          ring += own.detail[row * width + column] ?? 0;
          counted++;
        }
      if (counted > 0 && ring / counted > COMPACT * value) continue;
      peaks++;
      let near = false;
      for (let dy = -RADIUS; dy <= RADIUS && !near; dy++)
        for (let dx = -RADIUS; dx <= RADIUS; dx++) {
          const row = y + dy;
          const column = x + dx;
          if (row < 0 || row >= height || column < 0 || column >= width) continue;
          if ((theirs.detail[row * width + column] ?? 0) >= NEAR * theirs.noise) {
            near = true;
            break;
          }
        }
      if (!near) lone++;
    }
  return { peaks, lone, pixels: width * height };
}

/** The rectangles of an image of this size that are looked at: up to three tiles of `side` pixels, across its middle. */
export function noiseStarTiles(width: number, height: number, side = 512): { left: number; top: number; right: number; bottom: number }[] {
  const w = Math.min(side, width);
  const h = Math.min(side, height);
  return [0.25, 0.5, 0.75].map((share) => {
    const left = Math.max(0, Math.min(width - w, Math.round(width * share - w / 2)));
    const top = Math.max(0, Math.min(height - h, Math.round(height * share - h / 2)));
    return { left, top, right: left + w, bottom: top + h };
  });
}
