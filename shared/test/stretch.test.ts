import assert from "node:assert/strict";
import { test } from "node:test";
import {
  autoShadows,
  autoStretch,
  mtf,
  NO_STRETCH,
  resized,
  SCREEN_STRETCH,
  statisticsOf,
  stretched,
  toRgba,
} from "../src/picture/stretch.ts";

const close = (actual: number, expected: number, tolerance = 1e-12): void =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("the midtones transfer function goes through (0,0), (m,0.5) and (1,1)", () => {
  for (const m of [0.001, 0.1, 0.25, 0.5, 0.9]) {
    assert.equal(mtf(m, 0), 0);
    assert.equal(mtf(m, 1), 1);
    close(mtf(m, m), 0.5);
  }
  // a balance of one half changes nothing; less brightens, more darkens
  for (const x of [0.1, 0.37, 0.8]) close(mtf(0.5, x), x);
  close(mtf(0.25, 0.5), 0.75);
  close(mtf(0.75, 0.5), 0.25);
  // and it is its own inverse with the balance mirrored
  close(mtf(1 - 0.2, mtf(0.2, 0.3)), 0.3);
  // what is outside the range is clipped
  assert.equal(mtf(0.3, -0.2), 0);
  assert.equal(mtf(0.3, 1.2), 1);
});

test("a stretch clips at both ends and bends what is between", () => {
  const stretch = { c0: 0.1, m: 0.25, c1: 0.9 };
  assert.equal(stretched(stretch, 0.05), 0);
  assert.equal(stretched(stretch, 0.1), 0);
  assert.equal(stretched(stretch, 0.9), 1);
  assert.equal(stretched(stretch, 2), 1);
  close(stretched(stretch, 0.5), 0.75); // the middle of what is kept, through mtf(0.25, ·)
  close(stretched(stretch, 0.3), mtf(0.25, 0.25));
  for (const x of [0, 0.2, 0.5, 1]) close(stretched(NO_STRETCH, x), x);
});

test("the automatic screen stretch clips 2.8 sigma under the median and brings the median to a quarter", () => {
  // by hand: c0 = 0.01 − 2.8 × 1.4826 × 0.001; m = mtf(0.25, 0.01 − c0)
  const one = autoStretch([{ median: 0.01, mad: 0.001 }]);
  assert.ok(one);
  close(one.c0, 0.01 - 2.8 * 1.4826 * 0.001);
  close(one.m, mtf(0.25, 2.8 * 1.4826 * 0.001));
  assert.equal(one.c1, 1);
  // which is what it is for: the median lands on the target (all but: the formula takes no account of
  // the little that clipping the shadows widens the rest by)
  close(stretched(one, 0.01), 0.25, 0.002);

  // linked: one stretch from the averages of the channels
  const linked = autoStretch([
    { median: 0.002, mad: 0.0003 },
    { median: 0.004, mad: 0.0005 },
    { median: 0.001, mad: 0.0002 },
  ]);
  assert.ok(linked);
  const sigma = 1.4826;
  const c0 = (0.002 - 2.8 * sigma * 0.0003 + 0.004 - 2.8 * sigma * 0.0005 + 0.001 - 2.8 * sigma * 0.0002) / 3;
  close(linked.c0, c0);
  close(linked.m, mtf(0.25, 0.007 / 3 - c0));

  // other settings, as the app's own auto stretch step has them
  const gentle = autoStretch([{ median: 0.01, mad: 0.001 }], { shadowsClip: -1.25, targetBackground: 0.1 });
  assert.ok(gentle);
  close(gentle.c0, 0.01 - 1.25 * 1.4826 * 0.001);
  close(stretched(gentle, 0.01), 0.1, 0.002);
  assert.deepEqual(SCREEN_STRETCH, { shadowsClip: -2.8, targetBackground: 0.25 });
});

test("the automatic screen stretch never clips below nothing, and leaves a blank image alone", () => {
  // the shadows would be clipped below zero: at zero, then
  const noisy = autoStretch([{ median: 0.001, mad: 0.01 }]);
  assert.ok(noisy);
  assert.equal(noisy.c0, 0);
  close(noisy.m, mtf(0.25, 0.001));
  // a channel with no spread is clipped at its only value, which leaves nothing to stretch
  assert.equal(autoStretch([{ median: 0.2, mad: 0 }]), null);
  assert.equal(autoStretch([{ median: 0, mad: 0 }]), null);
  assert.equal(autoStretch([]), null);
});

test("the automatic screen stretch is the one recorded for a real image", () => {
  // Reference values for a linear image made for the purpose: the medians and MADs found of it, and the
  // stretches made of them.
  const colour = [
    { median: 0.0028217805083841085, mad: 0.0009904918260872364 },
    { median: 0.0055154908914119005, mad: 0.0018075343687087297 },
    { median: 0.0011869794107042253, mad: 0.00036311312578618526 },
  ];
  const [red] = colour;
  assert.ok(red);
  const same = (actual: ReturnType<typeof autoStretch>, c0: number, m: number): void => {
    assert.ok(actual);
    close(actual.c0, c0, 1e-15);
    close(actual.m, m, 1e-15);
    assert.equal(actual.c1, 1);
  };
  // the screen stretch of its pictures (the shadows clipped at nothing: the image is all noise)
  same(autoStretch(colour), 0, 0.009464158133318924);
  same(autoStretch([red]), 0, 0.008417834959926894);
  // and a gentler one that clips above nothing
  const gentle = { shadowsClip: -1, targetBackground: 0.1 };
  same(autoStretch(colour, gentle), 0.0016125152179350458, 0.013886562867946688);
  same(autoStretch([red], gentle), 0.001353277327027172, 0.013063063430564023);
  // its Math.mtf
  close(mtf(0.25, 0.001), 0.0029940119760479044, 1e-18);
});

test("values become the pixels of a canvas, as they are or through a stretch", () => {
  const red = Float32Array.from([0, 0.5, 1, 2]);
  const green = Float32Array.from([0.25, 0.25, -1, 0.1]);
  const blue = Float32Array.from([1, 0, 0.2, 0.3]);
  const plain = new Uint8ClampedArray(16);
  toRgba([red, green, blue], null, plain);
  assert.deepEqual([...plain], [0, 64, 255, 255, 128, 64, 0, 255, 255, 0, 51, 255, 255, 26, 77, 255]);

  // one channel is grey
  const grey = new Uint8ClampedArray(8);
  toRgba([Float32Array.from([0.2, 0.6])], null, grey);
  assert.deepEqual([...grey], [51, 51, 51, 255, 153, 153, 153, 255]);

  // through a stretch every sample is what `stretched` makes of it
  const stretch = { c0: 0.1, m: 0.2, c1: 0.9 };
  const bent = new Uint8ClampedArray(16);
  toRgba([red, green, blue], stretch, bent);
  const expected = [0, 1, 2, 3].flatMap((i) => [
    Math.round(stretched(stretch, red[i] ?? 0) * 255),
    Math.round(stretched(stretch, green[i] ?? 0) * 255),
    Math.round(stretched(stretch, blue[i] ?? 0) * 255),
    255,
  ]);
  assert.deepEqual([...bent], expected);
  const bentGrey = new Uint8ClampedArray(8);
  toRgba([Float32Array.from([0.2, 0.6])], stretch, bentGrey);
  assert.deepEqual([...bentGrey].slice(0, 3), Array(3).fill(Math.round(stretched(stretch, Math.fround(0.2)) * 255)));

  // a linear image through its screen stretch: the median is a quarter of the way up
  const screen = autoStretch([{ median: 0.002, mad: 0.0004 }]);
  const shown = new Uint8ClampedArray(4);
  toRgba([Float32Array.from([0.002])], screen, shown);
  assert.equal(shown[0], 64);
});

test("a canvas of another size than the values is refused", () => {
  assert.throws(() => toRgba([new Float32Array(4)], null, new Uint8ClampedArray(12)), /same size/);
  assert.throws(
    () => toRgba([new Float32Array(4), new Float32Array(3), new Float32Array(4)], null, new Uint8ClampedArray(16)),
    /same size/,
  );
  assert.throws(() => toRgba([], null, new Uint8ClampedArray(0)), /no channel/);
});

test("the statistics of samples: the median, the unscaled MAD, the extremes and the mean", () => {
  const odd = statisticsOf(Float32Array.from([0.5, 0.125, 0.25, 1, 0.375]));
  // sorted: 0.125 0.25 0.375 0.5 1; deviations from 0.375: 0.25 0.125 0 0.125 0.625
  assert.deepEqual(odd, { median: 0.375, mad: 0.125, minimum: 0.125, maximum: 1, mean: 0.45 });
  // an even count: the mean of the two in the middle, both times
  const even = statisticsOf(Float32Array.from([0, 0.25, 0.5, 1]));
  // median 0.375; deviations 0.375 0.125 0.125 0.625 → sorted 0.125 0.125 0.375 0.625 → 0.25
  assert.deepEqual(even, { median: 0.375, mad: 0.25, minimum: 0, maximum: 1, mean: 0.4375 });
  assert.deepEqual(statisticsOf(Float32Array.from([0.5])), { median: 0.5, mad: 0, minimum: 0.5, maximum: 0.5, mean: 0.5 });
  assert.deepEqual(statisticsOf(new Float32Array(0)), { median: 0, mad: 0, minimum: 0, maximum: 0, mean: 0 });
  // the samples themselves are left as they were
  const samples = Float32Array.from([3, 1, 2]);
  statisticsOf(samples);
  assert.deepEqual([...samples], [3, 1, 2]);
});

test("values are brought to another size by taking the nearest pixel", () => {
  const values = {
    width: 4,
    height: 2,
    channels: [Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8]), Float32Array.from([8, 7, 6, 5, 4, 3, 2, 1])],
  };
  assert.equal(resized(values, 4, 2), values);
  const half = resized(values, 2, 1);
  assert.deepEqual(half, { width: 2, height: 1, channels: [Float32Array.from([6, 8]), Float32Array.from([3, 1])] });
  const twice = resized(values, 8, 2);
  assert.deepEqual([...(twice.channels[0] ?? [])], [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8]);
  const tall = resized(values, 4, 4);
  assert.deepEqual([...(tall.channels[1] ?? [])], [8, 7, 6, 5, 8, 7, 6, 5, 4, 3, 2, 1, 4, 3, 2, 1]);
});

test("the automatic black point is the automatic stretch's, also where that has no midtones", () => {
  const channels = [{ median: 0.01, mad: 0.001 }];
  assert.equal(autoShadows(channels), autoStretch(channels)?.c0);
  // three channels linked: their clipping points averaged
  const three = [
    { median: 0.0006, mad: 0.00003 },
    { median: 0.0006, mad: 0.00005 },
    { median: 0.0006, mad: 0.00003 },
  ];
  assert.ok(Math.abs(autoShadows(three) - (0.0006 - 2.8 * 1.4826 * (0.00011 / 3))) < 1e-12);
  // an image with no spread: autoStretch has no stretch for it, but the black point stands, at its one value
  assert.equal(autoStretch([{ median: 0.2, mad: 0 }]), null);
  assert.equal(autoShadows([{ median: 0.2, mad: 0 }]), 0.2);
  assert.equal(autoShadows([{ median: 0.001, mad: 0.01 }]), 0, "never below 0");
  assert.equal(autoShadows([]), 0);
  assert.ok(Math.abs(autoShadows(channels, -1) - (0.01 - 0.0014826)) < 1e-12);
});
