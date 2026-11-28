// What a mask leaves of what a step did, as the engine applies the mask of any step that takes one (the
// worker's masking.py: Siril never sees the mask): where the mask is white the result stands, where it is black
// the image stays as it arrived, and a grey mixes the two in proportion. Worked out on the real values, for the
// sketch of a step that has a mask connected.
//
// A mask is one level for a pixel, the same for every channel of the image: of a colour mask, the mean of its
// channels.

/**
 * `before` where the mask is 0, `after` where it is 1, and a mix between: a new channel for each of `before`.
 * `mask` has the values of the mask at the size of the image, in one channel or several, of which the mean is
 * taken (a level outside 0 to 1 counts as the nearer of the two). `inverted` (the step's "Invert mask",
 * shared/src/tool/mask.ts): each level m counts as 1 − m.
 */
export function throughMask(
  before: readonly Float32Array[],
  after: readonly Float32Array[],
  mask: readonly Float32Array[],
  inverted = false,
): Float32Array[] {
  const out = before.map((original, channel) => Float32Array.from(after[channel] ?? original));
  throughMaskInPlace(before, out, mask, inverted);
  return out;
}

/**
 * The same as throughMask, written over `after` in place of new channels: what the sketch engine does, a band at a
 * time (sketch/band.ts).
 */
export function throughMaskInPlace(
  before: readonly Float32Array[],
  after: readonly Float32Array[],
  mask: readonly Float32Array[],
  inverted = false,
): void {
  const [first] = mask;
  if (!first) return;
  // the level of the mask at each pixel: its one channel, or the mean of its several, worked out once for all the channels
  let levels: ArrayLike<number> = first;
  if (mask.length > 1) {
    const mean = new Float32Array(first.length);
    for (const channel of mask) for (let i = 0; i < mean.length; i++) mean[i] = (mean[i] ?? 0) + (channel[i] ?? 0) / mask.length;
    levels = mean;
  }
  before.forEach((original, channel) => {
    const changed = after[channel];
    if (!changed) return;
    for (let i = 0; i < changed.length; i++) {
      const level = levels[i] ?? 0;
      const clipped = level <= 0 ? 0 : level >= 1 ? 1 : level;
      const m = inverted ? 1 - clipped : clipped;
      changed[i] = (original[i] ?? 0) * (1 - m) + (changed[i] ?? 0) * m;
    }
  });
}
