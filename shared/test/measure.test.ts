// What the pixels inside a rectangle of an image are (picture/measure.ts): the pixels of the reduced picture a
// rectangle of the image covers, and the median and the spread of each channel there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { measuredWithin, reducedBox, samplesWithin } from "../src/picture/measure.ts";
import type { PictureValues } from "../src/picture/values.ts";

const IMAGE = { width: 6000, height: 4000 };

// a picture of 6 × 4 for an image of 6000 × 4000: each value is its pixel's place, each channel offset
const VALUES: PictureValues = {
  width: 6,
  height: 4,
  channels: [0, 0.25, 0.5].map((offset) => Float32Array.from({ length: 24 }, (_, index) => offset + index / 100)),
};

test("a rectangle of the image covers the pixels of its picture that it touches", () => {
  assert.deepEqual(reducedBox({ left: 0, top: 0, right: 6000, bottom: 4000 }, IMAGE, VALUES), { left: 0, top: 0, right: 6, bottom: 4 });
  assert.deepEqual(reducedBox({ left: 1000, top: 1000, right: 3000, bottom: 2000 }, IMAGE, VALUES), {
    left: 1,
    top: 1,
    right: 3,
    bottom: 2,
  });
  // part of a pixel is that pixel, and a rectangle smaller than one is the one it is in
  assert.deepEqual(reducedBox({ left: 1500, top: 900, right: 2100, bottom: 1100 }, IMAGE, VALUES), {
    left: 1,
    top: 0,
    right: 3,
    bottom: 2,
  });
  assert.deepEqual(reducedBox({ left: 5990, top: 3990, right: 6000, bottom: 4000 }, IMAGE, VALUES), {
    left: 5,
    top: 3,
    right: 6,
    bottom: 4,
  });
  assert.deepEqual(reducedBox({ left: 6000, top: 4000, right: 6000, bottom: 4000 }, IMAGE, VALUES), {
    left: 5,
    top: 3,
    right: 6,
    bottom: 4,
  });
});

test("the pixels inside are measured for each channel", () => {
  // columns 1 and 2 of rows 1 and 2: 7, 8, 13, 14 hundredths
  const box = { left: 1000, top: 1000, right: 3000, bottom: 3000 };
  assert.deepEqual(
    samplesWithin(VALUES, box, IMAGE).map((samples) => [...samples].map((value) => Math.round(value * 100))),
    [
      [7, 8, 13, 14],
      [32, 33, 38, 39],
      [57, 58, 63, 64],
    ],
  );
  const [red, green] = measuredWithin(VALUES, box, IMAGE);
  const close = (actual: number | undefined, expected: number) =>
    assert.ok(Math.abs((actual ?? NaN) - expected) < 1e-6, `${actual} is not ${expected}`);
  // the median of an even number is the mean of the middle two; the deviations from 0.105 are 0.035, 0.025, 0.025, 0.035
  close(red?.median, 0.105);
  close(red?.mad, 0.03);
  close(red?.minimum, 0.07);
  close(red?.maximum, 0.14);
  close(red?.mean, 0.105);
  close(green?.median, 0.355);
  close(green?.mad, 0.03);
});

test("of a large region an even grid of pixels is measured, the same every time", () => {
  const all = samplesWithin(VALUES, { left: 0, top: 0, right: 6000, bottom: 4000 }, IMAGE);
  assert.equal(all[0]?.length, 24);
  // no more than 6 of 24: every second pixel each way
  const some = samplesWithin(VALUES, { left: 0, top: 0, right: 6000, bottom: 4000 }, IMAGE, 6);
  assert.deepEqual(
    [...(some[0] ?? [])].map((value) => Math.round(value * 100)),
    [0, 2, 4, 12, 14, 16],
  );
  // a picture with nothing in it
  assert.deepEqual(
    measuredWithin({ width: 0, height: 0, channels: [new Float32Array(0)] }, { left: 0, top: 0, right: 1, bottom: 1 }, IMAGE),
    [{ median: 0, mad: 0, minimum: 0, maximum: 0, mean: 0 }],
  );
});
