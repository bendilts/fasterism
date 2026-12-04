// Carries out a plan (shared/src/execution/plan.ts): each of its steps as soon as the steps it reads are done,
// either taken from the cache or run by its tool's runner, as many at once as there are slots for (limiter.ts).
//
// The principles that shape this:
//  - One place plans, hashes and decides: this process. The worker is handed the steps one by one, each as a
//    job done by a process of its own that ends with it (worker.ts), and a workflow whose steps are all cached,
//    or only choose among files, starts none.
//  - A step is identified by what goes INTO it: its tool, the tool's version and its revision in this app
//    (shared/src/tool/revisions.ts: raised when a change of the app changes its output), its settings, and the content
//    hashes of the files that arrive on its inputs. Not by the identity of the steps upstream. So a step that
//    is run again and gives the same files leaves everything after it cached, and the same frames reached by
//    another route (through a composite's port or not) are the same work. The price is that whether a step is
//    cached is known only once the steps before it are done, which is why a generation lists its steps as
//    "not started" and finds out one by one.
//  - A step with nothing to work on does not run and gives nothing (docs/tools.md, "Empty inputs"): a rule here, for
//    every tool, rather than something each ready-made block has to set on its steps.
//
// The cache is <home directory>/.fasterism/cache/<key>/: `record.json` (what the step gave: its output
// files by port, the hashes of the files that arrived, and its status line), `files/` (the files it wrote)
// and, for a step the worker did, `console.log` (what Siril and the other programs printed). The modification
// time of the directory is when the entry was last used, and the oldest go when the cache outgrows its limits
// (cachegc.ts).
//
// A record counts without its files. To keep within its size the cache lets go of the files of an entry
// before it removes the entry (cachegc.ts), and what is left still says which files the step gave, by their
// hashes, which is all the steps after it need to be found cached. The files are needed only by a step that
// has to run, and by what a generation is for (a step that nothing else in the plan reads): then the step
// that gave them is done again first, and since a file's hash leaves out what is written differently each time
// the same image is written (files.ts), it gives the same files, and what was cached after it stays cached.
//
// A step that is done, cached or not, also has a picture of each image it gave, for the editor (previews.ts).
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import type { FlatStep, Plan } from "@fasterism/shared/execution/plan";
import { keyedParams } from "@fasterism/shared/execution/fingerprint";
import { revisionPart } from "@fasterism/shared/tool/revisions";
import { extrasMade } from "@fasterism/shared/tool/outputs";
import type { WriteupDefaults } from "@fasterism/shared/settings";
import type { StepCounts, StepImages, StepStatus } from "@fasterism/shared/generation";
import { isStepResults, type StepResults } from "@fasterism/shared/execution/results";
import { isArray, isNullable, isNumber, isObject, isOption, isRecord, isString, type ValidatedType } from "@fasterism/shared/validator";
import { writeFileAtomic } from "../atomicwrite.ts";
import { touchEntry } from "./cachegc.ts";
import { canonical, fileIndex, sha256, uniqueByHash, type FileIndex, type FileRef } from "./files.ts";
import { GPU, heavyGpuTool } from "./gpu.ts";
import { importedOutputs } from "./imports.ts";
import { StepLimiter } from "./limiter.ts";
import type { ImageWorker, WorkerJob } from "./worker.ts";
import { linearities, linearityIssues, pictureKindOn } from "@fasterism/shared/execution/linearity";
import { flatKindIssues } from "@fasterism/shared/workflow/kinds";
import { previewsOf, stretchedPictures } from "./previews.ts";

/** Part of every cache key: raise it when the engine itself changes what steps produce. */
export const ENGINE_VERSION = 2;

/** The directory the engine keeps inside the home directory. Its name starts with a dot, so a Files step never lists it. */
export const ENGINE_DIRECTORY = ".fasterism";

/** A file a runner produced: its path, or its path with the sidecar that travels with it. */
export type ProducedFile = string | { readonly path: string; readonly sidecar?: string };

export interface Produced {
  /** By output port id. A port left out gives nothing. */
  readonly outputs: Readonly<Record<string, readonly ProducedFile[]>>;
  /** One line about the result, for the step's status line. */
  readonly message?: string | undefined;
  /** What the run measured, for the step body to show (results/results.ts): kept in the cache record beside the message. */
  readonly results?: StepResults | undefined;
}

export interface RunContext {
  readonly step: FlatStep;
  /** The step's settings: a value for every field of its tool. */
  readonly params: Readonly<Record<string, unknown>>;
  /** By input port id: the files that arrive, each once, sorted by hash. A port on which nothing arrives has no entry. */
  readonly inputs: Readonly<Record<string, readonly FileRef[]>>;
  /** Where to write output files. It exists and is empty (runners with `cached: false` get none made). */
  readonly outDir: string;
  /** The home directory of the settings. */
  readonly home: string;
  readonly signal: AbortSignal;
  readonly index: FileIndex;
  readonly worker: ImageWorker;
  /** Every step of the plan, by id: this one and everything upstream of it are among them. */
  readonly steps: ReadonlyMap<string, FlatStep>;
  /** What the steps done before this one gave. */
  readonly results: Results;
  /** The title of the workflow. */
  readonly title: string;
  /** What the app's settings say for a Write-up line its step leaves empty; none, nothing. */
  readonly writeupDefaults?: WriteupDefaults | undefined;
  /** Says how far a long run is ("Measuring frames: 40 of 312"): the step's status line while it is being worked on. */
  readonly progress?: (message: string) => void;
}

/** What executes the steps of one tool. */
export interface Runner {
  /** False for a step whose result depends on more than its inputs and settings (Files reads a folder): it runs every time. */
  readonly cached?: boolean;
  /**
   * What the result depends on besides the tool, the settings and the files that arrive, for a tool that looks
   * further than its inputs (Write-up reads the steps upstream): anything `canonical` takes, made part of the
   * cache key.
   */
  identity?(context: Omit<RunContext, "outDir">): unknown;
  /**
   * The job the step is for the worker, for a tool that is done by one: what a real preview has the worker do on
   * a part of the image (realpreview.ts). `run` does this job and reads its answer.
   */
  job?(context: RunContext): Promise<WorkerJob>;
  run(context: RunContext): Promise<Produced>;
}

export interface Environment {
  /** The home directory. Throws (with a message for the user) when none is set. */
  home(): Promise<string>;
  /** The runner for a tool, if the engine has one. */
  runner(step: FlatStep): Runner | undefined;
  readonly worker: ImageWorker;
  /** The Write-up lines of the app's settings (RunContext.writeupDefaults), read once for each run; none, nothing. */
  writeupDefaults?(): Promise<WriteupDefaults>;
  /**
   * The slots the steps that have to run take turns in, shared by every generation (limiter.ts). Without one,
   * the steps of a plan run one at a time.
   */
  readonly limiter?: StepLimiter;
  /** How many steps may run at once (the setting): how many generations the queue has running at once. None: 1. */
  parallel?(): Promise<number>;
}

/**
 * `images`: the pictures of what a step that is done gave (previews.ts). `log`: the id of what was printed
 * while a step that has ended was done, if that is kept (stepLog). `outputs`: the id of what a step that is
 * done gave, if the cache keeps it (outputFile). `counts`: how many files a step that is done gave on each of
 * its outputs.
 * `results`: what the run of a step that is done measured, if its runner picked anything out (Produced).
 * `stretched`: of the ports of `images`, those whose picture was stretched for the screen (stretchedPictures).
 */
export type Report = (
  step: string,
  status: StepStatus,
  message: string | null,
  images?: StepImages,
  log?: string,
  outputs?: string,
  counts?: StepCounts,
  results?: StepResults,
  stretched?: readonly string[],
) => void;

/** A step of the plan failed. The step has been reported as `error` already. */
export class StepFailed extends Error {
  override readonly name = "StepFailed";
}

const isFileRef = isObject({ path: isString, hash: isString, name: isString, sidecar: isOption(isString) });
const isRecordFile = isObject({
  key: isString,
  tool: isString,
  outputs: isRecord(isArray(isFileRef)),
  /** The hashes of the files that arrived, by input port: what the cleanup goes by to know what was read (cachegc.ts). Absent in a record from before. */
  inputs: isOption(isRecord(isArray(isString))),
  message: isNullable(isString),
  /** Absent in a record from before these were kept, and for a run that measured nothing. */
  results: isOption(isStepResults),
  durationMs: isNumber,
  finishedAt: isNumber,
});
type StepRecord = ValidatedType<typeof isRecordFile>;

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Whether a file (and its sidecar, if it has one) is there. */
async function present(file: FileRef): Promise<boolean> {
  return (await exists(file.path)) && (file.sidecar === undefined || (await exists(file.sidecar)));
}

/** The record in an entry's directory, and whether every file it names is there (`whole`); undefined if it has none. */
async function readRecord(directory: string): Promise<{ readonly record: StepRecord; readonly whole: boolean } | undefined> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(join(directory, "record.json"), "utf8"));
  } catch {
    return undefined;
  }
  if (!isRecordFile(data)) return undefined;
  const there = await Promise.all(Object.values(data.outputs).flat().map(present));
  return { record: data, whole: there.every(Boolean) };
}

/** The record in an entry's directory if every file it names is there: what can be handed out. */
async function wholeRecord(directory: string): Promise<StepRecord | undefined> {
  const read = await readRecord(directory);
  return read?.whole === true ? read.record : undefined;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface Outcome {
  readonly status: "cached" | "completed" | "skipped";
  readonly outputs: Readonly<Record<string, readonly FileRef[]>>;
  readonly message: string | null;
  readonly results?: StepResults;
  /** The outputs id (outputsId), if the cache has a record of this. */
  readonly kept?: string;
  /** Of a step that came with a shared workflow: how many files it gave where it was run, and the pictures of those. */
  readonly counts?: StepCounts;
  readonly images?: StepImages;
}

/** What the engine remembers the header keywords of as soon as a step gives it (FileIndex.keywords): a Write-up reads them of steps whose files may since have been let go. */
const WITH_KEYWORDS = new Set([".fit", ".fits", ".fts"]);

/**
 * The id of what a step gave, by which the editor gets at its files (GenerationStep `outputs`): the cache key
 * and when the entry was written. The files of an entry never change, but an entry is written again when its
 * step is run again (RunOptions.rerun), and then it has another id: what the editor holds of the old one, and
 * what its browser keeps of the old files' addresses (which never expire), is not taken for the new.
 */
export function outputsId(key: string, writtenAt: number): string {
  return `${key}.${Math.max(0, Math.round(writtenAt)).toString(36)}`;
}

/** The cache key of an outputs id; also of a bare cache key, the id of a record made before ids had the time. */
export function cacheKeyOf(id: string): string | undefined {
  return /^([0-9a-f]{64})(?:\.[0-9a-z]{1,12})?$/.exec(id)?.[1];
}

interface Shared {
  readonly steps: ReadonlyMap<string, FlatStep>;
  readonly title: string;
  readonly writeupDefaults: WriteupDefaults | undefined;
  readonly root: string;
  readonly home: string;
  readonly index: FileIndex;
  readonly env: Environment;
  readonly signal: AbortSignal;
  readonly progress?: (message: string) => void;
  /** Whether this step is run again even if it is cached (RunOptions.rerun). */
  readonly rerun?: boolean;
  /** Makes the files of a step done before this one again, when the cache has let go of them: the step is done again (runPlan). */
  readonly remake: (id: string) => Promise<void>;
  /** The slots of the steps that run (limiter.ts), and whose turn it is among those that wait: the generation asked for first. */
  readonly limiter: StepLimiter;
  readonly priority: number;
  /** Told when the step has its slot and starts to run: only now is it being worked on. */
  readonly started: () => void;
  /** Whether no further step is to start (another of the plan failed): asked once the step has its slot. */
  readonly halted: () => boolean;
  /** Told that this step failed while it ran, while it still has its slot. */
  readonly broke: () => void;
}

/** A step that did not start because another of its plan had failed by the time its turn came. */
class Halted extends Error {}

/**
 * The cache entries being written just now, by directory: a step that two generations both come to (two targets
 * of one workflow share most of their steps) is run by the first, and the other waits and finds it cached.
 */
const beingMade = new Map<string, Promise<void>>();

/** Does `make` while nobody else is at work on `directory`, waiting for whoever is: in this process or another. */
async function alone<T>(directory: string, signal: AbortSignal, make: () => Promise<T>): Promise<T> {
  for (let other = beingMade.get(directory); other !== undefined; other = beingMade.get(directory)) {
    await other;
    signal.throwIfAborted();
  }
  let done = (): void => undefined;
  beingMade.set(
    directory,
    new Promise<void>((resolve) => {
      done = resolve;
    }),
  );
  try {
    const unlock = await lockEntry(directory, signal);
    try {
      return await make();
    } finally {
      await unlock();
    }
  } finally {
    beingMade.delete(directory);
    done();
  }
}

const isErrnoException = isObject({ code: isString });

/** How often a step whose entry another process is making looks whether it is done. */
const LOCK_POLL_MS = 250;

/**
 * Takes the entry `directory` (`<root>/cache/<key>`) for this process, waiting while another process has it, and
 * gives back what lets it go. Two servers on one home (a second instance, the tests, a dev server) may come to the
 * same step at once; the one that starts second would empty the entry under the other, whose programs then find
 * their working folders gone ("No such file or directory" from Siril's save). The lock is a folder of its own,
 * `<root>/locks/<key>` (made atomically by mkdir, outside the cache so that neither the cache's collector nor the
 * compactor meets it), holding the owner's process id; one whose owner is no longer running is taken over.
 */
async function lockEntry(directory: string, signal: AbortSignal): Promise<() => Promise<void>> {
  const locks = join(dirname(dirname(directory)), "locks");
  const lock = join(locks, basename(directory));
  const owner = join(lock, "pid");
  await mkdir(locks, { recursive: true });
  for (;;) {
    signal.throwIfAborted();
    try {
      await mkdir(lock);
      await writeFile(owner, String(process.pid));
      return async () => {
        await rm(lock, { recursive: true, force: true });
      };
    } catch (err) {
      if (!isErrnoException(err) || err.code !== "EEXIST") throw err;
    }
    const pid = Number(await readFile(owner, "utf8").catch(() => ""));
    // (a lock without its id yet is one being taken just now; one whose owner is gone is let go)
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && !running(pid)) {
      await rm(lock, { recursive: true, force: true });
      continue;
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
  }
}

/** Whether a process with this id is running. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return isErrnoException(err) && err.code === "EPERM";
  }
}

const CONSOLE_LOG = "console.log";

/**
 * What Siril and the other programs printed while the worker did the step with this cache key, in the engine
 * directory `root`, if that is still there. A step that failed has one too, until it is tried again.
 */
export async function stepLog(root: string, key: string): Promise<string | undefined> {
  if (!/^[0-9a-f]{64}$/.test(key)) return undefined;
  try {
    return await readFile(join(root, "cache", key, CONSOLE_LOG), "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The one file that the step with these outputs (outputsId) gave on an output port, in the engine directory `root`: the
 * file itself, where a picture (previews.ts) is a small rendering of it. Undefined if there is no such record
 * (any more), or the step gave nothing there, or a set.
 */
export async function outputFile(root: string, id: string, port: string): Promise<string | undefined> {
  const key = cacheKeyOf(id);
  if (key === undefined) return undefined;
  const directory = join(root, "cache", key);
  const record = await wholeRecord(directory);
  if (record) await touchEntry(directory);
  const files = record && Object.hasOwn(record.outputs, port) ? record.outputs[port] : undefined;
  return files?.length === 1 ? files[0]?.path : undefined;
}

/**
 * All the files that the step with these outputs (outputsId) gave on an output port, in the engine directory `root`.
 * Undefined if there is no such record (any more), or the step has no such output.
 */
export async function outputFiles(root: string, id: string, port: string): Promise<readonly FileRef[] | undefined> {
  const key = cacheKeyOf(id);
  if (key === undefined) return undefined;
  const directory = join(root, "cache", key);
  const record = await wholeRecord(directory);
  if (record) await touchEntry(directory);
  return record && Object.hasOwn(record.outputs, port) ? record.outputs[port] : undefined;
}

/**
 * All that the step with these outputs (outputsId) gave on an output port, in the engine directory `root`, whether
 * the files are still there or the cache has let go of them: their names and hashes. Undefined if there is no
 * such record (any more), or the step has no such output.
 */
export async function recordedFiles(root: string, id: string, port: string): Promise<readonly FileRef[] | undefined> {
  const key = cacheKeyOf(id);
  if (key === undefined) return undefined;
  const record = (await readRecord(join(root, "cache", key)))?.record;
  return record && Object.hasOwn(record.outputs, port) ? record.outputs[port] : undefined;
}

/**
 * A file with this content hash among everything the cache holds, if any: for an image known only by its hash
 * (the id of its picture) whose picture has no source noted (previews.ts pictureSource). Reads every record,
 * so it is for the rare case.
 */
export async function cachedFileByHash(root: string, hash: string): Promise<FileRef | undefined> {
  let keys: string[];
  try {
    keys = await readdir(join(root, "cache"));
  } catch {
    return undefined;
  }
  for (const key of keys) {
    const record = (await readRecord(join(root, "cache", key)))?.record;
    const file =
      record &&
      Object.values(record.outputs)
        .flat()
        .find((candidate) => candidate.hash === hash);
    // (a record whose files were let go names it still)
    if (file && (await present(file))) return file;
  }
  return undefined;
}

/** The id of the tool of the step with these outputs (outputsId), in the engine directory `root`, if its record is still there. */
export async function outputsTool(root: string, id: string): Promise<string | undefined> {
  const key = cacheKeyOf(id);
  if (key === undefined) return undefined;
  return (await readRecord(join(root, "cache", key)))?.record.tool;
}

/** What the steps done so far give by output port, by step. */
export type Results = ReadonlyMap<string, Readonly<Record<string, readonly FileRef[]>>>;

/** The steps whose files arrive at `step` and are not all there (the cache let go of them), each once. */
async function sourcesMissing(step: FlatStep, inputs: Readonly<Record<string, readonly FileRef[]>>, results: Results): Promise<string[]> {
  const missing = new Set<string>();
  for (const [port, files] of Object.entries(inputs)) {
    const there = await Promise.all(files.map(present));
    if (there.every(Boolean)) continue;
    for (const source of step.inputs[port] ?? []) {
      const gave = results.get(source.step)?.[source.port] ?? [];
      if (!(await Promise.all(gave.map(present))).every(Boolean)) missing.add(source.step);
    }
  }
  return [...missing];
}

/** The files that arrive on one input of a step, each once, sorted by hash. */
export function arrivingOn(step: FlatStep, port: string, results: Results): FileRef[] {
  return uniqueByHash((step.inputs[port] ?? []).flatMap((source) => results.get(source.step)?.[source.port] ?? []));
}

/**
 * `at.key` is set to the step's cache key as soon as it is known, so that it is there when the step fails too.
 * `at.release` is set when the step was run: the way to give its slot back, which whoever called does once
 * what follows the run is done (its pictures).
 * `whole`: what the step gave is wanted as files, not only by their hashes: a record whose files were let go
 * is not enough then (the step is done again). `remade`: the files that arrive were made again for it already.
 */
async function runStep(
  step: FlatStep,
  results: Results,
  shared: Shared,
  at: { key?: string; release?: () => void },
  whole: boolean,
  remade = false,
): Promise<Outcome> {
  // A step that came with a shared workflow is not run, whatever arrives: it gives the files that came with it,
  // and says what its run gave where the workflow was made (docs/sharing.md).
  const imported = step.node.imported;
  if (imported !== undefined) {
    return {
      status: imported.status === "skipped" ? "skipped" : "cached",
      outputs: await importedOutputs(shared.root, step, shared.index, shared.signal, true, shared.progress),
      message: imported.message,
      // (sound: a copy of what the document holds, which nobody changes, as what the engine hands on)
      ...(imported.results === undefined ? {} : { results: structuredClone(imported.results) as StepResults }),
      counts: imported.counts,
      images: imported.images ?? {},
    };
  }
  const inputs: Record<string, FileRef[]> = {};
  for (const port of step.tool.inputs) {
    const arriving = arrivingOn(step, port.id, results);
    if (arriving.length === 0) {
      if (port.optional === true) continue;
      const connected = (step.inputs[port.id] ?? []).length > 0;
      return {
        status: "skipped",
        outputs: {},
        message: connected ? `Nothing arrives on “${port.label}”` : `Nothing is connected to “${port.label}”`,
      };
    }
    // (a mappable input that a set arrives on takes all of it: the step is run on each, FlatStep.mapped)
    if (port.kind === "file" && arriving.length > 1 && port.id !== step.mapped) {
      throw new Error(`“${port.label}” takes one file, and ${arriving.length} arrive`);
    }
    inputs[port.id] = arriving;
  }

  const runner = shared.env.runner(step);
  if (!runner) throw new Error(`${step.tool.name} steps cannot be run yet: the execution engine has no implementation for this tool`);

  const params: Readonly<Record<string, unknown>> = step.node.params;
  const context = {
    step,
    params,
    inputs,
    home: shared.home,
    signal: shared.signal,
    index: shared.index,
    worker: shared.env.worker,
    steps: shared.steps,
    results,
    title: shared.title,
    writeupDefaults: shared.writeupDefaults,
    ...(shared.progress === undefined ? {} : { progress: shared.progress }),
  };
  const identity: unknown = runner.identity?.(context);
  const readExtras = extrasMade(step.tool.id, step.read ?? []).flatMap((extra) => (extra.made === "read" ? [extra.port] : []));
  const key = sha256(
    canonical({
      engine: ENGINE_VERSION,
      tool: step.tool.id,
      version: step.tool.version,
      // how this app runs the tool (shared/src/tool/revisions.ts; left out for one with none: the keys stay)
      ...revisionPart(step.tool.id),
      // (a setting gained since steps were cached is left out at the value that does what they did: the keys stay)
      params: keyedParams(step.tool.id, params),
      inputs: Object.fromEntries(Object.entries(inputs).map(([port, files]) => [port, files.map((file) => file.hash)])),
      // (left out, not null, for a runner that has none: the keys of what is cached already stay what they are)
      ...(identity === undefined ? {} : { identity }),
      // run over a set: what it gives is a set even of one file, named after the frames (left out for a step run once)
      ...(step.mapped === undefined ? {} : { over: step.mapped }),
      // the outputs made only for a line that leaves them (shared/src/tool/outputs.ts; left out where there are none)
      ...(readExtras.length === 0 ? {} : { extras: readExtras }),
    }),
  );
  at.key = key;
  const directory = join(shared.root, "cache", key);
  const cached = runner.cached !== false;
  if (cached) {
    // (a step to be run again has its entry replaced, as one that failed has)
    const read = shared.rerun === true ? undefined : await readRecord(directory);
    if (read && (read.whole || !whole)) {
      const { record } = read;
      await touchEntry(directory);
      return {
        status: "cached",
        outputs: record.outputs,
        message: record.message,
        ...(record.results === undefined ? {} : { results: record.results }),
        kept: outputsId(key, record.finishedAt),
      };
    }
  }

  // It is done now, so what arrives has to be there as files: the steps that gave what the cache let go of are
  // done again first, and then everything is looked at once more (the same files, so the same key, which may be
  // cached as a whole after all: a step that gives files another one wrote, as Pick one frame does).
  const missing = await sourcesMissing(step, inputs, results);
  if (missing.length > 0) {
    if (remade) {
      const names = missing.map((id) => shared.steps.get(id)?.label ?? id).join(", ");
      if (missing.every((id) => shared.steps.get(id)?.node.imported !== undefined))
        throw new Error(`What arrives here did not come with this workflow, which was shared without its frames (${names})`);
      throw new Error(`What arrives here could not be made again (${names})`);
    }
    for (const id of missing) await shared.remake(id);
    return runStep(step, results, shared, at, whole, true);
  }
  // One at a time on an entry, whichever generation it is of: whoever waited looks again, and finds what the
  // other made (unless this step is to be run again whatever is there).
  const make = async (): Promise<Outcome> => {
    if (cached && shared.rerun !== true) {
      const read = await readRecord(directory);
      if (read && (read.whole || !whole)) {
        const { record } = read;
        await touchEntry(directory);
        return {
          status: "cached",
          outputs: record.outputs,
          message: record.message,
          ...(record.results === undefined ? {} : { results: record.results }),
          kept: outputsId(key, record.finishedAt),
        };
      }
    }
    // (a slot is taken inside, never held while waiting for another's entry: that one may be waiting for a slot)
    // (a tool that takes the graphics processor for itself waits for the other step that has it: gpu.ts)
    const release = await shared.limiter.acquire(shared.priority, shared.signal, heavyGpuTool(step.tool.id) ? GPU : undefined);
    try {
      if (shared.halted()) throw new Halted();
      shared.started();
      const outcome = await run();
      // kept until its pictures are made too (runPlan gives it back): they are jobs of the worker as the step
      // was, and are done in its slot
      at.release = release;
      return outcome;
    } catch (err) {
      // (said before the slot is given back: whoever gets it next is not to start)
      if (!(err instanceof Halted)) shared.broke();
      release();
      throw err;
    }
  };
  const run = async (): Promise<Outcome> => {
    if (cached) {
      // what a run that failed or was stopped left behind, or a record whose files were let go
      await rm(directory, { recursive: true, force: true });
      await mkdir(join(directory, "files"), { recursive: true });
    }

    const started = Date.now();
    const produced = await runner.run({ ...context, outDir: join(directory, "files") });
    const outputs: Record<string, FileRef[]> = {};
    for (const [port, files] of Object.entries(produced.outputs)) outputs[port] = await shared.index.refs(files, shared.signal);
    // (read now, while the files are there: a Write-up downstream reads them by hash, maybe after they were let go)
    for (const file of Object.values(outputs).flat())
      if (WITH_KEYWORDS.has(extname(file.path).toLowerCase())) await shared.index.keywords(file).catch(() => undefined);
    const message = produced.message ?? null;
    const measured = produced.results;
    const finishedAt = Date.now();
    if (cached) {
      const record: StepRecord = {
        key,
        tool: step.tool.id,
        outputs,
        inputs: Object.fromEntries(Object.entries(inputs).map(([port, files]) => [port, files.map((file) => file.hash)])),
        message,
        ...(measured === undefined ? {} : { results: measured }),
        durationMs: finishedAt - started,
        finishedAt,
      };
      await writeFileAtomic(join(directory, "record.json"), JSON.stringify(record, null, 1), { durable: false }); // (a record that is lost is a step done again)
      await touchEntry(directory);
    }
    return {
      status: "completed",
      outputs,
      message,
      ...(measured === undefined ? {} : { results: measured }),
      ...(cached ? { kept: outputsId(key, finishedAt) } : {}),
    };
  };
  return cached ? alone(directory, shared.signal, make) : make();
}

export interface RunOptions {
  /** The ids of the steps that are run again even if they are cached, their cache entries replaced. */
  readonly rerun?: ReadonlySet<string>;
  /** Whose turn it is when steps of several plans wait for a slot: the lower goes first (the generation asked for first). */
  readonly priority?: number;
}

/**
 * Does the steps of `plan`, each once the steps it reads are done, as many at once as the slots allow
 * (Environment.limiter; one at a time without), telling `report` as each starts and ends. When a step fails
 * (StepFailed, after reporting it) no further step starts, those at work are left to finish (what they give is
 * cached), and then the first failure is thrown; when `signal` aborts, its reason is. Returns what each step gave.
 */
export async function runPlan(
  plan: Plan,
  env: Environment,
  report: Report,
  signal: AbortSignal,
  options: RunOptions = {},
): Promise<Results> {
  const home = await env.home();
  const writeupDefaults = await env.writeupDefaults?.();
  const root = join(home, ENGINE_DIRECTORY);
  const index = fileIndex(join(root, "index"));
  const limiter = env.limiter ?? new StepLimiter();
  const priority = options.priority ?? 0;
  /** The first step that failed, and whether one has (known a moment sooner): no other starts after it. */
  let failed: StepFailed | undefined;
  let halting = false;
  const results = new Map<string, Readonly<Record<string, readonly FileRef[]>>>();
  // what the workflow says of its images: linear or stretched (the plan holds every step upstream of its own)
  const steps = new Map(plan.steps.map((step) => [step.id, step]));
  const kinds = linearities(steps);
  // (and a set of files is not brought to an input that takes one file: shared/src/workflow/kinds.ts)
  const mistakes = [...flatKindIssues(steps), ...linearityIssues(steps, kinds)];
  // what a generation is for: what nothing else in the plan reads, which is wanted as files
  const read = new Set(plan.steps.flatMap((step) => Object.values(step.inputs).flatMap((sources) => sources.map((source) => source.step))));
  /** Does one step (again, for `remake`), tells `report`, and keeps what it gave in `results`. Throws StepFailed when it fails. */
  const attempt = async (step: FlatStep, whole: boolean, again: boolean): Promise<void> => {
    const at: { key?: string; release?: () => void } = {};
    const log = async (): Promise<string | undefined> =>
      at.key !== undefined && (await exists(join(root, "cache", at.key, CONSOLE_LOG))) ? at.key : undefined;
    try {
      // a tool is not run on the kind of image it is not made for
      const mistake = mistakes.find((issue) => issue.step === step.id);
      if (mistake) throw new Error(mistake.message);
      const progress = (message: string): void => report(step.id, "working", message);
      const outcome = await runStep(
        step,
        results,
        {
          steps,
          title: plan.title,
          writeupDefaults,
          root,
          home,
          index,
          env,
          signal,
          progress,
          rerun: !again && options.rerun?.has(step.id) === true,
          remake: (id) => {
            const source = steps.get(id);
            return source ? attempt(source, true, true) : Promise.resolve();
          },
          limiter,
          priority,
          started: () => report(step.id, "working", again ? "Making its files again: the cache had let go of them" : null),
          halted: () => halting,
          broke: () => {
            halting = true;
          },
        },
        at,
        whole,
      );
      results.set(step.id, outcome.outputs);
      const arriving = step.tool.inputs.filter((port) => port.kind === "file").flatMap((port) => arrivingOn(step, port.id, results));
      const made = await previewsOf(
        step,
        outcome.outputs,
        // (by port: a mask or a map is shown as it is, whatever the step's image is)
        {
          arriving,
          kinds: Object.fromEntries(
            step.tool.outputs.map((port) => [port.id, pictureKindOn(steps, kinds, { step: step.id, port: port.id })]),
          ),
        },
        { root, worker: env.worker, signal },
      );
      // (a step of a shared workflow shows the pictures that came with it, of what did not come as files too)
      const images = { ...outcome.images, ...made };
      const counts =
        outcome.counts ?? Object.fromEntries(step.tool.outputs.map((port) => [port.id, outcome.outputs[port.id]?.length ?? 0]));
      const stretched = await stretchedPictures(root, images);
      report(step.id, outcome.status, outcome.message, images, await log(), outcome.kept, counts, outcome.results, stretched);
    } catch (err) {
      if (signal.aborted) throw signal.reason;
      // (a step after this one that failed because this one did says so itself: this one has been reported;
      // and one that never started says nothing)
      if (err instanceof StepFailed || err instanceof Halted) throw err;
      report(step.id, "error", errorMessage(err), undefined, await log());
      halting = true;
      failed ??= new StepFailed(`${step.label}: ${errorMessage(err)}`, { cause: err });
      throw failed;
    } finally {
      at.release?.();
      await index.flush();
    }
  };
  // Each step waits for the steps it reads (the plan lists those before it) and then for a slot, if it has to run.
  const done = new Map<string, Promise<void>>();
  for (const step of plan.steps) {
    const sources = [...new Set(Object.values(step.inputs).flatMap((lines) => lines.map((line) => line.step)))];
    const ending = (async (): Promise<void> => {
      await Promise.all(sources.map((id) => done.get(id)));
      signal.throwIfAborted();
      if (halting) throw new Halted();
      await attempt(step, !read.has(step.id), false);
    })();
    // (looked at below, all of them at once)
    ending.catch(() => undefined);
    done.set(step.id, ending);
  }
  await Promise.allSettled(done.values());
  signal.throwIfAborted();
  if (failed) throw failed;
  return results;
}
