// The engine as a whole: generations of a small workflow through the queue, with a stand-in for the worker
// (engine-helpers.ts). What a step is for the worker is engine-runners.test.ts; the pictures of what the steps
// gave are engine-pictures.test.ts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { flatten } from "@fasterism/shared/execution/plan";
import { isFinished, type Generation, type GenerationEvent } from "@fasterism/shared/generation";
import { isWriteup } from "@fasterism/shared/execution/writeup";
import { assertValid } from "@fasterism/shared/validator";
import { connect, setParam } from "@fasterism/shared/workflow/edit";
import { newStep } from "@fasterism/shared/workflow/graph";
import { flatKindIssues } from "@fasterism/shared/workflow/kinds";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import {
  arrivingOn,
  cachedFileByHash,
  outputFile,
  outputFiles,
  outputsId,
  outputsTool,
  stepLog,
  type Environment,
  type Runner,
} from "../src/engine/engine.ts";
import { FileIndex, mapLimited, readKeywords } from "../src/engine/files.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { runnerFor } from "../src/engine/runners.ts";
import { StepStatuses } from "../src/engine/statuses.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";
import { addStep, fake, fits, home, settled, statuses, unusedWorker, workflow, writeFakePicture } from "./engine-helpers.ts";

test("FITS keywords are read from the header", async (t) => {
  const directory = await home(t);
  const path = join(directory, "a.fit");
  await writeFile(
    path,
    fits({ IMAGETYP: "'Light   '           / type", FILTER: "'L       '", EXPTIME: "               120.0", OBJECT: "'O''Neill'" }),
  );
  assert.deepEqual(await readKeywords(path), {
    SIMPLE: true,
    BITPIX: 16,
    NAXIS: 0,
    IMAGETYP: "Light",
    FILTER: "L",
    EXPTIME: 120,
    OBJECT: "O'Neill",
  });
});

test("a set is each file once, whatever it is called, in hash order", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "a.txt"), "one");
  await writeFile(join(directory, "b.txt"), "two");
  await writeFile(join(directory, "c.txt"), "one");
  const refs = await new FileIndex(join(directory, "index")).refs(["a.txt", "b.txt", "c.txt"].map((name) => join(directory, name)));
  assert.equal(refs.length, 2);
  assert.ok((refs[0]?.hash ?? "") < (refs[1]?.hash ?? ""));
});

test("a generation runs its steps in order, then finds them cached, and runs again what changed", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  await writeFile(join(directory, "r1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'R'" }));
  const { env, jobs, settled } = fake(directory);
  const queue = new GenerationQueue(env);
  const events: GenerationEvent[] = [];
  queue.subscribe((event) => events.push(event));

  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [first] = await settled(queue);
  assert.equal(first?.status, "completed");
  assert.deepEqual(statuses(first), ["node_files:completed", "node_select:completed", "node_pick:completed", "node_jpeg:completed"]);
  assert.equal(first?.steps[1]?.message, "1 of 2 files");
  // only the JPEG is a job of the worker: it is told the tool it is a step of, and where its console goes
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.op, "jpeg");
  assert.equal(jobs[0]?.tool, "tool_app_jpeg");
  assert.equal(jobs[0]?.name, "JPEG");
  assert.deepEqual(jobs[0]?.params, { name: "", quality: 90 });
  assert.deepEqual(
    jobs[0]?.inputs["in_image"]?.map((file) => file.path),
    [join(directory, "l1.fit")],
  );
  assert.equal(basename(jobs[0]?.outDir ?? ""), "files");
  assert.equal(jobs[0]?.log, join(jobs[0]?.outDir ?? "", "..", "console.log"));
  // every step was seen working before it was seen done
  const seen = events.flatMap((event) =>
    event.type === "update" ? event.generation.steps.filter((step) => step.status === "working").map((step) => step.id) : [],
  );
  assert.deepEqual([...new Set(seen)], ["node_files", "node_select", "node_pick", "node_jpeg"]);
  assert.ok(first?.steps.every((step) => step.startedAt !== null && step.finishedAt !== null));

  // again: the folder is read again, everything after it is as it was
  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [second] = await settled(queue);
  assert.deepEqual(statuses(second), ["node_files:completed", "node_select:cached", "node_pick:cached", "node_jpeg:cached"]);
  assert.equal(jobs.length, 1);

  // another R frame changes what Select reads but not what it gives: only Select runs again
  await writeFile(join(directory, "r2.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'R'", GAIN: "100" }));
  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [third] = await settled(queue);
  assert.deepEqual(statuses(third), ["node_files:completed", "node_select:completed", "node_pick:cached", "node_jpeg:cached"]);

  // a setting of the last step changes: only that one runs
  const finer = workflow();
  finer.graph.nodes["node_jpeg"] = { tool: "tool_app_jpeg", params: { name: "", quality: 95 } };
  queue.enqueue(finer, [["node_jpeg"]]);
  const [fourth] = await settled(queue);
  assert.deepEqual(statuses(fourth), ["node_files:completed", "node_select:cached", "node_pick:cached", "node_jpeg:completed"]);
  // and what the workflow is called changes nothing
  finer.title = "Other";
  queue.enqueue(finer, [["node_jpeg"]]);
  assert.deepEqual(statuses((await settled(queue))[0]), [
    "node_files:completed",
    "node_select:cached",
    "node_pick:cached",
    "node_jpeg:cached",
  ]);
  assert.equal(queue.list().length, 5);
  assert.equal(queue.list()[1], fourth); // newest first

  queue.clear();
  assert.deepEqual(queue.list(), []);
  assert.equal(events.at(-1)?.type, "snapshot");
});

test("a step whose entry another process is making waits for it, and takes it over once that process is gone", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, jobs, settled } = fake(directory);
  const queue = new GenerationQueue(env);
  queue.enqueue(workflow(), [["node_jpeg"]]);
  assert.equal((await settled(queue))[0]?.status, "completed");
  // the JPEG's entry let go, and taken by another process (still running) as if it were making it just now
  const entry = dirname(jobs[0]?.outDir ?? "");
  await rm(entry, { recursive: true, force: true });
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  t.after(() => other.kill());
  const lock = join(dirname(dirname(entry)), "locks", basename(entry));
  await mkdir(lock, { recursive: true });
  await writeFile(join(lock, "pid"), String(other.pid));
  queue.enqueue(workflow(), [["node_jpeg"]]);
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(jobs.length, 1, "the JPEG was made while another process had its entry");
  // that process ends without letting go: its lock is taken over and the step made
  const ended = new Promise((resolve) => other.once("exit", resolve));
  other.kill();
  await ended;
  const [again] = await settled(queue);
  assert.equal(again?.status, "completed");
  assert.equal(jobs.length, 2);
  await assert.rejects(stat(lock), "the lock is let go once the step is made");
});

test("the same image written again at another time is the same file: what was made of it stays cached", async (t) => {
  const directory = await home(t);
  const light = (cards: Record<string, string>): Buffer =>
    Buffer.concat([fits({ IMAGETYP: "'Light'", FILTER: "'L'", ...cards }), Buffer.from("the pixels")]);
  await writeFile(join(directory, "l1.fit"), light({ DATE: "'2026-11-01T04:00:00'" }));
  const { env, jobs, settled } = fake(directory);
  const queue = new GenerationQueue(env);
  queue.enqueue(workflow(), [["node_jpeg"]]);
  await settled(queue);
  assert.equal(jobs.length, 1);

  // the card that says when the file was written is no part of what the file is (files.ts)
  await writeFile(join(directory, "l1.fit"), light({ DATE: "'2026-11-02T05:00:00'" }));
  queue.enqueue(workflow(), [["node_jpeg"]]);
  assert.deepEqual(statuses((await settled(queue))[0]), [
    "node_files:completed",
    "node_select:cached",
    "node_pick:cached",
    "node_jpeg:cached",
  ]);
  assert.equal(jobs.length, 1);

  // any other card is
  await writeFile(join(directory, "l1.fit"), light({ DATE: "'2026-11-02T05:00:00'", GAIN: "100" }));
  queue.enqueue(workflow(), [["node_jpeg"]]);
  assert.deepEqual(statuses((await settled(queue))[0]), [
    "node_files:completed",
    "node_select:completed",
    "node_pick:completed",
    "node_jpeg:completed",
  ]);
  assert.equal(jobs.length, 2);
});

test("a step asked to be run again is, though it is cached, and what reads it stays cached if it gives the same", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, jobs, settled } = fake(directory);
  const queue = new GenerationQueue(env);
  queue.enqueue(workflow(), [["node_jpeg"]]);
  await settled(queue);
  assert.equal(jobs.length, 1);

  const before = queue.list()[0]?.steps[3]?.outputs;
  // the last step: done again, what it reads still cached
  queue.enqueue(workflow(), [["node_jpeg"]], [["node_jpeg"]]);
  const [again] = await settled(queue);
  // what it gave has another id, though its cache key is the same: the editor does not take the old files for the new
  const after = again?.steps[3]?.outputs;
  assert.ok(before !== undefined && after !== undefined && before !== after, `${before} then ${after}`);
  assert.equal(after.split(".")[0], before.split(".")[0]);
  assert.deepEqual(statuses(again), ["node_files:completed", "node_select:cached", "node_pick:cached", "node_jpeg:completed"]);
  assert.equal(jobs.length, 2);
  // and its new entry is the one found next time
  queue.enqueue(workflow(), [["node_jpeg"]]);
  const found = (await settled(queue))[0]?.steps[3];
  assert.equal(found?.status, "cached");
  assert.equal(found?.outputs, after);
  assert.equal(jobs.length, 2);

  // a step in the middle: run again, and the JPEG after it, given the same image, is still cached
  queue.enqueue(workflow(), [["node_jpeg"]], [["node_pick"]]);
  assert.deepEqual(statuses((await settled(queue))[0]), [
    "node_files:completed",
    "node_select:cached",
    "node_pick:completed",
    "node_jpeg:cached",
  ]);
  assert.equal(jobs.length, 2);
});

test("a step with nothing to work on is skipped, and so is what needs it", async (t) => {
  const directory = await home(t);
  const { env, jobs, settled } = fake(directory);
  const queue = new GenerationQueue(env);
  queue.enqueue(workflow(), [["node_jpeg"], ["node_lonely"]]);
  const [lonely, exported] = await settled(queue);
  // an empty folder: Select has an optional input and runs (giving nothing), Pick and JPEG cannot
  assert.deepEqual(statuses(exported), ["node_files:completed", "node_select:completed", "node_pick:skipped", "node_jpeg:skipped"]);
  assert.equal(exported?.steps[2]?.message, "Nothing arrives on “Files”");
  assert.equal(exported?.status, "completed");
  assert.deepEqual(statuses(lonely), ["node_lonely:skipped"]);
  assert.equal(lonely?.steps[0]?.message, "Nothing is connected to “Image”");
  assert.equal(jobs.length, 0);
});

test("a failed step ends its generation, leaves the rest not started, and the next generation still runs", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, settled } = fake(directory, (step) =>
    step.id === "node_pick" ? { run: () => Promise.reject(new Error("no good")) } : undefined,
  );
  const queue = new GenerationQueue(env);
  queue.enqueue(workflow(), [["node_jpeg"], ["node_select"]]);
  const [second, first] = await settled(queue);
  assert.equal(first?.status, "error");
  assert.deepEqual(statuses(first), ["node_files:completed", "node_select:completed", "node_pick:error", "node_jpeg:pending"]);
  assert.equal(first?.steps[2]?.message, "no good");
  assert.equal(second?.status, "completed");
  assert.deepEqual(statuses(second), ["node_files:completed", "node_select:cached"]);
  // nothing of the failed step counts as cached
  queue.enqueue(workflow(), [["node_pick"]]);
  assert.equal((await settled(queue))[0]?.steps[2]?.status, "error");
});

test("a step whose tool the engine has no runner for fails, saying so", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, settled } = fake(directory);
  const queue = new GenerationQueue({ ...env, runner: (step) => (step.id === "node_pick" ? undefined : runnerFor(step)) });
  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [generation] = await settled(queue);
  assert.deepEqual(statuses(generation), ["node_files:completed", "node_select:completed", "node_pick:error", "node_jpeg:pending"]);
  assert.match(generation?.steps[2]?.message ?? "", /^Pick one frame steps cannot be run yet/);
});

test("generations run one at a time in the order asked for; a queued or running one can be cancelled", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  let release = (): void => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let started = (): void => {};
  const running = new Promise<void>((resolve) => (started = resolve));
  const slow: Runner = {
    run: ({ signal }) =>
      new Promise((resolve, reject) => {
        started();
        signal.addEventListener("abort", () => reject(signal.reason));
        void held.then(() => resolve({ outputs: {} }));
      }),
  };
  const { env, settled } = fake(directory, (step) => (step.id === "node_select" ? slow : undefined));
  const queue = new GenerationQueue(env);
  const [a, b, c] = queue.enqueue(workflow(), [["node_select"], ["node_files"], ["node_files"]]);
  await running;
  assert.equal(queue.busy, true);
  assert.deepEqual(
    queue.list().map((generation) => generation.status),
    ["queued", "queued", "running"],
  );
  queue.cancel(b?.id ?? "");
  queue.cancel(a?.id ?? "");
  const done = await settled(queue);
  release();
  assert.deepEqual(
    done.map((generation) => generation.status),
    ["completed", "cancelled", "cancelled"],
  );
  assert.equal(done[0]?.id, c?.id);
  assert.deepEqual(statuses(done[2]), ["node_files:completed", "node_select:pending"]);
  assert.deepEqual(statuses(done[1]), ["node_files:pending"]);
  // nothing happens to one that is over, or to one there never was
  queue.cancel(c?.id ?? "");
  queue.cancel("no such generation");
  assert.equal(queue.list()[0]?.status, "completed");
});

test("whoever waits for the queue to have nothing left to do is told once the last generation has ended", async (t) => {
  const directory = await home(t);
  const { env, settled } = fake(directory);
  const queue = new GenerationQueue(env);
  let idle = 0;
  const stop = queue.onIdle(() => idle++);
  queue.enqueue(workflow(), [["node_files"], ["node_select"]]);
  await settled(queue);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(idle, 1);
  assert.equal(queue.busy, false);
  stop();
  queue.enqueue(workflow(), [["node_files"]]);
  await settled(queue);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(idle, 1);
});

test("a generation keeps where its workflow is in the library, when the request said", async (t) => {
  const { env, settled } = fake(await home(t));
  const queue = new GenerationQueue(env);
  const [said] = queue.enqueue(workflow(), [["node_files"]], [], "Nebulas/M42");
  const [unsaid] = queue.enqueue(workflow(), [["node_files"]]);
  assert.equal(said?.file, "Nebulas/M42");
  assert.equal(unsaid !== undefined && "file" in unsaid, false);
  await settled(queue);
});

test("no home directory is an error of the generation, said in words", async () => {
  const queue = new GenerationQueue({
    home: () => Promise.reject(new Error("No home directory is set")),
    runner: runnerFor,
    worker: unusedWorker,
  });
  const done = new Promise<Generation>((resolve) =>
    queue.subscribe((event) => event.type === "update" && isFinished(event.generation) && resolve(event.generation)),
  );
  queue.enqueue(workflow(), [["node_files"]]);
  const generation = await done;
  assert.equal(generation.status, "error");
  assert.equal(generation.error, "No home directory is set");
});

test("the cache record of a step names its outputs", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, jobs, settled } = fake(directory);
  const queue = new GenerationQueue(env);
  queue.enqueue(workflow(), [["node_jpeg"]]);
  await settled(queue);
  const record: unknown = JSON.parse(await readFile(join(jobs[0]?.outDir ?? "", "..", "record.json"), "utf8"));
  assert.ok(typeof record === "object" && record !== null && "outputs" in record);
  // and the step says where: the file itself is to be had by that and the port
  const [done] = queue.list();
  const root = join(directory, ".fasterism");
  const id = done?.steps[3]?.outputs ?? "";
  const written = join(jobs[0]?.outDir ?? "", "JPEG.txt");
  assert.equal(await outputFile(root, id, "out_image"), written);
  assert.equal(await outputFile(root, id, "out_nothing"), undefined);
  assert.equal(await outputFile(root, "../index", "out_image"), undefined);
  // all of a port's files likewise, the tool of the step that gave them, and a file by its hash alone
  const [given, ...more] = (await outputFiles(root, id, "out_image")) ?? [];
  assert.deepEqual([given?.path, given?.name, more.length], [written, "JPEG.txt", 0]);
  assert.equal(await outputFiles(root, id, "out_nothing"), undefined);
  assert.equal(await outputsTool(root, id), "tool_app_jpeg");
  assert.equal(await outputsTool(root, "0".repeat(64)), undefined);
  assert.equal((await cachedFileByHash(root, given?.hash ?? ""))?.path, written);
  assert.equal(await cachedFileByHash(root, "0".repeat(64)), undefined);
  // an id is the cache key and when the entry was written; the bare key of a record from before is taken too
  const [key = ""] = id.split(".");
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.match(id, /^[0-9a-f]{64}\.[0-9a-z]+$/);
  assert.equal(outputsId(key, 36), `${key}.10`);
  assert.equal(await outputFile(root, key, "out_image"), written);
  // what Files gives is not kept
  assert.equal(done?.steps[0]?.outputs, undefined);
  // the output is gone: the record no longer counts, and the step runs again
  await rm(written);
  assert.equal(await cachedFileByHash(root, given?.hash ?? ""), undefined);
  queue.enqueue(workflow(), [["node_jpeg"]]);
  assert.equal((await settled(queue))[0]?.steps[3]?.status, "completed");
  assert.equal(await outputFile(root, id, "out_image"), join(jobs[1]?.outDir ?? "", "JPEG.txt"));
});

test("a step whose files the cache let go of is still cached, and is done again only when its files are needed", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  // Pick writes a file of its own here, the same every time, as a step done again does (files.ts)
  let picks = 0;
  const { env, jobs, settled } = fake(directory, (step) =>
    step.id === "node_pick"
      ? {
          async run(context) {
            picks += 1;
            const path = join(context.outDir, "picked.txt");
            await writeFile(path, `picked from ${context.inputs["in_files"]?.length} file(s)`);
            return { outputs: { out_image: [path] } };
          },
        }
      : undefined,
  );
  const queue = new GenerationQueue(env);
  const root = join(directory, ".fasterism");
  const pickEntry = async (): Promise<string> => join(root, "cache", (queue.list()[0]?.steps[2]?.outputs ?? "").split(".")[0] ?? "");
  queue.enqueue(workflow(), [["node_jpeg"]]);
  await settled(queue);
  assert.deepEqual([picks, jobs.length], [1, 1]);
  // its record says what arrived at it
  const record: unknown = JSON.parse(await readFile(join(await pickEntry(), "record.json"), "utf8"));
  assert.match(JSON.stringify(record), /"inputs":\{"in_files":\["[0-9a-f]{64}"\]\}/);

  // the cleanup lets go of Pick's files (cachegc.ts): the JPEG after it, which is there, needs nothing of them
  const picked = await pickEntry();
  await rm(join(picked, "files"), { recursive: true });
  queue.enqueue(workflow(), [["node_jpeg"]]);
  assert.deepEqual(statuses((await settled(queue))[0]), [
    "node_files:completed",
    "node_select:cached",
    "node_pick:cached",
    "node_jpeg:cached",
  ]);
  assert.deepEqual([picks, jobs.length], [1, 1]);
  // what it gave cannot be handed out meanwhile
  assert.equal(await outputFile(root, queue.list()[0]?.steps[2]?.outputs ?? "", "out_image"), undefined);

  // the JPEG has to be done (another setting): Pick is done again first, gives the same file, and the JPEG runs on it
  const finer = workflow();
  finer.graph.nodes["node_jpeg"] = { tool: "tool_app_jpeg", params: { name: "", quality: 95 } };
  queue.enqueue(finer, [["node_jpeg"]]);
  const [remade] = await settled(queue);
  assert.deepEqual(statuses(remade), ["node_files:completed", "node_select:cached", "node_pick:completed", "node_jpeg:completed"]);
  assert.deepEqual([picks, jobs.length], [2, 2]);
  assert.equal(await readFile(join(picked, "files", "picked.txt"), "utf8"), "picked from 1 file(s)");
  assert.equal(jobs[1]?.inputs["in_image"]?.[0]?.path, join(picked, "files", "picked.txt"));

  // what a generation is for is wanted as files: Pick, generated itself, is done again
  await rm(join(picked, "files"), { recursive: true });
  queue.enqueue(workflow(), [["node_pick"]]);
  assert.deepEqual(statuses((await settled(queue))[0]), ["node_files:completed", "node_select:cached", "node_pick:completed"]);
  assert.equal(picks, 3);

  // and the JPEG of before, with Pick's files and its own let go: both are done again, and in that order
  await rm(join(picked, "files"), { recursive: true });
  await rm(join(jobs[0]?.outDir ?? ""), { recursive: true });
  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [both] = await settled(queue);
  assert.equal(both?.status, "completed");
  assert.deepEqual(statuses(both), ["node_files:completed", "node_select:cached", "node_pick:completed", "node_jpeg:completed"]);
  assert.deepEqual([picks, jobs.length], [4, 3]);
});

test("a write-up is the account of what is upstream of it, as a file, and another one when that changes though the image does not", async (t) => {
  const directory = await home(t);
  await writeFile(
    join(directory, "l1.fit"),
    fits({ IMAGETYP: "'Light'", FILTER: "'L'", EXPTIME: "120.0", "DATE-OBS": "'2026-11-01T04:00:00'", INSTRUME: "'Camera'" }),
  );
  await writeFile(join(directory, "r1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'R'" }));
  const described = (): Workflow => {
    const result = workflow();
    result.graph.nodes["node_writeup"] = {
      tool: "tool_app_writeup",
      params: { title: "", telescope: "A telescope", mount: "", notes: "" },
    };
    result.graph.edges["edge_4"] = { from: { node: "node_jpeg", port: "out_image" }, to: { node: "node_writeup", port: "in_final" } };
    // the frames are registered on their way to Pick: the frames that are registered are the lights of the account
    result.graph.nodes["node_register"] = newStep("tool_app_register");
    result.graph.edges["edge_2"] = { from: { node: "node_select", port: "out_files" }, to: { node: "node_register", port: "in_frames" } };
    result.graph.edges["edge_5"] = { from: { node: "node_register", port: "out_files" }, to: { node: "node_pick", port: "in_files" } };
    result.layout.columns.push("col_5");
    result.layout.cells["col_5"] = { row_1: "node_writeup", row_2: "node_register" };
    assertValid(isWorkflow, result, "workflow");
    return result;
  };
  // (a registration that keeps every frame as it is)
  const register: Runner = {
    run: (context) => Promise.resolve({ outputs: { out_files: context.inputs["in_frames"] ?? [] }, message: "registered" }),
  };
  const faked = fake(directory, (step) => (step.tool.id === "tool_app_register" ? register : undefined));
  const { jobs, settled } = faked;
  // (the app settings' Write-up lines, as they are at each generation)
  let defaults = { telescope: "", mount: "", notes: "" };
  const queue = new GenerationQueue({ ...faked.env, writeupDefaults: () => Promise.resolve(defaults) });
  const generate = async (workflow: Workflow) => {
    queue.enqueue(workflow, [["node_writeup"]]);
    const step = (await settled(queue))[0]?.steps.at(-1);
    const path = await outputFile(join(directory, ".fasterism"), step?.outputs ?? "", "out_writeup");
    const file: unknown = path === undefined ? undefined : JSON.parse(await readFile(path, "utf8"));
    assertValid(isWriteup, file, "the write-up");
    return { step, path, file };
  };

  const first = await generate(described());
  assert.equal(first.step?.status, "completed");
  assert.equal(first.step?.message, "1 filter, 2 min, 1 processing step");
  assert.equal(basename(first.path ?? ""), "writeup.json");
  assert.match(
    first.file.markdown,
    /^\*\*Test\*\*\n\n\*\*Capture \(2026-11-01\):\*\*\n- 1 × 120 s of L \(2 min\)\n- Calibration: none\n\n\*\*Equipment:\*\* A telescope; Camera\n\n\*\*Processing \(Siril \+ Fasterism \d+\.\d+\.\d+\):\*\*\n- L: star alignment$/,
  );
  assert.match(first.file.html, /^<h3>Test<\/h3>\n<p><strong>Capture/);
  assert.equal(first.file.facts.channels[0]?.filter, "L");
  assert.equal(jobs.length, 1); // the JPEG: the write-up itself is no job of the worker

  // again: as it was
  assert.equal((await generate(described())).step?.status, "cached");

  // the same frames chosen by another setting are the same image, and still another account
  const other = described();
  other.graph.nodes["node_files"] = { tool: "tool_app_files", params: { path: "", glob: "*.fit", recursive: true, linearity: "unknown" } };
  const second = await generate(other);
  assert.equal(second.step?.status, "completed");
  assert.equal(jobs.length, 1);
  assert.equal(second.file.markdown, first.file.markdown);

  // with no title of its own and no object in the headers it is called after the workflow, and follows its name
  const renamed = described();
  renamed.title = "Andromeda";
  const third = await generate(renamed);
  assert.equal(third.step?.status, "completed");
  assert.match(third.file.markdown, /^\*\*Andromeda\*\*\n/);

  // a line it leaves empty is the settings', and follows them; one it has its own for is its own
  defaults = { telescope: "Another telescope", mount: "", notes: "" };
  assert.equal((await generate(renamed)).step?.status, "cached");
  defaults = { telescope: "Another telescope", mount: "A platform", notes: "Bortle 4." };
  const fourth = await generate(renamed);
  assert.equal(fourth.step?.status, "completed");
  assert.match(fourth.file.markdown, /\*\*Equipment:\*\* A telescope; Camera; A platform\n/);
  assert.match(fourth.file.markdown, /\n\nBortle 4\.$/);
  defaults = { ...defaults, mount: "Another platform" };
  assert.match((await generate(renamed)).file.markdown, /Camera; Another platform\n/);
});

test("a step done by the worker names what was printed while it was, cached or failed too", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, settled } = fake(directory);
  const remembered = new StepStatuses(env.home);
  const queue = new GenerationQueue(env, Date.now, remembered);
  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [first] = await settled(queue);
  // only JPEG goes to the worker
  const id = first?.steps[3]?.log ?? "";
  assert.deepEqual(
    first?.steps.map((step) => step.log),
    [undefined, undefined, undefined, id],
  );
  assert.equal(await stepLog(root, id), "the console of JPEG");
  assert.equal(await stepLog(root, "../index"), undefined);
  assert.equal(await stepLog(root, "0".repeat(64)), undefined);
  // and the record of the attempt keeps it, for `status` to name after the generation is forgotten
  const records = await new StepStatuses(env.home).lookup(first?.steps.map((step) => step.fingerprint) ?? []);
  assert.deepEqual(
    first?.steps.map((step) => records[step.fingerprint]?.log),
    [undefined, undefined, undefined, id],
  );

  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [second] = await settled(queue);
  assert.equal(second?.steps[3]?.status, "cached");
  assert.equal(second?.steps[3]?.log, id);

  // a job that fails after its programs printed something
  const failing: Environment = {
    ...env,
    worker: {
      async run(job) {
        await writeFile(job.log, "it went wrong here");
        throw new Error("failed");
      },
      stop: () => Promise.resolve(),
    },
  };
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'", OBJECT: "'other'" }));
  // (this worker makes no picture either, which is said and fails nothing)
  t.mock.method(console, "error", () => undefined);
  const again = new GenerationQueue(failing);
  again.enqueue(workflow(), [["node_jpeg"]]);
  const [failed] = await settled(again);
  assert.equal(failed?.steps[3]?.status, "error");
  assert.equal(failed?.steps[3]?.message, "failed");
  assert.equal(await stepLog(root, failed?.steps[3]?.log ?? ""), "it went wrong here");
});

test("a tool is not run on the kind of image it is not made for", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, jobs, settled } = fake(directory);
  // Files, said to be linear → Pick one frame → Curves, which are for an image as it is seen
  const edits = [
    addStep("tool_app_files", { column: 0, row: 0 }),
    addStep("tool_app_pick", { column: 1, row: 0 }),
    addStep("tool_app_curves", { column: 2, row: 0 }),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" }),
    setParam("node_1", "linearity", "linear"),
  ];
  const linear = edits.reduce<ReadonlyWorkflow>((workflow, edit) => edit(workflow).workflow, emptyWorkflow());
  /** A workflow as the queue takes it: one that may be changed. */
  const plain = (workflow: ReadonlyWorkflow): Workflow => {
    const copy: unknown = JSON.parse(JSON.stringify(workflow));
    assertValid(isWorkflow, copy, "workflow");
    return copy;
  };
  const queue = new GenerationQueue(env);
  queue.enqueue(plain(linear), [["node_3"]]);
  const [refused] = await settled(queue);
  assert.deepEqual(statuses(refused), ["node_1:completed", "node_2:completed", "node_3:error"]);
  assert.match(refused?.steps[2]?.message ?? "", /takes a stretched image, and “Pick one frame” gives a linear image/);
  assert.equal(jobs.length, 0);

  // with nothing said of the files it is let through
  queue.enqueue(plain(setParam("node_1", "linearity", "unknown")(linear).workflow), [["node_3"]]);
  const run = (await settled(queue)).find((generation) => generation.id !== refused?.id);
  assert.equal(statuses(run)?.[2], "node_3:completed");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.op, "siril");
});

// Files → Lightness mask → Auto crop, and Files → Pick one frame → Lightness mask: a step run over the set that arrives on its
// mappable image, and the same step run once. And a Lightness mask given both single images, each on a line of its own:
// a set of the two.
function overSet(): Workflow {
  const result: Workflow = {
    ...emptyWorkflow(),
    title: "Over a set",
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "", glob: "*.fit", recursive: false, linearity: "unknown" } },
        node_each: newStep("tool_app_lightnessmask"),
        node_crop: newStep("tool_app_autocrop"),
        node_pick: newStep("tool_app_pick"),
        node_one: newStep("tool_app_lightnessmask"),
        node_both: newStep("tool_app_lightnessmask"),
      },
      edges: {
        edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_each", port: "in_image" } },
        // (a line that fitted when it was drawn, before the mask was given a set: a mistake now, not an error of the document)
        edge_2: { from: { node: "node_each", port: "out_image" }, to: { node: "node_crop", port: "in_image" } },
        edge_3: { from: { node: "node_files", port: "out_files" }, to: { node: "node_pick", port: "in_files" } },
        edge_4: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_one", port: "in_image" } },
        edge_5: { from: { node: "node_pick", port: "out_image" }, to: { node: "node_both", port: "in_image" } },
        edge_6: { from: { node: "node_one", port: "out_image" }, to: { node: "node_both", port: "in_image" } },
      },
    },
    layout: {
      columns: ["col_1", "col_2", "col_3", "col_4"],
      rows: ["row_1", "row_2"],
      cells: {
        col_1: { row_1: "node_files" },
        col_2: { row_1: "node_each", row_2: "node_pick" },
        col_3: { row_1: "node_crop", row_2: "node_one" },
        col_4: { row_2: "node_both" },
      },
    },
  };
  assertValid(isWorkflow, result, "workflow");
  return result;
}

test("a step given a set on its mappable image is run over it, gives a set on every output, and a set of one is still a set", async (t) => {
  const directory = await home(t);
  for (const name of ["a", "b", "c"]) await writeFile(join(directory, `${name}.fit`), fits({ IMAGETYP: "'Light'", OBJECT: `'${name}'` }));
  // the worker's side of `map` (server/worker/context.py): one output for each frame, named after it
  const jobs: WorkerJob[] = [];
  const worker: ImageWorker = {
    async run(job): Promise<WorkerOutputs> {
      if (job.op === "preview") return writeFakePicture(job, "10x10");
      jobs.push(job);
      await writeFile(job.log, "console");
      const each = job.map === undefined ? [undefined] : (job.inputs[job.map] ?? []);
      const out: { path: string }[] = [];
      for (const [index, frame] of each.entries()) {
        const path = join(job.outDir, `${frame === undefined ? job.name : basename(frame.path, ".fit")}.fit`);
        await writeFile(path, `stretched ${frame?.path ?? job.inputs["in_image"]?.[0]?.path} (${index})`);
        out.push({ path });
      }
      return { ok: true, outputs: { out_image: out }, message: `${out.length} frames` };
    },
    stop: () => Promise.resolve(),
  };
  const env: Environment = { home: () => Promise.resolve(directory), runner: runnerFor, worker };
  const queue = new GenerationQueue(env);

  // what the plan says, before anything runs: the step over the set maps its image, the one after a Pick does not
  const flat = flatten(overSet());
  assert.equal(flat.get("node_each")?.mapped, "in_image");
  assert.equal(flat.get("node_one")?.mapped, undefined);
  // (two lines of one file each are a set of the two)
  assert.equal(flat.get("node_both")?.mapped, "in_image");
  assert.deepEqual(
    flatKindIssues(flat).map((issue) => [issue.step, issue.port]),
    [["node_crop", "in_image"]],
  );

  queue.enqueue(overSet(), [["node_each"]]);
  const [over] = await settled(queue);
  assert.equal(over?.status, "completed");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.op, "lightnessmask");
  assert.equal(jobs[0]?.map, "in_image");
  assert.equal(jobs[0]?.inputs["in_image"]?.length, 3);
  const each = over?.steps.find((step) => step.id === "node_each");
  assert.deepEqual(each?.counts, { out_image: 3 });
  // and its picture is of the first image of the set
  assert.match(each?.images?.["out_image"] ?? "", /^[0-9a-f]{64}$/);

  // once, on the one image Pick gives: no `map`
  queue.enqueue(overSet(), [["node_one"]]);
  await settled(queue);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1]?.map, undefined);
  assert.equal(jobs[1]?.inputs["in_image"]?.length, 1);

  // the step after it takes one file: it is not run, and says why
  queue.enqueue(overSet(), [["node_crop"]]);
  const [cropped] = await settled(queue);
  const crop = cropped?.steps.find((step) => step.id === "node_crop");
  assert.equal(crop?.status, "error");
  assert.match(crop?.message ?? "", /takes a single file, and “Mask” of “Lightness mask” gives a set of files/);
  assert.equal(jobs.length, 2);

  // two single images on one mappable input, each on its own line: the step is run over the set of both
  queue.enqueue(overSet(), [["node_both"]]);
  const [both] = await settled(queue);
  assert.equal(both?.status, "completed");
  assert.equal(jobs.length, 3);
  assert.equal(jobs[2]?.map, "in_image");
  assert.equal(jobs[2]?.inputs["in_image"]?.length, 2);
  assert.deepEqual(both?.steps.find((step) => step.id === "node_both")?.counts, { out_image: 2 });

  // a set of one is a set: with only a.fit left, the step after Pick is given that one file, and the step over
  // the set a set of it; the same file and the same settings, and yet another step (another cache key), run over it
  await rm(join(directory, "b.fit"));
  await rm(join(directory, "c.fit"));
  queue.enqueue(overSet(), [["node_one"]]);
  await settled(queue);
  const before = jobs.length;
  queue.enqueue(overSet(), [["node_each"]]);
  const [last] = await settled(queue);
  assert.equal(jobs.length, before + 1);
  assert.equal(jobs.at(-1)?.map, "in_image");
  assert.deepEqual(last?.steps.find((step) => step.id === "node_each")?.counts, { out_image: 1 });
});

test("more than one file on an input that takes one, of a step that is not run over a set, fails the step", async (t) => {
  const directory = await home(t);
  for (const name of ["a", "b"]) await writeFile(join(directory, `${name}.fit`), fits({ IMAGETYP: "'Light'", FILTER: `'${name}'` }));
  // a Pick that gives every frame, which none does: what arrives is counted where it arrives, whatever the plan said
  const { env, jobs, settled } = fake(directory, (step) =>
    step.id === "node_pick"
      ? { run: (context) => Promise.resolve({ outputs: { out_image: context.inputs["in_files"] ?? [] } }) }
      : undefined,
  );
  const document = workflow();
  document.graph.nodes["node_select"] = { tool: "tool_app_select", params: { imageType: "Light", filter: "", where: [] } };
  assert.equal(flatten(document).get("node_jpeg")?.mapped, undefined);
  const queue = new GenerationQueue(env);
  queue.enqueue(document, [["node_jpeg"]]);
  const [generation] = await settled(queue);
  assert.deepEqual(statuses(generation), ["node_files:completed", "node_select:completed", "node_pick:completed", "node_jpeg:error"]);
  assert.equal(generation?.steps[3]?.message, "“Image” takes one file, and 2 arrive");
  assert.equal(jobs.length, 0);
});

test("how each attempt at a step ended is remembered by fingerprint, next to the cache", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, settled } = fake(directory, (step) =>
    step.id === "node_pick" ? { run: () => Promise.reject(new Error("no frame to pick")) } : undefined,
  );
  const remembered = new StepStatuses(env.home);
  const queue = new GenerationQueue(env, Date.now, remembered);

  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [generation] = await settled(queue);
  assert.deepEqual(statuses(generation), ["node_files:completed", "node_select:completed", "node_pick:error", "node_jpeg:pending"]);
  const prints = generation?.steps.map((step) => step.fingerprint) ?? [];
  assert.equal(new Set(prints).size, 4);

  // what was attempted has a record; JPEG never was. They are written by the time the generation is over: one
  // read from the file then has them all.
  const found = await new StepStatuses(env.home).lookup(prints);
  assert.deepEqual(
    prints.map((print) => found[print]?.status),
    ["completed", "completed", "error", undefined],
  );
  assert.equal(found[prints[2] ?? ""]?.message, "no frame to pick");

  // a server started later knows the same
  await remembered.record("print", { status: "skipped", message: null, at: 1 });
  const later = await new StepStatuses(env.home).lookup([...prints, "print"]);
  assert.deepEqual(Object.keys(later).sort(), [...prints.slice(0, 3), "print"].sort());

  // and without a home directory nothing is known, and nothing fails
  const homeless = new StepStatuses(() => Promise.reject(new Error("No home directory is set")));
  await homeless.record("print", { status: "completed", message: null, at: 1 });
  assert.deepEqual(await homeless.lookup(["print"]), {});
});

test("the inputs of a step are generated, and handed over with the step, without doing the step", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env } = fake(directory);
  const queue = new GenerationQueue(env);

  let got: { step: string; arriving: string[] } | undefined;
  await queue.inputsOf(workflow(), ["node_pick"], (step, results) => {
    got = { step: step.id, arriving: arrivingOn(step, "in_files", results).map((file) => file.name) };
    return Promise.resolve();
  });
  assert.deepEqual(got, { step: "node_pick", arriving: ["l1.fit"] });
  const [generation] = queue.list();
  assert.match(generation?.label ?? "", /^Inputs of /);
  assert.equal(generation?.status, "completed");
  // the step itself is not among them
  assert.deepEqual(statuses(generation), ["node_files:completed", "node_select:completed"]);

  // a step that reads nothing needs no generation
  await queue.inputsOf(workflow(), ["node_files"], () => Promise.resolve());
  assert.equal(queue.list().length, 1);

  // what goes wrong afterwards is the generation's error, and the caller's
  await assert.rejects(
    queue.inputsOf(workflow(), ["node_pick"], () => Promise.reject(new Error("Siril is not there"))),
    /Siril is not there/,
  );
  assert.equal(queue.list()[0]?.error, "Siril is not there");
  // and so is a step that fails on the way
  const broken = new GenerationQueue({ ...env, home: () => Promise.reject(new Error("No home directory is set")) });
  await assert.rejects(
    broken.inputsOf(workflow(), ["node_pick"], () => Promise.resolve()),
    /No home directory is set/,
  );
  assert.throws(() => queue.inputsOf(workflow(), ["node_nowhere"], () => Promise.resolve()), /node_nowhere/);
});

test("work on many files stops when it is cancelled, without starting on the rest", async (t) => {
  const reason = new Error("cancelled by the test");
  const cancel = new AbortController();
  const started: number[] = [];
  const items = Array.from({ length: 200 }, (_, index) => index);
  const work = async (item: number): Promise<number> => {
    started.push(item);
    if (started.length === 10) cancel.abort(reason);
    await new Promise((resolve) => setImmediate(resolve));
    return item * 2;
  };
  await assert.rejects(mapLimited(items, 4, work, cancel.signal), (err) => err === reason);
  // (those under way when it was cancelled were the last)
  assert.ok(started.length <= 10 + 4, `${started.length} were started`);
  assert.deepEqual(await mapLimited([1, 2, 3], 2, work), [2, 4, 6]);
  await assert.rejects(mapLimited(items, 4, work, AbortSignal.abort(reason)), (err) => err === reason);

  // hashing a night of frames is such work
  const directory = await home(t);
  const paths = await Promise.all(
    items.map(async (item) => {
      const path = join(directory, `frame ${item}.fit`);
      await writeFile(path, `frame ${item}`);
      return path;
    }),
  );
  const index = new FileIndex(join(directory, "index"));
  await assert.rejects(index.refs(paths, AbortSignal.abort(reason)), (err) => err === reason);
  assert.equal((await index.refs(paths, new AbortController().signal)).length, 200);
});

test("a generation that is cancelled while its steps are hashed or read ends as cancelled", async (t) => {
  const directory = await home(t);
  for (let frame = 0; frame < 40; frame++)
    await writeFile(
      join(directory, `l${frame}.fit`),
      Buffer.concat([fits({ IMAGETYP: "'Light'", FILTER: "'L'" }), Buffer.from(String(frame))]),
    );
  const { env, settled } = fake(directory);
  const queue = new GenerationQueue(env);
  const [generation] = queue.enqueue(workflow(), [["node_select"]]);
  // (as soon as the first step is being worked on: the frames are then listed and hashed)
  queue.subscribe((event) => {
    if (event.type === "update" && event.generation.steps[0]?.status === "working") queue.cancel(generation?.id ?? "");
  });
  const [done] = await settled(queue);
  assert.equal(done?.status, "cancelled");
  assert.deepEqual(statuses(done), ["node_files:pending", "node_select:pending"]);
});

test("a generation that waits for what is done with its results can be cancelled while it waits", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env } = fake(directory);
  const queue = new GenerationQueue(env);

  // what "Open in Siril" does with them may take as long as an application takes to start, or never end
  let waiting = (): void => {};
  const reached = new Promise<void>((resolve) => (waiting = resolve));
  let given: AbortSignal | undefined;
  const opened = queue.inputsOf(workflow(), ["node_pick"], (_step, _results, signal) => {
    given = signal;
    waiting();
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("Siril was not waited for"))));
  });
  const rejected = assert.rejects(opened, /Generating the inputs of .* was cancelled/);
  await reached;
  const [generation] = queue.list();
  assert.equal(generation?.status, "running");
  assert.deepEqual(statuses(generation), ["node_files:completed", "node_select:completed"]);
  queue.cancel(generation?.id ?? "");
  await rejected;
  assert.equal(given?.aborted, true);
  assert.equal(queue.list()[0]?.status, "cancelled");
  assert.equal(queue.list()[0]?.error, null);

  // and the queue goes on
  await queue.inputsOf(workflow(), ["node_pick"], () => Promise.resolve());
  assert.equal(queue.list()[0]?.status, "completed");
  // a step that reads nothing has no generation to cancel, and is handed a signal all the same
  await queue.inputsOf(workflow(), ["node_files"], (_step, _results, signal) => Promise.resolve(assert.equal(signal.aborted, false)));
});
