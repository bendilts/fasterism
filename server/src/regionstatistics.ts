// The route that measures a rectangle of an image at the image's own size, for the editor's region picker
// (shared/src/picture/regionstatistics.ts says what is asked and answered, and why).
//
// The pixels of an image are the worker's to read, so it opens the image (its `regionsamples`,
// server/worker/ops_picture.py): it writes the pixels of the rectangle as they are, of a large one every step-th
// each way, in the form the real values of a picture are written in (shared/src/picture/values.ts), and the
// median, the MAD and the mean are worked out here, as the picker works them out of the reduced values
// (statisticsOf), so that the two figures differ only by the reduction. It is a job of the worker the
// generations use, and waits for a place among theirs (engine/worker.ts); the answer for a rectangle of an image
// never changes, so the last ones are remembered.
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import {
  isRegionStatisticsRequest,
  MOST_REGION_SAMPLES,
  REGION_STATISTICS_URL,
  REGION_VALUES_URL,
  regionValuesRequest,
  type RegionStatistics,
  type RegionStatisticsRequest,
} from "@fasterism/shared/picture/regionstatistics";
import { statisticsOf } from "@fasterism/shared/picture/stretch";
import { decodeValues } from "@fasterism/shared/picture/values";
import { fileRoute, HttpError, route } from "./api.ts";
import { cachedFileByHash, ENGINE_DIRECTORY, outputFiles, type Environment } from "./engine/engine.ts";
import type { FileRef } from "./engine/files.ts";
import { toPosix, type ImageWorker } from "./engine/worker.ts";
import { pictureSource, PREVIEWABLE } from "./engine/previews.ts";

/** How many answers are remembered: the rectangles measured last. */
const REMEMBERED = 64;

/** What the worker's `regionsamples` says in its message: the size of the image, the rectangle it took, and the step. */
const MESSAGE = /^(\d+)x(\d+) (\d+),(\d+),(\d+),(\d+) (\d+)$/;

/** The image a request names, if one of the outputs it names gave it (and the cache still has them). */
async function imageOf(root: string, request: RegionStatisticsRequest): Promise<FileRef | undefined> {
  for (const source of request.from) {
    const file = (await outputFiles(root, source.outputs, source.port))?.find((candidate) => candidate.hash === request.hash);
    if (file) return file;
  }
  return undefined;
}

let made = 0;

/** What the worker's `regionsamples` took: the image's size, the rectangle on it, and the step. */
interface Sampled {
  readonly width: number;
  readonly height: number;
  readonly box: RegionStatisticsRequest["box"];
  readonly step: number;
}

/**
 * The pixels of a rectangle of one image, every step-th each way for no more than `most`, written by the
 * worker to `path` in the form of a picture's values. Throws if the worker cannot open the image, or says what
 * is not the pixels asked for.
 */
async function sampleRegion(
  image: { readonly path: string },
  box: RegionStatisticsRequest["box"],
  most: number,
  path: string,
  shared: { readonly root: string; readonly worker: ImageWorker; readonly signal: AbortSignal },
): Promise<Sampled> {
  const directory = join(shared.root, "regions");
  await mkdir(directory, { recursive: true });
  const done = await shared.worker.run(
    {
      op: "regionsamples",
      name: "region",
      params: {},
      inputs: { in_image: [{ path: image.path }] },
      outDir: directory,
      log: join(directory, "console.log"),
      options: { path: toPosix(path), box: { ...box }, most },
    },
    shared.signal,
  );
  const said = MESSAGE.exec(done.message ?? "");
  if (!said) throw new Error(`The worker said nothing of the rectangle it took: ${done.message ?? "no message"}`);
  const [width, height, left, top, right, bottom, step] = said.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return { width, height, box: { left, top, right, bottom }, step };
}

/**
 * The statistics of a rectangle of one image, measured at the image's size from the pixels the worker took of
 * it. Throws if the worker cannot open the image, or says what is not the pixels asked for.
 */
export async function measureRegion(
  image: FileRef,
  box: RegionStatisticsRequest["box"],
  shared: { readonly root: string; readonly worker: ImageWorker; readonly signal: AbortSignal },
): Promise<RegionStatistics> {
  const path = join(shared.root, "regions", `${image.hash}.${process.pid}.${++made}.bin`);
  try {
    const sampled = await sampleRegion(image, box, MOST_REGION_SAMPLES, path, shared);
    const values = decodeValues(new Uint8Array(await readFile(path)).buffer);
    if (values.channels.length !== 1 && values.channels.length !== 3) throw new Error(`an image of ${values.channels.length} channels`);
    return { ...sampled, channels: values.channels.map(statisticsOf) };
  } finally {
    await rm(path, { force: true });
  }
}

/** How many crops of the live pictures are kept on disk: the ones asked for last. */
const KEPT_CROPS = 48;

/** Leaves the KEPT_CROPS newest crops in `directory`. */
async function pruneCrops(directory: string): Promise<void> {
  const names = (await readdir(directory)).filter((name) => name.endsWith(".bin"));
  if (names.length <= KEPT_CROPS) return;
  const dated = await Promise.all(
    names.map(async (name) => ({ name, time: (await stat(join(directory, name)).catch(() => undefined))?.mtimeMs ?? 0 })),
  );
  dated.sort((a, b) => b.time - a.time);
  await Promise.all(dated.slice(KEPT_CROPS).map(({ name }) => rm(join(directory, name), { force: true })));
}

/** Adds the route (REGION_STATISTICS_URL). */
export function registerRegionRoutes(env: Environment): void {
  const remembered = new Map<string, Promise<RegionStatistics>>();

  // (regionValuesUrl) A part of the image a picture is of, at full size, for the live pictures' crops: made once
  // by the worker and kept, the newest KEPT_CROPS of them, under regions/crops/.
  const cropping = new Map<string, Promise<string>>();
  fileRoute(`${REGION_VALUES_URL}/`, async (name) => {
    const request = regionValuesRequest(name);
    if (!request) return undefined;
    const root = join(await env.home(), ENGINE_DIRECTORY);
    const directory = join(root, "regions", "crops");
    const { box } = request;
    const path = join(directory, `${request.id}.${box.left}_${box.top}_${box.right}_${box.bottom}_${request.most}.bin`);
    if (
      await stat(path).then(
        () => true,
        () => false,
      )
    )
      return { path, type: "application/octet-stream" };
    let making = cropping.get(path);
    if (!making) {
      making = (async () => {
        const image = (await pictureSource(root, request.id)) ?? (await cachedFileByHash(root, request.id));
        if (!image || !PREVIEWABLE.has(extname(image.path).toLowerCase())) throw new Error("the image is no longer kept");
        await mkdir(directory, { recursive: true });
        const writing = `${path}.${process.pid}.${++made}.writing`;
        try {
          await sampleRegion(image, box, request.most, writing, { root, worker: env.worker, signal: new AbortController().signal });
          await rename(writing, path);
        } finally {
          await rm(writing, { force: true });
        }
        await pruneCrops(directory);
        return path;
      })();
      cropping.set(path, making);
      void making.finally(() => cropping.delete(path)).catch(() => undefined);
    }
    return { path: await making, type: "application/octet-stream" };
  });

  route("POST", REGION_STATISTICS_URL, async ({ body }): Promise<RegionStatistics> => {
    if (!isRegionStatisticsRequest(body)) throw new HttpError(400, isRegionStatisticsRequest.getErrors(body, "request").join("; "));
    const { box } = body;
    const key = `${body.hash}:${box.left},${box.top},${box.right},${box.bottom}`;
    const known = remembered.get(key);
    if (known) return known;
    const root = join(await env.home(), ENGINE_DIRECTORY);
    const image = await imageOf(root, body);
    if (!image) throw new HttpError(404, "This image is no longer kept: generate the step it comes from again");
    if (!PREVIEWABLE.has(extname(image.path).toLowerCase())) throw new HttpError(400, `${image.name} is not an image that can be measured`);
    const measuring = measureRegion(image, box, { root, worker: env.worker, signal: new AbortController().signal });
    remembered.set(key, measuring);
    for (const old of [...remembered.keys()].slice(0, Math.max(0, remembered.size - REMEMBERED))) remembered.delete(old);
    try {
      return await measuring;
    } catch (err) {
      remembered.delete(key);
      // (not the server's failure: the reason is for the user)
      throw new HttpError(502, err instanceof Error ? err.message : String(err));
    }
  });
}
