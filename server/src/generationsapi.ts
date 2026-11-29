// The generation routes: asking for steps to be generated, and following what becomes of that. The queue
// (engine/queue.ts) holds all of it; these routes only let the editor at it. And the route that says how the
// last attempt at a step ended (engine/statuses.ts), which is remembered for longer than the generations are,
// and the one that hands out the pictures of what the steps gave (engine/previews.ts).
import {
  isCancelRequest,
  isEditRequest,
  isGenerateRequest,
  isStepStatusRequest,
  framePictureUrl,
  type EditOpened,
  type FrameList,
  type FrameSource,
  type GenerationList,
  type StepLog,
  type StepStatusList,
} from "@fasterism/shared/generation";
import { flatten, PlanError } from "@fasterism/shared/execution/plan";
import { isMaskOrMap } from "@fasterism/shared/tool/outputs";
import { findTool } from "@fasterism/shared/tool/registry";
import type { LibraryPictures } from "@fasterism/shared/workflow/library";
import { extname, join } from "node:path";
import { fileRoute, HttpError, route, streamRoute } from "./api.ts";
import { workerEnvironment } from "./engine/environment.ts";
import { isImagePath, SirilOpener, type Opener } from "./engine/open.ts";
import { registerCacheRoutes } from "./cacheapi.ts";
import { CacheJanitor, CacheLock, cacheLimits } from "./engine/cachegc.ts";
import { CacheCompactor } from "./engine/compactor.ts";
import {
  arrivingOn,
  cachedFileByHash,
  ENGINE_DIRECTORY,
  outputFile,
  outputFiles,
  outputsTool,
  stepLog,
  type Environment,
} from "./engine/engine.ts";
import { uniqueByHash, type FileRef } from "./engine/files.ts";
import { StepLimiter } from "./engine/limiter.ts";
import { WorkerPool, LocalWorker, type ImageWorker } from "./engine/worker.ts";
import {
  fullPictureFile,
  pictureOfFrame,
  pictureSource,
  PREVIEWABLE,
  previewDataFile,
  previewHealthFile,
  previewFile,
  previewSizeFile,
  stretchedPictures,
} from "./engine/previews.ts";
import { pictureDataRequest, pictureDataType } from "./engine/values.ts";
import { GenerationQueue } from "./engine/queue.ts";
import { runnerFor } from "./engine/runners.ts";
import { StepStatuses } from "./engine/statuses.ts";
import { libraryOutputs, libraryPictures } from "./librarypictures.ts";
import { registerPreviewRoutes } from "./previewsapi.ts";
import { registerRegionRoutes } from "./regionstatistics.ts";
import { sirilExecutable } from "./sirilpath.ts";
import { loadSettings } from "./settingsfile.ts";

/** How often a quiet event stream says that it is still there, so that nothing between the two ends closes it. */
const HEARTBEAT_MS = 20_000;

/** How the address of the bigger picture ends (previewUrl). */
const LARGE_PREVIEW = "/large";

/** How the address of the picture at the image's own size ends (fullPictureUrl). */
const FULL_PICTURE = "/full";

/** How the address of the size of a picture's image ends (pictureSizeUrl). */
const PREVIEW_SIZE = "/size";

/** How the address of the health of a picture's image ends (pictureHealthUrl in shared/src/picture/health.ts). */
const PICTURE_HEALTH = "/health";

/** What a browser is told the files of the steps are, by extension. */
const OUTPUT_TYPES: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".tif": "image/tiff",
  ".json": "application/json",
};

/** What the engine runs in when it is the real thing: the home directory of the settings, and the worker. */
export function realEnvironment(
  settingsPath: string,
  worker: ImageWorker = new LocalWorker({ environment: workerEnvironment(settingsPath) }),
): Environment {
  const parallel = async (): Promise<number> => (await loadSettings(settingsPath)).siril.parallel;
  return {
    async home() {
      const { homeDirectory } = await loadSettings(settingsPath);
      if (homeDirectory === null) throw new Error("No home directory is set: choose one on the Settings page, then generate again");
      return homeDirectory;
    },
    async writeupDefaults() {
      return (await loadSettings(settingsPath)).writeup;
    },
    runner: runnerFor,
    worker,
    // (the setting as it is each time a slot is wanted or a generation could start)
    limiter: new StepLimiter(parallel),
    parallel,
  };
}

interface Engine {
  readonly env: Environment;
  readonly opener: Opener;
  /** Whether the cache is kept within the limits of the settings (cachegc.ts): only by the real thing. */
  readonly cleanup?: boolean;
  /**
   * What keeps the images of the cache compact while there is nothing else to do (compactor.ts): a worker of its
   * own, and whether the worker of the steps is idle. Only the real thing has it.
   */
  readonly compaction?: { readonly worker: ImageWorker; idle(): boolean };
}

/** The engine and the way into the user's Siril, as they are when they are the real thing. */
function real(settingsPath: string): Engine {
  // (as many jobs side by side as steps may run at once: the setting, as it is when a job wants a place)
  const pool = new WorkerPool(
    new LocalWorker({ environment: workerEnvironment(settingsPath) }),
    async () => (await loadSettings(settingsPath)).siril.parallel,
  );
  return {
    cleanup: true,
    compaction: { worker: new LocalWorker({ environment: workerEnvironment(settingsPath) }), idle: () => pool.idle },
    env: realEnvironment(settingsPath, pool),
    opener: new SirilOpener(() => sirilExecutable(settingsPath)),
  };
}

/** Adds the generation routes. Returns the way to shut the engine down. */
export function registerGenerationRoutes(
  settingsPath: string,
  { env, opener, cleanup = false, compaction }: Engine = real(settingsPath),
): { stop(): Promise<void> } {
  const statuses = new StepStatuses(() => env.home());
  const queue = new GenerationQueue(env, Date.now, statuses);
  // (the cleanup and the compactor take turns on the cache)
  const lock = new CacheLock();
  const root = async (): Promise<string> => join(await env.home(), ENGINE_DIRECTORY);
  // (what the JPEG, TIFF and Write-up steps of the library give is left alone by the cleanup: docs/engine.md, "The cache")
  const keep = async (): Promise<ReadonlySet<string>> => libraryOutputs(await env.home(), statuses);
  const janitor = cleanup
    ? new CacheJanitor({
        root,
        limits: async () => cacheLimits(await loadSettings(settingsPath)),
        busy: () => queue.busy,
        keep,
        lock,
      })
    : undefined;
  if (janitor) {
    queue.onIdle(() => void janitor.request());
    janitor.start();
  }
  // compressing the images of the cache while nothing is generated, queued or previewed (docs/engine.md, "Compact image files")
  const compactor = compaction
    ? new CacheCompactor({
        root,
        enabled: async () => (await loadSettings(settingsPath)).cache.imageFiles === "compact",
        busy: () => !queue.idle || !compaction.idle(),
        worker: compaction.worker,
        lock,
      })
    : undefined;
  if (compactor) {
    queue.onIdle(() => void compactor.request());
    compactor.start();
  }
  registerCacheRoutes(settingsPath, () => queue.busy, lock, keep);
  // the real previews are jobs of the same worker, and read what the generations gave
  registerPreviewRoutes(env, statuses);
  // (and so does the measuring of a region picked on a picture, at the image's size)
  registerRegionRoutes(env);
  const all = (): GenerationList => ({ now: Date.now(), generations: queue.list() });

  route("GET", "/api/generations", all);

  route("POST", "/api/generations", ({ body }): GenerationList => {
    const errors = isGenerateRequest.getErrors(body, "request");
    if (!isGenerateRequest(body)) throw new HttpError(400, errors.join("; "));
    try {
      return { now: Date.now(), generations: queue.enqueue(body.workflow, body.targets, body.rerun ?? [], body.file) };
    } catch (err) {
      if (err instanceof PlanError) throw new HttpError(400, err.message);
      throw err;
    }
  });

  route("POST", "/api/generations/cancel", ({ body }): GenerationList => {
    if (!isCancelRequest(body)) throw new HttpError(400, isCancelRequest.getErrors(body, "request").join("; "));
    queue.cancel(body.id);
    return all();
  });

  route("DELETE", "/api/generations", (): GenerationList => {
    queue.clear();
    return all();
  });

  // "Open in Siril": what is before the step is generated, and the image arriving at it is shown in Siril
  route("POST", "/api/steps/edit", async ({ body }): Promise<EditOpened> => {
    if (!isEditRequest(body)) throw new HttpError(400, isEditRequest.getErrors(body, "request").join("; "));
    const opened: EditOpened = { process: "", images: [] };
    try {
      if (flatten(body.workflow).get(body.target.join("/")) === undefined) throw new PlanError("There is no such step");
      await queue.inputsOf(
        body.workflow,
        body.target,
        async (step, results) => {
          const { tool } = step;
          opened.process = tool.name;
          // one image on an input for one file is something to look at; of the set a step is run over, the first
          for (const port of tool.inputs) {
            const arriving = arrivingOn(step, port.id, results);
            const file = port.kind === "file" && (arriving.length === 1 || port.id === step.mapped) ? arriving[0] : undefined;
            if (!file || !isImagePath(file.path)) continue;
            await opener.open(file.path);
            opened.images.push(port.label);
            break; // (Siril has one image open at a time)
          }
          if (opened.images.length === 0) throw new PlanError("No single image arrives at this step to open in Siril");
        },
        body.file,
      );
    } catch (err) {
      if (err instanceof PlanError) throw new HttpError(400, err.message);
      // (not the server's failure: the reason is for the user)
      throw new HttpError(502, err instanceof Error ? err.message : String(err));
    }
    return opened;
  });

  route("POST", "/api/steps/statuses", async ({ body }): Promise<StepStatusList> => {
    if (!isStepStatusRequest(body)) throw new HttpError(400, isStepStatusRequest.getErrors(body, "request").join("; "));
    const found = await statuses.lookup(body.fingerprints);
    // (an attempt remembered from before it was kept which pictures were stretched: looked up now, as the pictures say)
    let root: string | undefined;
    for (const [fingerprint, record] of Object.entries(found)) {
      if (!record.images || record.stretched) continue;
      root ??= join(await env.home(), ENGINE_DIRECTORY);
      found[fingerprint] = { ...record, stretched: await stretchedPictures(root, record.images) };
    }
    return { statuses: found };
  });

  // (here and not with the library's routes: it is the statuses that know what the workflows gave)
  route("GET", "/api/workflows/pictures", async (): Promise<LibraryPictures> => {
    let home: string;
    try {
      home = await env.home();
    } catch {
      return { pictures: {} }; // no home directory: no library, which its own route says
    }
    return { pictures: await libraryPictures(home, statuses) };
  });

  // (stepLogUrl in shared/src/generation.ts)
  route("GET", "/api/steps/log", async ({ url }): Promise<StepLog> => {
    const text = await stepLog(join(await env.home(), ENGINE_DIRECTORY), url.searchParams.get("id") ?? "");
    if (text === undefined) throw new HttpError(404, "The output of this step is no longer kept");
    return { text };
  });

  // (previewUrl in shared/src/generation.ts)
  fileRoute("/api/pictures/", async (name) => {
    if (name.endsWith(PREVIEW_SIZE)) {
      // (pictureSizeUrl: the size of an image is as much a matter of its hash as its picture is)
      const size = await previewSizeFile(join(await env.home(), ENGINE_DIRECTORY), name.slice(0, -PREVIEW_SIZE.length));
      return size === undefined ? undefined : { path: size, type: "application/json" };
    }
    if (name.endsWith(FULL_PICTURE)) {
      // (fullPictureUrl: made by the worker when it is first asked for)
      const root = join(await env.home(), ENGINE_DIRECTORY);
      const id = name.slice(0, -FULL_PICTURE.length);
      const image = (await pictureSource(root, id)) ?? (await cachedFileByHash(root, id));
      if (!image || !PREVIEWABLE.has(extname(image.path).toLowerCase())) return undefined;
      const path = await fullPictureFile(root, id, image, env.worker);
      return path === undefined ? undefined : { path, type: "image/jpeg" };
    }
    if (name.endsWith(PICTURE_HEALTH)) {
      // (pictureHealthUrl: what the editor says of the image on its picture)
      const kept = await previewHealthFile(join(await env.home(), ENGINE_DIRECTORY), name.slice(0, -PICTURE_HEALTH.length));
      return kept === undefined ? undefined : { path: kept, type: "application/json" };
    }
    // (pictureValuesUrl and its neighbours in shared/src/picture/values.ts: the real values, for the editors)
    const data = pictureDataRequest(name);
    if (data) {
      const kept = await previewDataFile(join(await env.home(), ENGINE_DIRECTORY), data.id, data.kind);
      return kept === undefined ? undefined : { path: kept, type: pictureDataType(data.kind) };
    }
    const large = name.endsWith(LARGE_PREVIEW);
    const path = await previewFile(join(await env.home(), ENGINE_DIRECTORY), large ? name.slice(0, -LARGE_PREVIEW.length) : name, large);
    return path === undefined ? undefined : { path, type: "image/jpeg" };
  });

  // (framesUrl in shared/src/generation.ts) The frames that some outputs gave together, as they arrive on an
  // input they are all connected to: each once, in the order of their positions there (engine.ts arrivingOn).
  route("GET", "/api/frames", async ({ url }): Promise<FrameList> => {
    const root = join(await env.home(), ENGINE_DIRECTORY);
    const found: { file: FileRef; source: FrameSource }[] = [];
    for (const from of url.searchParams.getAll("from")) {
      const [outputs, port, ...more] = from.split("/");
      const files = outputs === undefined || port === undefined || more.length > 0 ? undefined : await outputFiles(root, outputs, port);
      if (outputs === undefined || port === undefined || files === undefined)
        throw new HttpError(404, "What this step reads is no longer kept: generate it again");
      for (const file of files) found.push({ file, source: { outputs, port } });
    }
    const sourceOf = new Map(found.map(({ file, source }) => [file.hash, source]));
    return {
      frames: uniqueByHash(found.map(({ file }) => file)).flatMap((file) => {
        const source = sourceOf.get(file.hash);
        return source ? [{ name: file.name, picture: framePictureUrl(source, file.hash), hash: file.hash }] : [];
      }),
    };
  });

  // (framePictureUrl in shared/src/generation.ts) Made when first asked for: previews.ts pictureOfFrame.
  fileRoute("/api/frames/", async (name) => {
    const [outputs, port, hash, ...more] = name.split("/");
    if (outputs === undefined || port === undefined || hash === undefined || more.length > 0) return undefined;
    const root = join(await env.home(), ENGINE_DIRECTORY);
    const file = (await outputFiles(root, outputs, port))?.find((candidate) => candidate.hash === hash);
    if (!file) return undefined;
    // (the masks or maps of a step run over a set, one per frame, are shown as they are: linearity.ts pictureKindOn)
    const tool = findTool((await outputsTool(root, outputs)) ?? "");
    const asItIs = tool !== undefined && isMaskOrMap(tool.id, port);
    try {
      const path = await pictureOfFrame(file, asItIs, { root, worker: env.worker, signal: new AbortController().signal });
      return path === undefined ? undefined : { path, type: "image/jpeg" };
    } catch (err) {
      console.error(`fasterism: no picture of the frame ${file.name}:`, err instanceof Error ? err.message : err);
      return undefined;
    }
  });

  // (outputUrl in shared/src/generation.ts)
  fileRoute("/api/outputs/", async (name) => {
    const [key, port, ...more] = name.split("/");
    if (key === undefined || port === undefined || more.length > 0) return undefined;
    const path = await outputFile(join(await env.home(), ENGINE_DIRECTORY), key, port);
    if (path === undefined) return undefined;
    return { path, type: OUTPUT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream" };
  });

  streamRoute("/api/generations/events", (res, closed) => {
    const send = (data: unknown): void => void res.write(`data: ${JSON.stringify(data)}\n\n`);
    send(queue.snapshot());
    const unsubscribe = queue.subscribe(send);
    const heartbeat = setInterval(() => res.write(": still here\n\n"), HEARTBEAT_MS);
    closed.addEventListener("abort", () => {
      unsubscribe();
      clearInterval(heartbeat);
    });
  });

  return {
    stop: () => {
      janitor?.stop();
      compactor?.stop();
      return env.worker.stop();
    },
  };
}
