// The engine's worker: what does the work of a step that touches pixels.
//
// One job is one process: the Python worker of this app (server/worker/main.py), started for the job with a
// file that describes it and ended when it has written its answer. The worker does what is the app's own
// arithmetic itself and starts the programs that do the rest: Siril for every step that is Siril commands and
// for calibrating, registering and stacking, StarNet through Siril, RC Astro's command line tool. Nothing is
// kept running between jobs, so there is nothing to keep alive, to restart or to be left behind: Siril starts
// in a fraction of a second, and a job that is cancelled is its processes killed.
//
// The two sides talk through two files in a temporary directory:
//   request.json   written here: { job, env } (the job, and where Siril and the other programs are);
//   result.json    written by the worker when the job is done: { ok: true, outputs, message, results? } or
//                  { ok: false, error }.
// What Siril and the others print goes to the job's `log`.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isArray,
  isEqual,
  isNullable,
  isObject,
  isOption,
  isRecord,
  isSome,
  isString,
  isUnknown,
  type ValidatedType,
} from "@fasterism/shared/validator";
import { heavyGpuJob } from "./gpu.ts";

/** One thing for the worker to do: an operation of server/worker (ops*.py), and what it works on. */
export interface WorkerJob {
  /** The name of the operation: "siril" (a step that is Siril commands), "calibrate", "stack", or one of the app's own tools. */
  readonly op: string;
  /** The id of the tool the job is a step of, where it is one: what says which jobs take the graphics processor for themselves (gpu.ts). */
  readonly tool?: string;
  /** What to call the files of this job: letters, digits and underscores. */
  readonly name: string;
  /** The step's settings. */
  readonly params: Readonly<Record<string, unknown>>;
  /** By input port id. */
  readonly inputs: Readonly<Record<string, readonly { readonly path: string; readonly sidecar?: string; readonly hash?: string }[]>>;
  readonly outDir: string;
  /** Where to write what Siril and the other programs printed during the job. */
  readonly log: string;
  /** Whatever else the operation needs. */
  readonly options?: Readonly<Record<string, unknown>>;
  /** The mask on `in_mask` is used inverted (the step's "Invert mask", tool/mask.ts); absent when not. */
  readonly maskInverted?: true;
  /**
   * The input the step is run over (FlatStep.mapped, shared/src/workflow/kinds.ts): the operation is done once
   * for each file on it, as if that file alone had arrived, and every output gives what all of them gave.
   */
  readonly map?: string;
}

const isJobResult = isSome(
  isObject({
    ok: isEqual(true),
    /** By output port id. */
    outputs: isRecord(isArray(isObject({ path: isString, sidecar: isOption(isString) }))),
    message: isNullable(isString),
    /**
     * What the operation measured, as a step's results (shared/src/execution/results.ts). Checked by whoever
     * uses it (runners.ts inWorker), so that a measurement it cannot read never fails the job.
     */
    results: isOption(isUnknown),
  }),
  isObject({ ok: isEqual(false), error: isString }),
);
export type WorkerOutputs = Extract<ValidatedType<typeof isJobResult>, { ok: true }>;

export interface ImageWorker {
  /**
   * Does one job. Rejects with the worker's error, or the signal's reason when aborted (its processes are then
   * killed). `unlessDropped`, for a job that is not worth doing once it is no longer wanted (a preview that a
   * later one took the place of): aborting it takes the job out of the queue, rejecting with its reason, as
   * long as it has not been started; once it has, the job is done to the end.
   */
  run(job: WorkerJob, signal: AbortSignal, unlessDropped?: AbortSignal): Promise<WorkerOutputs>;
  /** Ends what is running, if anything is. */
  stop(): Promise<void>;
}

export class WorkerError extends Error {
  override readonly name = "WorkerError";
}

/** A path with forward slashes, as Siril's commands and the worker take it on every system. */
export const toPosix = (path: string): string => path.replaceAll("\\", "/");
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Where the programs are that a job is done with: what the worker is told beside the job (`env`). */
export interface WorkerEnvironment {
  /** The Python that runs the worker: the one of the app's own environment (python.ts). */
  readonly python: string;
  /** Siril's command line program (siril-cli). */
  readonly siril: string;
  /** The configuration file Siril is run with: the app's own, so that the user's Siril is left as it is (sirilconfig.ts). */
  readonly sirilIni: string;
  /** RC Astro's command line tool, if it is installed. */
  readonly rcastro?: string;
  /** StarNet's command line program, if Siril is set up with one. */
  readonly starnet?: string;
  /** How many threads Siril may use for one job; absent: all of them. */
  readonly threads?: number;
}

/** The worker's entry point, beside the server's sources and beside its compiled files alike. */
export const WORKER_SCRIPT = fileURLToPath(new URL("../../worker/main.py", import.meta.url));

/** How long a cancelled job has to end by itself before it is killed: the longest Siril's Python is waited for to start (server/worker/sirilcli.py), and more. */
const GRACE = 30_000;

export interface WorkerOptions {
  /** Where the programs are, asked for each job: the settings may have changed since the last one. */
  environment: () => Promise<WorkerEnvironment>;
  /**
   * The command a job is done by, in place of `<python> main.py`: the request file's path is added to it.
   * What makes the worker something else than the real one, in the tests.
   */
  command?: readonly string[];
}

/** Does each job in a process of its own, as many at once as it is asked to. */
export class LocalWorker implements ImageWorker {
  readonly #options: WorkerOptions;
  readonly #running = new Set<AbortController>();

  constructor(options: WorkerOptions) {
    this.#options = options;
  }

  async run(job: WorkerJob, signal: AbortSignal, unlessDropped?: AbortSignal): Promise<WorkerOutputs> {
    signal.throwIfAborted();
    unlessDropped?.throwIfAborted();
    const env = await this.#options.environment();
    const directory = await mkdtemp(join(tmpdir(), "fasterism-job-"));
    const stopped = new AbortController();
    this.#running.add(stopped);
    try {
      const request = join(directory, "request.json");
      await writeFile(request, JSON.stringify({ job, env }));
      const command = this.#options.command ?? [env.python, WORKER_SCRIPT];
      const [program, ...first] = command;
      if (program === undefined) throw new WorkerError("no command to run the worker with");
      const said = await this.#spawn(program, [...first, request], AbortSignal.any([signal, stopped.signal]));
      let text: string;
      try {
        text = await readFile(join(directory, "result.json"), "utf8");
      } catch {
        signal.throwIfAborted();
        throw new WorkerError(`The worker ended without an answer${said === "" ? "" : `: ${said}`}`);
      }
      let result: unknown;
      try {
        result = JSON.parse(text);
      } catch {
        throw new WorkerError("The worker gave an answer that could not be read");
      }
      if (!isJobResult(result)) throw new WorkerError("The worker gave an answer that could not be read");
      if (!result.ok) throw new WorkerError(result.error);
      return result;
    } finally {
      this.#running.delete(stopped);
      await rm(directory, { recursive: true, force: true });
    }
  }

  /** Runs the worker to its end. Resolves with the last of what it wrote to its error stream; rejects with the signal's reason when aborted. */
  #spawn(program: string, args: readonly string[], signal: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
      // (a process group of its own: what the worker started is killed with it)
      const child = spawn(program, args, {
        stdio: ["ignore", "ignore", "pipe"],
        detached: process.platform !== "win32",
        windowsHide: true,
      });
      let said = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        said = (said + chunk).slice(-2000);
      });
      const kill = (): void => {
        try {
          if (child.pid !== undefined && process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      // (a cancelled job is told first, and ends the Sirils it runs only once each is past the start of its own
      // Python, which macOS kills with a crash report if its Siril is gone as it starts: server/worker/sirilcli.py;
      // what it leaves is killed when it has ended, or after GRACE if it does not)
      let grace: NodeJS.Timeout | undefined;
      const cancel = (): void => {
        if (process.platform === "win32" || child.pid === undefined) return kill();
        try {
          child.kill("SIGTERM");
        } catch {
          return kill();
        }
        grace = setTimeout(kill, GRACE);
      };
      signal.addEventListener("abort", cancel, { once: true });
      child.on("error", (error) => {
        signal.removeEventListener("abort", cancel);
        clearTimeout(grace);
        reject(new WorkerError(`The worker could not be started (${program}): ${error.message}`));
      });
      child.on("close", () => {
        signal.removeEventListener("abort", cancel);
        clearTimeout(grace);
        if (signal.aborted) {
          kill();
          reject(signal.reason instanceof Error ? signal.reason : new WorkerError("stopped"));
        } else resolve(said.trim().split("\n").slice(-3).join(" "));
      });
    });
  }

  stop(): Promise<void> {
    for (const running of this.#running) running.abort(new WorkerError("The server is stopping"));
    return Promise.resolve();
  }
}

interface PoolWaiting {
  readonly start: () => void;
  /** Somebody is looking at it (a preview: `unlessDropped`): before the steps that wait. */
  readonly first: boolean;
}

/**
 * Jobs side by side, as many as `max` says (asked for each job: the setting may have changed): what runs steps
 * at once (docs/engine.md, "Steps at once"). A job that finds no room waits for the first to end, a preview (a
 * job with `unlessDropped`) before the steps. And of the jobs that take the graphics processor for themselves
 * (gpu.ts) one runs at a time, whatever `max` says.
 */
export class WorkerPool implements ImageWorker {
  readonly #worker: ImageWorker;
  readonly #max: () => Promise<number> | number;
  #busy = 0;
  #waiting: PoolWaiting[] = [];
  /** The end of the last job that takes the graphics processor for itself (gpu.ts): the next one's turn. */
  #gpu: Promise<void> = Promise.resolve();

  constructor(worker: ImageWorker, max: () => Promise<number> | number = () => 1) {
    this.#worker = worker;
    this.#max = max;
  }

  /** Whether no job is at work or waiting for a place (a step, a real preview, a measurement): what the compactor waits for (compactor.ts). */
  get idle(): boolean {
    return this.#busy === 0 && this.#waiting.length === 0;
  }

  async run(job: WorkerJob, signal: AbortSignal, unlessDropped?: AbortSignal): Promise<WorkerOutputs> {
    signal.throwIfAborted();
    unlessDropped?.throwIfAborted();
    if (!heavyGpuJob(job)) return this.#run(job, signal, unlessDropped);
    // One at a time on the graphics processor (gpu.ts): it waits here, before it has a place, for the job of
    // that kind before it to end, however that ends.
    const before = this.#gpu;
    let done = (): void => undefined;
    this.#gpu = new Promise((resolve) => {
      done = resolve;
    });
    try {
      await before;
      signal.throwIfAborted();
      unlessDropped?.throwIfAborted();
      return await this.#run(job, signal, unlessDropped);
    } finally {
      done();
    }
  }

  async #run(job: WorkerJob, signal: AbortSignal, unlessDropped?: AbortSignal): Promise<WorkerOutputs> {
    await this.#acquire(unlessDropped !== undefined, signal, unlessDropped);
    try {
      return await this.#worker.run(job, signal);
    } finally {
      this.#release();
    }
  }

  async #acquire(first: boolean, signal: AbortSignal, unlessDropped?: AbortSignal): Promise<void> {
    let max = 1;
    try {
      const asked = await this.#max();
      if (Number.isFinite(asked)) max = Math.max(1, Math.floor(asked));
    } catch {
      // (settings that cannot be read just now: one at a time)
    }
    if (this.#busy < max) {
      this.#busy++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const gone = (): void => {
        this.#waiting = this.#waiting.filter((other) => other !== waiting);
        signal.removeEventListener("abort", gone);
        unlessDropped?.removeEventListener("abort", gone);
        const reason: unknown = signal.aborted ? signal.reason : unlessDropped?.reason;
        reject(reason instanceof Error ? reason : new WorkerError("stopped"));
      };
      const waiting: PoolWaiting = {
        first,
        start: () => {
          signal.removeEventListener("abort", gone);
          unlessDropped?.removeEventListener("abort", gone);
          resolve();
        },
      };
      signal.addEventListener("abort", gone, { once: true });
      unlessDropped?.addEventListener("abort", gone, { once: true });
      this.#waiting.push(waiting);
    });
  }

  #release(): void {
    const next = this.#waiting.find((waiting) => waiting.first) ?? this.#waiting[0];
    if (next) {
      // (the place goes straight to the one that waited)
      this.#waiting = this.#waiting.filter((waiting) => waiting !== next);
      next.start();
      return;
    }
    this.#busy--;
  }

  stop(): Promise<void> {
    return this.#worker.stop();
  }
}
