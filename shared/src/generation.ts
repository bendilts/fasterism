// A generation: one request to produce the output of one step of a workflow, and what became of it. These are
// the shapes that cross the API (/api/generations...), built by the server and checked by the editor.
//
// A generation lists every step that has to be done on the way to the requested one, in the order they are
// done (execution/plan.ts makes the list), each with its own status and times. Times are the server's clock,
// in milliseconds since the epoch; every message carries the server's `now`, so the editor can show a running
// time without trusting its own clock to agree.
import { isArray, isEqual, isNullable, isNumber, isObject, isOption, isRecord, isSome, isString, type ValidatedType } from "./validator.ts";
import { isNodeId } from "./workflow/ids.ts";
import { isWorkflow } from "./workflow/workflow.ts";
import { isStepResults } from "./execution/results.ts";

/**
 * pending   — not started (also what the steps after a failed one stay);
 * working   — being done now;
 * cached    — done: its outputs were already there from an earlier run with the same inputs and settings;
 * completed — done: it ran;
 * skipped   — done without running: nothing arrived on an input it needs, so it gives nothing (docs/tools.md, "Empty inputs");
 * error     — it failed; `message` says why.
 */
export const isStepStatus = isSome(
  isEqual("pending"),
  isEqual("working"),
  isEqual("cached"),
  isEqual("completed"),
  isEqual("skipped"),
  isEqual("error"),
);
export type StepStatus = ValidatedType<typeof isStepStatus>;

/**
 * The pictures of what a step gave, by output port id: for each output that is one image, the id of a small
 * picture of it that a browser can show (GET /api/pictures/<id>, see previewUrl). A port that gave something
 * else (a set, a parameters file, nothing), or whose picture could not be made, has no entry.
 */
export const isStepImages = isRecord(isString);
export type StepImages = ValidatedType<typeof isStepImages>;

/**
 * Of the output ports that have a picture (StepImages), those whose picture was stretched for the screen: the
 * image is linear, and its picture is not the image as it is (docs/engine.md, "Pictures"). The editor says so
 * on the picture.
 */
export const isStretchedPictures = isArray(isString);
export type StretchedPictures = ValidatedType<typeof isStretchedPictures>;

/**
 * Where the picture with this id is to be had, or with `large` the bigger one of the same (about 2000 pixels,
 * to look at in a tab of its own). It never changes: the id is the hash of the image it was made from.
 */
export function previewUrl(id: string, large = false): string {
  if (elsewhere) return large ? elsewhere.large(id) : elsewhere.small(id);
  return `/api/pictures/${encodeURIComponent(id)}${large ? "/large" : ""}`;
}

/** Where the pictures are had instead, where there is no server of the app to ask (`picturesFrom`). */
let elsewhere: { small(id: string): string; large(id: string): string } | undefined;

/**
 * Has the pictures come from somewhere else than the app's own server: the viewer of a shared workflow, whose
 * pictures are files beside it (docs/sharing.md, "The viewer"). There is no picture at the image's own size
 * there: the bigger one stands for it.
 */
export function picturesFrom(places: { small(id: string): string; large(id: string): string } | undefined): void {
  elsewhere = places;
}

/**
 * Where a picture of the image with this id at its own size is to be had: not reduced at all, stretched as its
 * picture is, to look closely at the detail. It is made when it is first asked for, which can take a while on a
 * big image, and only the ones asked for last are kept.
 */
export function fullPictureUrl(id: string): string {
  if (elsewhere) return elsewhere.large(id);
  return `/api/pictures/${encodeURIComponent(id)}/full`;
}

/**
 * How large the image a picture is of is itself, in pixels: what GET pictureSizeUrl(...) answers with. 404 for
 * a picture made before this was kept; generating the step that gave the image again makes it anew.
 */
export const isPictureSize = isObject({ width: isNumber, height: isNumber });
export type PictureSize = ValidatedType<typeof isPictureSize>;

/** Where the size of the image a picture is of is to be had, from where the picture is (previewUrl, the small one). */
export function pictureSizeUrl(picture: string): string {
  return `${picture}/size`;
}

/**
 * How many files a step gave, by output port id: every output of its tool has an entry, 0 where it gave nothing
 * (all of them, for a step that was skipped). It is what the lines on the canvas say was sent along them.
 */
export const isStepCounts = isRecord(isNumber);
export type StepCounts = ValidatedType<typeof isStepCounts>;

export const isGenerationStep = isObject({
  /** The step's place in the workflow: its node id, after the ids of the composite steps it is inside of, joined with "/". */
  id: isString,
  /** Its name, after the names of the composites it is inside of ("Channel L › Master dark"). */
  label: isString,
  /** The name of its tool. */
  tool: isString,
  /** What the step was when this was asked for: itself and everything upstream of it (execution/fingerprint.ts). */
  fingerprint: isString,
  status: isStepStatus,
  startedAt: isNullable(isNumber),
  finishedAt: isNullable(isNumber),
  /** One line about the result ("86 of 131 frames registered"), why it was skipped, or the error. */
  message: isNullable(isString),
  /** Once it is done (absent: none). */
  images: isOption(isStepImages),
  /** Once it is done, with `images`. */
  stretched: isOption(isStretchedPictures),
  /** Once it is done. */
  counts: isOption(isStepCounts),
  /**
   * Once it has ended, if the engine's worker did it: the id of what Siril and the other programs printed
   * meanwhile (GET stepLogUrl(id)). For a cached step, that of the run its outputs are from.
   */
  log: isOption(isString),
  /** Once it is done, if what it gave is kept in the cache: the id of that, for getting at the files themselves (outputUrl). */
  outputs: isOption(isString),
  /** Once it is done, if its run measured anything that the worker handed back as the step's results (execution/results.ts). */
  results: isOption(isStepResults),
});
export type GenerationStep = ValidatedType<typeof isGenerationStep>;

/** Where what was printed while a step was done (its log) is to be had, by its id: answers with StepLog, or 404 once the cache no longer has it. */
export function stepLogUrl(id: string): string {
  return `/api/steps/log?id=${encodeURIComponent(id)}`;
}

/**
 * Where the one file a step gave on an output port is to be had, whole (a preview is a small picture of it):
 * `id` is the step's `outputs`. 404 if the step gave no file there, or several, or the cache no longer has it.
 */
export function outputUrl(id: string, port: string): string {
  return `/api/outputs/${encodeURIComponent(id)}/${encodeURIComponent(port)}`;
}

/** Everything Siril and the other programs printed while a step was done, with the worker's own notes among it. */
export const isStepLog = isObject({ text: isString });
export type StepLog = ValidatedType<typeof isStepLog>;

export const isGenerationStatus = isSome(
  isEqual("queued"),
  isEqual("running"),
  isEqual("completed"),
  isEqual("error"),
  isEqual("cancelled"),
);
export type GenerationStatus = ValidatedType<typeof isGenerationStatus>;

export const isGeneration = isObject({
  id: isString,
  /** The requested step: the composites it is inside of, outermost first, then the step itself. */
  path: isArray(isNodeId),
  /** The requested step's name. */
  label: isString,
  /** The title of the workflow it was requested in, as it was then. */
  workflow: isString,
  /** Where that workflow is in the library (its path), when the request said: what the history links it to. */
  file: isOption(isString),
  status: isGenerationStatus,
  queuedAt: isNumber,
  startedAt: isNullable(isNumber),
  finishedAt: isNullable(isNumber),
  /** Why it ended in `error`, when that is not the error of one of its steps. */
  error: isNullable(isString),
  /** In the order they are done. */
  steps: isArray(isGenerationStep),
});
export type Generation = ValidatedType<typeof isGeneration>;

/** Whether nothing more will happen to a generation. */
export function isFinished(generation: { readonly status: GenerationStatus }): boolean {
  return generation.status !== "queued" && generation.status !== "running";
}

/**
 * POST /api/generations: generate these steps of this workflow, one generation per target, queued in the order
 * given. The workflow travels with the request: what is generated is the workflow as it was at that moment,
 * whatever is edited afterwards. Answers with GenerationList (the new generations only).
 *
 * `rerun`: steps (paths, like the targets; a composite is every step inside it) that are run again even if
 * they are cached as they are now, their cache entry replaced: for a runner whose code changed while its
 * settings and inputs did not. What they read stays cached; what reads them runs again only if they give
 * something else.
 */
export const isGenerateRequest = isObject({
  workflow: isWorkflow,
  /** Where the workflow is in the library, if it is there: kept with the generations (Generation.file). */
  file: isOption(isString),
  targets: isArray(isArray(isNodeId)),
  rerun: isOption(isArray(isArray(isNodeId))),
});
export type GenerateRequest = ValidatedType<typeof isGenerateRequest>;

/**
 * POST /api/pictures/open ("Open in Siril"): show in Siril itself the image a picture is of (`picture`: its id,
 * as previewUrl has it), to look at it closely or to try things on it by hand. Nothing comes back from there.
 * Answers with PictureOpened once Siril has been started with the image; 404 where the image is no longer kept.
 */
export const isPictureOpenRequest = isObject({ picture: isString });
export type PictureOpenRequest = ValidatedType<typeof isPictureOpenRequest>;

/** `name`: the name of the file Siril was given. */
export const isPictureOpened = isObject({ name: isString });
export type PictureOpened = ValidatedType<typeof isPictureOpened>;

/** POST /api/generations/cancel: stop a generation that is queued or running. Answers with GenerationList (all of them). */
export const isCancelRequest = isObject({ id: isString });
export type CancelRequest = ValidatedType<typeof isCancelRequest>;

/**
 * GET /api/generations: every generation the server remembers, newest first.
 * DELETE /api/generations: forgets the finished ones, and answers with what is left.
 */
export const isGenerationList = isObject({
  now: isNumber,
  generations: isArray(isGeneration),
});
export type GenerationList = ValidatedType<typeof isGenerationList>;

/**
 * GET /api/generations/events, a server-sent event stream: first a `snapshot` of everything, then an `update`
 * whenever one generation changes (or is new), and a `snapshot` again whenever generations are forgotten.
 */
export const isGenerationEvent = isSome(
  isObject({ type: isEqual("snapshot"), now: isNumber, generations: isArray(isGeneration) }),
  isObject({ type: isEqual("update"), now: isNumber, generation: isGeneration }),
);
export type GenerationEvent = ValidatedType<typeof isGenerationEvent>;

/** How an attempt to do a step ended. */
export const isStepOutcome = isSome(isEqual("cached"), isEqual("completed"), isEqual("skipped"), isEqual("error"));
export type StepOutcome = ValidatedType<typeof isStepOutcome>;

/** Whether a status is one a step ends in. */
export function isOutcome(status: StepStatus): status is StepOutcome {
  return status !== "pending" && status !== "working";
}

/**
 * The frames arriving on an input of a step, for choosing one of them by eye: what GET framesUrl(...) answers
 * with. They are in the order of their positions in the set (a set has no order of its own: its positions are
 * those of its files sorted by content hash, which is what "Pick one frame" counts in), the frame at position
 * 0 first. `picture` is where a small picture of the frame is to be had; it is made when first asked for, so
 * the first answer for a frame takes a moment.
 */
export const isFrameList = isObject({
  frames: isArray(
    isObject({
      name: isString,
      picture: isString,
      /** The frame's content hash: what a frame is known by in a set (a frame kept or dropped by hand: execution/subframes.ts). */
      hash: isOption(isString),
    }),
  ),
});
export type FrameList = ValidatedType<typeof isFrameList>;

/** An output of a step that has been generated: the id of what it gave (GenerationStep `outputs`), and the port. */
export interface FrameSource {
  readonly outputs: string;
  readonly port: string;
}

/** Where the frames that these outputs give together are listed: answers with FrameList, or 404 once the cache no longer has one of them. */
export function framesUrl(sources: readonly FrameSource[]): string {
  return `/api/frames?${sources.map((source) => `from=${encodeURIComponent(`${source.outputs}/${source.port}`)}`).join("&")}`;
}

/** Where the small picture of one frame that an output gave is to be had (a JPEG), the frame named by its content hash. */
export function framePictureUrl(source: FrameSource, hash: string): string {
  return `/api/frames/${encodeURIComponent(source.outputs)}/${encodeURIComponent(source.port)}/${encodeURIComponent(hash)}`;
}

/** The last attempt to do a step: how it ended, its status line or error, when (the server's clock), the pictures of what it gave, how many files, and where they are. */
export const isStepRecord = isObject({
  status: isStepOutcome,
  message: isNullable(isString),
  at: isNumber,
  images: isOption(isStepImages),
  /** As in GenerationStep. Absent also for an attempt remembered from before this was kept: the server then looks it up when asked (stretchedPictures). */
  stretched: isOption(isStretchedPictures),
  /** As in GenerationStep. Absent also for an attempt remembered from before these were counted. */
  counts: isOption(isStepCounts),
  /** As in GenerationStep. */
  outputs: isOption(isString),
  /** As in GenerationStep. Absent also for an attempt remembered from before these were kept. */
  results: isOption(isStepResults),
  /** As in GenerationStep: the id of what Siril and the other programs printed (GET stepLogUrl). Absent also for an attempt remembered from before these were kept. */
  log: isOption(isString),
});
export type StepRecord = ValidatedType<typeof isStepRecord>;

/**
 * POST /api/steps/statuses: what became of the last attempt to do each of these steps, named by fingerprint.
 * Answers with StepStatusList. The server remembers this with the cache, so it outlives the generations.
 */
export const isStepStatusRequest = isObject({ fingerprints: isArray(isString) });
export type StepStatusRequest = ValidatedType<typeof isStepStatusRequest>;

/** By fingerprint. A step that was never attempted as it is now has no entry. */
export const isStepStatusList = isObject({ statuses: isRecord(isStepRecord) });
export type StepStatusList = ValidatedType<typeof isStepStatusList>;
