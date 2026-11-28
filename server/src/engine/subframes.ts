// The runner of "Select subframes" (shared/src/tool/custom.ts SELECT_SUBFRAMES): every frame measured
// in the worker (server/worker/ops_subframes.py), then decided on here (shared/src/execution/subframes.ts).
//
// Measuring a night of frames takes minutes; deciding takes nothing. So the two are cached apart: the step's
// own cache entry (engine.ts) is keyed by its settings like any step's, and each frame's measurement has an
// entry of its own, cache/<key>/measurement.json, keyed by the frame's content hash and the settings that change
// what is measured (the star detection), nothing else. A change of the approval rule, of the weighting, a frame
// kept or dropped by hand, or a night added to the set therefore measures only what was never measured. Those
// entries are ordinary entries of the cache, kept within its limits as the others (cachegc.ts).
//
// The frames are handed to the worker a few at a time: the status line says how far it is between them, a
// stopped run keeps what was measured, and Cancel kills the worker in the middle of a batch as for any step.
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { FlatStep } from "@fasterism/shared/execution/plan";
import {
  isMeasurement,
  isSelectionRule,
  isWorkerMeasurements,
  measurementsOf,
  median,
  scaleFromHeaders,
  selectionMessage,
  selectSubframes,
  subframesCsv,
  type MeasuredFrame,
  type Measurement,
} from "@fasterism/shared/execution/subframes";
import { SELECT_SUBFRAMES } from "@fasterism/shared/tool/custom";
import { assertValid, isEvery, isNumber, isObject, isString } from "@fasterism/shared/validator";
import { writeFileAtomic } from "../atomicwrite.ts";
import { touchEntry } from "./cachegc.ts";
import { ENGINE_DIRECTORY, type Runner, type RunContext } from "./engine.ts";
import { canonical, mapLimited, sha256, type FileRef } from "./files.ts";
import { toPosix } from "./worker.ts";

/** Part of the key of every measurement: raise it when the worker's measureSubframes would measure otherwise. */
export const SUBFRAME_MEASURE_VERSION = 1;

/** How many frames the worker is given at once: enough to keep every core busy (it measures them side by side), few enough to say how far it is. */
export const MEASURE_BATCH = 24;

/** The file of a measurement in its cache entry. */
export const MEASUREMENT_FILE = "measurement.json";

const isSettings = isEvery(
  isSelectionRule,
  isObject({ weighting: isString, weightKeyword: isString, subframeScale: isNumber, sensitivity: isNumber, structureLayers: isNumber }),
);
const isKept = isObject({ measurement: isMeasurement });

/** The settings that say how a frame is measured: part of the key of each measurement, and what the worker is given. */
export function measureSettings(params: { readonly sensitivity: number; readonly structureLayers: number }): Record<string, number> {
  return { sensitivity: params.sensitivity, structureLayers: params.structureLayers };
}

/** The cache key of the measurement of one frame. */
export function measurementKey(hash: string, settings: Readonly<Record<string, number>>): string {
  return sha256(canonical({ subframes: SUBFRAME_MEASURE_VERSION, frame: hash, settings }));
}

/** The keyword the weights are written under, as FITS has it: upper case, at most 8 letters, digits, - and _. */
export function weightKeyword(text: string): string {
  const keyword = text.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{1,8}$/.test(keyword))
    throw new Error(`“${text}” cannot be a FITS keyword: at most 8 letters, digits, hyphens and underscores`);
  return keyword;
}

async function kept(root: string, key: string): Promise<Measurement | undefined> {
  const directory = join(root, "cache", key);
  try {
    const data: unknown = JSON.parse(await readFile(join(directory, MEASUREMENT_FILE), "utf8"));
    if (!isKept(data)) return undefined;
    await touchEntry(directory);
    return data.measurement;
  } catch {
    return undefined;
  }
}

async function keep(root: string, key: string, measurement: Measurement): Promise<void> {
  const directory = join(root, "cache", key);
  await mkdir(directory, { recursive: true });
  await writeFileAtomic(join(directory, MEASUREMENT_FILE), JSON.stringify({ measurement }), { durable: false });
  await touchEntry(directory);
}

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/** The frames of `batch` measured by the worker, by hash; a frame the process gave no row for is left out. */
async function measureBatch(
  context: RunContext,
  name: string,
  batch: readonly FileRef[],
  number: number,
  settings: Readonly<Record<string, number>>,
): Promise<Map<string, Measurement>> {
  const directory = join(dirname(context.outDir), "measure", String(number));
  await mkdir(directory, { recursive: true });
  const log = join(directory, "console.log");
  const result = await context.worker.run(
    {
      op: "measureSubframes",
      name,
      params: settings,
      inputs: {
        in_frames: batch.map((file) => (file.sidecar === undefined ? { path: file.path } : { path: file.path, sidecar: file.sidecar })),
      },
      outDir: directory,
      log,
    },
    context.signal,
  );
  // (the step's console is every batch's, one after another: engine.ts stepLog)
  await appendFile(join(dirname(context.outDir), "console.log"), await readFile(log, "utf8").catch(() => "")).catch(() => undefined);
  const table = result.outputs["out_measurements"]?.[0]?.path;
  if (table === undefined) throw new Error("The worker gave no measurements of the frames");
  const data: unknown = JSON.parse(await readFile(table, "utf8"));
  assertValid(isWorkerMeasurements, data, "the measurements of the frames");
  const byPath = measurementsOf(data);
  // by the path it was given (as the worker was given it: toPosix), or else by its file name if that is the batch's only one
  const nameOf = (path: string): string => path.replaceAll("\\", "/").split("/").at(-1) ?? path;
  const found = new Map<string, Measurement>();
  for (const file of batch) {
    const named = [...byPath.keys()].filter((path) => nameOf(path) === nameOf(file.path));
    const measurement = byPath.get(toPosix(file.path)) ?? (named.length === 1 && named[0] !== undefined ? byPath.get(named[0]) : undefined);
    if (measurement !== undefined) found.set(file.hash, measurement);
  }
  return found;
}

/** The runner; `name` names a job of the worker after its step (runners.ts jobName). */
export function subframeSelection(name: (step: FlatStep) => string): Runner {
  return {
    async run(context) {
      assertValid(isSettings, context.params, `the settings of ${context.step.label}`);
      const params = context.params;
      const keyword = params.weighting === "keyword" ? weightKeyword(params.weightKeyword) : null;
      const frames = context.inputs[SELECT_SUBFRAMES.inputs[0].id] ?? [];
      const root = join(context.home, ENGINE_DIRECTORY);
      const settings = measureSettings(params);

      // what was measured before, by this step or any other with the same star detection
      const measured = new Map<string, Measurement>();
      for (const file of frames) {
        const found = await kept(root, measurementKey(file.hash, settings));
        if (found !== undefined) measured.set(file.hash, found);
      }
      const missing = frames.filter((file) => !measured.has(file.hash));
      const earlier = frames.length - missing.length;
      for (let start = 0; start < missing.length; start += MEASURE_BATCH) {
        context.signal.throwIfAborted();
        context.progress?.(`Measuring frames: ${start} of ${missing.length}${earlier > 0 ? ` (${earlier} more measured before)` : ""}`);
        const batch = missing.slice(start, start + MEASURE_BATCH);
        const found = await measureBatch(context, name(context.step), batch, start / MEASURE_BATCH + 1, settings);
        for (const file of batch) {
          const measurement = found.get(file.hash);
          if (measurement === undefined) continue; // (not kept: a file that could not be read may be readable next time)
          measured.set(file.hash, measurement);
          await keep(root, measurementKey(file.hash, settings), measurement);
        }
      }

      // the image scale, for FWHM in arcseconds: the step's, or each frame's headers
      const scales = await mapLimited(
        frames,
        8,
        async (file) => (params.subframeScale > 0 ? params.subframeScale : (scaleFromHeaders(await context.index.keywords(file)) ?? null)),
        context.signal,
      );
      const toDecide: MeasuredFrame[] = frames.map((file, index) => ({
        name: file.name,
        hash: file.hash,
        scale: scales[index] ?? null,
        measurement: measured.get(file.hash),
      }));
      const decided = selectSubframes(toDecide, params);
      const results = { ...decided, keyword };

      const approved = frames.filter((_, index) => decided.frames[index]?.approved === true);
      const rejected = frames.filter((_, index) => decided.frames[index]?.approved !== true);
      const asGiven = (file: FileRef) => (file.sidecar === undefined ? file.path : { path: file.path, sidecar: file.sidecar });
      let given: readonly (string | { readonly path: string; readonly sidecar?: string })[] = approved.map(asGiven);
      if (keyword !== null && approved.length > 0) {
        context.progress?.(`Writing the weights into ${plural(approved.length, "frame")}`);
        // (a frame kept by hand that could not be measured has no weight of its own: it weighs as the middle one)
        const known = approved.map((file) => decided.frames.find((row) => row.hash === file.hash)?.weight ?? null);
        const middle = median(known.filter((weight) => weight !== null));
        const weights = known.map((weight) => weight ?? (middle > 0 ? middle : 1));
        const result = await context.worker.run(
          {
            op: "subframeWeights",
            name: name(context.step),
            params: {},
            inputs: {
              in_frames: approved.map((file) =>
                file.sidecar === undefined ? { path: file.path } : { path: file.path, sidecar: file.sidecar },
              ),
            },
            outDir: context.outDir,
            log: join(dirname(context.outDir), "weights.log"),
            options: { weights, keyword },
          },
          context.signal,
        );
        given = result.outputs["out_files"] ?? [];
      }
      const table = join(context.outDir, "subframes.csv");
      await writeFile(table, subframesCsv(results));
      return {
        outputs: { out_files: given, out_rejected: rejected.map(asGiven), out_table: [table] },
        message: selectionMessage(results),
        results,
      };
    },
  };
}
