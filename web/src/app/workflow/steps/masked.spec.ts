import { throughMask } from './masked';

const rounded = (channel: Float32Array | undefined): number[] => [...(channel ?? [])].map((value) => Number(value.toFixed(6)));

describe('throughMask', () => {
  it('keeps the image where the mask is black and the result where it is white', () => {
    const before = [Float32Array.from([0.1, 0.2, 0.3, 0.4])];
    const after = [Float32Array.from([0.9, 0.8, 0.7, 0.6])];
    // (beyond black and white counts as black and white)
    const [out] = throughMask(before, after, [Float32Array.from([0, 1, -0.5, 3])]);
    expect(rounded(out)).toEqual([0.1, 0.8, 0.3, 0.6]);
    const [half] = throughMask(before, after, [Float32Array.from([0.5, 0.5, 0.25, 0.75])]);
    expect(rounded(half)).toEqual([0.5, 0.5, 0.4, 0.55]);
    // the mask is not changed, and neither are the two images
    expect(rounded(before[0])).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(rounded(after[0])).toEqual([0.9, 0.8, 0.7, 0.6]);
  });

  it('mixes every channel of a colour image by the one level of a greyscale mask', () => {
    const before = [Float32Array.from([0, 0.2]), Float32Array.from([0.4, 0.2]), Float32Array.from([1, 0.2])];
    const after = [Float32Array.from([1, 0.6]), Float32Array.from([0, 0.6]), Float32Array.from([0.5, 0.6])];
    const out = throughMask(before, after, [Float32Array.from([0.25, 0.5])]);
    expect(out.map(rounded)).toEqual([
      [0.25, 0.4],
      [0.3, 0.4],
      [0.875, 0.4],
    ]);
  });

  it('takes a colour mask as the mean of its channels, the same for every channel of the image', () => {
    const before = [Float32Array.from([0]), Float32Array.from([0]), Float32Array.from([0])];
    const after = [Float32Array.from([1]), Float32Array.from([1]), Float32Array.from([1])];
    const mask = [Float32Array.from([0.3]), Float32Array.from([0.6]), Float32Array.from([0.9])];
    expect(throughMask(before, after, mask).map(rounded)).toEqual([[0.6], [0.6], [0.6]]);
    // (and on a greyscale image too)
    expect(throughMask([Float32Array.from([0])], [Float32Array.from([1])], mask).map(rounded)).toEqual([[0.6]]);
    // the mean is what is kept within black and white, not each channel
    const beyond = [Float32Array.from([2]), Float32Array.from([0]), Float32Array.from([-0.5])];
    expect(throughMask(before, after, beyond).map(rounded)).toEqual([[0.5], [0.5], [0.5]]);
  });

  it('turns round with the step’s Invert mask: the result where the mask is black, the image where it is white', () => {
    const before = [Float32Array.from([0.1, 0.2, 0.3, 0.4])];
    const after = [Float32Array.from([0.9, 0.8, 0.7, 0.6])];
    // (beyond black and white still counts as black and white, then turned round)
    const [out] = throughMask(before, after, [Float32Array.from([0, 1, -0.5, 3])], true);
    expect(rounded(out)).toEqual([0.9, 0.2, 0.7, 0.4]);
    const [quarter] = throughMask(before, after, [Float32Array.from([0.25, 0.25, 0.25, 0.25])], true);
    expect(rounded(quarter)).toEqual([0.7, 0.65, 0.6, 0.55]);
  });
});
