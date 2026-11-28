import { COLOUR, LUMINANCE, RUNS, type Pixels } from './combination.siril';
import { renderCombination, type Combination, type Planes } from './render';

const plane = (pixels: Pixels, channel: number): Float32Array => Float32Array.from(pixels, (pixel) => pixel[channel] ?? 0);

/** The combination of the fixture's pixels, as pixels. */
const combine = (weights: Combination['weights'], luminance: boolean): number[][] => {
  const planes: Planes = {
    r: plane(COLOUR, 0),
    g: plane(COLOUR, 1),
    b: plane(COLOUR, 2),
    ...(luminance ? { l: plane(LUMINANCE, 0) } : {}),
  };
  const out = [0, 1, 2].map(() => new Float32Array(COLOUR.length));
  renderCombination(planes, out, { weights });
  return COLOUR.map((_, index) => out.map((channel) => channel[index] ?? Number.NaN));
};

describe('renderCombination', () => {
  for (const run of RUNS) {
    it(`gives what Siril gave: ${run.command}`, () => {
      const made = combine(run.weights, run.luminance);
      let worst = 0;
      run.siril.forEach((pixel, i) =>
        pixel.forEach((value, channel) => {
          worst = Math.max(worst, Math.abs((made[i]?.[channel] ?? Number.NaN) - value));
        }),
      );
      // (a step of a 32-bit float just below 1 is 6e-8)
      expect(worst).toBeLessThan(1.5e-7);
    });
  }

  it('multiplies a channel by its weight, and cuts it off at white', () => {
    const planes: Planes = { r: Float32Array.of(0.8, 0), g: Float32Array.of(0.4, 1), b: Float32Array.of(0.2, 0.5) };
    const out = [0, 1, 2].map(() => new Float32Array(2));
    renderCombination(planes, out, { weights: { r: 0.5, g: 0, b: 4, l: 1 } });
    expect(out.map((channel) => [...channel].map((value) => Number(value.toFixed(6))))).toEqual([
      [0.4, 0],
      [0, 0],
      [0.8, 1],
    ]);
  });

  it('gives black where the luminance is black, white where it is white, and a grey for a grey', () => {
    const planes = (l: number): Planes => ({
      r: Float32Array.of(0.8, 0.3),
      g: Float32Array.of(0.4, 0.3),
      b: Float32Array.of(0.2, 0.3),
      l: Float32Array.of(l, l),
    });
    const of = (l: number, weight = 1): number[][] => {
      const out = [0, 1, 2].map(() => new Float32Array(2));
      renderCombination(planes(l), out, { weights: { r: 1, g: 1, b: 1, l: weight } });
      return out.map((channel) => [...channel].map((value) => Number(value.toFixed(6))));
    };
    expect(of(0)).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    expect(of(1)).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
    expect(of(0.25).map((channel) => channel[1])).toEqual([0.25, 0.25, 0.25]);
    // the weight of L: a luminance weighted to nothing is black, and one weighted past white is white
    expect(of(0.5, 0)).toEqual(of(0));
    expect(of(0.5, 2)).toEqual(of(1));
    // the colour keeps its hue: red stays the largest channel, blue the least
    const [r = 0, g = 0, b = 0] = of(0.6).map((channel) => channel[0]);
    expect(r > g && g > b).toBe(true);
  });
});
