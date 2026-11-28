// What a run of a step measured (execution/results.ts): the shapes the worker's operations hand back with their
// outputs, by kind.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isAutoCropResults,
  isColourCalibrationResults,
  isIntegrationResults,
  isRegistrationResults,
  isSkyMatchResults,
  isStepResults,
} from "../src/execution/results.ts";

const STACK = {
  kind: "integration",
  rejection: "winsorized sigma clipping",
  rejected: [{ low: 0.00012, high: 0.00807 }],
  stacked: 28,
  total: 30,
  noise: [0.00041],
};
const REGISTRATION = {
  kind: "registration",
  reference: "light_0007.fit",
  frames: [
    { name: "light_0001.fit", registered: true, fwhm: 3.2, roundness: 0.91, stars: 412, background: 0.0123 },
    { name: "light_0002.fit", registered: false, fwhm: null, roundness: null, stars: null, background: null },
  ],
};
const MATCHING = {
  kind: "skymatch",
  reference: "light_0003.fit",
  chosen: true,
  frames: [{ name: "light_0001.fit", reference: false, transparency: [0.97], skyLow: [-0.0004], skyHigh: [0.0011], residual: [1.03] }],
};
const COLOUR = { kind: "colour-calibration", whiteBalance: [1.21, 1, 1.34], stars: 318 };
const CROP = { kind: "autocrop", width: 6000, height: 4000, left: 12, top: 9, right: 5985, bottom: 3990 };

test("each kind of result is a step's results, and none passes for another", () => {
  const kinds = [
    [STACK, isIntegrationResults],
    [REGISTRATION, isRegistrationResults],
    [MATCHING, isSkyMatchResults],
    [COLOUR, isColourCalibrationResults],
    [CROP, isAutoCropResults],
  ] as const;
  for (const [results, isKind] of kinds) {
    assert.deepEqual(isKind.getErrors(results, "results"), [], results.kind);
    assert.equal(isStepResults(results), true, results.kind);
    for (const [, isOther] of kinds) if (isOther !== isKind) assert.equal(isOther(results), false, results.kind);
    // through JSON, as the worker hands them back
    assert.equal(isStepResults(JSON.parse(JSON.stringify(results))), true, results.kind);
  }
  assert.equal(isStepResults({ kind: "nothing" }), false);
  assert.equal(isStepResults({}), false);
  assert.equal(isStepResults(null), false);
});

test("a stack says what it rejected of each channel, how many frames went in, and its noise if it has one", () => {
  // no rejection: none said, and no shares; a colour stack has a share and a noise for each channel
  assert.equal(isIntegrationResults({ ...STACK, rejection: null, rejected: [], noise: null }), true);
  const share = { low: 0.001, high: 0.002 };
  assert.equal(isIntegrationResults({ ...STACK, rejected: [share, share, share], noise: [0.0004, 0.0003, 0.0005] }), true);
  assert.deepEqual(isIntegrationResults.getErrors({ ...STACK, rejected: [{ low: 0.001 }] }, "results"), [
    "results.rejected[0].high is missing",
  ]);
  const { total: _, ...uncounted } = STACK;
  assert.deepEqual(isIntegrationResults.getErrors(uncounted, "results"), ["results.total is missing"]);
  assert.equal(isIntegrationResults({ ...STACK, stacked: "28" }), false);
});

test("a registration says of every frame whether it was aligned, and what was measured of it where anything was", () => {
  assert.equal(isRegistrationResults({ ...REGISTRATION, reference: null, frames: [] }), true);
  const [first] = REGISTRATION.frames;
  assert.ok(first);
  assert.deepEqual(isRegistrationResults.getErrors({ ...REGISTRATION, frames: [{ ...first, registered: "yes" }] }, "results"), [
    "results.frames[0].registered is not a boolean (got string)",
  ]);
  const { fwhm: _, ...unmeasured } = first;
  assert.equal(isRegistrationResults({ ...REGISTRATION, frames: [unmeasured] }), false);
});

test("a sky matching says whose sky the frames were given, what was found of each channel of each, and what it left out", () => {
  const [frame] = MATCHING.frames;
  assert.ok(frame);
  assert.equal(isSkyMatchResults({ ...MATCHING, leftOut: [{ name: "light_0009.fit", reason: "it cannot be read" }] }), true);
  // a transparency not measured, and a residual that could not be said, are null
  assert.equal(isSkyMatchResults({ ...MATCHING, chosen: false, frames: [{ ...frame, transparency: [null], residual: [null] }] }), true);
  assert.equal(isSkyMatchResults({ ...MATCHING, frames: [{ ...frame, transparency: 0.97 }] }), false);
  assert.equal(isSkyMatchResults({ ...MATCHING, frames: [{ ...frame, skyLow: [null] }] }), false);
  assert.equal(isSkyMatchResults({ ...MATCHING, reference: null }), false);
  assert.equal(isSkyMatchResults({ ...MATCHING, leftOut: [{ name: "light_0009.fit" }] }), false);
});

test("a colour calibration says its factors, and an automatic crop the box it kept", () => {
  assert.equal(isColourCalibrationResults({ ...COLOUR, stars: null }), true);
  assert.equal(isColourCalibrationResults({ ...COLOUR, whiteBalance: "1.21 1 1.34" }), false);
  assert.equal(isAutoCropResults({ ...CROP, right: undefined }), false);
  assert.deepEqual(isAutoCropResults.getErrors({ ...CROP, kind: "crop" }, "results"), ['results.kind is not "autocrop" (got "crop")']);
});
