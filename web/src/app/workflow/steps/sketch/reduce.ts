// An image at its full size brought down to the size of a picture beside a step by averaging blocks of its
// pixels, as the engine makes the reduced values (the worker's pictures.py, `reduced`): for a
// sketch worked out on every pixel of the image, which must be reduced only after its arithmetic, not before
// (a curve applied to an average is not the average of the curve applied: the noise the averaging takes out
// changes what the curve makes of a channel).
import { VALUES_SIZE } from '@fasterism/shared/tool/realpreview';

/** The whole factor an image of this size is reduced by for its picture: until its longest side is at most VALUES_SIZE. */
export function reductionFactor(width: number, height: number): number {
  return Math.max(1, Math.ceil(Math.max(width, height) / VALUES_SIZE));
}

/** The size of an image reduced by a whole factor: a part block at the right and bottom edges is a pixel too. */
export function reducedSize(width: number, height: number, factor: number): { readonly width: number; readonly height: number } {
  return { width: Math.ceil(width / factor), height: Math.ceil(height / factor) };
}

/**
 * Each channel (of `width` × `height` pixels) averaged over blocks of `factor` × `factor` into the channel of
 * `into` (of the reduced size: reducedSize), a block cut short at an edge averaged over the pixels it has.
 */
export function reduceInto(
  channels: readonly Float32Array[],
  width: number,
  height: number,
  factor: number,
  into: readonly Float32Array[],
): void {
  const { width: w, height: h } = reducedSize(width, height, factor);
  const sums = new Float64Array(w);
  channels.forEach((channel, c) => {
    const out = into[c];
    if (!out) return;
    for (let by = 0; by < h; by++) {
      sums.fill(0);
      const top = by * factor;
      const bottom = Math.min(height, top + factor);
      for (let y = top; y < bottom; y++) {
        const row = y * width;
        for (let bx = 0, x = 0; bx < w; bx++) {
          const end = Math.min(width, x + factor);
          let sum = 0;
          for (; x < end; x++) sum += channel[row + x] ?? 0;
          sums[bx] = (sums[bx] ?? 0) + sum;
        }
      }
      const rows = bottom - top;
      for (let bx = 0; bx < w; bx++) {
        const columns = Math.min(width, (bx + 1) * factor) - bx * factor;
        out[by * w + bx] = (sums[bx] ?? 0) / (rows * columns);
      }
    }
  });
}
