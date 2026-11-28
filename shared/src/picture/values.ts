// The real values of the images the pictures are of: what the engine keeps beside every picture it makes
// (server/src/engine/values.ts, the worker's `preview` operation) for the editors that have arithmetic to do.
//
// A picture (previewUrl in ../generation.ts) is 8 bits, and stretched for the screen if its image is still
// linear: right for looking at, wrong for working out what a stretch or a black point will do. So three more
// things are kept under the same id, the content hash of the image, and served next to the picture. With
// `picture` the address of the small picture (previewUrl(id), which is what StepStatuses.arriving gives):
//
//   pictureValuesUrl(picture)      the image reduced exactly as the small picture is (800 pixels on its longest
//                                  side), with its values as they are in the file: 32-bit floats in [0,1],
//                                  nothing stretched or clipped. Binary: decodeValues() → PictureValues.
//   pictureHistogramUrl(picture)   the histogram of the image at its full size, one for each channel, of
//                                  HISTOGRAM_BINS (65536) levels: a sample v is counted at the level
//                                  round(v × 65535). Binary: decodeHistogram() → PictureHistogram.
//   pictureStatisticsUrl(picture)  for each channel of the image at its full size the median, the MAD (the
//                                  median of the absolute deviations from the median, not scaled by 1.4826),
//                                  the minimum, the maximum and the mean; and the screen stretch the engine
//                                  gave the picture, null if it gave none (the image is not linear). The
//                                  median, the MAD and the mean are of the samples above 0 and below 1,
//                                  where there are any (server/worker/pictures.py). JSON: isPictureStatistics.
//
// An image has 1 channel (grey) or 3 (red, green, blue); an alpha channel is left out. Each address answers
// 404 for a picture made before these were kept: generating the step that gave the image again, cached or not,
// makes them. Like the picture, what an address gives never changes.
//
// The arithmetic that goes with the values (the midtones transfer function, the screen stretch, values to
// pixels of a canvas) is in ./stretch.ts. In the web app nothing fetches these itself: see
// web/src/app/workflow/steps/picture-values.ts.
import { isArray, isNullable, isNumber, isObject, type ValidatedType } from "../validator.ts";

/** How many levels the histogram of an image has: 16 bits, where a linear image has nearly all of its pixels in the lowest few of a picture's 256. */
export const HISTOGRAM_BINS = 65536;

/** Where the real values of the small picture at `picture` (previewUrl) are to be had: decodeValues. */
export function pictureValuesUrl(picture: string): string {
  return `${picture}/values`;
}

/** Where the histogram of the image the picture at `picture` (previewUrl) is of is to be had: decodeHistogram. */
export function pictureHistogramUrl(picture: string): string {
  return `${picture}/histogram`;
}

/** Where the statistics of the image the picture at `picture` (previewUrl) is of are to be had: isPictureStatistics. */
export function pictureStatisticsUrl(picture: string): string {
  return `${picture}/statistics`;
}

/** What is known of one channel of an image: all in the image's own range, [0,1]. `mad` is not scaled (× 1.4826 estimates the standard deviation). */
export const isChannelStatistics = isObject({
  median: isNumber,
  mad: isNumber,
  minimum: isNumber,
  maximum: isNumber,
  mean: isNumber,
});
export type ChannelStatistics = ValidatedType<typeof isChannelStatistics>;

/**
 * A histogram stretch, as the Histogram transformation step (Siril's `mtf`) and the automatic screen stretch
 * have it: values up to the shadows clipping point `c0` become 0, those from the highlights clipping point `c1`
 * become 1, and what is between goes through the midtones transfer function with the midtones balance `m`
 * (./stretch.ts).
 */
export const isStretch = isObject({ c0: isNumber, m: isNumber, c1: isNumber });
export type Stretch = ValidatedType<typeof isStretch>;

export const isPictureStatistics = isObject({
  /** One for each channel of the image, at its full size. */
  channels: isArray(isChannelStatistics),
  /**
   * The screen stretch the engine gave the picture of the image, the same for every channel; null if the
   * picture is the image as it is (it is not linear, or blank). To draw values so that they look like the
   * picture, this is the one to use. Where there is one it is autoStretch(channels) of ./stretch.ts: the
   * engine works it out from the same statistics, with the same formula.
   */
  stretch: isNullable(isStretch),
});
export type PictureStatistics = ValidatedType<typeof isPictureStatistics>;

/** The values of a reduced image: for each channel (1 or 3) `width × height` samples, row by row from the top left. */
export interface PictureValues {
  readonly width: number;
  readonly height: number;
  readonly channels: readonly Float32Array[];
}

/** The histogram of an image: for each channel `bins` counts of pixels; a sample v is counted at round(v × (bins − 1)). */
export interface PictureHistogram {
  readonly bins: number;
  readonly channels: readonly Uint32Array[];
}

// ---- the files ----
// Both are little-endian, a header of four 32-bit unsigned numbers and then the channels one after the other:
//   values:     "IBV1", width, height, channels;   then channels × (width × height) 32-bit floats
//   histogram:  "IBH1", channels, bins, 0;         then channels × bins 32-bit unsigned counts
// The header is 16 bytes so that what follows can be looked at in place as an array of 32-bit numbers. (Every
// machine this runs on is little-endian; the worker, which writes the files, writes them so whatever it runs
// on: server/worker/pictures.py.)

const HEADER_BYTES = 16;
const VALUES_MAGIC = 0x31564249; // "IBV1"
const HISTOGRAM_MAGIC = 0x31484249; // "IBH1"

function header(data: ArrayBuffer, magic: number, what: string): readonly [number, number, number] {
  if (data.byteLength < HEADER_BYTES) throw new Error(`not ${what}: too short`);
  const view = new DataView(data);
  if (view.getUint32(0, true) !== magic) throw new Error(`not ${what}`);
  return [view.getUint32(4, true), view.getUint32(8, true), view.getUint32(12, true)];
}

/** Reads what pictureValuesUrl gives. The channels are looked at in place: `data` is not copied. Throws if it is not that. */
export function decodeValues(data: ArrayBuffer): PictureValues {
  const [width, height, count] = header(data, VALUES_MAGIC, "the values of a picture");
  const samples = width * height;
  if (samples < 1 || count < 1 || data.byteLength !== HEADER_BYTES + count * samples * 4)
    throw new Error("not the values of a picture: not as long as it says");
  const channels = Array.from({ length: count }, (_, channel) => new Float32Array(data, HEADER_BYTES + channel * samples * 4, samples));
  return { width, height, channels };
}

/** Reads what pictureHistogramUrl gives. The channels are looked at in place: `data` is not copied. Throws if it is not that. */
export function decodeHistogram(data: ArrayBuffer): PictureHistogram {
  const [count, bins] = header(data, HISTOGRAM_MAGIC, "the histogram of a picture");
  if (bins < 1 || count < 1 || data.byteLength !== HEADER_BYTES + count * bins * 4)
    throw new Error("not the histogram of a picture: not as long as it says");
  const channels = Array.from({ length: count }, (_, channel) => new Uint32Array(data, HEADER_BYTES + channel * bins * 4, bins));
  return { bins, channels };
}

function encode(magic: number, numbers: readonly [number, number, number], channels: readonly (Float32Array | Uint32Array)[]): ArrayBuffer {
  const length = channels[0]?.length ?? 0;
  const data = new ArrayBuffer(HEADER_BYTES + channels.length * length * 4);
  new Uint32Array(data, 0, 4).set([magic, ...numbers]);
  channels.forEach((channel, at) => {
    const offset = HEADER_BYTES + at * length * 4;
    if (channel instanceof Float32Array) new Float32Array(data, offset, length).set(channel);
    else new Uint32Array(data, offset, length).set(channel);
  });
  return data;
}

/** The file decodeValues reads: what the worker writes, here for the tests and for whatever else has values to hand on. */
export function encodeValues(values: PictureValues): ArrayBuffer {
  return encode(VALUES_MAGIC, [values.width, values.height, values.channels.length], values.channels);
}

/** The file decodeHistogram reads. */
export function encodeHistogram(histogram: PictureHistogram): ArrayBuffer {
  return encode(HISTOGRAM_MAGIC, [histogram.channels.length, histogram.bins, 0], histogram.channels);
}
