// A part of an image chosen on a live picture to look at more closely (live-picture.ts), as fractions of the
// whole image: x and y of its upper left corner, w and h its width and height, all from 0 to 1. Kept as
// fractions so that it means the same part however large the picture, the image or a crop of it is drawn, and
// turned into pixels of the image only to ask the server for that part (`cropBox`, regionValuesUrl).
import type { RegionRectangle } from '@fasterism/shared/picture/regionstatistics';

export interface Crop {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** All of the image. */
export const WHOLE: Crop = { x: 0, y: 0, w: 1, h: 1 };

/** How many times a click (not a drag) enlarges what is seen. */
export const CLICK_ZOOM = 4;
/** The fewest pixels of the image a crop is across, either way: closer than that there is nothing more to see. */
export const LEAST_CROP_PIXELS = 48;

const unit = (value: number): number => Math.min(1, Math.max(0, value));

export function isWhole(crop: Crop | undefined): boolean {
  return crop === undefined || (crop.x <= 0 && crop.y <= 0 && crop.w >= 1 && crop.h >= 1);
}

export function sameCrop(a: Crop | undefined, b: Crop | undefined): boolean {
  if (isWhole(a) || isWhole(b)) return isWhole(a) && isWhole(b);
  return a !== undefined && b !== undefined && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

/** A part of `outer` (given in fractions of `outer`) as fractions of the whole image. */
export function within(outer: Crop, inner: Crop): Crop {
  return { x: outer.x + inner.x * outer.w, y: outer.y + inner.y * outer.h, w: inner.w * outer.w, h: inner.h * outer.h };
}

/** A part of the image (`inner`, in fractions of the image) in fractions of `outer`. */
export function relativeTo(outer: Crop, inner: Crop): Crop {
  return { x: (inner.x - outer.x) / outer.w, y: (inner.y - outer.y) / outer.h, w: inner.w / outer.w, h: inner.h / outer.h };
}

/**
 * The part a rectangle drawn on what is seen (two corners, in fractions of what is seen) stands for, kept on
 * the image and at least LEAST_CROP_PIXELS of it each way (`width` × `height`: the image's size in pixels).
 * Where the two corners are close together (a click), the part around the first that is CLICK_ZOOM times
 * closer than what is seen.
 */
export function cropFromDrag(
  seen: Crop,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  width: number,
  height: number,
  click: boolean,
): Crop {
  let part: Crop = click
    ? { x: from.x - 0.5 / CLICK_ZOOM, y: from.y - 0.5 / CLICK_ZOOM, w: 1 / CLICK_ZOOM, h: 1 / CLICK_ZOOM }
    : { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
  part = within(seen, part);
  // at least so many pixels each way, about the same middle
  const least = (fraction: number, pixels: number): number => Math.min(1, Math.max(fraction, LEAST_CROP_PIXELS / Math.max(1, pixels)));
  const w = least(part.w, width);
  const h = least(part.h, height);
  const x = unit(part.x + part.w / 2 - w / 2);
  const y = unit(part.y + part.h / 2 - h / 2);
  return { x: Math.min(x, 1 - w), y: Math.min(y, 1 - h), w, h };
}

/** A crop in pixels of an image of this size: whole pixels, inside the image, at least one each way. */
export function cropBox(crop: Crop, width: number, height: number): RegionRectangle {
  // (a hair either way is rounding, not a pixel more)
  const hair = 1e-6;
  const left = Math.min(width - 1, Math.max(0, Math.floor(crop.x * width + hair)));
  const top = Math.min(height - 1, Math.max(0, Math.floor(crop.y * height + hair)));
  const right = Math.max(left + 1, Math.min(width, Math.ceil((crop.x + crop.w) * width - hair)));
  const bottom = Math.max(top + 1, Math.min(height, Math.ceil((crop.y + crop.h) * height - hair)));
  return { left, top, right, bottom };
}
