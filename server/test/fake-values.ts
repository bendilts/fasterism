// What a stand-in for the worker's `preview` operation writes beside the pictures (engine/values.ts): the real
// values, the histogram and the statistics of an image that is two pixels of grey.
import { writeFile } from "node:fs/promises";
import { encodeHistogram, encodeValues, HISTOGRAM_BINS, type PictureStatistics } from "@fasterism/shared/picture/values";
import { isObject, isString } from "@fasterism/shared/validator";
import type { WorkerJob } from "../src/engine/worker.ts";

const isData = isObject({ values: isString, histogram: isString, statistics: isString });

export const FAKE_VALUES = { width: 2, height: 1, channels: [Float32Array.from([0.001, 0.003])] };

export const FAKE_STATISTICS: PictureStatistics = {
  channels: [{ median: 0.002, mad: 0.001, minimum: 0.001, maximum: 0.003, mean: 0.002 }],
  stretch: { c0: 0, m: 0.006, c1: 1 },
};

export function fakeHistogram(): { bins: number; channels: Uint32Array[] } {
  const counts = new Uint32Array(HISTOGRAM_BINS);
  counts[66] = 1; // round(0.001 × 65535)
  counts[197] = 1;
  return { bins: HISTOGRAM_BINS, channels: [counts] };
}

/** Writes what a `preview` job asks for in its `options.data`, if it asks. `statistics` is what to say of the image. */
export async function writeFakePictureData(job: WorkerJob, statistics: unknown = FAKE_STATISTICS): Promise<void> {
  const data: unknown = job.options?.["data"];
  if (!isData(data)) return;
  await writeFile(data.values, new Uint8Array(encodeValues(FAKE_VALUES)));
  await writeFile(data.histogram, new Uint8Array(encodeHistogram(fakeHistogram())));
  await writeFile(data.statistics, JSON.stringify(statistics));
}
