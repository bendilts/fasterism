import assert from "node:assert/strict";
import { test } from "node:test";
import { isRegionStatisticsRequest, MOST_REGION_SAMPLES, regionStep } from "../src/picture/regionstatistics.ts";

test("a rectangle is measured on all of its pixels up to the most, and on an even grid of them past that", () => {
  assert.equal(regionStep({ left: 0, top: 0, right: 1000, bottom: 1000 }), 1);
  assert.equal(regionStep({ left: 0, top: 0, right: 1024, bottom: 1024 }), 1);
  assert.equal(regionStep({ left: 0, top: 0, right: 2048, bottom: 2048 }), 2);
  assert.equal(regionStep({ left: 0, top: 0, right: 6000, bottom: 4000 }), Math.ceil(Math.sqrt(24e6 / MOST_REGION_SAMPLES)));
  assert.equal(regionStep({ left: 0, top: 0, right: 10, bottom: 10 }, 25), 2);
});

test("a request names the outputs the image comes from, its hash and a rectangle of some pixels", () => {
  const box = { left: 1, top: 2, right: 3, bottom: 4 };
  const from = [{ outputs: "k", port: "out_image" }];
  assert.ok(isRegionStatisticsRequest({ from, hash: "h", box }));
  assert.ok(!isRegionStatisticsRequest({ from: [], hash: "h", box }));
  assert.ok(!isRegionStatisticsRequest({ from, hash: "h", box: { ...box, right: 1 } }));
  assert.ok(!isRegionStatisticsRequest({ from, hash: "h", box: { ...box, left: 0.5 } }));
  assert.deepEqual(isRegionStatisticsRequest.getErrors({ from: [], hash: "h", box }, "request"), ["request.from is empty"]);
});
