import { cumulative } from '@fasterism/shared/tool/histogramtransformation';
import {
  columns,
  counted,
  curve,
  darkEnd,
  height,
  including,
  MAX_ZOOM,
  outline,
  panned,
  percentage,
  pixelsBelow,
  place,
  resultView,
  tallest,
  valueAt,
  valueOfShare,
  WHOLE,
  withoutEnds,
  zoomedAbout,
  zoomOf,
} from './plot';

/** Eleven levels: 0, 0.1, ... 1. A level's pixels are spread over the tenth of the axis around it. */
const BINS = [5, 4, 3, 2, 1, 0, 0, 1, 2, 3, 4];
const SUMS = cumulative(BINS);

describe('the view of a histogram', () => {
  it('says where a value is across what is seen, and back', () => {
    const view = { from: 0.25, to: 0.5 };
    expect(place(view, 0.25)).toBe(0);
    expect(place(view, 0.5)).toBe(1);
    expect(place(view, 0.375)).toBe(0.5);
    expect(place(view, 0)).toBe(-1);
    expect(valueAt(view, 0.5)).toBe(0.375);
    expect(zoomOf(view)).toBe(4);
    expect(zoomOf(WHOLE)).toBe(1);
  });

  it('zooms about a value, which stays where it is, and never leaves the axis', () => {
    const twice = zoomedAbout(WHOLE, 2, 0.5);
    expect(twice).toEqual({ from: 0.25, to: 0.75 });
    // about the dark end: the left edge stays
    expect(zoomedAbout(WHOLE, 2, 0)).toEqual({ from: 0, to: 0.5 });
    expect(zoomedAbout({ from: 0, to: 0.5 }, 2, 0)).toEqual({ from: 0, to: 0.25 });
    // a value a quarter across stays a quarter across
    const about = zoomedAbout({ from: 0, to: 0.5 }, 2, 0.125);
    expect(place(about, 0.125)).toBeCloseTo(0.25);
    // out again, the view is pushed back into the axis
    expect(zoomedAbout({ from: 0.75, to: 1 }, 0.5, 1)).toEqual({ from: 0.5, to: 1 });
    expect(zoomedAbout({ from: 0.25, to: 0.75 }, 0.5, 0.5)).toEqual(WHOLE);
    // and there is an end to it both ways
    expect(zoomedAbout(WHOLE, 0.5, 0.5)).toEqual(WHOLE);
    expect(zoomOf(zoomedAbout({ from: 0, to: 1 / MAX_ZOOM }, 2, 0))).toBe(MAX_ZOOM);
  });

  it('pans by a part of what is seen, and just as far as it takes to show a value', () => {
    expect(panned({ from: 0.25, to: 0.5 }, 0.5)).toEqual({ from: 0.375, to: 0.625 });
    expect(panned({ from: 0.25, to: 0.5 }, -4)).toEqual({ from: 0, to: 0.25 });
    expect(panned({ from: 0.25, to: 0.5 }, 9)).toEqual({ from: 0.75, to: 1 });
    expect(including({ from: 0.25, to: 0.5 }, 0.3)).toEqual({ from: 0.25, to: 0.5 });
    expect(including({ from: 0.25, to: 0.5 }, 0.1)).toEqual({ from: 0.1, to: 0.35 });
    expect(including({ from: 0.25, to: 0.5 }, 0.75)).toEqual({ from: 0.5, to: 0.75 });
  });

  it('finds the zoom of the dark end that shows a linear image, whatever its stars reach', () => {
    // a sky at 0.002 and, a twentieth of the pixels at most, stars
    const bins = new Uint32Array(65536);
    bins[131] = 9600;
    bins[40000] = 400;
    expect(valueOfShare(cumulative(bins), 0.95)).toBe(131 / 65535);
    expect(valueOfShare(cumulative(bins), 0.97)).toBe(40000 / 65535);
    expect(valueOfShare(cumulative(new Uint32Array(8)), 0.5)).toBe(0);
    const linear = darkEnd([cumulative(bins)]);
    expect(linear.from).toBe(0);
    expect(linear.to).toBe(1 / 128); // the sky is in the first half of 1/128, and not of 1/256
    // a stretched image is all over the axis: the whole of it
    expect(darkEnd([SUMS])).toEqual(WHOLE);
    // of several channels, the widest
    const brighter = new Uint32Array(65536);
    brighter[2000] = 100;
    expect(darkEnd([cumulative(bins), cumulative(brighter)]).to).toBe(1 / 16);
    expect(darkEnd([])).toEqual(WHOLE);
    expect(darkEnd([cumulative(new Uint32Array(65536))])).toEqual(WHOLE);
  });
});

describe('what is seen of the result', () => {
  it('is what is seen of the image arriving and where the curve puts it, together', () => {
    const stretch = (value: number) => Math.sqrt(value);
    // the whole axis stays whole
    expect(resultView(WHOLE, stretch)).toEqual(WHOLE);
    // the dark end of a linear image, and where a stretch spreads it
    expect(resultView({ from: 0, to: 0.01 }, stretch)).toEqual({ from: 0, to: 0.1 });
    // a part that is moved up: from where it was (a channel left alone is still there) to where it goes
    expect(resultView({ from: 0.04, to: 0.09 }, stretch)).toEqual({ from: 0.04, to: 0.3 });
    // a curve that darkens: down to where it goes
    expect(resultView({ from: 0.5, to: 0.6 }, (value) => value * value)).toEqual({ from: 0.25, to: 0.6 });
    // with no stretch, the same levels; and never past the ends
    expect(resultView({ from: 0.2, to: 0.3 }, (value) => value)).toEqual({ from: 0.2, to: 0.3 });
    expect(resultView({ from: 0.2, to: 0.3 }, (value) => value * 5 - 2)).toEqual({ from: 0, to: 0.3 });
    expect(resultView({ from: 0.2, to: 0.3 }, () => NaN)).toEqual(WHOLE);
  });
});

describe('the columns of a histogram', () => {
  it('counts the pixels below a value, a level spread over the stretch of the axis that rounds to it', () => {
    expect(pixelsBelow(SUMS, -1)).toBe(0);
    expect(pixelsBelow(SUMS, 0)).toBe(2.5); // half of the first level
    expect(pixelsBelow(SUMS, 0.05)).toBeCloseTo(5);
    expect(pixelsBelow(SUMS, 0.1)).toBeCloseTo(7);
    expect(pixelsBelow(SUMS, 1)).toBe(23); // half of the last level is above 1
    expect(pixelsBelow(SUMS, 2)).toBe(25);
    expect(pixelsBelow(cumulative([]), 0.5)).toBe(0);
  });

  it('gives the pixels of each column of what is seen', () => {
    // two columns of the whole axis: what is below one half, and what is above
    const halves = columns(SUMS, WHOLE, 2);
    expect(halves[0]).toBeCloseTo(12.5); // 15 below 0.5, less the half level under 0
    expect(halves[1]).toBeCloseTo(8); // 10 above 0.5, less the half level over 1
    // zoomed in so far that a level is wider than a column, its pixels are shared out
    const fine = columns(SUMS, { from: 0.05, to: 0.15 }, 4);
    expect([...fine].map((count) => Number(count.toFixed(6)))).toEqual([1, 1, 1, 1]);
  });

  it('scales a drawing by what is between the two ends, which hold whatever was clipped', () => {
    const clipped = cumulative([1000, 4, 3, 2, 1, 0, 0, 1, 2, 3, 900]);
    const body = withoutEnds(clipped);
    expect(body[body.length - 1]).toBe(16);
    expect(tallest([columns(clipped, WHOLE, 11)])).toBeGreaterThan(400);
    expect(tallest([columns(body, WHOLE, 11)])).toBeLessThan(5);
    expect(tallest([columns(body, WHOLE, 11), columns(SUMS, WHOLE, 2)])).toBeCloseTo(12.5);
    expect(tallest([])).toBe(0);
  });

  it('draws a column in proportion or by logarithm, never above the top', () => {
    expect(height(50, 100, false)).toBe(0.5);
    expect(height(500, 100, false)).toBe(1);
    expect(height(0, 100, true)).toBe(0);
    expect(height(100, 100, true)).toBe(1);
    // the few show beside the many
    expect(height(10, 10000, true)).toBeGreaterThan(0.25);
    expect(height(10, 10000, false)).toBe(0.001);
    expect(height(5, 0, false)).toBe(0);
  });

  it('outlines the columns as steps, closed along the lower edge', () => {
    expect(outline(Float64Array.from([5, 10, 0, 20]), 10, false)).toBe('M0,100V50H25V0H50V100H75V0H100V100Z');
    expect(outline(new Float64Array(0), 10, false)).toBe('M0,100V100Z');
  });

  it('draws a function over what is seen', () => {
    expect(curve((x) => x, WHOLE, 2)).toBe('0,100 50,50 100,0');
    expect(curve((x) => x, { from: 0.5, to: 1 }, 2)).toBe('0,50 50,25 100,0');
    expect(curve((x) => 3 * x - 1, WHOLE, 2)).toBe('0,100 50,50 100,0');
  });
});

describe('what a count of pixels is called', () => {
  it('says a count with its thousands apart and a share with three digits that count', () => {
    expect(counted(1234567.4)).toBe('1,234,567');
    expect(percentage(0, 1000)).toBe('0 %');
    expect(percentage(1, 0)).toBe('0 %');
    expect(percentage(123, 1_000_000)).toBe('0.0123 %');
    expect(percentage(1, 3)).toBe('33.3 %');
    expect(percentage(1000, 1000)).toBe('100 %');
    // some are clipped, however few: never "0 %"
    expect(percentage(1, 100_000_000)).toBe('under 0.0001 %');
  });
});
