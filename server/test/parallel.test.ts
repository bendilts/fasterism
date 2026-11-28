// Steps at once (docs/engine.md): the slots the steps take turns in, the pool of jobs over real processes (the
// stand-in worker, fake-worker.mjs), a plan whose steps do not wait for each other, generations side by side,
// and the tools of which one runs at a time because they take the graphics processor for themselves.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { FlatStep } from "@fasterism/shared/execution/plan";
import { isFinished, type Generation } from "@fasterism/shared/generation";
import { allTools } from "@fasterism/shared/tool/registry";
import { assertValid, isNumber, isObject } from "@fasterism/shared/validator";
import { newStep } from "@fasterism/shared/workflow/graph";
import { emptyWorkflow, isWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import type { Environment, Runner } from "../src/engine/engine.ts";
import { GPU, heavyGpuJob, heavyGpuTool } from "../src/engine/gpu.ts";
import { StepLimiter } from "../src/engine/limiter.ts";
import { LocalWorker, WorkerPool, sleep, type ImageWorker, type WorkerJob, type WorkerOutputs } from "../src/engine/worker.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { runnerFor } from "../src/engine/runners.ts";

const never = (): AbortSignal => new AbortController().signal;
const tick = (): Promise<void> => sleep(5);

async function home(t: TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "fasterism-parallel-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("the slots are given to as many as there are, the earlier generation's steps first, and one that stops waiting is passed over", async () => {
  let max = 2;
  const limiter = new StepLimiter(() => max);
  const got: string[] = [];
  const take = (name: string, priority: number, signal = never()) =>
    limiter.acquire(priority, signal).then((release) => {
      got.push(name);
      return release;
    });
  const a = await take("a", 1);
  const b = await take("b", 1);
  assert.equal(limiter.running, 2);
  // these wait: a step of a later generation, then two of earlier ones, and one that gives up
  const stop = new AbortController();
  const late = take("late", 5);
  const early = take("early", 0);
  const mine = take("mine", 1);
  const gone = take("gone", 0, stop.signal);
  await tick();
  assert.deepEqual(got, ["a", "b"]);
  stop.abort(new Error("cancelled"));
  await assert.rejects(gone, /cancelled/);
  a();
  a(); // (given back once)
  await tick();
  assert.deepEqual(got, ["a", "b", "early"]);
  b();
  await tick();
  assert.deepEqual(got, ["a", "b", "early", "mine"]);
  // more slots let the waiting in as soon as one is asked for or given back
  max = 4;
  const more = take("more", 9);
  await tick();
  assert.deepEqual(got, ["a", "b", "early", "mine", "late", "more"]);
  assert.equal(limiter.running, 4);
  for (const release of await Promise.all([early, mine, late, more])) release();
  assert.equal(limiter.running, 0);
  await assert.rejects(limiter.acquire(0, AbortSignal.abort(new Error("already"))), /already/);
});

test("fewer slots take effect as the steps that run end, and a number of slots that cannot be told is the last one heard of", async () => {
  let max: () => Promise<number> | number = () => 3;
  const limiter = new StepLimiter(() => max());
  const got: string[] = [];
  const take = (name: string) =>
    limiter.acquire(0, never()).then((release) => {
      got.push(name);
      return release;
    });
  const [a, b, c] = await Promise.all([take("a"), take("b"), take("c")]);
  max = () => 1;
  const d = take("d");
  const e = take("e");
  await tick();
  // three still run; as they end, nobody is let in until fewer run than may now
  a();
  b();
  await tick();
  assert.deepEqual(got, ["a", "b", "c"]);
  assert.equal(limiter.running, 1);
  c();
  await tick();
  assert.deepEqual(got, ["a", "b", "c", "d"]);
  // the settings cannot be read just now: one at a time still
  max = () => Promise.reject(new Error("the settings cannot be read"));
  (await d)();
  await tick();
  assert.deepEqual(got, ["a", "b", "c", "d", "e"]);
  assert.equal(limiter.running, 1);
  const f = take("f");
  await tick();
  assert.deepEqual(got, ["a", "b", "c", "d", "e"]);
  (await e)();
  (await f)();
  assert.equal(limiter.running, 0);
});

test("of the steps that take the graphics processor for themselves one has a slot at a time, and the others' slots go to the rest", async () => {
  const limiter = new StepLimiter(() => 3);
  const got: string[] = [];
  const take = (name: string, exclusive?: string) =>
    limiter.acquire(0, never(), exclusive).then((release) => {
      got.push(name);
      return release;
    });
  const blur = await take("blur", GPU);
  const noise = take("noise", GPU);
  const stars = take("stars", GPU);
  const curves = await take("curves");
  const stretch = await take("stretch");
  await tick();
  assert.deepEqual(got, ["blur", "curves", "stretch"], "the two that wait for the graphics processor were passed over");
  assert.equal(limiter.running, 3);
  // a slot given back by another step is not theirs either
  curves();
  await tick();
  assert.deepEqual(got, ["blur", "curves", "stretch"]);
  blur();
  await tick();
  assert.deepEqual(got, ["blur", "curves", "stretch", "noise"], "one of them, the one that asked first");
  (await noise)();
  (await stars)();
  stretch();
  assert.equal(limiter.running, 0);
});

test("the tools that take the graphics processor for themselves are the neural networks: RC Astro's three, StarNet, and what runs it", () => {
  const heavy = allTools()
    .map((tool) => tool.id)
    .filter(heavyGpuTool);
  assert.deepEqual(heavy.sort(), [
    "tool_app_blurxterminator",
    "tool_app_noisexterminator",
    "tool_app_reducestars",
    "tool_app_starxterminator",
    "tool_siril_starnet",
  ]);
  // a job is one of them by the tool it is a step of, whatever its operation; a job of no step is none
  const job = (op: string, tool?: string): Pick<WorkerJob, "op" | "tool"> => ({ op, ...(tool === undefined ? {} : { tool }) });
  assert.ok(heavyGpuJob(job("rcastro", "tool_app_blurxterminator")));
  assert.ok(heavyGpuJob(job("siril", "tool_siril_starnet")));
  // (the preview of such a step is a job of its tool too)
  assert.ok(heavyGpuJob(job("realpreview", "tool_app_noisexterminator")));
  assert.ok(!heavyGpuJob(job("siril", "tool_siril_denoise")));
  assert.ok(!heavyGpuJob(job("rcastro")) && !heavyGpuJob(job("preview")));
});

// ---- the pool, over processes ----

const FAKE = fileURLToPath(new URL("./fake-worker.mjs", import.meta.url));

/** A job the stand-in spends a while on in `room`, and answers with the most workers it saw there at once. */
const counting = (name: string, room: string, tool?: string): WorkerJob => ({
  op: "count",
  name,
  params: {},
  inputs: {},
  outDir: "/out",
  log: "/out/console.log",
  options: { room, ms: 250 },
  ...(tool === undefined ? {} : { tool }),
});

const isCounted = isObject({ pid: isNumber, most: isNumber });
function counted(answer: WorkerOutputs): { pid: number; most: number } {
  const data: unknown = JSON.parse(answer.message ?? "null");
  assertValid(isCounted, data, "what the stand-in counted");
  return data;
}

test("the pool has as many processes at work as steps may run at once, each for one job, and one for the graphics processor", async (t) => {
  const directory = await home(t);
  const local = new LocalWorker({
    environment: () => Promise.resolve({ python: "python", siril: "siril-cli", sirilIni: "siril.ini" }),
    command: [process.execPath, FAKE],
  });
  const pool = new WorkerPool(local, () => 2);
  t.after(() => pool.stop());
  const room = join(directory, "room");
  const answers = (await Promise.all(["A", "B", "C", "D"].map((name) => pool.run(counting(name, room), never())))).map(counted);
  assert.equal(new Set(answers.map((answer) => answer.pid)).size, 4, "a process for each job");
  assert.equal(Math.max(...answers.map((answer) => answer.most)), 2, "two at once, and never three");

  // three jobs of tools that take the graphics processor for themselves: though two may run, each is alone
  const gpu = join(directory, "gpu");
  const tools = ["tool_app_blurxterminator", "tool_siril_starnet", "tool_app_blurxterminator"];
  const alone = await Promise.all(tools.map((tool, at) => pool.run(counting(`G${at}`, gpu, tool), never())));
  assert.deepEqual(
    alone.map((answer) => counted(answer).most),
    [1, 1, 1],
  );
});

// ---- the engine ----

const NAMES = ["a", "b", "c"];

/**
 * Three channels side by side, each Files → a step that takes its time, and nothing that joins them. The slow
 * step is a Select by header unless `tools` says another for its channel.
 */
function channels(tools: Readonly<Record<string, Parameters<typeof newStep>[0]>> = {}): Workflow {
  const result: Workflow = {
    ...emptyWorkflow(),
    title: "Channels",
    graph: {
      nodes: Object.fromEntries(
        NAMES.flatMap((name) => {
          const tool = tools[name];
          return [
            [
              `node_files_${name}`,
              { tool: "tool_app_files", params: { path: "", glob: `${name}.fit`, recursive: false, linearity: "unknown" } },
            ],
            [
              `node_slow_${name}`,
              tool === undefined ? { tool: "tool_app_select", params: { imageType: "", filter: "", where: [] } } : newStep(tool),
            ],
          ];
        }),
      ),
      edges: Object.fromEntries(
        NAMES.map((name) => [
          `edge_${name}`,
          {
            from: { node: `node_files_${name}`, port: "out_files" },
            to: { node: `node_slow_${name}`, port: tools[name] === undefined ? "in_files" : "in_image" },
          },
        ]),
      ),
    },
    layout: {
      columns: ["col_1", "col_2"],
      rows: ["row_1", "row_2", "row_3"],
      cells: {
        col_1: Object.fromEntries(NAMES.map((name, index) => [`row_${index + 1}`, `node_files_${name}`])),
        col_2: Object.fromEntries(NAMES.map((name, index) => [`row_${index + 1}`, `node_slow_${name}`])),
      },
    },
  };
  assertValid(isWorkflow, result, "workflow");
  return result;
}

interface Held {
  env: Environment;
  /** The steps that run now, and the most that ran at once. */
  running: Set<string>;
  most(): number;
  /** How often each step was run. */
  runs: Map<string, number>;
  /** Lets the step that runs under this id end (or fail). */
  finish(id: string, error?: string): void;
  settled(queue: GenerationQueue): Promise<Generation[]>;
}

/** An engine whose slow steps (every step but Files) run until they are told to end, with `parallel` slots. */
function held(directory: string, parallel: () => number): Held {
  const running = new Set<string>();
  const runs = new Map<string, number>();
  const ends = new Map<string, (error?: string) => void>();
  let most = 0;
  const slow = (step: FlatStep): Runner => ({
    run: ({ signal, outDir }) =>
      new Promise((resolve, reject) => {
        running.add(step.id);
        runs.set(step.id, (runs.get(step.id) ?? 0) + 1);
        most = Math.max(most, running.size);
        signal.addEventListener("abort", () => reject(signal.reason));
        ends.set(step.id, (error) => {
          running.delete(step.id);
          if (error !== undefined) reject(new Error(error));
          else {
            const path = join(outDir, `${step.id.replaceAll("/", "_")}.txt`);
            const port = step.tool.outputs[0]?.id ?? "out_files";
            void writeFile(path, `what ${step.id} gave`).then(() => resolve({ outputs: { [port]: [path] } }));
          }
        });
      }),
  });
  const worker: ImageWorker = { run: () => Promise.reject(new Error("no picture here")), stop: () => Promise.resolve() };
  return {
    env: {
      home: () => Promise.resolve(directory),
      runner: (step) => (step.tool.id === "tool_app_files" ? runnerFor(step) : slow(step)),
      worker,
      limiter: new StepLimiter(parallel),
      parallel: () => Promise.resolve(parallel()),
    },
    running,
    most: () => most,
    runs,
    finish(id, error) {
      const end = ends.get(id);
      assert.ok(end, `${id} is not running`);
      ends.delete(id);
      end(error);
    },
    settled(queue) {
      return new Promise((resolve) => {
        const check = (): void => {
          if (queue.list().every(isFinished)) resolve(queue.list());
        };
        queue.subscribe(check);
        check();
      });
    },
  };
}

async function until(what: () => boolean, ms = 5000): Promise<void> {
  for (let waited = 0; !what(); waited += 5) {
    if (waited >= ms) throw new Error("waited in vain");
    await sleep(5);
  }
}

const statuses = (generation: Generation | undefined): Record<string, string> =>
  Object.fromEntries((generation?.steps ?? []).map((step) => [step.id, step.status]));

async function frames(directory: string): Promise<void> {
  for (const name of NAMES) await writeFile(join(directory, `${name}.fit`), name);
}

test("steps that do not wait for each other run at once, as many as there are slots; a step is being worked on only once it has one", async (t) => {
  const directory = await home(t);
  await frames(directory);
  const engine = held(directory, () => 2);
  const queue = new GenerationQueue(engine.env);
  // one generation for each channel's slow step: three generations, two may run
  const [a, b, c] = queue.enqueue(channels(), [["node_slow_a"], ["node_slow_b"], ["node_slow_c"]]);
  await until(() => engine.running.size === 2);
  await tick();
  assert.deepEqual([...engine.running].sort(), ["node_slow_a", "node_slow_b"]);
  const now = (id: string | undefined): Generation | undefined => queue.list().find((generation) => generation.id === id);
  assert.deepEqual([now(a?.id)?.status, now(b?.id)?.status, now(c?.id)?.status], ["running", "running", "queued"]);
  assert.equal(statuses(now(a?.id))["node_slow_a"], "working");
  engine.finish("node_slow_a");
  await until(() => engine.running.has("node_slow_c"));
  assert.equal(now(a?.id)?.status, "completed");
  engine.finish("node_slow_b");
  engine.finish("node_slow_c");
  const done = await engine.settled(queue);
  assert.deepEqual(
    done.map((generation) => generation.status),
    ["completed", "completed", "completed"],
  );
  assert.equal(engine.most(), 2);
});

// The three channels joined: every slow step is read by one step after them, so one generation holds them all.
function joined(): Workflow {
  const base = channels();
  const result: Workflow = {
    ...base,
    graph: {
      nodes: { ...base.graph.nodes, node_all: { tool: "tool_app_coalescefileset", params: {} } },
      edges: {
        ...base.graph.edges,
        ...Object.fromEntries(
          NAMES.map((name, index) => [
            `edge_all_${name}`,
            { from: { node: `node_slow_${name}`, port: "out_files" }, to: { node: "node_all", port: `in_${index + 1}` } },
          ]),
        ),
      },
    },
    layout: { ...base.layout, columns: ["col_1", "col_2", "col_3"], cells: { ...base.layout.cells, col_3: { row_1: "node_all" } } },
  };
  assertValid(isWorkflow, result, "workflow");
  return result;
}

test("within one generation the steps whose inputs are there run side by side; when one fails no other starts, and those at work finish", async (t) => {
  const directory = await home(t);
  await frames(directory);
  const engine = held(directory, () => 2);
  const queue = new GenerationQueue(engine.env);
  const [generation] = queue.enqueue(joined(), [["node_all"]]);
  await until(() => engine.running.size === 2);
  await tick();
  const [first, second] = [...engine.running].sort();
  assert.ok(first !== undefined && second !== undefined);
  const now = (): Record<string, string> => statuses(queue.list().find((one) => one.id === generation?.id));
  const third = ["node_slow_a", "node_slow_b", "node_slow_c"].find((id) => id !== first && id !== second) ?? "";
  // (the third has no slot yet: it is not being worked on)
  assert.equal(now()[third], "pending");
  engine.finish(first, "it broke");
  await until(() => now()[first] === "error");
  await tick();
  // the one at work goes on, the one that waited does not start, and the generation is not over yet
  assert.deepEqual([...engine.running], [second]);
  assert.equal(queue.list()[0]?.status, "running");
  engine.finish(second);
  const [done] = await engine.settled(queue);
  assert.equal(done?.status, "error");
  assert.deepEqual(
    { [first]: now()[first], [second]: now()[second], [third]: now()[third], node_all: now()["node_all"] },
    { [first]: "error", [second]: "completed", [third]: "pending", node_all: "pending" },
  );
  assert.equal(engine.runs.get(third), undefined);

  // again: what was done is cached, the rest runs, two at a time and then the one that reads them
  queue.enqueue(joined(), [["node_all"]]);
  await until(() => engine.running.size === 2);
  assert.deepEqual([...engine.running].sort(), [first, third].sort());
  engine.finish(first);
  engine.finish(third);
  await until(() => engine.running.has("node_all"));
  engine.finish("node_all");
  const all = await engine.settled(queue);
  assert.equal(all[0]?.status, "completed");
  assert.equal(statuses(all[0])[second], "cached");
  assert.equal(engine.runs.get(second), 1);
});

test("a step that two generations both come to is run once: the other waits for it and finds it cached", async (t) => {
  const directory = await home(t);
  await frames(directory);
  const engine = held(directory, () => 4);
  const queue = new GenerationQueue(engine.env);
  const [one, two] = queue.enqueue(channels(), [["node_slow_a"], ["node_slow_a"]]);
  await until(() => engine.running.has("node_slow_a"));
  await tick();
  assert.equal(engine.runs.get("node_slow_a"), 1);
  engine.finish("node_slow_a");
  const done = await engine.settled(queue);
  assert.equal(engine.runs.get("node_slow_a"), 1);
  const of = (id: string | undefined): string | undefined => statuses(done.find((generation) => generation.id === id))["node_slow_a"];
  assert.deepEqual([of(one?.id), of(two?.id)].sort(), ["cached", "completed"]);
});

test("two steps that take the graphics processor for themselves are not worked on at once, though there are slots for them, and another step runs beside either", async (t) => {
  const directory = await home(t);
  await frames(directory);
  const engine = held(directory, () => 3);
  const queue = new GenerationQueue(engine.env);
  const workflow = channels({ a: "tool_app_noisexterminator", b: "tool_app_blurxterminator", c: "tool_app_lightnessmask" });
  queue.enqueue(workflow, [["node_slow_a"], ["node_slow_b"], ["node_slow_c"]]);
  const now = (): Record<string, string> => Object.assign({}, ...queue.list().map(statuses)) as Record<string, string>;
  await until(() => engine.running.size === 2);
  await tick();
  await tick();
  // the mask, and one of the two: the other has a generation that runs and a slot that is free, and waits
  assert.ok(engine.running.has("node_slow_c"));
  const first = engine.running.has("node_slow_a") ? "node_slow_a" : "node_slow_b";
  const second = first === "node_slow_a" ? "node_slow_b" : "node_slow_a";
  assert.deepEqual([...engine.running].sort(), [first, "node_slow_c"].sort());
  assert.equal(now()[first], "working");
  assert.equal(now()[second], "pending", "not being worked on until the graphics processor is free");
  assert.deepEqual(
    queue.list().map((generation) => generation.status),
    ["running", "running", "running"],
  );
  // the stretch ending frees a slot, which is still not the waiting one's
  engine.finish("node_slow_c");
  await tick();
  await tick();
  assert.deepEqual([...engine.running], [first]);
  engine.finish(first);
  await until(() => engine.running.has(second));
  assert.equal(now()[second], "working");
  engine.finish(second);
  const done = await engine.settled(queue);
  assert.deepEqual(
    done.map((generation) => generation.status),
    ["completed", "completed", "completed"],
  );
  assert.equal(engine.most(), 2);
});
