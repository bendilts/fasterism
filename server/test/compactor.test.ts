// The compactor (server/src/engine/compactor.ts; docs/engine.md, "Compact image files"): when it compresses
// the images of the cache, and which. The worker here is a stand-in that does what the operation compactFiles
// does in shape: each image, unless the file `stop` is there, written again under its own name, through a file
// beside it renamed over it (as an image of integers, which is no longer a plain image of floats). What the real
// compression gives is compact.test.ts's.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { isArray, isNumber, isObject, isOption, isString } from "@fasterism/shared/validator";
import { CacheJanitor, CacheLock } from "../src/engine/cachegc.ts";
import { CacheCompactor, uncompressedImages, type CompactorOptions } from "../src/engine/compactor.ts";
import { isPlainFloatImage } from "../src/engine/files.ts";
import type { ImageWorker, WorkerJob, WorkerOutputs } from "../src/engine/worker.ts";
import { layout, samples, writeImage, writeRaw } from "./synthetic.ts";

const HOUR = 60 * 60 * 1000;
const isOptions = isObject({ paths: isArray(isString), stop: isString, threads: isOption(isNumber) });

async function engine(t: TestContext): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fasterism-compactor-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

interface Entry {
  /** How long ago it was used. */
  readonly ago?: number;
  /** What its step gave, by name in its files/ (a plain image of floats unless said otherwise). */
  readonly images?: readonly string[];
  /** What it gave besides: a file outside the entry (one that arrived, given on as it is), a link in files/, an image of integers. */
  readonly outside?: string;
  readonly link?: string;
  readonly integers?: string;
  /** An entry that has no record yet: it is being written. */
  readonly unrecorded?: true;
}

/** An entry of the cache of `root`: its record names what it gave. Gives the paths of the images in it. */
async function entry(root: string, key: string, made: Entry): Promise<string[]> {
  const directory = join(root, "cache", key);
  const files = join(directory, "files");
  await mkdir(files, { recursive: true });
  const outputs: { path: string; hash: string; name: string }[] = [];
  const paths: string[] = [];
  for (const name of made.images ?? []) {
    const path = join(files, name);
    await writeImage(path, 8, 4, 1, (x, y) => (x + y) / 20);
    outputs.push({ path, hash: "a".repeat(64), name });
    paths.push(path);
  }
  if (made.outside !== undefined) {
    await writeImage(made.outside, 8, 4, 1, () => 0.5);
    outputs.push({ path: made.outside, hash: "b".repeat(64), name: "outside.fit" });
  }
  if (made.link !== undefined) {
    const target = join(root, `${key}-target.fit`);
    await writeImage(target, 8, 4, 1, () => 0.25);
    await symlink(target, join(files, made.link));
    outputs.push({ path: join(files, made.link), hash: "c".repeat(64), name: made.link });
  }
  if (made.integers !== undefined) {
    const path = join(files, made.integers);
    await writeRaw(path, layout(16, 2, 2), samples(16, [1, 2, 3, 4]));
    outputs.push({ path, hash: "d".repeat(64), name: made.integers });
  }
  if (made.unrecorded !== true) await writeFile(join(directory, "record.json"), JSON.stringify({ outputs: { out_image: outputs } }));
  const used = new Date(Date.now() - (made.ago ?? HOUR));
  await utimes(directory, used, used);
  return paths;
}

interface StandIn extends ImageWorker {
  /** The paths it compressed, in order. */
  readonly done: string[];
  readonly jobs: number;
}

/** The stand-in for the worker (the module's comment). `each` is told of each image as it is begun, and the image is finished once it has returned. */
function standIn(each: (path: string) => Promise<void> | void = () => undefined): StandIn {
  const done: string[] = [];
  let jobs = 0;
  return {
    done,
    get jobs() {
      return jobs;
    },
    async run(job: WorkerJob): Promise<WorkerOutputs> {
      assert.equal(job.op, "compactFiles");
      jobs += 1;
      const options = job.options;
      if (!isOptions(options)) throw new Error(`a job without paths: ${JSON.stringify(options)}`);
      const files = [];
      for (const path of options.paths) {
        if (existsSync(options.stop)) break;
        await each(path);
        const before = (await readFile(path)).length;
        await writeRaw(`${path}.compact`, layout(16, 2, 1), samples(16, [7, 7]));
        await rename(`${path}.compact`, path);
        done.push(path);
        files.push({ path, compacted: true, before, after: (await readFile(path)).length });
      }
      return { ok: true, outputs: {}, message: null, results: { files } };
    },
    stop: () => Promise.resolve(),
  };
}

function compactor(root: string, worker: ImageWorker, more: Partial<CompactorOptions> = {}): CacheCompactor & { lines: string[] } {
  const lines: string[] = [];
  const made = new CacheCompactor({
    root: () => Promise.resolve(root),
    enabled: () => Promise.resolve(true),
    busy: () => false,
    worker,
    pollMs: 5,
    retryMs: 60 * HOUR,
    log: (line) => lines.push(line),
    ...more,
  });
  return Object.assign(made, { lines });
}

/** Quiets what the compactor says is wrong, and gives it: the stand-in's files are not what they were made from. */
function complaints(t: TestContext): string[] {
  const said: string[] = [];
  t.mock.method(console, "error", (...args: unknown[]) => said.push(args.map(String).join(" ")));
  return said;
}

test("the plain images an entry gave, of its own, are compressed: not a link, not a file that arrived, not integers, not an entry being written", async (t) => {
  complaints(t);
  const root = await engine(t);
  const own = await entry(root, "a".repeat(64), {
    images: ["one.fit", "two.fits"],
    outside: join(root, "arrived.fit"),
    link: "linked.fit",
    integers: "raw.fit",
  });
  const unrecorded = await entry(root, "b".repeat(64), { images: ["writing.fit"], unrecorded: true });
  assert.deepEqual(await uncompressedImages(root), { files: 2, bytes: 2 * 2880 * 2 });

  const worker = standIn();
  const it = compactor(root, worker);
  await it.request();
  it.stop();
  assert.deepEqual(worker.done.sort(), own.sort());
  for (const path of own) assert.equal(await isPlainFloatImage(path), false);
  assert.equal(await isPlainFloatImage(join(root, "arrived.fit")), true, "a file outside the entry is never touched");
  assert.equal(await isPlainFloatImage(join(root, `${"a".repeat(64)}-target.fit`)), true, "nor what a link in it leads to");
  assert.equal(await isPlainFloatImage(unrecorded[0] ?? ""), true);
  assert.deepEqual(await uncompressedImages(root), { files: 0, bytes: 0 });
  assert.equal(it.lines.length, 1);
  assert.match(it.lines[0] ?? "", /compressed 2 image files in \d+ s, 0\.0 MB to 0\.0 MB; 0 \(0\.0 MB\) still uncompressed/);

  // and a look with nothing left to do does nothing, and says nothing
  await it.request();
  assert.equal(worker.jobs, 1);
  assert.equal(it.lines.length, 1);
});

test("the compactor checks that a compressed file keeps the identity of the plain one, and the index learns the new file", async (t) => {
  const said = complaints(t);
  const root = await engine(t);
  const [path] = await entry(root, "a".repeat(64), { images: ["one.fit"] });
  const it = compactor(root, standIn());
  await it.request();
  it.stop();
  // (the stand-in writes another image: the real one keeps it, compact.test.ts)
  assert.ok(said.some((line) => line.includes("is no longer identified as the plain file it was made from")));
  const hashes: unknown = JSON.parse(await readFile(join(root, "index", "hashes.json"), "utf8"));
  assert.ok(isObject({})(hashes) && path !== undefined && Object.hasOwn(hashes, path));
});

test("nothing is compressed while there is other work, nor with the setting original", async (t) => {
  complaints(t);
  const root = await engine(t);
  const paths = await entry(root, "a".repeat(64), { images: ["one.fit"] });
  const worker = standIn();
  let busy = true;
  let enabled = false;
  const it = compactor(root, worker, { busy: () => busy, enabled: () => Promise.resolve(enabled) });
  await it.request();
  busy = false;
  await it.request();
  assert.equal(worker.jobs, 0, "original: nothing is compressed");
  enabled = true;
  busy = true;
  await it.request();
  assert.equal(worker.jobs, 0, "busy: nothing is compressed");
  busy = false;
  await it.request();
  it.stop();
  assert.deepEqual(worker.done, paths);
});

test("work that arrives stops it between two images; the rest is done once all is quiet again", async (t) => {
  complaints(t);
  const root = await engine(t);
  const all: string[] = [];
  for (const letter of ["a", "b", "c"]) all.push(...(await entry(root, letter.repeat(64), { images: ["one.fit", "two.fit"] })));
  let busy = false;
  // (a generation is asked for as the first image is begun, and that image takes a while)
  const worker = standIn(async () => {
    if (busy || worker.done.length > 0) return;
    busy = true;
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  const it = compactor(root, worker, { busy: () => busy, batch: 4 });
  await it.request();
  assert.equal(worker.done.length, 1, "the image begun is finished, and no other is begun");
  assert.equal(worker.jobs, 1, "nor another batch");
  assert.match(it.lines[0] ?? "", /compressed 1 image file .*and stopped: there is other work; 5 \(.*\) still uncompressed/);
  assert.deepEqual(await uncompressedImages(root), { files: 5, bytes: 5 * 2880 * 2 });
  busy = false;
  await it.request();
  it.stop();
  assert.deepEqual(worker.done.sort(), all.sort());
});

test("an entry used in the last minutes is left alone, and compressed once it is out of that grace", async (t) => {
  complaints(t);
  const root = await engine(t);
  const old = await entry(root, "a".repeat(64), { images: ["old.fit"] });
  const recent = await entry(root, "b".repeat(64), { images: ["recent.fit"], ago: 0 });
  const worker = standIn();
  // (the grace here is short; the compactor looks again by itself a second after it has passed)
  const it = compactor(root, worker, { graceMs: 300 });
  await it.request();
  assert.deepEqual(worker.done, old, "the old entry first, and only that");
  for (let waited = 0; worker.done.length < 2 && waited < 5000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
  it.stop();
  assert.deepEqual(worker.done, [...old, ...recent]);
});

test("the cleanup of the cache waits for the batch at work, and the batch for the cleanup", async (t) => {
  complaints(t);
  const root = await engine(t);
  const key = "a".repeat(64);
  await entry(root, key, { images: ["one.fit"] });
  const lock = new CacheLock();
  let release = (): void => undefined;
  const begun = new Promise<void>((started) => {
    const worker = standIn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
          started();
        }),
    );
    void compactor(root, worker, { lock }).request();
  });
  await begun;
  const janitor = new CacheJanitor({
    root: () => Promise.resolve(root),
    limits: () => Promise.resolve({ maxBytes: 0, maxAgeMs: 0 }),
    busy: () => false,
    lock,
  });
  const cleaning = janitor.request();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(existsSync(join(root, "cache", key)), "not removed while its images are being compressed");
  release();
  t.mock.method(console, "log", () => undefined);
  await cleaning;
  assert.ok(!existsSync(join(root, "cache", key)), "removed once the batch is done");
});
