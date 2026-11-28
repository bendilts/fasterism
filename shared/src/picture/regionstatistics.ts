// What the pixels inside a rectangle of an image are at the image's own size: the median, the spread (MAD) and
// the mean of each channel, measured by the server on the image itself (POST REGION_STATISTICS_URL), for the
// editor's region picker (web: steps/region/).
//
// The picker says the same of the rectangle at once from the real values kept beside the picture (./measure.ts),
// which are of the image reduced to 800 pixels: a pixel of that is the mean of a block of the image's own, so the
// median there is very nearly the image's but the spread is smaller (the noise is averaged down). This is the
// figure that is not: the engine's worker opens the image and hands over the pixels of the rectangle as they
// are, and the server measures them (server/src/regionstatistics.ts). Of a large rectangle every `step`-th pixel
// each way is taken, the same ones every time: pixels of the image all the same, none of them averaged, so the
// spread is the image's own.
//
// The image is named as the frames are (framesUrl in ../generation.ts): the outputs of steps that have been
// generated that it arrives from, and its content hash, which is also the id of its picture.
import { isArray, isInteger, isObject, isString, refine, type ValidatedType } from "../validator.ts";
import { isChannelStatistics } from "./values.ts";

/** Where the statistics of a rectangle are asked for: POST a RegionStatisticsRequest, answered with RegionStatistics. */
export const REGION_STATISTICS_URL = "/api/regions/statistics";

/** A rectangle of an image by its edges, in pixels of the image: `right` and `bottom` are past the last pixel inside. */
export const isRegionRectangle = refine(isObject({ left: isInteger, top: isInteger, right: isInteger, bottom: isInteger }), (box, path) =>
  box.right > box.left && box.bottom > box.top ? [] : [`${path} has no pixels`],
);
export type RegionRectangle = ValidatedType<typeof isRegionRectangle>;

export const isRegionStatisticsRequest = isObject({
  /** The outputs the image arrives from (one, mostly; a set may come from several): it is looked for among what they gave. */
  from: refine(isArray(isObject({ outputs: isString, port: isString })), (from, path) => (from.length > 0 ? [] : [`${path} is empty`])),
  /** The content hash of the image (the id of its picture). */
  hash: isString,
  /** The rectangle, in pixels of the image itself; what of it is beside the image is left out. */
  box: isRegionRectangle,
});
export type RegionStatisticsRequest = ValidatedType<typeof isRegionStatisticsRequest>;

export const isRegionStatistics = isObject({
  /** The size of the image itself. */
  width: isInteger,
  height: isInteger,
  /** The rectangle that was measured: the one asked for, of which only what is on the image. */
  box: isRegionRectangle,
  /** Every how many pixels, each way, one was taken: 1 for all of them. */
  step: isInteger,
  /** One for each channel of the image (1 or 3). `mad` is not scaled (× 1.4826 estimates the standard deviation). */
  channels: isArray(isChannelStatistics),
});
export type RegionStatistics = ValidatedType<typeof isRegionStatistics>;

/** How many pixels of a channel are measured at the most: of a larger rectangle, every second (third, …) one each way. */
export const MOST_REGION_SAMPLES = 1 << 20;

/** Every how many pixels each way one is taken of a rectangle of this many, for no more than `most` of them. */
export function regionStep(box: RegionRectangle, most: number = MOST_REGION_SAMPLES): number {
  const area = (box.right - box.left) * (box.bottom - box.top);
  return Math.max(1, Math.ceil(Math.sqrt(area / Math.max(1, most))));
}

// ---- A part of an image at full size, as values ----
//
// The live pictures beside a step are worked out from the values of the image reduced to its picture's size
// (./values.ts): a crop of that is the same few pixels made larger. A crop at full size is had from the image
// itself, as the statistics above are: GET regionValuesUrl answers with the pixels of the rectangle in the form
// of a picture's values (decodeValues), every `regionStep(box, most)`-th each way, all of them where the
// rectangle has no more than `most` pixels. By the picture's id alone: the server noted which image each picture
// is of (server/src/engine/previews.ts). Asked once for a rectangle, it is kept.

/** Where the values of a part of an image are asked for, by the id of its picture. */
export const REGION_VALUES_URL = "/api/regions/values";

/** How many pixels a crop of a live picture has at most: a rectangle up to about 720 × 720 is taken whole. */
export const MOST_CROP_SAMPLES = 1 << 19;

/** The address of the values of a rectangle (in pixels of the image, within it) of the image a picture (by its id) is of. */
export function regionValuesUrl(id: string, box: RegionRectangle, most: number = MOST_CROP_SAMPLES): string {
  return `${REGION_VALUES_URL}/${encodeURIComponent(id)}/${box.left},${box.top},${box.right},${box.bottom},${most}`;
}

/** What a regionValuesUrl asks for, from what follows REGION_VALUES_URL + "/"; undefined for anything else. */
export function regionValuesRequest(
  name: string,
): { readonly id: string; readonly box: RegionRectangle; readonly most: number } | undefined {
  const match = /^([0-9a-f]{64})\/(\d+),(\d+),(\d+),(\d+),(\d+)$/.exec(name);
  if (!match) return undefined;
  const [left, top, right, bottom, most] = match.slice(2).map(Number) as [number, number, number, number, number];
  if (!(right > left && bottom > top && most > 0)) return undefined;
  return { id: match[1] ?? "", box: { left, top, right, bottom }, most };
}
