import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeHistogram,
  decodeValues,
  encodeHistogram,
  encodeValues,
  HISTOGRAM_BINS,
  isPictureStatistics,
  pictureHistogramUrl,
  pictureStatisticsUrl,
  pictureValuesUrl,
} from "../src/picture/values.ts";
import { previewUrl } from "../src/generation.ts";

test("what is kept beside a picture is asked for next to it", () => {
  const picture = previewUrl("ab12");
  assert.equal(pictureValuesUrl(picture), "/api/pictures/ab12/values");
  assert.equal(pictureHistogramUrl(picture), "/api/pictures/ab12/histogram");
  assert.equal(pictureStatisticsUrl(picture), "/api/pictures/ab12/statistics");
});

test("the values of a picture are read as they were written, channel by channel", () => {
  const red = Float32Array.from([0, 0.25, 0.5, 1, 1.5, -0.5]);
  const green = Float32Array.from([0.001, 0.002, 0.003, 0.004, 0.005, 0.006]);
  const blue = Float32Array.from([1e-6, 2e-6, 3e-6, 4e-6, 5e-6, 6e-6]);
  const data = encodeValues({ width: 3, height: 2, channels: [red, green, blue] });
  assert.equal(data.byteLength, 16 + 3 * 6 * 4);
  const values = decodeValues(data);
  assert.equal(values.width, 3);
  assert.equal(values.height, 2);
  assert.deepEqual(values.channels, [red, green, blue]);
  // in place: nothing of a picture's megabytes is copied
  assert.equal(values.channels[1]?.buffer, data);

  const grey = decodeValues(encodeValues({ width: 1, height: 2, channels: [Float32Array.from([0.5, 0.75])] }));
  assert.deepEqual(grey, { width: 1, height: 2, channels: [Float32Array.from([0.5, 0.75])] });
});

test("the file of the values is what the worker writes: little-endian, a header of four numbers", () => {
  const bytes = new Uint8Array(encodeValues({ width: 2, height: 1, channels: [Float32Array.from([1, 0.5])] }));
  assert.deepEqual(
    [...bytes],
    // "IBV1", 2, 1, 1, then 1.0 and 0.5 as IEEE 754 single precision
    [0x49, 0x42, 0x56, 0x31, 2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0x80, 0x3f, 0, 0, 0, 0x3f],
  );
});

test("the histogram of a picture is read as it was written", () => {
  const one = new Uint32Array(HISTOGRAM_BINS);
  const two = new Uint32Array(HISTOGRAM_BINS);
  one[0] = 7;
  one[65535] = 4_000_000_000;
  two[130] = 12;
  const data = encodeHistogram({ bins: HISTOGRAM_BINS, channels: [one, two, one] });
  assert.equal(data.byteLength, 16 + 3 * 65536 * 4);
  const histogram = decodeHistogram(data);
  assert.equal(histogram.bins, 65536);
  assert.equal(histogram.channels.length, 3);
  assert.equal(histogram.channels[0]?.[65535], 4_000_000_000);
  assert.equal(histogram.channels[1]?.[130], 12);
  assert.deepEqual(histogram.channels[2], one);
  assert.deepEqual([...new Uint8Array(data.slice(0, 16))], [0x49, 0x42, 0x48, 0x31, 3, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0]);
});

test("something else, or a file cut short, is not read", () => {
  const values = encodeValues({ width: 2, height: 2, channels: [new Float32Array(4)] });
  const histogram = encodeHistogram({ bins: 4, channels: [new Uint32Array(4)] });
  assert.throws(() => decodeValues(histogram), /not the values of a picture/);
  assert.throws(() => decodeHistogram(values), /not the histogram of a picture/);
  assert.throws(() => decodeValues(values.slice(0, -4)), /not as long as it says/);
  assert.throws(() => decodeHistogram(histogram.slice(0, -1)), /not as long as it says/);
  assert.throws(() => decodeValues(new ArrayBuffer(3)), /too short/);
  assert.throws(() => decodeValues(encodeValues({ width: 0, height: 0, channels: [new Float32Array(0)] })), /not as long/);
  // (JSON that is not the statistics is not taken for them either)
  assert.equal(isPictureStatistics({ channels: [{ median: 0.1, mad: 0.01, minimum: 0, maximum: 1, mean: 0.2 }], stretch: null }), true);
  assert.equal(
    isPictureStatistics({ channels: [{ median: 0.1, mad: 0.01, minimum: 0, maximum: 1, mean: 0.2 }], stretch: { c0: 0, m: 0.1, c1: 1 } }),
    true,
  );
  assert.equal(isPictureStatistics({ channels: [{ median: 0.1 }], stretch: null }), false);
  assert.equal(isPictureStatistics({ channels: [] }), false);
});
