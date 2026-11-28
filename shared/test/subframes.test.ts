import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  EXPRESSION_NAMES,
  expressionsDecidable,
  framesOf,
  isSubframeResults,
  isWorkerMeasurements,
  meanDeviation,
  measurementName,
  measurementsOf,
  median,
  overrideOf,
  scaleFromHeaders,
  selectionMessage,
  selectSubframes,
  subframesCsv,
  withOverride,
  type MeasuredFrame,
  type SelectionRule,
} from "../src/execution/subframes.ts";
import { isStepResults } from "../src/execution/results.ts";

// A table of measurements as recorded for a real run ("Measure subframes", on a
// synthetic night of ten subs: sub_04 out of focus, sub_06 trailed by guiding, sub_08 through cloud, sub_09 with
// a satellite trail, the rest good).
const table: unknown = JSON.parse(readFileSync(new URL("../../server/test/fixtures/subframes/measurements.json", import.meta.url), "utf8"));
assert.ok(isWorkerMeasurements(table));
const measured = measurementsOf(table);
const frames: MeasuredFrame[] = [...measured].map(([path, measurement]) => {
  const name = path.split("/").at(-1) ?? path;
  return { name, hash: `hash-${name}`, scale: null, measurement };
});
const RULE: SelectionRule = {
  maxFwhm: 30,
  maxEccentricity: 0.7,
  minStars: 50,
  minPsfSignal: 50,
  maxNoise: 0,
  approval: "",
  weightExpression: "PSFSignalWeight",
  overrides: [],
};
const approved = (rule: Partial<SelectionRule> = {}, set: readonly MeasuredFrame[] = frames): string[] =>
  selectSubframes(set, { ...RULE, ...rule })
    .frames.filter((row) => row.approved)
    .map((row) => row.name.replace(/\.fit$/, ""));

test("the table of measurements is read by its column names, the measurements named as the expressions name them", () => {
  assert.equal(measured.size, 10);
  const first = measured.get("/data/night/sub_01.fit");
  assert.ok(first);
  assert.equal(first.FWHM, 3.628667578394918);
  assert.equal(first.Eccentricity, 0.12299251703679276);
  assert.equal(first.PSFSignalWeight, 0.0027514603179316765);
  assert.equal(first.Stars, 143);
  assert.equal(first.Noise, 0.00038666967209277555);
  assert.equal(first.PSFSNR, 0.016360083319596184);
  // (not measurements: the table's bookkeeping, and a column kept for compatibility)
  assert.equal(measurementName("index"), undefined);
  assert.equal(measurementName("filePath"), undefined);
  assert.equal(measurementName("unused01"), undefined);
  assert.equal(measurementName("medianMeanDev"), "MedianMeanDev");
  // a version that orders its columns otherwise is read the same
  const columns = [...table.columns].reverse();
  const rows = table.rows.map((row) => [...row].reverse());
  assert.deepEqual(measurementsOf({ columns, rows }).get("/data/night/sub_01.fit"), first);
  // and a table without paths gives nothing rather than nonsense
  assert.equal(measurementsOf({ columns: ["FWHM"], rows: [[1]] }).size, 0);
});

test("the limits, relative to the median of the set, drop the blurred, the elongated and the clouded sub", () => {
  const results = selectSubframes(frames, RULE);
  assert.ok(isSubframeResults(results) && isStepResults(results));
  assert.deepEqual(approved(), ["sub_01", "sub_02", "sub_03", "sub_05", "sub_07", "sub_09", "sub_10"]);
  // median FWHM (3.6287 + 3.6369) / 2, 30 % above it; median stars 142, half of it; median PSF signal weight, half
  assert.ok(Math.abs((results.limits.fwhm ?? 0) - ((3.628667578394918 + 3.636908295141053) / 2) * 1.3) < 1e-12);
  assert.equal(results.limits.eccentricity, 0.7);
  assert.equal(results.limits.stars, 71);
  assert.equal(results.limits.noise, null);
  const why = Object.fromEntries(results.frames.map((row) => [row.name, row.reasons]));
  assert.deepEqual(
    why["sub_04.fit"]?.map((reason) => reason.split(" ")[0]),
    ["FWHM", "PSF"],
  );
  assert.match(why["sub_04.fit"]?.[0] ?? "", /^FWHM 7\.00 px, limit 4\.72 px$/);
  assert.match(why["sub_06.fit"]?.[0] ?? "", /^eccentricity 0\.84, limit 0\.70$/);
  assert.match(why["sub_08.fit"]?.[0] ?? "", /^PSF signal weight 2\.27e-4, at least 9\.28e-4$/);
  assert.equal(selectionMessage(results), "7 of 10 frames approved; 3 dropped (FWHM 1, eccentricity 1, PSF signal weight 1)");
  // the satellite trail is not the measurements' to catch: the stack's pixel rejection takes it out
  assert.deepEqual(why["sub_09.fit"], []);
  // a limit of 0 is none
  assert.equal(approved({ maxFwhm: 0, maxEccentricity: 0, minStars: 0, minPsfSignal: 0 }).length, 10);
  // the eccentricity limit never drops more than half the set: below the median it is the median
  const eccentricities = frames.map((frame) => frame.measurement?.Eccentricity ?? 0);
  const middle = median(eccentricities);
  assert.equal(
    selectSubframes(frames, { ...RULE, maxFwhm: 0, minStars: 0, minPsfSignal: 0, maxEccentricity: 0.01 }).limits.eccentricity,
    middle,
  );
  assert.deepEqual(
    approved({ maxFwhm: 0, minStars: 0, minPsfSignal: 0, maxEccentricity: 0.01 }),
    frames.filter((frame) => (frame.measurement?.Eccentricity ?? 0) <= middle).map((frame) => frame.name.replace(/\.fit$/, "")),
  );
  // the noise of the clouded frame, and of the two with the most sky, is 0.5 % above the median
  assert.deepEqual(approved({ maxNoise: 0.5 }), ["sub_01", "sub_02", "sub_03", "sub_05", "sub_07", "sub_10"]);
});

test("the weights are the weighting expression relative to the largest of the approved frames", () => {
  const results = selectSubframes(frames, RULE);
  const weight = (name: string): number | null | undefined => results.frames.find((row) => row.name === `${name}.fit`)?.weight;
  const largest = measured.get("/data/night/sub_05.fit")?.PSFSignalWeight ?? 1;
  assert.equal(weight("sub_05"), 1);
  assert.equal(weight("sub_01"), (measured.get("/data/night/sub_01.fit")?.PSFSignalWeight ?? 0) / largest);
  // a dropped frame's weight is shown on the same scale
  assert.ok((weight("sub_08") ?? 1) < 0.1);
  const bySnr = selectSubframes(frames, { ...RULE, weightExpression: "PSFSNR * 2" });
  assert.equal(Math.max(...bySnr.frames.filter((row) => row.approved).map((row) => row.weight ?? 0)), 1);
  // an empty expression is PSFSignalWeight
  assert.deepEqual(selectSubframes(frames, { ...RULE, weightExpression: "" }).frames, results.frames);
});

test("the approval expression names the measurements, with the Sigma, Median, Min and Max forms over the set, and Weight", () => {
  const fwhm = frames.map((frame) => frame.measurement?.FWHM ?? 0);
  const centre = median(fwhm);
  const deviation = meanDeviation(fwhm, centre);
  const within = frames
    .filter((frame) => ((frame.measurement?.FWHM ?? 0) - centre) / deviation < 1)
    .map((frame) => frame.name.replace(/\.fit$/, ""));
  const none = { maxFwhm: 0, maxEccentricity: 0, minStars: 0, minPsfSignal: 0 };
  assert.deepEqual(approved({ ...none, approval: "FWHMSigma < 1" }), within);
  assert.deepEqual(approved({ ...none, approval: "FWHM < FWHMMedian * 1.3" }), approved({ ...none, maxFwhm: 30 }));
  assert.deepEqual(approved({ ...none, approval: "Stars == StarsMax" }), ["sub_08"]);
  assert.deepEqual(approved({ ...none, approval: "Weight > 0.002" }), ["sub_01", "sub_02", "sub_05", "sub_10"]);
  // the limits still apply beside it
  assert.deepEqual(approved({ approval: "Eccentricity < 0.12" }), ["sub_02", "sub_03", "sub_05", "sub_07", "sub_09", "sub_10"]);
  // FWHM in arcseconds where the scale is known
  const scaled = frames.map((frame) => ({ ...frame, scale: 1.94 }));
  assert.deepEqual(approved({ ...none, approval: "FWHM < 8" }, scaled), [
    "sub_01",
    "sub_02",
    "sub_03",
    "sub_05",
    "sub_07",
    "sub_08",
    "sub_09",
    "sub_10",
  ]);
  assert.match(selectSubframes(scaled, RULE).frames[3]?.reasons[0] ?? "", /^FWHM 13\.57 ″, limit 9\.16 ″$/);
  // a wrong expression is an error that names the setting and the frame
  assert.throws(() => selectSubframes(frames, { ...RULE, approval: "FWHM <" }), /The approval expression: The expression ends too soon/);
  assert.throws(
    () => selectSubframes(frames, { ...RULE, approval: "FWMH < 3" }),
    /The approval expression for sub_01.fit: There is no measurement “FWMH”/,
  );
  assert.throws(() => selectSubframes(frames, { ...RULE, weightExpression: "Noize" }), /The weighting expression for sub_01.fit/);
  assert.ok(EXPRESSION_NAMES.has("PSFSignalWeightSigma") && EXPRESSION_NAMES.has("Weight") && !EXPRESSION_NAMES.has("Index"));
});

test("a frame that could not be measured, or has no stars, is dropped and left out of the medians", () => {
  const starless: MeasuredFrame = {
    name: "light_08.fit",
    hash: "hash-light_08",
    scale: null,
    // (what is measured of a frame of pure noise: a row of zeros)
    measurement: { FWHM: 0, Eccentricity: 0, Stars: 0, PSFSignalWeight: 0, Noise: 0.0004 },
  };
  const unreadable: MeasuredFrame = { name: "broken.fit", hash: "hash-broken", scale: null, measurement: undefined };
  const results = selectSubframes([...frames, starless, unreadable], RULE);
  assert.deepEqual(
    results.frames.slice(-2).map((row) => [row.approved, row.reasons, row.weight, row.measures === null]),
    [
      [false, ["no stars were found"], null, false],
      [false, ["it could not be measured"], null, true],
    ],
  );
  assert.deepEqual(results.limits, selectSubframes(frames, RULE).limits);
});

test("a frame with stars but no PSF fit is dropped, and the others keep PSFSignalWeight in their expressions", () => {
  // (as recorded for a badly trailed 30 s Hα sub: a few stars, none fitted, no PSFSignalWeight)
  const trailed: MeasuredFrame = {
    name: "trailed.fit",
    hash: "hash-trailed",
    scale: null,
    measurement: { FWHM: 13.35, Eccentricity: 0.959, Stars: 3, Noise: 0.000066, PSFSNR: 0 },
  };
  const results = selectSubframes([...frames, trailed], RULE);
  const row = results.frames.at(-1);
  assert.deepEqual([row?.approved, row?.reasons, row?.weight], [false, ["no star could be fitted"], null]);
  assert.deepEqual(approved({}, [...frames, trailed]), approved());
  assert.deepEqual(results.limits, selectSubframes(frames, RULE).limits);
});

test("a frame kept or dropped by hand: by its hash, else by its name when the name is the set's only one", () => {
  const set = [
    { name: "a.fit", hash: "1" },
    { name: "b.fit", hash: "2" },
    { name: "b.fit", hash: "3" },
  ];
  assert.equal(overrideOf([{ name: "x.fit", hash: "1", keep: false }], set[0] ?? set[1]!, set)?.keep, false);
  // the frame calibrated again: another hash, the same name
  assert.equal(overrideOf([{ name: "a.fit", hash: "old", keep: true }], set[0]!, set)?.keep, true);
  // two frames of one name (two nights): never by the name
  assert.equal(overrideOf([{ name: "b.fit", hash: "old", keep: true }], set[1]!, set), undefined);
  // a row whose hash is another frame's is that frame's
  assert.equal(overrideOf([{ name: "a.fit", hash: "2", keep: true }], set[0]!, set), undefined);

  let rows = withOverride([], set[1]!, set, false);
  assert.deepEqual(rows, [{ name: "b.fit", hash: "2", keep: false }]);
  rows = withOverride(rows, set[0]!, set, true);
  assert.deepEqual(rows, [
    { name: "a.fit", hash: "1", keep: true },
    { name: "b.fit", hash: "2", keep: false },
  ]);
  rows = withOverride(rows, set[1]!, set, true);
  assert.deepEqual(rows[1], { name: "b.fit", hash: "2", keep: true });
  assert.deepEqual(withOverride(rows, set[0]!, set, undefined), [{ name: "b.fit", hash: "2", keep: true }]);
  // a row found by name takes the frame's hash when it is set again
  assert.deepEqual(withOverride([{ name: "a.fit", hash: "old", keep: true }], set[0]!, set, false), [
    { name: "a.fit", hash: "1", keep: false },
  ]);

  // and in the decision: kept whatever the rule says, dropped whatever it says
  const kept = selectSubframes(frames, {
    ...RULE,
    overrides: [
      { name: "sub_04.fit", hash: "hash-sub_04.fit", keep: true },
      { name: "sub_01.fit", hash: "elsewhere", keep: false },
    ],
  });
  const row = (name: string) => kept.frames.find((each) => each.name === name);
  assert.deepEqual([row("sub_04.fit")?.approved, row("sub_04.fit")?.kept, row("sub_04.fit")?.reasons.length], [true, true, 2]);
  assert.deepEqual([row("sub_01.fit")?.approved, row("sub_01.fit")?.kept], [false, false]);
  assert.equal(selectionMessage(kept), "7 of 10 frames approved; 3 dropped (by hand 1, eccentricity 1, PSF signal weight 1)");
});

test("the step body decides again from the results alone, as the engine would, where the expressions allow", () => {
  const results = selectSubframes(frames, RULE);
  const again = selectSubframes(framesOf(results), { ...RULE, maxEccentricity: 0.15 });
  const direct = selectSubframes(frames, { ...RULE, maxEccentricity: 0.15 });
  assert.deepEqual(
    again.frames.map((row) => [row.approved, row.reasons]),
    direct.frames.map((row) => [row.approved, row.reasons]),
  );
  assert.equal(expressionsDecidable({ approval: "FWHMSigma < 2 && Stars > 100", weightExpression: "PSFSignalWeight" }), true);
  assert.equal(expressionsDecidable({ approval: "StarResidual < 1", weightExpression: "" }), false);
  assert.equal(expressionsDecidable({ approval: "", weightExpression: "PSFScale" }), false);
});

test("the image scale from the headers, and the table for a spreadsheet", () => {
  assert.ok(Math.abs((scaleFromHeaders({ XPIXSZ: 3.76, FOCALLEN: 400 }) ?? 0) - 1.9388) < 1e-4);
  assert.equal(scaleFromHeaders({ XPIXSZ: 3.76 }), undefined);
  assert.equal(scaleFromHeaders({ XPIXSZ: "n/a", FOCALLEN: 400 }), undefined);
  const csv = subframesCsv(
    selectSubframes(
      frames.slice(0, 2).map((frame) => ({ ...frame, scale: 2 })),
      { ...RULE, overrides: [{ name: "sub_02.fit", hash: "", keep: false }] },
    ),
  );
  const lines = csv.trimEnd().split("\n");
  assert.equal(
    lines[0],
    "frame,hash,FWHM (px),FWHM (arcsec),eccentricity,stars,noise,SNR weight,PSF signal weight,PSF SNR,median,weight,approved,by hand,why dropped",
  );
  assert.equal(lines[1]?.split(",").slice(0, 4).join(","), "sub_01.fit,hash-sub_01.fit,3.628667578394918,7.257335156789836");
  assert.equal(lines[2]?.split(",").slice(-3).join(","), "no,dropped,");
});
