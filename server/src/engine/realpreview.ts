// Real previews: the operation of a step run on a part of the image arriving at it, to see what its settings do
// without generating the step (docs/editor.md, "A real preview"). Which tools have one is
// shared/src/tool/realpreview.ts; the worker's side is its `realpreview` operation
// (server/worker/ops_realpreview.py).
//
// A preview is a job that is not a step. Nothing of it is a generation, nothing is cached as an output, and
// nothing is generated for it: what arrives at the step must be there already, and is found the way the
// editor finds it, from how the last attempt at each step upstream ended (statuses.ts) and what the cache keeps
// of it (engine.ts). A step upstream that is read anew every time (Files) is read here too.
//
// What it gives is kept, in <home directory>/.fasterism/realpreviews/<key>/: `result.json` and one JPEG
// per picture. The key is made of everything the pictures depend on: the content hashes of the files arriving,
// the part of the image, the settings, the tool and its version, and how the tool is previewed. So going
// back to settings tried before is answered from there, at once. Only the newest KEPT are kept (a preview found
// again counts as new), and the whole directory can be deleted at any time.
//
// A preview is a job of the worker as a step is, among the jobs of the generations (worker.ts): where they wait
// for a place, a preview goes before the steps. Every step body on screen is a `session`, and only the latest
// request of a session is worth doing: an earlier one that the worker has not started on yet is taken out of
// the queue, and its request answered as abandoned. One that the worker is on is left to finish: it is a run on
// a part of the image, and its result is kept, for going back to. Only an explicit stop kills it (the job's
// processes).
import { revisionPart } from "@fasterism/shared/tool/revisions";
import { randomUUID } from "node:crypto";
import { access, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fingerprints } from "@fasterism/shared/execution/fingerprint";
import { linearities, linearityIssues, linearityOn, type Linearity } from "@fasterism/shared/execution/linearity";
import { flatten, type FlatStep } from "@fasterism/shared/execution/plan";
import type { StepRecord } from "@fasterism/shared/generation";
import {
  realPreviewPictureUrl,
  realPreviewValuesUrl,
  type PreviewRegion,
  type RealPreview,
  type RealPreviewDone,
  type RealPreviewRequest,
} from "@fasterism/shared/realpreview";
import { holds } from "@fasterism/shared/tool/layout";
import {
  evenBox,
  layeredSetting,
  realPreviewOf,
  reductionFactor,
  scaledSetting,
  VALUES_SIZE,
  type PictureShow,
  type RealPreviewSpec,
} from "@fasterism/shared/tool/realpreview";
import { isArray, isBoolean, isNullable, isNumber, isObject, isOption, isString, type ValidatedType } from "@fasterism/shared/validator";
import { ENGINE_DIRECTORY, ENGINE_VERSION, outputFiles, type Environment } from "./engine.ts";
import { canonical, fileIndex, readKeywords, sha256, uniqueByHash, type FileIndex, type FileRef, type Keywords } from "./files.ts";
import { ImportMissing, importedOutputs } from "./imports.ts";
import { WorkerError, type WorkerJob } from "./worker.ts";
import { jobName, maskJob } from "./runners.ts";

/** Part of every key: raise it when the previews of the same thing would come out differently. */
export const REAL_PREVIEW_VERSION = 5;

/** How many previews are kept. Each is two or three JPEGs of a few hundred pixels: some tens of megabytes at most. */
const KEPT = 200;

const DIRECTORY = "realpreviews";
const RESULT = "result.json";

/** What the worker opens as an image (previews.ts has the same list for its pictures). */
const IMAGES = new Set([".fit", ".fits", ".fts"]);

/** A preview that cannot be made, with the HTTP status that says what kind of thing is wrong. */
export class PreviewError extends Error {
  override readonly name = "PreviewError";
  /** 400: not something that can be previewed. 409: what it needs is not there (yet). 502: ImageWorker failed at it. */
  readonly status: 400 | 409 | 502;
  constructor(status: 400 | 409 | 502, message: string) {
    super(message);
    this.status = status;
  }
}

/** What the worker's `realpreview` says in its message. */
const isMade = isObject({
  width: isNumber,
  height: isNumber,
  imageWidth: isNumber,
  imageHeight: isNumber,
  factor: isNumber,
  linear: isBoolean,
  /** `values`: its real values are beside it too, <name>.values (the entry's `values`). */
  pictures: isArray(isObject({ name: isString, label: isString, values: isOption(isBoolean) })),
  message: isNullable(isString),
});

/** (It is also what is kept of a preview, as `result.json`; the pictures are beside it, <name>.jpg and <name>.values.) */
type Made = ValidatedType<typeof isMade>;

const isJudgement = isObject({ linear: isBoolean });

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** A name of a picture that is safe as a file name and in an address. */
const isPictureName = (name: string): boolean => /^[a-z0-9_]{1,40}$/.test(name);

/** The files of one picture of a preview: the JPEG, and its real values where the worker said it wrote them. */
const filesOf = (picture: Made["pictures"][number]): string[] =>
  picture.values === true ? [`${picture.name}.jpg`, `${picture.name}.values`] : [`${picture.name}.jpg`];

/** The file of a picture of the preview with this id in the engine directory `root`, if it is (still) kept: `<name>.jpg`, or `<name>.values`. */
export async function realPreviewFile(root: string, id: string, file: string): Promise<string | undefined> {
  const [, name = "", extension = ""] = /^(.*)\.(jpg|values)$/.exec(file) ?? [];
  if (!/^[0-9a-f]{64}$/.test(id) || !isPictureName(name)) return undefined;
  const path = join(root, DIRECTORY, id, `${name}.${extension}`);
  return (await exists(path)) ? path : undefined;
}

/** What the statuses are asked: how the last attempt at steps ended, by fingerprint (statuses.ts). */
export interface StatusSource {
  lookup(fingerprints: readonly string[]): Promise<Record<string, StepRecord>>;
}

/** A job the worker has, or is waiting to be handed. */
interface Making {
  readonly promise: Promise<RealPreviewDone>;
  /** Aborted when nobody waits for it any more: takes it out of the queue if the worker has not started on it. */
  readonly dropped: AbortController;
  /** Aborted to stop it whatever it is doing, which kills the job's processes. */
  readonly stopped: AbortController;
  /** The sessions waiting for it. */
  readonly waiting: Set<string>;
}

class Abandoned extends Error {}

/** Everything a preview is made from, worked out before anything is run. */
interface Prepared {
  readonly key: string;
  readonly job: Omit<WorkerJob, "outDir" | "log" | "options"> & { readonly options: Record<string, unknown> };
}

export class RealPreviews {
  readonly #env: Environment;
  readonly #statuses: StatusSource;
  readonly #kept: number;
  /** By key. */
  readonly #making = new Map<string, Making>();
  /** By session: its latest request, and what that waits for once it does. */
  readonly #sessions = new Map<string, { token: object; abandon: () => void; making?: Making }>();

  constructor(env: Environment, statuses: StatusSource, options: { readonly kept?: number } = {}) {
    this.#env = env;
    this.#statuses = statuses;
    this.#kept = options.kept ?? KEPT;
  }

  /**
   * Makes the preview asked for, or finds it. Resolves with it, or with `abandoned` when a later request of the
   * same session took its place first (or the session was abandoned); rejects with PreviewError.
   */
  async request(request: RealPreviewRequest): Promise<RealPreview> {
    // from now on this is what the session wants: whatever it asked for before is not
    this.#leave(request.session);
    const token = {};
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<never>((_, reject) => (abandon = () => reject(new Abandoned())));
    abandoned.catch(() => undefined);
    const session: { token: object; abandon: () => void; making?: Making } = { token, abandon };
    this.#sessions.set(request.session, session);
    try {
      const home = await this.#env.home().catch((err: unknown) => {
        throw new PreviewError(409, err instanceof Error ? err.message : String(err));
      });
      const root = join(home, ENGINE_DIRECTORY);
      const prepared = await Promise.race([this.#prepare(request, home, root), abandoned]);
      const found = await this.#found(root, prepared.key);
      if (found) return found;
      // (a later request may have come while that was looked for: this one is then nobody's)
      if (this.#sessions.get(request.session)?.token !== token) return { status: "abandoned" };
      let making = this.#making.get(prepared.key);
      if (!making) {
        const dropped = new AbortController();
        const stopped = new AbortController();
        const promise = this.#make(root, prepared, stopped.signal, dropped.signal).finally(() => this.#making.delete(prepared.key));
        promise.catch(() => undefined); // (heard by whoever waits; one that nobody waits for any more fails in silence)
        making = { promise, dropped, stopped, waiting: new Set() };
        this.#making.set(prepared.key, making);
      }
      making.waiting.add(request.session);
      session.making = making;
      return await Promise.race([making.promise, abandoned]);
    } catch (err) {
      if (err instanceof Abandoned) return { status: "abandoned" };
      throw err;
    } finally {
      if (this.#sessions.get(request.session)?.token === token) this.#sessions.delete(request.session);
    }
  }

  /**
   * Nobody waits for what this session asked for any more: its request is answered as abandoned, and its job is
   * taken out of the queue unless the worker is on it already or another session waits for the same. With
   * `stop`, a job the worker is on is stopped too, by killing its processes.
   */
  abandon(session: string, stop = false): void {
    const making = this.#sessions.get(session)?.making;
    this.#leave(session);
    if (stop && making) making.stopped.abort(new Abandoned());
  }

  #leave(name: string): void {
    const session = this.#sessions.get(name);
    if (!session) return;
    this.#sessions.delete(name);
    const { making } = session;
    if (making) {
      making.waiting.delete(name);
      if (making.waiting.size === 0) making.dropped.abort(new Abandoned());
    }
    session.abandon();
  }

  /** The preview with this key, if it is kept whole. Looking at it makes it new again. */
  async #found(root: string, key: string): Promise<RealPreviewDone | undefined> {
    const directory = join(root, DIRECTORY, key);
    let made: unknown;
    try {
      made = JSON.parse(await readFile(join(directory, RESULT), "utf8"));
    } catch {
      return undefined;
    }
    if (!isMade(made)) return undefined;
    const there = await Promise.all(made.pictures.flatMap(filesOf).map((file) => exists(join(directory, file))));
    if (!there.every(Boolean)) return undefined;
    const now = new Date();
    await utimes(directory, now, now).catch(() => undefined);
    return done(key, made, true);
  }

  /** Finds out what the preview is of and with what, before anything of it is run. */
  async #prepare(request: RealPreviewRequest, home: string, root: string): Promise<Prepared> {
    const steps = flatten(request.workflow);
    const step = steps.get(request.target.join("/"));
    if (!step) throw new PreviewError(400, `${request.target.join("/")} is not a step with settings of its own`);
    const { tool } = step;
    const spec = realPreviewOf(tool.id);
    if (!spec) throw new PreviewError(400, `${tool.name} has no real preview`);
    if (!spec.forms.includes(request.region.kind))
      throw new PreviewError(400, `${tool.name} is not previewed on ${request.region.kind === "crop" ? "a crop" : "the reduced image"}`);

    const kinds = linearities(steps);
    const mistake = linearityIssues(steps, kinds).find((issue) => issue.step === step.id);
    if (mistake) throw new PreviewError(409, mistake.message);

    // what arrives, as far as it has been generated
    const arriving = new Arriving(steps, this.#env, this.#statuses, home, root, request.workflow.title);
    const inputs: Record<string, readonly FileRef[]> = {};
    for (const port of tool.inputs) {
      const files = await arriving.on(step, port.id);
      if (files.length > 0) inputs[port.id] = files;
    }
    await arriving.flush();
    // the image to preview: the one on the tool's own input, or else one frame of the set it is run on
    const source = [spec.source ?? "in_image", "in_frames"].find((port) => (inputs[port] ?? []).length > 0);
    const candidates = source === undefined ? [] : (inputs[source] ?? []);
    const image = request.frame === undefined ? candidates[0] : candidates.find((file) => file.hash === request.frame);
    if (source === undefined || !image) {
      const wanted = tool.inputs.find((port) => port.id === (spec.source ?? "in_image"));
      const connected = (step.inputs[wanted?.id ?? ""] ?? []).length > 0;
      throw new PreviewError(
        409,
        request.frame !== undefined && candidates.length > 0
          ? "The frame to preview is no longer among those arriving here"
          : connected
            ? `Nothing arrives on “${wanted?.label ?? "Image"}”`
            : `Nothing is connected to “${wanted?.label ?? "Image"}”`,
      );
    }
    if (!IMAGES.has(extname(image.path).toLowerCase()))
      throw new PreviewError(409, `${image.name} is not a FITS image: a preview is made of those`);
    for (const port of tool.inputs) {
      if (port.id === source || port.optional === true || inputs[port.id] || port.id === "in_image" || port.id === "in_frames") continue;
      throw new PreviewError(409, `Nothing arrives on “${port.label}”`);
    }
    // the worker is given the one image, and of the rest what is one file: a mask, a reference
    const given: Record<string, readonly FileRef[]> = { [source]: [image] };
    for (const port of tool.inputs) {
      const files = inputs[port.id];
      if (port.id !== source && port.kind === "file" && files?.length === 1) given[port.id] = files;
    }

    // whether "before" is shown stretched: what the workflow says of the image, or else what was decided for its picture
    const said = together((step.inputs[source] ?? []).map((from) => linearityOn(steps, kinds, from)));
    const judged = said === "unknown" ? await judgedLinear(root, image.hash) : said === "linear";
    const stretch = judged === undefined ? "auto" : judged ? "yes" : "no";
    const settings: Readonly<Record<string, unknown>> = { ...step.node.params, ...spec.params };
    const after: PictureShow =
      spec.afterWhen && holds(spec.afterWhen.when, settings, tool.fields)
        ? spec.afterWhen.show
        : (spec.after ?? (kinds.get(step.id) === "stretched" ? "as-is" : "same"));

    // the settings counted in pixels or in layers, as they are on the image reduced (shared/src/tool/realpreview.ts)
    const region = regionOf(request.region, spec, settings);
    const scaledSettings: Record<string, unknown> = { ...settings };
    if (region.kind === "reduced") {
      const size = imageSizeOf(await readKeywords(image.path));
      const factor = size === undefined ? 1 : reductionFactor(size, region.size);
      const counted = [
        ...(spec.scaled ?? []).map((id) => ({ id, layers: false })),
        ...(spec.layers ?? []).map((id) => ({ id, layers: true })),
      ];
      for (const { id, layers } of counted) {
        const field = Object.hasOwn(tool.fields, id) ? tool.fields[id] : undefined;
        const value = settings[id];
        if (factor <= 1 || field?.type !== "number" || typeof value !== "number") continue;
        scaledSettings[id] = layers ? layeredSetting(value, factor, field) : scaledSetting(value, factor, field);
      }
    }
    // the job the step itself would be for the worker, on what arrives: done by the worker on the part previewed
    const runner = this.#env.runner(step);
    if (!runner?.job) throw new PreviewError(400, `${tool.name} has no real preview`);
    let inner: WorkerJob;
    try {
      inner = await runner.job({
        // (run once, on the one image; and making what its pictures show: the stars of a star remover)
        step: {
          ...step,
          mapped: undefined,
          read: [...new Set([...(step.read ?? []), ...(spec.pictures ?? []).map((picture) => picture.port)])],
        },
        params: scaledSettings,
        inputs: given,
        outDir: join(root, DIRECTORY, "job"),
        home,
        signal: new AbortController().signal,
        index: fileIndex(join(root, "index")),
        worker: this.#env.worker,
        steps,
        results: new Map(),
        title: request.workflow.title,
      });
    } catch (err) {
      throw new PreviewError(409, err instanceof Error ? err.message : String(err));
    }
    const options = {
      source,
      region,
      stretch,
      after,
      ...(spec.values === true ? { values: true, valuesSize: VALUES_SIZE } : {}),
      ...(spec.whole === undefined ? {} : { whole: spec.whole }),
      pictures: (spec.pictures ?? []).map((picture) => {
        if (!isPictureName(picture.name) || picture.name === "before" || picture.name === "after")
          throw new PreviewError(400, `${tool.name} names a picture of its preview “${picture.name}”, which cannot be one`);
        return picture;
      }),
      inner: { op: inner.op, tool: tool.id, params: inner.params, options: inner.options ?? {} },
    };
    const key = sha256(
      canonical({
        preview: REAL_PREVIEW_VERSION,
        engine: ENGINE_VERSION,
        tool: tool.id,
        version: tool.version,
        ...revisionPart(tool.id),
        inputs: Object.fromEntries(Object.entries(given).map(([port, files]) => [port, files.map((file) => file.hash)])),
        options,
        // (only when on: the keys of the previews kept from before the setting stay what they are)
        ...maskJob(settings),
      }),
    );
    return {
      key,
      job: {
        op: "realpreview",
        tool: tool.id,
        name: jobName(step),
        params: {},
        inputs: Object.fromEntries(
          Object.entries(given).map(([port, files]) => [
            port,
            files.map((file) => (file.sidecar === undefined ? { path: file.path } : { path: file.path, sidecar: file.sidecar })),
          ]),
        ),
        options,
        ...maskJob(settings),
      },
    };
  }

  /** Has the worker make the preview, and keeps it. */
  async #make(root: string, prepared: Prepared, stopped: AbortSignal, dropped: AbortSignal): Promise<RealPreviewDone> {
    const all = join(root, DIRECTORY);
    const directory = join(all, prepared.key);
    // made under another name: a preview that is there is a whole one
    const making = join(all, `${prepared.key}.making-${randomUUID()}`);
    await mkdir(making, { recursive: true });
    try {
      let result;
      try {
        result = await this.#env.worker.run({ ...prepared.job, outDir: making, log: join(making, "console.log") }, stopped, dropped);
      } catch (err) {
        if (err instanceof Abandoned) throw err;
        if (err instanceof WorkerError) throw new PreviewError(502, err.message);
        throw err;
      }
      let made: unknown;
      try {
        made = JSON.parse(result.message ?? "");
      } catch {
        made = undefined;
      }
      if (!isMade(made)) throw new PreviewError(502, "The worker gave a preview that could not be read");
      // what was found out before the run, said with what the run says
      const kept: Made = made;
      for (const picture of kept.pictures) {
        if (!isPictureName(picture.name)) throw new PreviewError(502, `The worker gave no picture “${picture.name}” of the preview`);
        for (const file of filesOf(picture))
          if (!(await exists(join(making, file))))
            throw new PreviewError(502, `The worker gave no picture “${picture.name}” of the preview`);
      }
      await writeFile(join(making, RESULT), JSON.stringify({ ...kept, key: prepared.key }));
      await rm(directory, { recursive: true, force: true });
      await rename(making, directory);
      // (waited for, a few milliseconds of listing: nothing of a preview that is answered is still at work on the directory)
      await this.#prune(all);
      return done(prepared.key, kept, false);
    } finally {
      await rm(making, { recursive: true, force: true });
    }
  }

  /** Keeps the newest previews only. What a run that was stopped left behind goes too, once it is a day old. */
  async #prune(all: string): Promise<void> {
    try {
      const entries = await Promise.all(
        (await readdir(all)).map(async (name) => ({
          name,
          at: await stat(join(all, name)).then(
            (s) => s.mtimeMs,
            () => 0,
          ),
        })),
      );
      const whole = entries.filter((entry) => /^[0-9a-f]{64}$/.test(entry.name)).sort((a, b) => b.at - a.at);
      const stale = entries.filter((entry) => /\.making-/.test(entry.name) && Date.now() - entry.at > 86_400_000);
      for (const entry of [...whole.slice(this.#kept), ...stale]) await rm(join(all, entry.name), { recursive: true, force: true });
    } catch {
      // a courtesy: what is not cleared now is cleared after the next one
    }
  }
}

function done(key: string, made: Made, cached: boolean): RealPreviewDone {
  return {
    status: "done",
    id: key,
    pictures: made.pictures.map((picture) => ({
      name: picture.name,
      label: picture.label,
      url: realPreviewPictureUrl(key, picture.name),
      ...(picture.values === true ? { values: realPreviewValuesUrl(key, picture.name) } : {}),
    })),
    width: made.width,
    height: made.height,
    imageWidth: made.imageWidth,
    imageHeight: made.imageHeight,
    factor: made.factor,
    linear: made.linear,
    message: made.message,
    cached,
  };
}

/**
 * The part of the image as the worker is told it: the reduced form at the size the tool's entry says, whatever
 * was asked; a crop on even pixels while the entry's `evenCrop` switch is on.
 */
function regionOf(region: PreviewRegion, spec: RealPreviewSpec, settings: Readonly<Record<string, unknown>>): PreviewRegion {
  if (region.kind === "crop") {
    const box = spec.evenCrop !== undefined && settings[spec.evenCrop] === true ? evenBox(region) : region;
    return { kind: "crop", left: box.left, top: box.top, right: box.right, bottom: box.bottom };
  }
  return { kind: "reduced", size: spec.reducedSize ?? region.size };
}

/** The size of an image from its header keywords; undefined for a file that has none. */
function imageSizeOf(keywords: Keywords): { width: number; height: number } | undefined {
  const width = keywords["NAXIS1"];
  const height = keywords["NAXIS2"];
  return typeof width === "number" && typeof height === "number" ? { width, height } : undefined;
}

/** Of several: what they all are, if they are all the same. */
function together(kinds: readonly Linearity[]): Linearity {
  const [first] = kinds;
  return first !== undefined && kinds.every((kind) => kind === first) ? first : "unknown";
}

/** Whether the image with this hash was taken to be linear when its picture was made (previews.ts keeps that beside the picture). */
async function judgedLinear(root: string, hash: string): Promise<boolean | undefined> {
  try {
    const data: unknown = JSON.parse(await readFile(join(root, "previews", `${hash}.json`), "utf8"));
    return isJudgement(data) ? data.linear : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The files arriving at a step, found without generating anything: each step upstream gave what the cache keeps
 * of its last attempt as it is now. A step that is never cached (Files reads its folder every time) is read
 * here, in Node.
 */
export class Arriving {
  readonly #steps: ReadonlyMap<string, FlatStep>;
  readonly #prints: ReadonlyMap<string, string>;
  readonly #env: Environment;
  readonly #statuses: StatusSource;
  readonly #home: string;
  readonly #root: string;
  readonly #title: string;
  readonly #index: FileIndex;
  readonly #gave = new Map<string, Promise<readonly FileRef[]>>();

  constructor(steps: ReadonlyMap<string, FlatStep>, env: Environment, statuses: StatusSource, home: string, root: string, title: string) {
    this.#steps = steps;
    this.#prints = fingerprints(steps);
    this.#env = env;
    this.#statuses = statuses;
    this.#home = home;
    this.#root = root;
    this.#title = title;
    this.#index = fileIndex(join(root, "index"));
  }

  /** The files that arrive on one input of a step, each once, sorted by hash (as engine.ts arrivingOn). */
  async on(step: FlatStep, port: string): Promise<FileRef[]> {
    const sources = step.inputs[port] ?? [];
    return uniqueByHash((await Promise.all(sources.map((source) => this.#from(source.step, source.port)))).flat());
  }

  /** The files an output of a step gave, as they travel along a line. */
  gave(step: string, port: string): Promise<readonly FileRef[]> {
    return this.#from(step, port);
  }

  /** Keeps the hashes worked out for a step that was read here. */
  flush(): Promise<void> {
    return this.#index.flush();
  }

  #from(id: string, port: string): Promise<readonly FileRef[]> {
    const name = `${id}:${port}`;
    let gave = this.#gave.get(name);
    if (!gave) {
      gave = this.#find(id, port);
      this.#gave.set(name, gave);
    }
    return gave;
  }

  async #find(id: string, port: string): Promise<readonly FileRef[]> {
    const step = this.#steps.get(id);
    if (!step) return [];
    const stale = new PreviewError(
      409,
      `“${step.label}” has not been generated as it is now: generate what this step reads, then preview it`,
    );
    // (a step that came with a shared workflow gives what came with it: imports.ts)
    if (step.node.imported !== undefined) {
      try {
        return (await importedOutputs(this.#root, step, this.#index))[port] ?? [];
      } catch (err) {
        if (err instanceof ImportMissing) throw new PreviewError(409, err.message);
        throw err;
      }
    }
    const print = this.#prints.get(id) ?? "";
    const record = (await this.#statuses.lookup([print]))[print];
    if (record?.status === "skipped") return [];
    if (record?.status === "error") throw stale;
    if (record?.outputs !== undefined) {
      const files = await outputFiles(this.#root, record.outputs, port);
      if (files) return files;
      // the step gave nothing there, or the cache no longer has what it gave
      if (record.counts && record.counts[port] === 0) return [];
      throw new PreviewError(409, `What “${step.label}” gave is no longer kept: generate what this step reads again`);
    }
    // not kept: a step that is done anew every time, which is quick and is done here, without the worker
    const runner = this.#env.runner(step);
    if (runner?.cached !== false) throw stale;
    const inputs: Record<string, FileRef[]> = {};
    for (const input of step.tool.inputs) {
      const files = await this.on(step, input.id);
      if (files.length > 0) inputs[input.id] = files;
      else if (input.optional !== true) return [];
    }
    const signal = new AbortController().signal;
    const produced = await runner.run({
      step,
      params: step.node.params,
      inputs,
      outDir: join(this.#root, DIRECTORY),
      home: this.#home,
      signal,
      index: this.#index,
      worker: this.#env.worker,
      steps: this.#steps,
      results: new Map(),
      title: this.#title,
    });
    return this.#index.refs(produced.outputs[port] ?? [], signal);
  }
}
