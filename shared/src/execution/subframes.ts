// Subframe selection (the "Select subframes" step, tool/custom.ts SELECT_SUBFRAMES): which of a set of frames
// to keep and how much each weighs, from what the worker measured of each.
//
// The measuring is the worker's (its `measureSubframes` operation, server/worker/ops_subframes.py, measures the
// stars and the background of every frame, in pixels and in values of [0, 1], and reports a table); everything
// after it is here (docs/editor.md, "Subframe selection"). It is pure, so the engine decides with it and the
// step body shows at once what another rule would decide, from the measurements of the last run, before
// anything is generated again.
//
// What decides, in this order:
//   1. a frame that could not be measured, or in which no star was found, is dropped;
//   2. the limits, each relative to the median of the measured frames (a newcomer's rule: "drop frames whose
//      FWHM is more than 30 % above the median"), and an absolute largest eccentricity; a limit of 0 is none;
//   3. the approval expression, if there is one (`FWHMSigma < 2 && Stars > 100`);
//   4. a frame kept or dropped by hand (`overrides`), whatever 1–3 say. Such a frame is named by its content
//      hash and its file name: by the hash if it arrives (the same frame), or else by the name if exactly one
//      frame of that name arrives (the frame, calibrated again after an upstream change); see overrideOf.
// The weight of each frame is the weighting expression (PSFSignalWeight by default), relative to the largest of
// the approved frames.
import { ExpressionError, parseExpression, type Expression } from "./expression.ts";
import {
  isArray,
  isBoolean,
  isEqual,
  isNullable,
  isNumber,
  isObject,
  isRecord,
  isString,
  isUnknown,
  type ValidatedType,
} from "../validator.ts";

/**
 * What is measured of a frame, by the names the expressions use (the table's column names with a capital:
 * `eccentricity` is `Eccentricity`). FWHM and FWHMMeanDev are in pixels here; in an expression they are in
 * arcseconds where the image scale is known.
 */
export const MEASUREMENT_NAMES = [
  "FWHM",
  "Eccentricity",
  "PSFSignalWeight",
  "PSFSNR",
  "PSFFlux",
  "PSFFluxPower",
  "PSFTotalMeanFlux",
  "PSFTotalMeanPowerFlux",
  "PSFCount",
  "MStar",
  "NStar",
  "SNRWeight",
  "Median",
  "MedianMeanDev",
  "Noise",
  "Stars",
  "StarResidual",
  "FWHMMeanDev",
  "EccentricityMeanDev",
  "StarResidualMeanDev",
  "Azimuth",
  "Altitude",
] as const;
export type MeasurementName = (typeof MEASUREMENT_NAMES)[number];

/** The measurements an expression is converted to arcseconds for, where the scale is known. */
const IN_PIXELS: ReadonlySet<string> = new Set(["FWHM", "FWHMMeanDev"]);

/** What each measurement of a frame came to: every one of MEASUREMENT_NAMES that the worker reported. */
export type Measurement = Readonly<Partial<Record<MeasurementName, number>>>;
export const isMeasurement = isRecord(isNumber);

/** Each measurement also has these forms in an expression, over the measured frames of the set: FWHMMin, FWHMSigma, … */
const FORMS = ["Min", "Max", "Median", "Sigma"] as const;

/** Every name an expression may use: the measurements, their forms, and Weight (the weighting expression's value). */
export const EXPRESSION_NAMES: ReadonlySet<string> = new Set([
  ...MEASUREMENT_NAMES,
  ...MEASUREMENT_NAMES.flatMap((name) => FORMS.map((form) => `${name}${form}`)),
  "Weight",
]);

/** The column names of the worker's table that are not measurements. */
const NOT_MEASURED = new Set(["index", "enabled", "locked", "filePath", "weight"]);

/** A measurement's name from a column of the worker's table: `eccentricity` → `Eccentricity`. */
export function measurementName(column: string): MeasurementName | undefined {
  if (NOT_MEASURED.has(column) || /^unused/.test(column)) return undefined;
  const name = column.charAt(0).toUpperCase() + column.slice(1);
  return MEASUREMENT_NAMES.find((known) => known === name);
}

/**
 * What the worker's measureSubframes operation wrote: its table of measurements, with its column names (so
 * that a version that orders them differently is read right). By file path.
 */
export const isWorkerMeasurements = isObject({ columns: isArray(isString), rows: isArray(isArray(isUnknown)) });

export function measurementsOf(table: ValidatedType<typeof isWorkerMeasurements>): Map<string, Measurement> {
  const path = table.columns.indexOf("filePath");
  const result = new Map<string, Measurement>();
  if (path < 0) return result;
  for (const row of table.rows) {
    const file = row[path];
    if (typeof file !== "string") continue;
    const values: Partial<Record<MeasurementName, number>> = {};
    table.columns.forEach((column, index) => {
      const name = measurementName(column);
      const value = row[index];
      if (name !== undefined && typeof value === "number" && Number.isFinite(value)) values[name] = value;
    });
    result.set(file, values);
  }
  return result;
}

/** A frame kept or dropped by hand (a row of the step's `overrides` setting). */
export interface Override {
  readonly name: string;
  readonly hash: string;
  readonly keep: boolean;
}

/** What a frame is known by. */
export interface FrameIdentity {
  readonly name: string;
  readonly hash: string;
}

/**
 * The row of `overrides` that applies to `frame`, if one does: the row of the frame's content hash, or else a
 * row of its name whose hash is no frame of the set, if exactly one frame of the set has that name (so a frame
 * calibrated again keeps what was said of it, and two nights' frames of one name are never confused).
 */
export function overrideOf(overrides: readonly Override[], frame: FrameIdentity, frames: readonly FrameIdentity[]): Override | undefined {
  const byHash = overrides.find((row) => row.hash !== "" && row.hash === frame.hash);
  if (byHash) return byHash;
  if (frames.filter((other) => other.name === frame.name).length !== 1) return undefined;
  const hashes = new Set(frames.map((other) => other.hash));
  return overrides.find((row) => row.name === frame.name && !hashes.has(row.hash));
}

/**
 * `overrides` with `frame` kept (true), dropped (false) or left to the rule (undefined): what a click in the
 * table or the frame viewer does to the setting. Rows that applied to the frame go; the others stay as they
 * were, in name order.
 */
export function withOverride(
  overrides: readonly Override[],
  frame: FrameIdentity,
  frames: readonly FrameIdentity[],
  keep: boolean | undefined,
): Override[] {
  const old = overrideOf(overrides, frame, frames);
  const rest = overrides.filter((row) => row !== old && !(row.hash !== "" && row.hash === frame.hash));
  const next = keep === undefined ? rest : [...rest, { name: frame.name, hash: frame.hash, keep }];
  return next.sort((a, b) => a.name.localeCompare(b.name) || a.hash.localeCompare(b.hash));
}

/** The settings of the step that say what is approved and how it is weighed (the rest say how to measure). */
export interface SelectionRule {
  /** Percent above the median FWHM a frame may be; 0 = no limit. */
  readonly maxFwhm: number;
  /** The largest eccentricity; 0 = no limit. */
  readonly maxEccentricity: number;
  /** Percent fewer stars than the median a frame may have; 0 = no limit. */
  readonly minStars: number;
  /** Percent below the median PSF signal weight a frame may be; 0 = no limit. */
  readonly minPsfSignal: number;
  /** Percent above the median noise a frame may be; 0 = no limit. */
  readonly maxNoise: number;
  /** The approval expression; empty = none. */
  readonly approval: string;
  /** The weighting expression; empty = PSFSignalWeight. */
  readonly weightExpression: string;
  readonly overrides: readonly Override[];
}

/** A frame to decide on: what it is, its image scale (″/px) if known, and what was measured (undefined: it could not be). */
export interface MeasuredFrame extends FrameIdentity {
  readonly scale: number | null;
  readonly measurement: Measurement | undefined;
}

/** The measurements a frame's row shows, and that the step body can decide again with (the others need a run). */
const SHOWN = ["FWHM", "Eccentricity", "Stars", "Noise", "SNRWeight", "PSFSignalWeight", "PSFSNR", "Median"] as const;
export const SHOWN_MEASUREMENTS: ReadonlySet<string> = new Set(SHOWN);

const isShownMeasures = isObject({
  FWHM: isNumber,
  Eccentricity: isNumber,
  Stars: isNumber,
  Noise: isNumber,
  SNRWeight: isNumber,
  PSFSignalWeight: isNumber,
  PSFSNR: isNumber,
  Median: isNumber,
});

/** A limit as it came to be for the set: the value a frame may not pass, in the units of its column (FWHM in pixels). */
const isLimits = isObject({
  fwhm: isNullable(isNumber),
  eccentricity: isNullable(isNumber),
  stars: isNullable(isNumber),
  psfSignal: isNullable(isNumber),
  noise: isNullable(isNumber),
});
export type SubframeLimits = ValidatedType<typeof isLimits>;

/** The "Select subframes" step: what was measured of every frame and what was decided (execution/results.ts). */
export const isSubframeResults = isObject({
  kind: isEqual("subframes"),
  /** The limits of the rule, for the set. */
  limits: isLimits,
  /** Whether the weights were written into the approved frames' headers, and under which keyword. */
  keyword: isNullable(isString),
  /** In the order of their positions in the set (by content hash). */
  frames: isArray(
    isObject({
      name: isString,
      hash: isString,
      /** ″/px; null when neither the step nor the frame's headers say. */
      scale: isNullable(isNumber),
      /** Null for a frame that could not be measured. FWHM in pixels. */
      measures: isNullable(isShownMeasures),
      /** Relative to the largest weight of the approved frames; null where it could not be had. */
      weight: isNullable(isNumber),
      approved: isBoolean,
      /** Kept or dropped by hand, whatever the rule says; null: as the rule says. */
      kept: isNullable(isBoolean),
      /** Why the rule drops it ("FWHM 7.00 px, limit 4.70"); empty: the rule approves it. */
      reasons: isArray(isString),
    }),
  ),
});
export type SubframeResults = ValidatedType<typeof isSubframeResults>;
export type SubframeRow = SubframeResults["frames"][number];

export const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

/** The mean absolute deviation from the median: the unit of the Sigma forms. */
export const meanDeviation = (values: readonly number[], centre: number): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + Math.abs(value - centre), 0) / values.length;

/** The value of a measurement in an expression: FWHM in arcseconds where the scale is known. */
const scaled = (name: string, value: number, scale: number | null): number =>
  IN_PIXELS.has(name) && scale !== null ? value * scale : value;

/** The names an expression is given for one frame: its measurements, and their forms over the measured frames. */
function variablesOf(frames: readonly (MeasuredFrame & { readonly measurement: Measurement })[]): Record<string, number>[] {
  const names = MEASUREMENT_NAMES.filter((name) => frames.every((frame) => frame.measurement[name] !== undefined));
  const stats = names.map((name) => {
    const values = frames.map((frame) => scaled(name, frame.measurement[name] ?? 0, frame.scale));
    const centre = median(values);
    return { name, values, min: Math.min(...values), max: Math.max(...values), centre, deviation: meanDeviation(values, centre) };
  });
  return frames.map((_, index) => {
    const variables: Record<string, number> = {};
    for (const stat of stats) {
      const value = stat.values[index] ?? 0;
      variables[stat.name] = value;
      variables[`${stat.name}Min`] = stat.min;
      variables[`${stat.name}Max`] = stat.max;
      variables[`${stat.name}Median`] = stat.centre;
      variables[`${stat.name}Sigma`] = stat.deviation === 0 ? 0 : (value - stat.centre) / stat.deviation;
    }
    return variables;
  });
}

/** An expression of a setting, parsed, with the setting's name in the error. */
function parsed(text: string, what: string): Expression | undefined {
  if (text.trim() === "") return undefined;
  try {
    return parseExpression(text);
  } catch (err) {
    throw new Error(`${what}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
}

function evaluated<T>(what: string, frame: FrameIdentity, run: () => T): T {
  try {
    return run();
  } catch (err) {
    const message = err instanceof ExpressionError ? err.message : String(err);
    throw new Error(`${what} for ${frame.name}: ${message}`, { cause: err });
  }
}

const formatted = (value: number): string => {
  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude < 0.01 || magnitude >= 100000)) return value.toExponential(2);
  return value.toFixed(magnitude >= 100 ? 0 : 2);
};

/** What is decided for a set, without the frames' weights being written anywhere (the step's results, `keyword` null). */
export function selectSubframes(frames: readonly MeasuredFrame[], rule: SelectionRule): SubframeResults {
  const measured = frames.filter(
    (frame): frame is MeasuredFrame & { readonly measurement: Measurement } =>
      frame.measurement !== undefined &&
      (frame.measurement.Stars ?? 0) > 0 &&
      (frame.measurement.FWHM ?? 0) > 0 &&
      // (a frame whose stars all failed the PSF fit, badly trailed, has no PSFSignalWeight: kept here it would take
      // that name from every frame's expressions, since only names all frames have are offered)
      frame.measurement.PSFSignalWeight !== undefined,
  );
  const approval = parsed(rule.approval, "The approval expression");
  const weighting = parsed(rule.weightExpression, "The weighting expression");
  const variables = variablesOf(measured);
  const of = new Map<MeasuredFrame, Record<string, number>>(measured.map((frame, index) => [frame, variables[index] ?? {}]));

  const centre = (name: MeasurementName): number => median(measured.map((frame) => frame.measurement[name] ?? 0));
  const above = (percent: number, name: MeasurementName): number | null =>
    percent > 0 && measured.length > 0 ? centre(name) * (1 + percent / 100) : null;
  const below = (percent: number, name: MeasurementName): number | null =>
    percent > 0 && measured.length > 0 ? centre(name) * (1 - Math.min(percent, 100) / 100) : null;
  const limits: SubframeLimits = {
    fwhm: above(rule.maxFwhm, "FWHM"),
    // (the only absolute limit, so it never drops more than half the set: where most frames are above it, the stars
    // were long all night (a tilt, the mount), which is the night's and not a bad frame's, and the limit is the set's
    // median. Ten frames that sit at the setting would otherwise keep two or four on how the stars are measured: two
    // measurements of the same frames differ by up to 0.05)
    eccentricity: rule.maxEccentricity > 0 ? Math.max(rule.maxEccentricity, measured.length > 0 ? centre("Eccentricity") : 0) : null,
    stars: below(rule.minStars, "Stars"),
    psfSignal: below(rule.minPsfSignal, "PSFSignalWeight"),
    noise: above(rule.maxNoise, "Noise"),
  };

  // the weights first: the approval expression may use them (Weight)
  const raw = new Map<MeasuredFrame, number>();
  for (const frame of measured) {
    const values = of.get(frame) ?? {};
    const weight = weighting
      ? evaluated("The weighting expression", frame, () => weighting.value(values))
      : (values["PSFSignalWeight"] ?? 0);
    raw.set(frame, Number.isFinite(weight) ? Math.max(0, weight) : 0);
  }

  const decided = frames.map((frame) => {
    const values = of.get(frame);
    const m = frame.measurement;
    const reasons: string[] = [];
    if (m === undefined) reasons.push("it could not be measured");
    else if (values === undefined) reasons.push((m.Stars ?? 0) > 0 ? "no star could be fitted" : "no stars were found");
    else {
      const fwhm = m.FWHM ?? 0;
      const unit = frame.scale === null ? "px" : "″";
      const shown = (px: number): string => `${formatted(frame.scale === null ? px : px * frame.scale)} ${unit}`;
      if (limits.fwhm !== null && fwhm > limits.fwhm) reasons.push(`FWHM ${shown(fwhm)}, limit ${shown(limits.fwhm)}`);
      const eccentricity = m.Eccentricity ?? 0;
      if (limits.eccentricity !== null && eccentricity > limits.eccentricity)
        reasons.push(`eccentricity ${formatted(eccentricity)}, limit ${formatted(limits.eccentricity)}`);
      const stars = m.Stars ?? 0;
      if (limits.stars !== null && stars < limits.stars) reasons.push(`${stars} stars, at least ${Math.ceil(limits.stars)}`);
      const signal = m.PSFSignalWeight ?? 0;
      if (limits.psfSignal !== null && signal < limits.psfSignal)
        reasons.push(`PSF signal weight ${formatted(signal)}, at least ${formatted(limits.psfSignal)}`);
      const noise = m.Noise ?? 0;
      if (limits.noise !== null && noise > limits.noise) reasons.push(`noise ${formatted(noise)}, limit ${formatted(limits.noise)}`);
      if (approval) {
        const withWeight = { ...values, Weight: raw.get(frame) ?? 0 };
        if (!evaluated("The approval expression", frame, () => approval.holds(withWeight))) reasons.push("the approval expression");
      }
    }
    const override = overrideOf(rule.overrides, frame, frames);
    const kept = override ? override.keep : null;
    return { frame, reasons, kept, approved: kept ?? reasons.length === 0 };
  });

  const largest = Math.max(0, ...decided.filter((entry) => entry.approved).map((entry) => raw.get(entry.frame) ?? 0));
  return {
    kind: "subframes",
    limits,
    keyword: null,
    frames: decided.map(({ frame, reasons, kept, approved }) => {
      const m = frame.measurement;
      const weight = raw.get(frame);
      return {
        name: frame.name,
        hash: frame.hash,
        scale: frame.scale,
        measures:
          m === undefined
            ? null
            : { FWHM: 0, Eccentricity: 0, Stars: 0, Noise: 0, SNRWeight: 0, PSFSignalWeight: 0, PSFSNR: 0, Median: 0, ...pick(m) },
        weight: weight === undefined || largest === 0 ? null : weight / largest,
        approved,
        kept,
        reasons,
      };
    }),
  };
}

function pick(measurement: Measurement): Partial<Record<(typeof SHOWN)[number], number>> {
  const result: Partial<Record<(typeof SHOWN)[number], number>> = {};
  for (const name of SHOWN) {
    const value = measurement[name];
    if (value !== undefined) result[name] = value;
  }
  return result;
}

/**
 * The frames of earlier results as frames to decide on again (the step body, after a setting changed): the
 * measurements a row keeps are those the limits use, so an expression that reads any other cannot be decided
 * on here (`expressionsDecidable` says whether one does).
 */
export function framesOf(results: SubframeResults): MeasuredFrame[] {
  return results.frames.map((row) => ({ name: row.name, hash: row.hash, scale: row.scale, measurement: row.measures ?? undefined }));
}

/** Whether the expressions of a rule read only what a row of the results keeps (and so can be decided on without a run). */
export function expressionsDecidable(rule: Pick<SelectionRule, "approval" | "weightExpression">): boolean {
  const decidable = (text: string): boolean => {
    if (text.trim() === "") return true;
    try {
      return parseExpression(text).names.every(
        (name) => name === "Weight" || SHOWN_MEASUREMENTS.has(name.replace(/(Min|Max|Median|Sigma)$/, "")),
      );
    } catch {
      return false;
    }
  };
  return decidable(rule.approval) && decidable(rule.weightExpression);
}

/** The image scale of a frame in ″/px from its headers: XPIXSZ (µm, binning included) and FOCALLEN (mm), or undefined. */
export function scaleFromHeaders(keywords: Readonly<Record<string, string | number | boolean>>): number | undefined {
  const pixel = Number(keywords["XPIXSZ"]);
  const focal = Number(keywords["FOCALLEN"]);
  if (!(pixel > 0) || !(focal > 0)) return undefined;
  return (206.264806 * pixel) / focal;
}

/** A field of CSV: quoted when it has to be. */
const field = (value: string | number | null): string => {
  const text = value === null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** The results as a table to open in a spreadsheet: one row per frame, FWHM in pixels and (where known) arcseconds. */
export function subframesCsv(results: SubframeResults): string {
  const header = [
    "frame",
    "hash",
    "FWHM (px)",
    "FWHM (arcsec)",
    "eccentricity",
    "stars",
    "noise",
    "SNR weight",
    "PSF signal weight",
    "PSF SNR",
    "median",
    "weight",
    "approved",
    "by hand",
    "why dropped",
  ];
  const rows = results.frames.map((row) => {
    const m = row.measures;
    return [
      row.name,
      row.hash,
      m?.FWHM ?? null,
      m && row.scale !== null ? m.FWHM * row.scale : null,
      m?.Eccentricity ?? null,
      m?.Stars ?? null,
      m?.Noise ?? null,
      m?.SNRWeight ?? null,
      m?.PSFSignalWeight ?? null,
      m?.PSFSNR ?? null,
      m?.Median ?? null,
      row.weight,
      row.approved ? "yes" : "no",
      row.kept === null ? "" : row.kept ? "kept" : "dropped",
      row.reasons.join("; "),
    ];
  });
  return [header, ...rows].map((cells) => cells.map(field).join(",")).join("\n") + "\n";
}

/** The order the status line names the reasons in, whatever the order of the frames. */
const REASONS = [
  "by hand",
  "it could not be measured",
  "no stars were found",
  "no star could be fitted",
  "FWHM",
  "eccentricity",
  "stars",
  "PSF signal weight",
  "noise",
  "the approval expression",
];
const rank = (reason: string): number => {
  const at = REASONS.indexOf(reason);
  return at < 0 ? REASONS.length : at;
};

/** The step's status line: "7 of 10 frames approved; 3 dropped (FWHM 2, eccentricity 1)", each frame counted by the first reason the rule gave. */
export function selectionMessage(results: SubframeResults): string {
  const approved = results.frames.filter((row) => row.approved).length;
  const total = results.frames.length;
  const dropped = results.frames.filter((row) => !row.approved);
  const why = new Map<string, number>();
  for (const row of dropped) {
    const reason =
      row.kept === false
        ? "by hand"
        : (row.reasons[0] ?? "").replace(/^(FWHM|eccentricity|PSF signal weight|noise).*$/, "$1").replace(/^\d+ stars.*$/, "stars");
    why.set(reason, (why.get(reason) ?? 0) + 1);
  }
  const reasons = [...why]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([reason, count]) => `${reason} ${count}`)
    .join(", ");
  return `${approved} of ${total} frame${total === 1 ? "" : "s"} approved${dropped.length > 0 ? `; ${dropped.length} dropped (${reasons})` : ""}`;
}

export const isOverrides = isArray(isObject({ name: isString, hash: isString, keep: isBoolean }));
export const isSelectionRule = isObject({
  maxFwhm: isNumber,
  maxEccentricity: isNumber,
  minStars: isNumber,
  minPsfSignal: isNumber,
  maxNoise: isNumber,
  approval: isString,
  weightExpression: isString,
  overrides: isOverrides,
});
