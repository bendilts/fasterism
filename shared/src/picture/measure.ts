// What the pixels inside a rectangle of an image are: their median and spread for each channel, read from the
// real values of the image reduced as its picture is (./values.ts). It is what a region picked on the picture
// says of itself, so that a patch of sky can be told from faint nebula before the step is run.
//
// The values are of the reduced image, a pixel of which is the mean of a block of the image's own: the median
// of a region is very nearly the image's own there, the spread is smaller than the image's (the noise has been
// averaged down by the reduction), and a rectangle of a few pixels of the image is measured on the one or two
// reduced pixels that cover it. It is a guide for choosing, not what the process will measure.
import { statisticsOf } from "./stretch.ts";
import type { ChannelStatistics, PictureValues } from "./values.ts";

/** A rectangle of an image by its edges, in pixels of the image; `right` and `bottom` are past the last pixel inside. */
interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** How many pixels of a channel are looked at, at the most: of a larger region, every second (third, …) one each way. */
export const MOST_SAMPLES = 1 << 16;

/**
 * The pixels of the reduced image that a rectangle of the image itself covers, as the reduced image's own
 * rectangle: every pixel the rectangle touches, at least one, and nothing outside the picture.
 */
export function reducedBox(box: Box, image: { readonly width: number; readonly height: number }, values: PictureValues): Box {
  const along = (low: number, high: number, whole: number, reduced: number): readonly [number, number] => {
    const scale = reduced / (whole || 1);
    const first = Math.min(reduced - 1, Math.max(0, Math.floor(low * scale)));
    const past = Math.min(reduced, Math.max(first + 1, Math.ceil(high * scale)));
    return [first, past];
  };
  const [left, right] = along(box.left, box.right, image.width, values.width);
  const [top, bottom] = along(box.top, box.bottom, image.height, values.height);
  return { left, top, right, bottom };
}

/**
 * The values of each channel inside a rectangle of the image itself (`image` is the image's size, `values` the
 * image reduced). Of a region of more than `most` pixels, an even grid of them: the same ones every time.
 */
export function samplesWithin(
  values: PictureValues,
  box: Box,
  image: { readonly width: number; readonly height: number },
  most: number = MOST_SAMPLES,
): Float32Array[] {
  if (values.width < 1 || values.height < 1) return values.channels.map(() => new Float32Array(0));
  const { left, top, right, bottom } = reducedBox(box, image, values);
  const stride = Math.max(1, Math.ceil(Math.sqrt(((right - left) * (bottom - top)) / Math.max(1, most))));
  const columns = Math.ceil((right - left) / stride);
  const rows = Math.ceil((bottom - top) / stride);
  return values.channels.map((channel) => {
    const samples = new Float32Array(columns * rows);
    let next = 0;
    for (let y = top; y < bottom; y += stride) {
      for (let x = left; x < right; x += stride) samples[next++] = channel[y * values.width + x] ?? 0;
    }
    return samples;
  });
}

/** The median, the spread (MAD, not scaled) and the rest of each channel inside a rectangle of the image itself. */
export function measuredWithin(
  values: PictureValues,
  box: Box,
  image: { readonly width: number; readonly height: number },
  most: number = MOST_SAMPLES,
): ChannelStatistics[] {
  return samplesWithin(values, box, image, most).map(statisticsOf);
}
