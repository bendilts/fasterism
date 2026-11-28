// The engine's worker (server/src/engine/worker.ts). LocalWorker with a stand-in program in place of the Python
// worker (fake-worker.mjs, started for each job as the real one is), and WorkerPool over a worker that is an
// object of this file, whose jobs end when the test says.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { assertValid, isNumber, isObject, isOption, isRecord, isString, isUnknown } from "@fasterism/shared/validator";
import {
  LocalWorker,
  WorkerError,
  WorkerPool,
  sleep,
  type ImageWorker,
  type WorkerEnvironment,
  type WorkerJob,
  type WorkerOutputs,
} from "../src/engine/worker.ts";

const FAKE = fileURLToPath(new URL("./fake-worker.mjs", import.meta.url));

/** Where the programs are, as far as the stand-in is told: it starts none of them. */
const ENV: WorkerEnvironment = { python: "/environment/bin/python", siril: "/apps/siril-cli", sirilIni: "/config/siril.ini" };

/** A worker whose program is the stand-in, stopped when the test ends. */
function local(t: TestContext, environment: () => Promise<WorkerEnvironment> = () => Promise.resolve(ENV)): LocalWorker {
  const made = new LocalWorker({ environment, command: [process.execPath, FAKE] });
  t.after(() => made.stop());
  return made;
}

const job = (op: string, name = "Step", options?: Record<string, unknown>): WorkerJob => ({
  op,
  name,
  params: {},
  inputs: {},
  outDir: "/out",
  log: "/out/console.log",
  ...(options === undefined ? {} : { options }),
});

const never = (): AbortSignal => new AbortController().signal;
const tick = (): Promise<void> => sleep(5);

async function scratch(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-worker-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

const isSaid = isObject({
  pid: isNumber,
  name: isString,
  params: isRecord(isUnknown),
  env: isUnknown,
  directory: isString,
  most: isOption(isNumber),
});

/** What the stand-in says in the message of an answer: who it was and what it was given. */
function said(answer: WorkerOutputs) {
  const data: unknown = JSON.parse(answer.message ?? "null");
  assertValid(isSaid, data, "what the stand-in said");
  return data;
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(what: () => boolean, ms = 5000): Promise<void> {
  for (let waited = 0; !what(); waited += 5) {
    if (waited >= ms) throw new Error("waited in vain");
    await sleep(5);
  }
}

const isNote = isObject({ pid: isNumber, directory: isString, child: isOption(isNumber) });

/** Who the stand-in of a job with `options.note` is, once it has started: its process, its directory, the process it started. */
async function noted(path: string) {
  await until(() => existsSync(path));
  const data: unknown = JSON.parse(await readFile(path, "utf8"));
  assertValid(isNote, data, "the stand-in's note");
  return data;
}

const isError = (message: RegExp) => (err: unknown) => err instanceof WorkerError && message.test(err.message);

test("a job is done by a process of its own, told the job and where the programs are, and nothing of it is left behind", async (t) => {
  let asked = 0;
  const worker = local(t, () => Promise.resolve({ ...ENV, siril: `/apps/siril-${++asked}`, threads: 6 }));
  assert.equal(asked, 0, "nothing is asked before there is a job");

  const first = await worker.run({ ...job("echo", "A"), tool: "tool_app_lightnessmask", params: { m: 0.25 } }, never());
  assert.deepEqual(first.outputs, { out_image: [{ path: "/out/A.fit" }] });
  assert.equal(first.results, undefined);
  const a = said(first);
  assert.deepEqual([a.name, a.params], ["A", { m: 0.25 }]);
  assert.deepEqual(a.env, { ...ENV, siril: "/apps/siril-1", threads: 6 });
  // the two files they talked through were in a directory of the job's own, which is gone, and so is the process
  assert.match(basename(a.directory), /^fasterism-job-/);
  assert.equal(existsSync(a.directory), false);
  assert.equal(running(a.pid), false);

  // the next job: asked again where the programs are (the settings may have changed), and another process
  const b = said(await worker.run(job("echo", "B"), never()));
  assert.deepEqual(b.env, { ...ENV, siril: "/apps/siril-2", threads: 6 });
  assert.notEqual(b.pid, a.pid);
  assert.notEqual(b.directory, a.directory);
  assert.equal(asked, 2);

  // what an operation measured comes back beside its outputs, as it gave it
  const measured = { kind: "psf", fwhm: 3.53, along: 3.53, across: 3.53, theta: 0, model: "gaussian", beta: null, stars: 4 };
  assert.deepEqual((await worker.run(job("results", "Measure", { results: measured }), never())).results, measured);
});

test("what goes wrong with a job is said in words, and the next job is done all the same", async (t) => {
  const directory = await scratch(t);
  const worker = local(t);
  // what the worker says went wrong is the error
  const note = join(directory, "fail.json");
  await assert.rejects(worker.run(job("fail", "Nothing", { note }), never()), isError(/^There is no operation Nothing$/));
  assert.equal(existsSync((await noted(note)).directory), false, "the job's directory is gone after a failure too");
  // an answer that is not one
  await assert.rejects(worker.run(job("shapeless"), never()), isError(/^The worker gave an answer that could not be read$/));
  // no answer at all: the last of what it said on its error stream is all there is to go by
  const says = ["Traceback (most recent call last):", '  File "main.py", line 1', "    import numpy", "ModuleNotFoundError: no numpy"];
  await assert.rejects(
    worker.run(job("silent", "Silent", { says, code: 1 }), never()),
    isError(/^The worker ended without an answer: {3}File "main\.py", line 1 {5}import numpy ModuleNotFoundError: no numpy$/),
  );
  await assert.rejects(worker.run(job("silent"), never()), isError(/^The worker ended without an answer$/));
  assert.equal(said(await worker.run(job("echo", "After"), never())).name, "After");

  // a program that is not there, and none at all
  const missing = new LocalWorker({ environment: () => Promise.resolve(ENV), command: [join(directory, "no-such-worker")] });
  await assert.rejects(missing.run(job("echo"), never()), isError(/^The worker could not be started \(.*no-such-worker\): /));
  const none = new LocalWorker({ environment: () => Promise.resolve(ENV), command: [] });
  await assert.rejects(none.run(job("echo"), never()), isError(/^no command to run the worker with$/));
  // where the programs are cannot be told: that is the job's error as it is
  const lost = new LocalWorker({ environment: () => Promise.reject(new Error("No settings")), command: [process.execPath, FAKE] });
  await assert.rejects(lost.run(job("echo"), never()), /^Error: No settings$/);
});

test("an answer that is no JSON at all is said in the same words as one that is not an answer", async (t) => {
  await assert.rejects(local(t).run(job("garbage"), never()), isError(/^The worker gave an answer that could not be read$/));
});

test("jobs asked for together are done side by side, each by a process of its own", async (t) => {
  const room = join(await scratch(t), "room");
  const worker = local(t);
  // (each of them answers only once all three are there)
  const answers = await Promise.all(["A", "B", "C"].map((name) => worker.run(job("meet", name, { room, count: 3 }), never())));
  assert.deepEqual(
    answers.map((answer) => said(answer).name),
    ["A", "B", "C"],
  );
  assert.equal(new Set(answers.map((answer) => said(answer).pid)).size, 3);
});

test("a job that is cancelled is its processes killed, and ends with the reason it was cancelled with", async (t) => {
  const directory = await scratch(t);
  let asked = 0;
  const worker = local(t, () => {
    asked += 1;
    return Promise.resolve(ENV);
  });
  const reason = new Error("cancelled by the test");

  // before it is started, cancelled or no longer wanted: nothing is asked and nothing is run
  await assert.rejects(worker.run(job("echo"), AbortSignal.abort(reason)), (err) => err === reason);
  await assert.rejects(worker.run(job("echo"), never(), AbortSignal.abort(reason)), (err) => err === reason);
  assert.equal(asked, 0);

  // while it is worked on: the worker is killed, and what the worker started with it
  const cancel = new AbortController();
  const note = join(directory, "hang.json");
  const hung = assert.rejects(worker.run(job("hang", "Hang", { note, child: true }), cancel.signal), (err) => err === reason);
  const who = await noted(note);
  const child = who.child;
  assert.ok(child !== undefined);
  assert.ok(running(who.pid) && running(child));
  await sleep(30);
  assert.ok(running(who.pid), "it works for as long as it is not cancelled");
  cancel.abort(reason);
  await hung;
  await until(() => !running(who.pid) && !running(child));
  assert.equal(existsSync(who.directory), false);

  // a reason that is no error is one in words
  const plain = new AbortController();
  const plainNote = join(directory, "plain.json");
  const stopped = assert.rejects(worker.run(job("hang", "Hang", { note: plainNote }), plain.signal), isError(/^stopped$/));
  const other = await noted(plainNote);
  plain.abort("enough");
  await stopped;
  await until(() => !running(other.pid));

  // one that is no longer wanted once it was started is done to the end
  const drop = new AbortController();
  const gate = join(directory, "gate");
  const waitNote = join(directory, "wait.json");
  const waited = worker.run(job("wait", "Wait", { note: waitNote, until: gate }), never(), drop.signal);
  await noted(waitNote);
  drop.abort(reason);
  await sleep(30);
  await writeFile(gate, "");
  assert.equal(said(await waited).name, "Wait");
});

test("stopping the worker ends the jobs it is on, and it does the ones that come after", async (t) => {
  const directory = await scratch(t);
  const worker = local(t);
  const notes = [join(directory, "one.json"), join(directory, "two.json")];
  const hung = notes.map((note) => assert.rejects(worker.run(job("hang", "Hang", { note }), never()), isError(/^The server is stopping$/)));
  const who = await Promise.all(notes.map(noted));
  assert.ok(who.every((one) => running(one.pid)));
  await worker.stop();
  await Promise.all(hung);
  await until(() => who.every((one) => !running(one.pid)));
  assert.ok(who.every((one) => !existsSync(one.directory)));
  assert.equal(said(await worker.run(job("echo", "After"), never())).name, "After");
  // and with nothing running there is nothing to stop
  await worker.stop();
});

test("every job is the Python worker's", async (t) => {
  const directory = await scratch(t);
  // (no command in place of the real one: a Python that is not there)
  const worker = new LocalWorker({ environment: () => Promise.resolve({ ...ENV, python: join(directory, "no-such-python") }) });
  const real = (op: string): WorkerJob => ({ ...job(op), outDir: join(directory, "files"), log: join(directory, "console.log") });
  for (const op of ["siril", "stack", "preview", "jpeg"])
    await assert.rejects(worker.run(real(op), never()), isError(/^The worker could not be started \(.*no-such-python\): /), op);
});

// ---- the pool ----

interface Started {
  readonly job: WorkerJob;
  readonly signal: AbortSignal;
  /** Whether the pool handed the worker something to drop the job by. */
  readonly droppable: boolean;
  finish(message?: string): void;
  fail(error: Error): void;
}

interface Manual {
  readonly worker: ImageWorker;
  /** Every job the worker was handed, in the order it was. */
  readonly started: Started[];
  /** The names of the jobs it is on now, in the order of the alphabet. */
  running(): string[];
  /** The job of this name that it is on. */
  now(name: string): Started;
  /** How often it was told to stop. */
  stops(): number;
}

/** A worker whose jobs end when they are told to, or when they are cancelled. */
function manual(): Manual {
  const started: Started[] = [];
  const active = new Map<string, Started>();
  let stops = 0;
  const worker: ImageWorker = {
    run: (given, signal, unlessDropped) =>
      new Promise((resolve, reject) => {
        const entry: Started = {
          job: given,
          signal,
          droppable: unlessDropped !== undefined,
          finish(message = `${given.name} done`) {
            active.delete(given.name);
            resolve({ ok: true, outputs: {}, message });
          },
          fail(error) {
            active.delete(given.name);
            reject(error);
          },
        };
        started.push(entry);
        active.set(given.name, entry);
        signal.addEventListener("abort", () => entry.fail(signal.reason instanceof Error ? signal.reason : new Error("aborted")));
      }),
    stop() {
      stops += 1;
      return Promise.resolve();
    },
  };
  return {
    worker,
    started,
    running: () => [...active.keys()].sort(),
    now(name) {
      const entry = active.get(name);
      assert.ok(entry, `${name} is not running (${[...active.keys()].join(", ") || "nothing is"})`);
      return entry;
    },
    stops: () => stops,
  };
}

test("the pool runs as many jobs at once as may, and the place of one that ends goes to the one that waited longest", async () => {
  const { worker, started, running, now } = manual();
  const pool = new WorkerPool(worker, () => 2);
  const a = pool.run(job("echo", "A"), never());
  const broke = new Error("B broke");
  const b = assert.rejects(pool.run(job("echo", "B"), never()), (err) => err === broke);
  const c = pool.run(job("echo", "C"), never());
  const d = pool.run(job("echo", "D"), never());
  await tick();
  assert.deepEqual(running(), ["A", "B"]);
  now("A").finish("the answer of A");
  assert.deepEqual(await a, { ok: true, outputs: {}, message: "the answer of A" });
  await tick();
  assert.deepEqual(running(), ["B", "C"]);
  // a job that fails gives its place back as one that is done does, and its error is the job's
  now("B").fail(broke);
  await b;
  await tick();
  assert.deepEqual(running(), ["C", "D"]);
  now("C").finish();
  now("D").finish();
  await Promise.all([c, d]);
  assert.deepEqual(
    started.map((entry) => entry.job.name),
    ["A", "B", "C", "D"],
  );
  // the job is handed on as it is, with what cancels it
  const cancel = new AbortController();
  const given = { ...job("stack", "E", { read: ["out_rejection_low"] }), tool: "tool_app_stack" };
  const e = pool.run(given, cancel.signal);
  await tick();
  assert.equal(now("E").job, given);
  assert.equal(now("E").signal, cancel.signal);
  now("E").finish();
  await e;

  // a pool that is told nothing runs one job at a time
  const single = manual();
  const one = new WorkerPool(single.worker);
  const first = one.run(job("echo", "First"), never());
  const second = one.run(job("echo", "Second"), never());
  await tick();
  assert.deepEqual(single.running(), ["First"]);
  single.now("First").finish();
  await first;
  await tick();
  single.now("Second").finish();
  await second;
});

test("how many may run is asked for each job as it comes, and what cannot be told is one at a time", async () => {
  const { worker, running, now } = manual();
  let asked = 0;
  let max: () => Promise<number> | number = () => 2;
  const pool = new WorkerPool(worker, () => {
    asked += 1;
    return max();
  });
  const done: Promise<unknown>[] = [];
  const add = (name: string): void => void done.push(pool.run(job("echo", name), never()));
  const end = async (...names: string[]): Promise<void> => {
    for (const name of names) now(name).finish();
    await tick();
  };

  add("A");
  add("B");
  await tick();
  assert.deepEqual(running(), ["A", "B"]);
  assert.equal(asked, 2);
  // fewer may run now: the next job waits for the one that is left
  await end("A");
  max = () => 1;
  add("C");
  await tick();
  assert.deepEqual(running(), ["B"]);
  await end("B");
  assert.deepEqual(running(), ["C"]);
  // more may: the next ones run beside it
  max = () => Promise.resolve(3.9);
  add("D");
  add("E");
  add("F");
  await tick();
  assert.deepEqual(running(), ["C", "D", "E"]);
  await end("C", "D", "E");
  await end("F");
  assert.equal(asked, 6);

  // what is no number of jobs, or cannot be told just now, is one
  const odd: (() => Promise<number> | number)[] = [
    () => Number.NaN,
    () => Number.POSITIVE_INFINITY,
    () => 0,
    () => -3,
    () => {
      throw new Error("the settings cannot be read");
    },
    () => Promise.reject(new Error("the settings cannot be read")),
  ];
  for (const [at, told] of odd.entries()) {
    max = told;
    add(`G${at}`);
    add(`H${at}`);
    await tick();
    assert.deepEqual(running(), [`G${at}`], `case ${at}`);
    await end(`G${at}`);
    await end(`H${at}`);
  }
  await Promise.all(done);
});

test("a preview somebody is looking at goes before the steps that wait", async () => {
  const { worker, started, running, now } = manual();
  const pool = new WorkerPool(worker, () => 1);
  const looking = new AbortController();
  const jobs = [
    pool.run(job("stretch", "Running"), never()),
    pool.run(job("stretch", "Step 1"), never()),
    pool.run(job("stretch", "Step 2"), never()),
    pool.run(job("realpreview", "Preview 1"), never(), looking.signal),
    pool.run(job("realpreview", "Preview 2"), never(), looking.signal),
  ];
  await tick();
  assert.deepEqual(running(), ["Running"]);
  for (const name of ["Running", "Preview 1", "Preview 2", "Step 1", "Step 2"]) {
    assert.deepEqual(running(), [name]);
    now(name).finish();
    await tick();
  }
  await Promise.all(jobs);
  assert.deepEqual(
    started.map((entry) => entry.job.name),
    ["Running", "Preview 1", "Preview 2", "Step 1", "Step 2"],
  );
});

test("a job that waits leaves the queue when it is cancelled or no longer wanted; one that was started is finished", async () => {
  const { worker, started, running, now } = manual();
  let asked = 0;
  const pool = new WorkerPool(worker, () => {
    asked += 1;
    return 1;
  });
  const cancelled = new Error("cancelled");
  const unwanted = new Error("a later preview took its place");

  // already cancelled, or already unwanted: not even asked how many may run
  await assert.rejects(pool.run(job("echo", "Never"), AbortSignal.abort(cancelled)), (err) => err === cancelled);
  await assert.rejects(pool.run(job("echo", "Never"), never(), AbortSignal.abort(unwanted)), (err) => err === unwanted);
  assert.equal(asked, 0);

  const first = pool.run(job("echo", "First"), never());
  const cancel = new AbortController();
  const drop = new AbortController();
  const plain = new AbortController();
  const waitingStep = assert.rejects(pool.run(job("echo", "Step"), cancel.signal), (err) => err === cancelled);
  const waitingPreview = assert.rejects(pool.run(job("realpreview", "Preview"), never(), drop.signal), (err) => err === unwanted);
  const waitingPlain = assert.rejects(pool.run(job("echo", "Plain"), plain.signal), isError(/^stopped$/));
  const last = pool.run(job("echo", "Last"), never());
  await tick();
  assert.deepEqual(running(), ["First"]);
  // each ends at once, with the reason it was given (one that is no error, in words), while the first is still at work
  cancel.abort(cancelled);
  drop.abort(unwanted);
  plain.abort("enough");
  await Promise.all([waitingStep, waitingPreview, waitingPlain]);
  assert.deepEqual(running(), ["First"]);
  now("First").finish();
  await first;
  await tick();
  // none of the three was handed to the worker: the place went to the one behind them
  assert.deepEqual(running(), ["Last"]);
  now("Last").finish();
  await last;

  // a preview that has been started is done to the end though nobody wants it: the worker is not told to drop it
  const late = new AbortController();
  const preview = pool.run(job("realpreview", "Started"), never(), late.signal);
  await tick();
  assert.equal(now("Started").droppable, false);
  late.abort(unwanted);
  await tick();
  assert.deepEqual(running(), ["Started"]);
  now("Started").finish("kept for going back to");
  assert.equal((await preview).message, "kept for going back to");

  // one that is cancelled while it is worked on ends as the worker ends it, and its place is free again
  const stop = new AbortController();
  const working = assert.rejects(pool.run(job("echo", "Working"), stop.signal), (err) => err === cancelled);
  const behind = pool.run(job("echo", "Behind"), never());
  await tick();
  stop.abort(cancelled);
  await working;
  await tick();
  assert.deepEqual(running(), ["Behind"]);
  now("Behind").finish();
  await behind;
  assert.deepEqual(
    started.map((entry) => entry.job.name),
    ["First", "Last", "Started", "Working", "Behind"],
  );
});

/** A job of a step of this tool. */
const of = (tool: string, name: string): WorkerJob => ({ ...job("step", name), tool });

test("of the jobs that take the graphics processor for themselves one runs at a time, whatever may run, and the others run beside it", async () => {
  const { worker, started, running, now } = manual();
  const pool = new WorkerPool(worker, () => 5);
  const broke = new Error("out of memory");
  const blur = pool.run(of("tool_app_blurxterminator", "Blur"), never());
  const noise = assert.rejects(pool.run(of("tool_app_noisexterminator", "Noise"), never()), (err) => err === broke);
  const stars = pool.run(of("tool_siril_starnet", "Stars"), never());
  const stretch = pool.run(of("tool_app_lightnessmask", "Stretch"), never());
  // (a job that is no step's says no tool)
  const picture = pool.run(job("preview", "Picture"), never());
  await tick();
  assert.deepEqual(running(), ["Blur", "Picture", "Stretch"], "two places are free, and the other two wait all the same");
  now("Stretch").finish();
  now("Picture").finish();
  await Promise.all([stretch, picture]);
  await tick();
  assert.deepEqual(running(), ["Blur"]);
  now("Blur").finish();
  await blur;
  await tick();
  assert.deepEqual(running(), ["Noise"]);
  // however the one before it ends, the next has its turn
  now("Noise").fail(broke);
  await noise;
  await tick();
  assert.deepEqual(running(), ["Stars"]);

  // one that is cancelled, and one nobody wants any more, while they wait for their turn: never handed to the
  // worker, and those behind them are not held up
  const cancelled = new Error("cancelled");
  const unwanted = new Error("a later preview took its place");
  const cancel = new AbortController();
  const drop = new AbortController();
  const gone = assert.rejects(pool.run(of("tool_app_reducestars", "Gone"), cancel.signal), (err) => err === cancelled);
  const dropped = assert.rejects(pool.run(of("tool_app_starxterminator", "Dropped"), never(), drop.signal), (err) => err === unwanted);
  const last = pool.run(of("tool_app_starxterminator", "Last"), never());
  await tick();
  cancel.abort(cancelled);
  drop.abort(unwanted);
  await tick();
  assert.deepEqual(running(), ["Stars"]);
  now("Stars").finish();
  await Promise.all([stars, gone, dropped]);
  await tick();
  assert.deepEqual(running(), ["Last"]);
  now("Last").finish();
  await last;
  assert.deepEqual(started.map((entry) => entry.job.name).sort(), ["Blur", "Last", "Noise", "Picture", "Stars", "Stretch"]);
});

test("stopping the pool stops the worker it runs its jobs in", async () => {
  const { worker, stops } = manual();
  const pool = new WorkerPool(worker, () => 2);
  assert.equal(stops(), 0);
  await pool.stop();
  assert.equal(stops(), 1);
});
