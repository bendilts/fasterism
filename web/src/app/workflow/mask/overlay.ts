// A mask laid over an image in a colour, the way image processing programs show which parts of an image a mask
// covers: the colour stands where the mask keeps a step off the image (the mask is black there), the image shows
// through where the step acts in full (the mask is white), and a grey mask tints in proportion. Worked out here from two
// pictures, pixel by pixel: for the switch on a masked step (NodeFrame, through the MaskOverlay component) and
// for the live sketch of any step that makes a mask.
//
// It is a way to see a mask against its image and nothing a step computes with: the
// colour is mixed in at `opacity`, so that what is protected reads as the colour on a black sky as well as on
// a bright core, and the image stays recognisable under it.

/** A picture as a canvas hands it out (an `ImageData` is one): `width` × `height` pixels, four bytes each, red, green, blue, alpha. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

/** A colour, as red, green and blue from 0 to 255. */
export type Colour = readonly [red: number, green: number, blue: number];

/** The colour a mask is drawn in unless told otherwise: the red such overlays usually are. */
export const MASK_RED: Colour = [255, 0, 0];

/** How much of the colour stands where the mask protects in full, unless the caller says: enough to be plain on black, with the image still seen. */
export const MASK_OPACITY = 0.6;

export interface MaskOverlayOptions {
  /** The colour of what is protected. Red (`MASK_RED`) unless given. */
  readonly colour?: Colour;
  /** The mask is used the other way round: white protects, black lets the process act. */
  readonly inverted?: boolean;
  /** How much of the colour stands where the mask protects in full, from 0 (none) to 1 (nothing of the image left). */
  readonly opacity?: number;
}

/**
 * The mask at the size of the image it masks: one value per pixel of a `width` × `height` image, from 0 (black:
 * the process is kept off) to 255 (white: it acts in full), row by row. A coloured mask counts as its grey (the
 * mean of its three channels). A mask of another size is stretched over the image, each pixel taking the mask
 * pixel its centre falls in: the two pictures of a pair that fits are of one size, or nearly, so nothing finer
 * is needed.
 */
export function maskLevels(mask: Picture, width: number, height: number): Uint8ClampedArray {
  const levels = new Uint8ClampedArray(width * height);
  if (mask.width <= 0 || mask.height <= 0) return levels;
  const columns = new Int32Array(width);
  for (let x = 0; x < width; x++) columns[x] = Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / width));
  for (let y = 0; y < height; y++) {
    const row = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / height)) * mask.width;
    for (let x = 0; x < width; x++) {
      const at = (row + (columns[x] ?? 0)) * 4;
      levels[y * width + x] = ((mask.data[at] ?? 0) + (mask.data[at + 1] ?? 0) + (mask.data[at + 2] ?? 0)) / 3;
    }
  }
  return levels;
}

/**
 * Lays mask levels (one per pixel of the image, 0 to 255: what `maskLevels` gives, or what a sketch of a mask
 * has worked out itself) over `image` in a colour, into `target`, which is of the image's size and may be the
 * image itself. Where the mask protects in full a pixel is the image mixed with the colour at `opacity`; where
 * it lets the process act in full it is the image; in between in proportion. The image's alpha is kept.
 */
export function overlayLevels(
  image: Picture,
  levels: ArrayLike<number>,
  target: Uint8ClampedArray,
  options: MaskOverlayOptions = {},
): void {
  const [red, green, blue] = options.colour ?? MASK_RED;
  const opacity = Math.min(1, Math.max(0, options.opacity ?? MASK_OPACITY));
  const inverted = options.inverted ?? false;
  const { data } = image;
  const count = image.width * image.height;
  for (let pixel = 0, at = 0; pixel < count; pixel++, at += 4) {
    const level = levels[pixel] ?? 0;
    // how much of the colour: all of `opacity` where the process is kept off, none where it acts in full
    const cover = (opacity * (inverted ? level : 255 - level)) / 255;
    const r = data[at] ?? 0;
    const g = data[at + 1] ?? 0;
    const b = data[at + 2] ?? 0;
    target[at] = r + (red - r) * cover;
    target[at + 1] = g + (green - g) * cover;
    target[at + 2] = b + (blue - b) * cover;
    target[at + 3] = data[at + 3] ?? 255;
  }
}

/**
 * Lays `mask` over `image` in a colour, into `target` (of the image's size; it may be the image's own pixels):
 * the picture of the image with what the mask protects tinted. The mask is brought to the image's size first
 * (`maskLevels`).
 */
export function overlayMask(image: Picture, mask: Picture, target: Uint8ClampedArray, options: MaskOverlayOptions = {}): void {
  overlayLevels(image, maskLevels(mask, image.width, image.height), target, options);
}
