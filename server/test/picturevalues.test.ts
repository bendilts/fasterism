import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pictureSizeUrl, previewUrl } from "@fasterism/shared/generation";
import { isImageHealth } from "@fasterism/shared/picture/health";
import {
  decodeHistogram,
  decodeValues,
  isPictureStatistics,
  pictureHistogramUrl,
  pictureStatisticsUrl,
  pictureValuesUrl,
} from "@fasterism/shared/picture/values";
import { isObject, isString } from "@fasterism/shared/validator";
import { handleFile } from "../src/api.ts";
import { toPosix, type ImageWorker, type WorkerJob, type WorkerOutputs } from "../src/engine/worker.ts";
import { pictureOfFrame, previewDataFile, previewFile, previewHealthFile } from "../src/engine/previews.ts";
import { pictureDataRequest, pictureDataType } from "../src/engine/values.ts";
import { runnerFor } from "../src/engine/runners.ts";
import { registerGenerationRoutes } from "../src/generationsapi.ts";
import { FAKE_STATISTICS, FAKE_VALUES, fakeHistogram, writeFakePictureData } from "./fake-values.ts";

async function home(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-values-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

const isLarge = isObject({ path: isString });

/** A worker that makes the pictures of whatever it is given, and with them what `data` writes. */
function fakeWorker(data: (job: WorkerJob) => Promise<void> = writeFakePictureData): { worker: ImageWorker; jobs: WorkerJob[] } {
  const jobs: WorkerJob[] = [];
  return {
    jobs,
    worker: {
      async run(job): Promise<WorkerOutputs> {
        jobs.push(job);
        await writeFile(String(job.options?.["path"]), "small");
        const large: unknown = job.options?.["large"];
        if (isLarge(large)) await writeFile(large.path, "large");
        await data(job);
        return { ok: true, outputs: {}, message: "linear 6248x4176" };
      },
      stop: () => Promise.resolve(),
    },
  };
}

const image = (directory: string, letter: string) => ({ path: join(directory, `${letter}.fit`), hash: letter.repeat(64), name: letter });
const buffer = (data: Buffer): ArrayBuffer => new Uint8Array(data).buffer;

test("the rest of a picture's address says which of the real values is asked for", () => {
  const id = "a".repeat(64);
  assert.deepEqual(pictureDataRequest(`${id}/values`), { id, kind: "values" });
  assert.deepEqual(pictureDataRequest(`${id}/histogram`), { id, kind: "histogram" });
  assert.deepEqual(pictureDataRequest(`${id}/statistics`), { id, kind: "statistics" });
  // the picture itself and what else is next to it are not these
  for (const other of [id, `${id}/large`, `${id}/size`, "values", `${id}/values/more`, ""])
    assert.equal(pictureDataRequest(other), undefined);
  assert.equal(pictureDataType("values"), "application/octet-stream");
  assert.equal(pictureDataType("histogram"), "application/octet-stream");
  assert.equal(pictureDataType("statistics"), "application/json");
});

test("the real values, the histogram and the statistics are made with the picture and kept beside it", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  const { worker, jobs } = fakeWorker();
  const shared = { root, worker, signal: new AbortController().signal };
  const frame = image(directory, "a");

  assert.equal(await previewDataFile(root, frame.hash, "values"), undefined);
  assert.notEqual(await pictureOfFrame(frame, false, shared), undefined);
  // the worker was told where to write them: beside the picture, under names of their own until they are whole
  assert.equal(jobs.length, 1);
  const previews = join(root, "previews");
  // (as the worker takes a path: with "/" on every system)
  assert.deepEqual(jobs[0]?.options?.["data"], {
    values: toPosix(join(previews, `${frame.hash}.writing.values.bin`)),
    histogram: toPosix(join(previews, `${frame.hash}.writing.histogram.bin`)),
    statistics: toPosix(join(previews, `${frame.hash}.writing.statistics.json`)),
  });
  assert.deepEqual(
    (await readdir(previews)).filter((name) => name.includes("writing")),
    [],
  );

  const values = decodeValues(buffer(await readFile((await previewDataFile(root, frame.hash, "values")) ?? "")));
  assert.deepEqual(values, FAKE_VALUES);
  const histogram = decodeHistogram(buffer(await readFile((await previewDataFile(root, frame.hash, "histogram")) ?? "")));
  assert.deepEqual(histogram, fakeHistogram());
  const statistics: unknown = JSON.parse(await readFile((await previewDataFile(root, frame.hash, "statistics")) ?? "", "utf8"));
  assert.ok(isPictureStatistics(statistics));
  assert.deepEqual(statistics, FAKE_STATISTICS);

  // only a picture's id names a file, and only one that has a picture
  assert.equal(await previewDataFile(root, "../previews/" + frame.hash, "values"), undefined);
  assert.equal(await previewDataFile(root, "b".repeat(64), "statistics"), undefined);

  // there already: nothing is made again
  await pictureOfFrame(frame, false, shared);
  assert.equal(jobs.length, 1);
});

test("the health of an image is worked out from what is kept beside its picture, once, and kept with it", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  const { worker } = fakeWorker();
  const frame = image(directory, "a");

  // no picture, no health
  assert.equal(await previewHealthFile(root, frame.hash), undefined);
  await pictureOfFrame(frame, false, { root, worker, signal: new AbortController().signal });
  const path = await previewHealthFile(root, frame.hash);
  assert.equal(path, join(root, "previews", `${frame.hash}.health.json`));
  const health: unknown = JSON.parse(await readFile(path ?? "", "utf8"));
  assert.ok(isImageHealth(health));
  // (the stand-in's image is linear, two pixels of grey: nothing at 0, nothing blown, and no sky to speak of)
  assert.deepEqual(health, { atZero: [0], blown: [0], sky: null, subject: null });
  assert.deepEqual(
    (await readdir(join(root, "previews"))).filter((name) => name.includes("writing")),
    [],
  );
  // kept: the same file again, and only a picture's id names one
  assert.equal(await previewHealthFile(root, frame.hash), path);
  assert.equal(await previewHealthFile(root, "../previews/" + frame.hash), undefined);
});

test("a picture from before the real values were kept has none, and gets them the next time it is wanted", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  const { worker, jobs } = fakeWorker();
  const shared = { root, worker, signal: new AbortController().signal };
  const frame = image(directory, "a");
  await pictureOfFrame(frame, false, shared);

  for (const kind of ["values", "histogram", "statistics"] as const) {
    await rm((await previewDataFile(root, frame.hash, kind)) ?? "");
    // the picture is still one, but that of it is not there
    assert.notEqual(await previewFile(root, frame.hash), undefined);
    assert.equal(await previewDataFile(root, frame.hash, kind), undefined);
    await pictureOfFrame(frame, false, shared);
    assert.notEqual(await previewDataFile(root, frame.hash, kind), undefined);
  }
  assert.equal(jobs.length, 4);
});

test("a worker that gives no values, or statistics that are none, has made no picture", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  const signal = new AbortController().signal;

  const none = fakeWorker(() => Promise.resolve());
  await assert.rejects(pictureOfFrame(image(directory, "a"), false, { root, worker: none.worker, signal }));
  assert.equal(await previewFile(root, "a".repeat(64)), undefined);

  // (an image of no numbers: JSON has no NaN)
  const broken = fakeWorker((job) =>
    writeFakePictureData(job, { channels: [{ median: null, mad: 0, minimum: 0, maximum: 0, mean: 0 }], stretch: null }),
  );
  await assert.rejects(
    pictureOfFrame(image(directory, "b"), false, { root, worker: broken.worker, signal }),
    /statistics that cannot be used/,
  );
  assert.equal(await previewFile(root, "b".repeat(64)), undefined);
  assert.equal(await previewDataFile(root, "b".repeat(64), "values"), undefined);

  // and the next time, with a worker that does, it is made
  const good = fakeWorker();
  assert.notEqual(await pictureOfFrame(image(directory, "b"), false, { root, worker: good.worker, signal }), undefined);
  assert.notEqual(await previewDataFile(root, "b".repeat(64), "values"), undefined);
});

test("the real values are served next to the picture, and are not there for a picture without them", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  const { worker } = fakeWorker();
  registerGenerationRoutes(join(directory, "settings.json"), {
    env: { home: () => Promise.resolve(directory), runner: runnerFor, worker },
    opener: { open: () => Promise.resolve() },
  });
  const server = createServer((req, res) => {
    void handleFile(req, res, new URL(req.url ?? "/", "http://localhost")).then((found) => {
      if (!found) res.writeHead(500).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const get = (path: string): Promise<Response> => fetch(`http://127.0.0.1:${port}${path}`);

  const frame = image(directory, "a");
  await pictureOfFrame(frame, false, { root, worker, signal: new AbortController().signal });
  const picture = previewUrl(frame.hash);

  const values = await get(pictureValuesUrl(picture));
  assert.equal(values.status, 200);
  assert.equal(values.headers.get("content-type"), "application/octet-stream");
  // (named by the hash of the image: it never changes)
  assert.match(values.headers.get("cache-control") ?? "", /immutable/);
  assert.deepEqual(decodeValues(await values.arrayBuffer()), FAKE_VALUES);

  const histogram = await get(pictureHistogramUrl(picture));
  assert.equal(histogram.status, 200);
  assert.equal(histogram.headers.get("content-type"), "application/octet-stream");
  assert.deepEqual(decodeHistogram(await histogram.arrayBuffer()), fakeHistogram());

  const statistics = await get(pictureStatisticsUrl(picture));
  assert.equal(statistics.status, 200);
  assert.equal(statistics.headers.get("content-type"), "application/json");
  assert.deepEqual(await statistics.json(), FAKE_STATISTICS);

  // the picture and what else is next to it are served as before
  assert.equal(await (await get(picture)).text(), "small");
  assert.equal(await (await get(previewUrl(frame.hash, true))).text(), "large");
  assert.deepEqual(await (await get(pictureSizeUrl(picture))).json(), { width: 6248, height: 4176 });

  // no such picture, and nothing but a picture's id is looked for
  assert.equal((await get(pictureValuesUrl(previewUrl("b".repeat(64))))).status, 404);
  assert.equal((await get("/api/pictures/..%2Fpreviews%2F" + frame.hash + "/values")).status, 404);

  // a picture from before these were kept: 404 until its step is generated again
  await rm((await previewDataFile(root, frame.hash, "histogram")) ?? "");
  const missing = await get(pictureHistogramUrl(picture));
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  assert.equal((await get(pictureValuesUrl(picture))).status, 200);
});
