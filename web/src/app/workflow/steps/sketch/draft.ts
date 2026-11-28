// The drafts of a live picture drawn while a slider moves (composite-picture.ts): the images at every second pixel
// each way, so that a chain of steps at the size of a real master is drawn in a quarter of the time. Nothing is
// averaged: each pixel of the draft is a pixel of the image, with its own noise, so the curves see what they see
// at full size, and only the picture's blocks are made of fewer of them (16 in place of 64, at a factor of 8).
// The statistics stay the whole image's, so what a step finds from them is what it finds at full size. Once the
// slider rests the picture is drawn again at full size.
import type { PictureValues } from '@fasterism/shared/picture/values';
import type { ValuedPicture } from '../live-values-picture';
import { reducedSize } from './reduce';
import { canShare, shareValues } from './shared-memory';

/** Every how many pixels each way a draft takes. */
export const DRAFT_STRIDE = 2;

/** A channel at every `DRAFT_STRIDE`-th pixel each way. */
function draftChannel(channel: Float32Array, width: number, height: number): Float32Array {
  const w = Math.ceil(width / DRAFT_STRIDE);
  const h = Math.ceil(height / DRAFT_STRIDE);
  const out = new Float32Array(w * h);
  for (let y = 0, o = 0; y < h; y++) {
    const row = y * DRAFT_STRIDE * width;
    for (let x = 0; x < w; x++) out[o++] = channel[row + x * DRAFT_STRIDE] ?? 0;
  }
  return out;
}

const draftedValues = new WeakMap<Float32Array, PictureValues>();

/**
 * The image's values at every second pixel each way, where the workers can read them: the same arrays for the same
 * image, as the GPU keeps what it was given by them (gpu.ts `imagesOnGpu`).
 */
export function draftValues(values: PictureValues): PictureValues {
  const [first] = values.channels;
  const known = first && draftedValues.get(first);
  if (known) return known;
  const thinned: PictureValues = {
    width: Math.ceil(values.width / DRAFT_STRIDE),
    height: Math.ceil(values.height / DRAFT_STRIDE),
    channels: values.channels.map((channel) => draftChannel(channel, values.width, values.height)),
  };
  const made = canShare() ? shareValues(thinned) : thinned;
  if (first) draftedValues.set(first, made);
  return made;
}

/** A picture's draft: its values thinned out, its statistics the whole image's. */
export function draftPicture(picture: ValuedPicture): ValuedPicture {
  return { values: draftValues(picture.values), statistics: picture.statistics };
}

/**
 * Whether a picture of `target`'s size can be drawn from a draft of an image of this size: it is reduced for the
 * picture by a factor of at least the stride, so that every pixel of the picture has a pixel of the draft.
 */
export function draftable(width: number, height: number, target: { readonly width: number; readonly height: number }): boolean {
  for (let factor = DRAFT_STRIDE; factor <= Math.max(width, height); factor++) {
    const size = reducedSize(width, height, factor);
    if (size.width === target.width && size.height === target.height) return true;
  }
  return false;
}
