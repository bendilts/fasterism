import { reduceInto, reducedSize, reductionFactor } from './reduce';

describe('reduce', () => {
  it('reduces by the whole factor that brings the longest side to 1024 or less', () => {
    expect(reductionFactor(800, 600)).toBe(1);
    expect(reductionFactor(1024, 700)).toBe(1);
    expect(reductionFactor(2400, 1807)).toBe(3);
    expect(reductionFactor(6248, 4176)).toBe(7);
    expect(reducedSize(2400, 1807, 3)).toEqual({ width: 800, height: 603 });
  });

  it('averages each block, and a block cut short at an edge over the pixels it has', () => {
    // 5 × 3, by 2: blocks of 2 × 2, 1 × 2 at the right, 2 × 1 at the bottom and 1 × 1 in the corner
    const channel = Float32Array.from({ length: 15 }, (_, i) => i);
    const out = new Float32Array(6);
    reduceInto([channel], 5, 3, 2, [out]);
    expect(Array.from(out)).toEqual([(0 + 1 + 5 + 6) / 4, (2 + 3 + 7 + 8) / 4, (4 + 9) / 2, (10 + 11) / 2, (12 + 13) / 2, 14]);
  });

  it('reduces every channel', () => {
    const a = Float32Array.from([1, 1, 1, 1]);
    const b = Float32Array.from([0, 1, 0, 1]);
    const into = [new Float32Array(1), new Float32Array(1)];
    reduceInto([a, b], 2, 2, 2, into);
    expect(Array.from(into[0] ?? [])).toEqual([1]);
    expect(Array.from(into[1] ?? [])).toEqual([0.5]);
  });
});
