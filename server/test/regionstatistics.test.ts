import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  isRegionStatistics,
  MOST_REGION_SAMPLES,
  REGION_STATISTICS_URL,
  REGION_VALUES_URL,
  regionValuesUrl,
  type RegionStatisticsRequest,
} from "@fasterism/shared/picture/regionstatistics";
import { decodeValues, encodeValues } from "@fasterism/shared/picture/values";
import { isNumber, isObject, isString } from "@fasterism/shared/validator";
import { handleApi, handleFile } from "../src/api.ts";
import { ENGINE_DIRECTORY } from "../src/engine/engine.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";
import { runnerFor } from "../src/engine/runners.ts";
import { registerRegionRoutes } from "../src/regionstatistics.ts";

/** A small synthetic image: 8 × 6 pixels of one channel, the value of a pixel 0.01 × (its column + 10 × its row), and a hot pixel. */
const WIDTH = 8;
const HEIGHT = 6;
function pixel(x: number, y: number, channel = 0): number {
  if (x === 5 && y === 4) return 0.9; // (a star, or a hot pixel: the median and the MAD do not notice it, the mean does)
  return 0.01 * (x + 10 * y) + channel * 0.1;
}

const isBox = isObject({ left: isNumber, top: isNumber, right: isNumber, bottom: isNumber });
const isOptions = isObject({ path: isString, box: isBox, most: isNumber });

/**
 * A stand-in that does what the worker's `regionsamples` does with the synthetic image (of `channels`
 * channels): the samples of the rectangle, every step-th pixel each way, written as the values of a picture.
 */
function fakeWorker(channels = 1): { worker: ImageWorker; jobs: WorkerJob[] } {
  const jobs: WorkerJob[] = [];
  return {
    jobs,
    worker: {
      async run(job): Promise<WorkerOutputs> {
        jobs.push(job);
        if (job.op !== "regionsamples" || !isOptions(job.options)) throw new Error(`not a job for this: ${job.op}`);
        const { box, path, most } = job.options;
        const clamp = (value: number, high: number) => Math.max(0, Math.min(high, Math.round(value)));
        const [left, top, right, bottom] = [
          clamp(box.left, WIDTH),
          clamp(box.top, HEIGHT),
          clamp(box.right, WIDTH),
          clamp(box.bottom, HEIGHT),
        ];
        const step = Math.max(1, Math.ceil(Math.sqrt(((right - left) * (bottom - top)) / most)));
        const columns = Math.ceil((right - left) / step);
        const rows = Math.ceil((bottom - top) / step);
        const samples = Array.from({ length: channels }, (_, channel) => {
          const out = new Float32Array(columns * rows);
          let next = 0;
          for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) out[next++] = pixel(x, y, channel);
          return out;
        });
        await writeFile(path, new Uint8Array(encodeValues({ width: columns, height: rows, channels: samples })));
        return { ok: true, outputs: {}, message: `${WIDTH}x${HEIGHT} ${left},${top},${right},${bottom} ${step}` };
      },
      stop: () => Promise.resolve(),
    },
  };
}

const HASH = "a".repeat(64);
const KEY = "b".repeat(64);

/** A home directory whose cache has one step that gave the synthetic image on `out_image`. */
async function home(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-regions-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = join(directory, ENGINE_DIRECTORY, "cache", KEY);
  await mkdir(entry, { recursive: true });
  const image = join(entry, "image.fit");
  await writeFile(image, "the pixels are the fake worker's");
  await writeFile(
    join(entry, "record.json"),
    JSON.stringify({
      key: KEY,
      tool: "tool_siril_crop",
      outputs: { out_image: [{ path: image, hash: HASH, name: "image.fit" }] },
      message: null,
      durationMs: 1,
      finishedAt: 1,
    }),
  );
  return directory;
}

async function post(body: unknown): Promise<{ status: number; payload: unknown }> {
  const text = Buffer.from(JSON.stringify(body));
  const request = {
    method: "POST",
    async *[Symbol.asyncIterator]() {
      yield text;
    },
  };
  return handleApi(request, new URL(`http://localhost${REGION_STATISTICS_URL}`));
}

const asked = (box: RegionStatisticsRequest["box"], hash = HASH): RegionStatisticsRequest => ({
  from: [{ outputs: KEY, port: "out_image" }],
  hash,
  box,
});

/** The median, MAD and mean of these numbers, as the server works them out (to the precision of 32-bit floats). */
function expected(values: readonly number[]): { median: number; mad: number; mean: number } {
  const middle = (sorted: readonly number[]) => {
    const half = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? (sorted[half] ?? 0) : ((sorted[half - 1] ?? 0) + (sorted[half] ?? 0)) / 2;
  };
  const rounded = values.map((value) => Math.fround(value));
  const median = middle([...rounded].sort((a, b) => a - b));
  const mad = middle(rounded.map((value) => Math.abs(value - median)).sort((a, b) => a - b));
  return { median, mad, mean: rounded.reduce((sum, value) => sum + value, 0) / rounded.length };
}

const close = (actual: number, wanted: number): void => assert.ok(Math.abs(actual - wanted) < 1e-6, `${actual} is not ${wanted}`);

test("a rectangle of an image is measured at the image's own size, pixel by pixel", async (t) => {
  const directory = await home(t);
  const { worker, jobs } = fakeWorker();
  registerRegionRoutes({ home: () => Promise.resolve(directory), runner: runnerFor, worker });

  const answer = await post(asked({ left: 2, top: 1, right: 7, bottom: 6 }));
  assert.equal(answer.status, 200);
  assert.ok(isRegionStatistics(answer.payload), JSON.stringify(answer.payload));
  const measured = answer.payload;
  assert.equal(measured.width, WIDTH);
  assert.equal(measured.height, HEIGHT);
  assert.deepEqual(measured.box, { left: 2, top: 1, right: 7, bottom: 6 });
  assert.equal(measured.step, 1);
  const inside: number[] = [];
  for (let y = 1; y < 6; y++) for (let x = 2; x < 7; x++) inside.push(pixel(x, y));
  const wanted = expected(inside);
  assert.equal(measured.channels.length, 1);
  const [grey] = measured.channels;
  close(grey?.median ?? NaN, wanted.median);
  close(grey?.mad ?? NaN, wanted.mad);
  close(grey?.mean ?? NaN, wanted.mean);
  // (the hot pixel is inside: it lifts the mean, not the median)
  assert.ok((grey?.mean ?? 0) > (grey?.median ?? 0));
  close(grey?.maximum ?? NaN, 0.9);

  // the worker was asked for the image the step gave, with the rectangle, and nothing of it is left behind
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0]?.inputs, { in_image: [{ path: join(directory, ENGINE_DIRECTORY, "cache", KEY, "image.fit") }] });
  assert.deepEqual(jobs[0]?.options?.["box"], { left: 2, top: 1, right: 7, bottom: 6 });
  assert.equal(jobs[0]?.options?.["most"], MOST_REGION_SAMPLES);
  assert.deepEqual(
    (await readdir(join(directory, ENGINE_DIRECTORY, "regions"))).filter((name) => name.endsWith(".bin")),
    [],
  );

  // the same rectangle again is not measured again
  assert.deepEqual((await post(asked({ left: 2, top: 1, right: 7, bottom: 6 }))).payload, measured);
  assert.equal(jobs.length, 1);
});

test("what of a rectangle is beside the image is left out, and every channel of a colour image is measured", async (t) => {
  const directory = await home(t);
  const { worker } = fakeWorker(3);
  registerRegionRoutes({ home: () => Promise.resolve(directory), runner: runnerFor, worker });

  const answer = await post(asked({ left: 4, top: 3, right: 40, bottom: 30 }));
  assert.ok(isRegionStatistics(answer.payload), JSON.stringify(answer.payload));
  assert.deepEqual(answer.payload.box, { left: 4, top: 3, right: WIDTH, bottom: HEIGHT });
  assert.equal(answer.payload.channels.length, 3);
  answer.payload.channels.forEach((channel, index) => {
    const inside: number[] = [];
    for (let y = 3; y < HEIGHT; y++) for (let x = 4; x < WIDTH; x++) inside.push(pixel(x, y, index));
    close(channel.median, expected(inside).median);
    close(channel.mad, expected(inside).mad);
  });
});

test("a request that is not one, for an image that is not kept, or that the worker cannot answer, is refused", async (t) => {
  const directory = await home(t);
  const { worker, jobs } = fakeWorker();
  registerRegionRoutes({ home: () => Promise.resolve(directory), runner: runnerFor, worker });

  // (checked with the shared validator: a rectangle of no pixels is none)
  assert.equal((await post({ hash: HASH })).status, 400);
  assert.equal((await post(asked({ left: 3, top: 3, right: 3, bottom: 5 }))).status, 400);
  assert.equal((await post({ ...asked({ left: 0, top: 0, right: 2, bottom: 2 }), from: [] })).status, 400);
  // an image that none of the outputs named gave
  const missing = await post(asked({ left: 0, top: 0, right: 2, bottom: 2 }, "c".repeat(64)));
  assert.equal(missing.status, 404);
  assert.equal(jobs.length, 0);

  const failing: ImageWorker = {
    run: () => Promise.reject(new Error("cannot open image")),
    stop: () => Promise.resolve(),
  };
  registerRegionRoutes({ home: () => Promise.resolve(directory), runner: runnerFor, worker: failing });
  const failed = await post(asked({ left: 0, top: 0, right: 2, bottom: 2 }));
  assert.equal(failed.status, 502);
  assert.deepEqual(failed.payload, { error: "cannot open image" });
});

/** Asks for a file route as a browser would (HEAD: the status, not the bytes), and says the status. */
async function head(path: string): Promise<number> {
  let status = 0;
  const res = {
    writeHead(code: number) {
      status = code;
      return res;
    },
    end() {
      return res;
    },
  };
  const served = await handleFile(
    { method: "HEAD" } as unknown as IncomingMessage,
    res as unknown as ServerResponse,
    new URL(`http://localhost${path}`),
  );
  assert.ok(served, `${path} is not a file route`);
  return status;
}

test("a part of an image is given at full size by its picture's id, made once and kept", async (t) => {
  const directory = await home(t);
  const { worker, jobs } = fakeWorker(3);
  registerRegionRoutes({ home: () => Promise.resolve(directory), runner: runnerFor, worker });
  const box = { left: 1, top: 2, right: 6, bottom: 5 };

  // no picture of it has noted its source: the cache is searched for the hash
  assert.equal(await head(regionValuesUrl(HASH, box)), 200);
  assert.equal(jobs.length, 1);
  const crops = join(directory, ENGINE_DIRECTORY, "regions", "crops");
  const [file, ...more] = await readdir(crops);
  assert.equal(more.length, 0);
  const values = decodeValues(new Uint8Array(await readFile(join(crops, file ?? ""))).buffer);
  assert.deepEqual([values.width, values.height, values.channels.length], [5, 3, 3]);
  assert.ok(Math.abs((values.channels[2]?.[0] ?? 0) - pixel(1, 2, 2)) < 1e-6);

  // asked again: kept, not made again
  assert.equal(await head(regionValuesUrl(HASH, box)), 200);
  assert.equal(jobs.length, 1);

  // a picture that noted its source is found by it
  const image = join(directory, "elsewhere.fit");
  await writeFile(image, "pixels");
  const other = "c".repeat(64);
  await mkdir(join(directory, ENGINE_DIRECTORY, "previews"), { recursive: true });
  await writeFile(
    join(directory, ENGINE_DIRECTORY, "previews", `${other}.source.json`),
    JSON.stringify({ path: image, name: "elsewhere.fit" }),
  );
  assert.equal(await head(regionValuesUrl(other, box)), 200);
  assert.equal(jobs.at(-1)?.inputs["in_image"]?.[0]?.path, image);

  // of an image nobody has: not there
  assert.equal(await head(regionValuesUrl("d".repeat(64), box)), 404);
  assert.equal(await head(`${REGION_VALUES_URL}/not-a-request`), 404);
});
