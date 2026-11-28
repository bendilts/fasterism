// The generations: the queue of what is to be generated and the history of what was. This is the one place
// that state lives. The editor holds none of it: it shows what it is sent (a snapshot when it connects, then
// every change), so a page that is reloaded, or a second window, shows the same thing, a running generation
// included.
//
// As many generations run at once as steps may (the setting, Environment.parallel; one where there is none), the
// rest wait in the order they were asked for. Those that run share the slots of the steps (limiter.ts): the
// steps of the one asked for first go first, and the later ones fill what it leaves free. Two that come to the
// same step do it once (engine.ts, `alone`).
import { randomUUID } from "node:crypto";
import { fingerprints } from "@fasterism/shared/execution/fingerprint";
import { flatten, planFor, PlanError, type FlatStep, type Plan } from "@fasterism/shared/execution/plan";
import {
  isFinished,
  isOutcome,
  type Generation,
  type GenerationEvent,
  type GenerationStep,
  type StepRecord,
} from "@fasterism/shared/generation";
import type { NodeId } from "@fasterism/shared/workflow/ids";
import type { Workflow } from "@fasterism/shared/workflow/workflow";
import { errorMessage, runPlan, StepFailed, type Environment, type Results } from "./engine.ts";

interface Entry {
  generation: Generation;
  readonly plan: Plan;
  readonly abort: AbortController;
  /** The steps of the plan that are run again even if they are cached (RunOptions.rerun). */
  readonly rerun?: ReadonlySet<string>;
  /**
   * What to do with what the steps gave, once they are all done; the generation is not complete before it is,
   * and fails if it does. It is handed the signal that cancelling the generation aborts, for whatever of it
   * takes long.
   */
  readonly then?: (results: Results, signal: AbortSignal) => Promise<void>;
  /** Told how the generation ended. */
  readonly ended?: (status: "completed" | "error" | "cancelled", error: string | null) => void;
  /** In the order asked for: whose steps go first when several generations run (RunOptions.priority). */
  readonly order: number;
}

class Cancelled extends Error {}

/** Where the queue says how each attempt at a step ended (statuses.ts). */
export interface StatusSink {
  /** Resolves once it is written (or could not be: it never rejects). The generation ends after its steps' are. */
  record(fingerprint: string, record: StepRecord): Promise<void>;
}

export class GenerationQueue {
  readonly #env: Environment;
  readonly #now: () => number;
  readonly #statuses: StatusSink | undefined;
  /** Oldest first. */
  #entries: Entry[] = [];
  /** How many generations run now. */
  #running = 0;
  /** Whether queued generations are being started just now (one such pass at a time). */
  #starting = false;
  #order = 0;
  readonly #listeners = new Set<(event: GenerationEvent) => void>();
  readonly #idle = new Set<() => void>();

  constructor(env: Environment, now: () => number = Date.now, statuses?: StatusSink) {
    this.#env = env;
    this.#now = now;
    this.#statuses = statuses;
  }

  /** Every generation, newest first. */
  list(): Generation[] {
    return this.#entries.map((entry) => entry.generation).reverse();
  }

  /** Whether a generation is running (the cache is not cleaned up then: cachegc.ts). */
  get busy(): boolean {
    return this.#running > 0;
  }

  /** Whether no generation is running and none waits to: what the compactor waits for (compactor.ts). */
  get idle(): boolean {
    return this.#running === 0 && !this.#entries.some((entry) => entry.generation.status === "queued");
  }

  /** Calls `listener` each time the last generation queued has ended. Returns the way to stop. */
  onIdle(listener: () => void): () => void {
    this.#idle.add(listener);
    return () => this.#idle.delete(listener);
  }

  snapshot(): GenerationEvent {
    return { type: "snapshot", now: this.#now(), generations: this.list() };
  }

  /** Calls `listener` with every change from now on. Returns the way to stop. */
  subscribe(listener: (event: GenerationEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Queues one generation per target, in the order given. The plan of each is made now, from the workflow as
   * it is now. Throws PlanError, and queues nothing, if a target is not a step of the workflow. The steps of
   * `rerun` (paths; a composite is every step inside it) are run again even if they are cached. `file` is where
   * the workflow is in the library, if it was said (Generation.file).
   */
  enqueue(
    workflow: Workflow,
    targets: readonly (readonly NodeId[])[],
    rerun: readonly (readonly NodeId[])[] = [],
    file?: string,
  ): Generation[] {
    const flat = flatten(workflow);
    const prints = fingerprints(flat);
    const again = rerun.map((path) => path.join("/"));
    const entries = targets.map((path) => {
      const plan = planFor(workflow, path, flat);
      const ids = plan.steps.filter((step) => again.some((id) => step.id === id || step.id.startsWith(`${id}/`))).map((step) => step.id);
      const entry = this.#entry(workflow, path, plan, prints, file);
      return ids.length > 0 ? { ...entry, rerun: new Set(ids) } : entry;
    });
    for (const entry of entries) {
      this.#entries.push(entry);
      this.#changed(entry);
    }
    void this.#work();
    return entries.map((entry) => entry.generation);
  }

  /**
   * Generates everything one step reads, but not the step, and hands `then` the step and what its inputs
   * receive: what "Open in Siril" needs (generationsapi.ts, open.ts). It is a generation like any other, in the
   * queue and the history, named after the step; a step that reads nothing needs none. Resolves when `then`
   * has; rejects with why it never got there (a step failed, the generation was cancelled) or with what `then`
   * threw.
   * `then` is given a signal that aborts when the generation is cancelled, which it can be for as long as
   * `then` is at work.
   * Throws PlanError if the target is not one step that does something (a composite, an Input).
   */
  inputsOf(
    workflow: Workflow,
    path: readonly NodeId[],
    then: (step: FlatStep, results: Results, signal: AbortSignal) => Promise<void>,
    file?: string,
  ): Promise<void> {
    const flat = flatten(workflow);
    const target = flat.get(path.join("/"));
    if (!target) throw new PlanError(`${path.join("/")} is not a step with settings of its own`);
    const whole = planFor(workflow, path, flat);
    const plan: Plan = { ...whole, label: `Inputs of ${whole.label}`, steps: whole.steps.filter((step) => step.id !== target.id) };
    // (no generation, so nothing to cancel it by)
    if (plan.steps.length === 0) return then(target, new Map(), new AbortController().signal);
    return new Promise((resolve, reject) => {
      // (what `then` threw, if it did: the caller is given it as it was, a PlanError still one)
      let thrown: { readonly error: unknown } | undefined;
      const entry: Entry = {
        ...this.#entry(workflow, path, plan, fingerprints(flat), file),
        then: async (results, signal) => {
          try {
            await then(target, results, signal);
          } catch (error) {
            thrown = { error };
            throw error;
          }
        },
        ended: (status, error) => {
          if (status === "completed") resolve();
          else if (status === "cancelled") reject(new Error(`Generating the ${plan.label.toLowerCase()} was cancelled`));
          else if (thrown !== undefined) reject(thrown.error);
          else reject(new Error(error ?? entry.generation.steps.find((step) => step.status === "error")?.message ?? "A step failed"));
        },
      };
      this.#entries.push(entry);
      this.#changed(entry);
      void this.#work();
    });
  }

  #entry(workflow: Workflow, path: readonly NodeId[], plan: Plan, prints: ReadonlyMap<string, string>, file?: string): Entry {
    const steps = plan.steps.map((step): GenerationStep => ({
      id: step.id,
      label: step.label,
      tool: step.tool.name,
      fingerprint: prints.get(step.id) ?? "",
      status: "pending",
      startedAt: null,
      finishedAt: null,
      message: null,
    }));
    const generation: Generation = {
      id: randomUUID(),
      path: [...path],
      label: plan.label,
      workflow: workflow.title,
      ...(file === undefined ? {} : { file }),
      status: "queued",
      queuedAt: this.#now(),
      startedAt: null,
      finishedAt: null,
      error: null,
      steps,
    };
    return { generation, plan, abort: new AbortController(), order: this.#order++ };
  }

  /** Stops a generation that is queued or running. Nothing happens to one that is finished or unknown. */
  cancel(id: string): void {
    const entry = this.#entries.find((candidate) => candidate.generation.id === id);
    if (!entry || isFinished(entry.generation)) return;
    if (entry.generation.status === "queued") this.#finish(entry, "cancelled", null);
    else entry.abort.abort(new Cancelled());
  }

  /** Forgets the finished generations. */
  clear(): void {
    this.#entries = this.#entries.filter((entry) => !isFinished(entry.generation));
    this.#emit(this.snapshot());
  }

  #emit(event: GenerationEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  #changed(entry: Entry): void {
    this.#emit({ type: "update", now: this.#now(), generation: entry.generation });
  }

  /** Generations are replaced, never modified: what was handed out stays as it was. */
  #update(entry: Entry, change: Partial<Generation>): void {
    entry.generation = { ...entry.generation, ...change };
    this.#changed(entry);
  }

  #finish(entry: Entry, status: "completed" | "error" | "cancelled", error: string | null): void {
    // a step that was being worked on when the generation stopped was not done
    const steps = entry.generation.steps.map((step) =>
      step.status === "working" ? { ...step, status: "pending" as const, startedAt: null } : step,
    );
    this.#update(entry, { status, error, steps, finishedAt: this.#now() });
    entry.ended?.(status, error);
  }

  /** Starts queued generations, the one asked for first first, while fewer run than may. */
  async #work(): Promise<void> {
    if (this.#starting) return;
    this.#starting = true;
    try {
      for (;;) {
        let most = 1;
        try {
          most = Math.max(1, Math.floor((await this.#env.parallel?.()) ?? 1));
        } catch {
          // (settings that cannot be read just now: one at a time)
        }
        if (this.#running >= most) break;
        const entry = this.#entries.find((candidate) => candidate.generation.status === "queued");
        if (!entry) break;
        this.#running += 1;
        void this.#run(entry).finally(() => {
          this.#running -= 1;
          if (this.#running === 0 && !this.#entries.some((candidate) => candidate.generation.status === "queued")) {
            for (const listener of this.#idle) listener();
          }
          void this.#work();
        });
      }
    } finally {
      this.#starting = false;
    }
  }

  async #run(entry: Entry): Promise<void> {
    this.#update(entry, { status: "running", startedAt: this.#now() });
    // The statuses of its steps are written as they end, and the generation ends once they are written: what the
    // editor asks of them on hearing it is done (a real preview, the dots of the canvas) is then there to find, and
    // nothing of a generation that is over is still being written into the engine directory.
    const recorded: Promise<void>[] = [];
    let ending: readonly ["completed" | "error" | "cancelled", string | null];
    try {
      const results = await runPlan(
        entry.plan,
        this.#env,
        (id, status, message, images, log, outputs, counts, measured, stretched) => {
          const now = this.#now();
          // (the pictures are left out when there are none, which is nearly always)
          const given = {
            ...(images && Object.keys(images).length > 0 ? { images, stretched: [...(stretched ?? [])] } : {}),
            ...(counts === undefined ? {} : { counts }),
            ...(outputs === undefined ? {} : { outputs }),
            ...(measured === undefined ? {} : { results: measured }),
          };
          const steps = entry.generation.steps.map((step): GenerationStep => {
            if (step.id !== id) return step;
            if (isOutcome(status) && this.#statuses)
              recorded.push(
                this.#statuses.record(step.fingerprint, { status, message, at: now, ...given, ...(log === undefined ? {} : { log }) }),
              );
            // (said again while it works, with how far it is: it started when it first said so)
            if (status === "working")
              return { ...step, status, message, startedAt: step.status === "working" ? (step.startedAt ?? now) : now, finishedAt: null };
            return { ...step, status, message, finishedAt: now, ...given, ...(log === undefined ? {} : { log }) };
          });
          this.#update(entry, { steps });
        },
        entry.abort.signal,
        { priority: entry.order, ...(entry.rerun === undefined ? {} : { rerun: entry.rerun }) },
      );
      await entry.then?.(results, entry.abort.signal);
      ending = ["completed", null];
    } catch (err) {
      // (whatever a cancelled generation was stopped with: what was interrupted may put it in words of its own)
      if (err instanceof Cancelled || entry.abort.signal.aborted) ending = ["cancelled", null];
      // a failed step says why itself
      else ending = ["error", err instanceof StepFailed ? null : errorMessage(err)];
    }
    await Promise.all(recorded);
    this.#finish(entry, ...ending);
  }
}
