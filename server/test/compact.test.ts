// Compact image files (docs/engine.md, "Compact image files"): what a step gives, written plain, compressed
// afterwards by the worker's operation `compactFiles` (what the compactor has it do behind the generations),
// and read alike by everything that reads the cache: the worker, Siril, the Node process of the app's own
// arithmetic, and the engine, to which a compact file is the plain one it was made from.
//
// Like pyworker.test.ts these need the worker's Python environment (and Siril for some), and skip themselves,
// saying why, where it is missing.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { decodeValues, type PictureValues } from "@fasterism/shared/picture/values";
import { BLEND, STACK } from "@fasterism/shared/tool/custom";
import { defaultParams } from "@fasterism/shared/tool/definition";
import { isNumber, isObject, isRecord, isString } from "@fasterism/shared/validator";
import { CacheCompactor } from "../src/engine/compactor.ts";
import { ENGINE_DIRECTORY, outputFile } from "../src/engine/engine.ts";
import { FileIndex, readKeywords } from "../src/engine/files.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { LocalWorker, type WorkerJob, type WorkerOutputs } from "../src/engine/worker.ts";
import { environmentPython, pythonDirectory } from "../src/python.ts";
import { defaultSettingsPath } from "../src/settingsfile.ts";
import { ensureSirilIni, sirilIniPath } from "../src/sirilconfig.ts";
import { executableFor } from "../src/sirilpath.ts";
import { fake, statuses, workflow } from "./engine-helpers.ts";
import { card, farthest, layout, quoted, samples, writeImage, writeRaw, type Pixel } from "./synthetic.ts";

const python = process.env["FASTERISM_TEST_PYTHON"] ?? environmentPython(pythonDirectory(defaultSettingsPath()));
const siril = process.env["FASTERISM_TEST_SIRIL"] ?? executableFor(null);
const noPython = !existsSync(python) && "the worker's Python environment is not on this machine";
const noSiril = noPython || (!existsSync(siril) && "Siril is not on this machine");
const WITH_PYTHON = { skip: noPython, timeout: 60_000 };
const WITH_SIRIL = { skip: noSiril, timeout: 180_000 };

let scratch: Promise<string> | undefined;
const ending = new AbortController();
const scratchDirectory = (): Promise<string> => (scratch ??= mkdtemp(join(tmpdir(), "fasterism-compact-")));
after(async () => {
  ending.abort(new Error("the tests have ended"));
  if (scratch) await rm(await scratch, { recursive: true, force: true });
});

let sirilIni: Promise<string> | undefined;
/** The worker as the engine has it; Siril with a configuration file of the tests' own. */
const worker = new LocalWorker({
  environment: async () => {
    sirilIni ??= scratchDirectory().then((directory) => ensureSirilIni(sirilIniPath(join(directory, "configuration", "settings.json"))));
    return { python, siril, sirilIni: await sirilIni };
  },
});

let entries = 0;
async function folderOf(): Promise<string> {
  const folder = join(await scratchDirectory(), `test-${++entries}`);
  await mkdir(folder);
  return folder;
}

/** Does a job as a step of its own in `folder`, its files where the engine has a step's. */
async function run(folder: string, op: string, more: Partial<WorkerJob>): Promise<WorkerOutputs> {
  const entry = join(folder, `entry-${++entries}`);
  const job: WorkerJob = {
    op,
    name: "Step",
    params: {},
    inputs: {},
    outDir: join(entry, "files"),
    log: join(entry, "console.log"),
    ...more,
  };
  await mkdir(job.outDir, { recursive: true });
  return worker.run(job, ending.signal);
}

/** What the compactor has the worker do (compactor.ts): the images at `paths` compressed where they are. Gives what it says of each. */
async function compactFiles(folder: string, paths: readonly string[], stop?: string): Promise<unknown> {
  const made = await run(folder, "compactFiles", { options: { paths, threads: 2, ...(stop === undefined ? {} : { stop }) } });
  return made.results;
}

/** A step's image, made compact as the compactor makes it. */
async function compacted(folder: string, made: WorkerOutputs): Promise<string> {
  const path = only(made);
  await compactFiles(folder, [path]);
  return path;
}

const only = (made: WorkerOutputs, port = "out_image"): string => {
  const files = made.outputs[port] ?? [];
  assert.equal(files.length, 1, `${port} gives ${files.length} files`);
  return files[0]?.path ?? "";
};

/** Whether the file is a tile-compressed image: an empty primary header, and the image a table after it. */
async function isCompact(path: string): Promise<boolean> {
  const data = await readFile(path);
  const primary = data.toString("latin1", 0, 2880);
  return /NAXIS {3}=\s+0 /.test(primary) && data.toString("latin1", 2880, 2880 + 20) === "XTENSION= 'BINTABLE'";
}

/** The image at `path` as the worker reads it, at full size. */
async function samplesOf(folder: string, path: string): Promise<PictureValues> {
  const keywords = await readKeywords(path);
  const [width, height] = [keywords["NAXIS1"], keywords["NAXIS2"]];
  assert.ok(typeof width === "number" && typeof height === "number", `no size in ${JSON.stringify(keywords)}`);
  const target = join(folder, `samples-${++entries}.bin`);
  await run(folder, "regionsamples", {
    inputs: { in_image: [{ path }] },
    options: { path: target, box: { left: 0, top: 0, right: width, bottom: height } },
  });
  const data = new Uint8Array(await readFile(target));
  return decodeValues(data.buffer);
}

const W = 256;
const H = 160;
/** A pseudo-random number in [0, 1) for each pixel and channel: noise the compression has to quantize. */
const hash = (x: number, y: number, channel: number): number => {
  const n = Math.sin(x * 12.9898 + y * 78.233 + channel * 37.719) * 43758.5453;
  return n - Math.floor(n);
};
/** A linear frame: a sky of 0.05 with noise of about 0.003, a star, and an empty border as registration leaves. */
const FRAME: Pixel = (x, y, channel) =>
  x < 12 ? 0 : 0.05 + 0.006 * (hash(x, y, channel) - 0.5) + 0.4 * Math.exp(-((x - 120) ** 2 + (y - 80) ** 2) / 8) + channel / 100;
/** What the compression may be off by, for FRAME: half of a 64th of its noise, and a little more. */
const QUANTIZED = 3e-5;

/** A blend of an image with itself, the weights summing to 1: the image as it arrived, written by the worker. */
const AS_IT_IS = defaultParams(BLEND);

const isHashMemo = isRecord(isObject({ size: isNumber, mtimeMs: isNumber, hash: isString }));

const identityOf = async (folder: string, path: string): Promise<string> => new FileIndex(join(folder, "index")).hash(path);

const blendOf = (path: string): Partial<WorkerJob> => ({ params: AS_IT_IS, inputs: { in_a: [{ path }], in_b: [{ path }] } });

test(
  "a step's image is written plain, and compressed afterwards where it is, the same image to the worker and the same file to the cache",
  WITH_PYTHON,
  async () => {
    const folder = await folderOf();
    const path = join(folder, "frame.fit");
    await writeImage(path, W, H, 3, FRAME, [card("FILTER", quoted("Ha")), card("DATE", quoted("2026-11-27T10:00:00"))]);
    const original = only(await run(folder, "blend", blendOf(path)));
    assert.equal(await isCompact(original), false, "a job never compresses what it gives");
    const compact = join(folder, "compact.fit");
    await copyFile(original, compact);
    const said = await compactFiles(folder, [compact]);
    assert.equal(await isCompact(compact), true);
    const [plainBytes, compactBytes] = [(await stat(original)).size, (await stat(compact)).size];
    assert.ok(compactBytes < plainBytes / 2, "a compact image takes less than half the room");
    assert.deepEqual(said, { files: [{ path: compact, compacted: true, before: plainBytes, after: compactBytes }] });
    assert.deepEqual(
      await readdir(folder).then((names) => names.filter((name) => name.endsWith(".compact"))),
      [],
      "nothing left beside it",
    );

    // the same image, within what the quantization takes, exact zeros kept exact
    const plain = await samplesOf(folder, original);
    const read = await samplesOf(folder, compact);
    plain.channels.forEach((channel, at) => assert.ok(farthest(read.channels[at], channel) <= QUANTIZED, `channel ${at}`));
    assert.ok(farthest(read.channels[0], plain.channels[0]) > 0, "not bit for bit: the compression quantizes");
    assert.equal(read.channels[0]?.[0], 0, "an empty border stays exactly 0");

    // the same file to the cache, and its header the image's
    assert.equal(await identityOf(folder, compact), await identityOf(folder, original));
    const keywords = await readKeywords(compact);
    assert.deepEqual(
      [keywords["FILTER"], keywords["BITPIX"], keywords["NAXIS"], keywords["NAXIS1"], keywords["NAXIS2"], keywords["NAXIS3"]],
      ["Ha", -32, 3, W, H, 3],
    );
    for (const name of ["ZIMAGE", "ZBITPIX", "XTENSION", "TFIELDS", "SBPLAIN", "SBCHECK"]) assert.equal(keywords[name], undefined, name);

    // and made again, the same file to the byte: the dither is seeded by the pixels, not the clock
    const again = join(folder, "again.fit");
    await copyFile(original, again);
    await compactFiles(folder, [again]);
    assert.deepEqual(await readFile(again), await readFile(compact));

    // a compact file, and what is no plain image of floats, are left as they are
    const raw = join(folder, "raw.fit");
    await writeRaw(raw, layout(16, 4, 2), samples(16, [1, 2, 3, 4, 5, 6, 7, 8]));
    const rawBytes = await readFile(raw);
    assert.deepEqual(await compactFiles(folder, [compact, raw]), {
      files: [
        { path: compact, compacted: false, before: compactBytes, after: compactBytes },
        { path: raw, compacted: false, before: rawBytes.length, after: rawBytes.length },
      ],
    });
    assert.deepEqual(await readFile(raw), rawBytes);
  },
);

test("once the file `stop` is there, the worker begins no other image", WITH_PYTHON, async () => {
  const folder = await folderOf();
  const path = join(folder, "frame.fit");
  await writeImage(path, W, H, 1, FRAME);
  const stop = join(folder, "stop");
  await writeFile(stop, "");
  assert.deepEqual(await compactFiles(folder, [path], stop), { files: [] });
  assert.equal(await isCompact(path), false);
});

test(
  "a compact image with a keyword written into it is no longer what it was sealed as, and is a file of its own",
  WITH_PYTHON,
  async () => {
    const folder = await folderOf();
    const path = join(folder, "frame.fit");
    await writeImage(path, W, H, 1, FRAME);
    const compact = await compacted(folder, await run(folder, "blend", blendOf(path)));
    const made = await run(folder, "subframeWeights", {
      inputs: { in_frames: [{ path: compact }] },
      options: { weights: [0.4567], keyword: "WEIGHT" },
    });
    const weighted = only(made, "out_files");
    assert.equal(await isCompact(weighted), true);
    assert.equal((await readKeywords(weighted))["WEIGHT"], 0.4567);
    assert.notEqual(await identityOf(folder, weighted), await identityOf(folder, compact));
    // the samples as they were: the keyword was written into the header, nothing compressed again
    assert.deepEqual((await samplesOf(folder, weighted)).channels, (await samplesOf(folder, compact)).channels);
  },
);

test(
  "a float image is in camera units to the worker when a sample of it is above 10, wherever it is, as to Siril",
  WITH_PYTHON,
  async () => {
    const folder = await folderOf();
    const first = async (name: string, values: readonly number[], width = values.length, height = 1): Promise<number> => {
      const path = join(folder, name);
      await writeRaw(path, layout(-32, width, height), samples(-32, values));
      return (await samplesOf(folder, path)).channels[0]?.[0] ?? NaN;
    };
    assert.equal(await first("five.fit", [0.5, 5]), 0.5);
    assert.equal(await first("ten.fit", [0.5, 10]), 0.5);
    assert.equal(await first("above.fit", [0.5, 10.1]), Math.fround(0.5 / 65535));
    assert.equal(
      await first(
        "tall.fit",
        Array.from({ length: 4176 }, (_, row) => (row === 33 ? 20 : 0.5)),
        1,
        4176,
      ),
      Math.fround(0.5 / 65535),
    );
  },
);

test("Siril reads a float image as the worker does: as it is up to 10, in camera units above", WITH_SIRIL, async () => {
  const folder = await folderOf();
  for (const [name, top] of [
    ["five", 5],
    ["ten", 10],
    ["above", 10.1],
  ] as const) {
    const path = join(folder, `${name}.fit`);
    await writeRaw(path, layout(-32, 4, 1), samples(-32, [0.5, 0.25, top, 0]));
    // (a Siril step with no commands loads the image and saves it as Siril has it: in 0–1)
    const saved = only(await run(folder, "siril", { inputs: { in_image: [{ path }] }, options: { script: { lines: [] } } }));
    const [bySiril, byWorker] = [await samplesOf(folder, saved), await samplesOf(folder, path)];
    assert.ok(farthest(bySiril.channels[0], byWorker.channels[0]) < 1e-7, `${name}: ${bySiril.channels[0]?.join(", ")}`);
  }
});

test("Siril works on compact images as on plain ones: a Siril step, and a stack of compact frames", WITH_SIRIL, async () => {
  const folder = await folderOf();
  const frames: { path: string }[] = [];
  for (let at = 0; at < 4; at++) {
    const path = join(folder, `light_${at}.fit`);
    // (no frame with an empty border: Siril's stack leaves exact zeros out)
    await writeImage(path, W, H, 1, (x, y, channel) => FRAME(x, y, channel) + (at + 1) / 100);
    frames.push({ path: await compacted(folder, await run(folder, "blend", blendOf(path))) });
  }
  for (const frame of frames) assert.equal(await isCompact(frame.path), true);
  const negative = only(
    await run(folder, "siril", { inputs: { in_image: [frames[0] ?? { path: "" }] }, options: { script: { lines: ["neg"] } } }),
  );
  assert.equal(await isCompact(negative), false, "what Siril writes stays plain until the compactor comes to it");
  const [arrived, made] = [await samplesOf(folder, frames[0]?.path ?? ""), await samplesOf(folder, negative)];
  const expected = Array.from(arrived.channels[0] ?? [], (v) => 1 - v);
  assert.ok(farthest(made.channels[0], expected) <= 4 * QUANTIZED);

  const stacked = only(
    await run(folder, "stack", {
      tool: "tool_app_stack",
      name: "Stack",
      params: { ...defaultParams(STACK), rejection: "none", normalization: "none" },
      inputs: { in_frames: frames },
      options: { read: [] },
    }),
  );
  assert.equal(await isCompact(stacked), false, "a plain image, whatever arrived");
  const mean = await samplesOf(folder, stacked);
  const plain = Array.from({ length: W * H }, (_, index) => FRAME(index % W, Math.floor(index / W), 0) + 5 / 200);
  assert.ok(farthest(mean.channels[0], plain) <= 2 * QUANTIZED);
});

test(
  "behind a generation, the compactor compresses what its steps gave in the cache, and the next generation finds everything cached",
  WITH_PYTHON,
  async (t) => {
    const home = await folderOf();
    const frame = join(home, "l1.fit");
    await writeImage(frame, W, H, 1, FRAME, [card("IMAGETYP", quoted("Light")), card("FILTER", quoted("L"))]);
    // (the last step writes a plain image of floats into its entry, as a step done by the worker does)
    const { env, settled } = fake(home, (step) =>
      step.id === "node_jpeg"
        ? {
            async run({ outDir }) {
              const path = join(outDir, "made.fit");
              await writeImage(path, W, H, 3, FRAME);
              return { outputs: { out_image: [path] }, message: "made" };
            },
          }
        : undefined,
    );
    const queue = new GenerationQueue(env);
    queue.enqueue(workflow(), [["node_jpeg"]]);
    const [first] = await settled(queue);
    assert.equal(first?.status, "completed", first?.error ?? "");
    const kept = first?.steps.at(-1)?.outputs ?? "";
    const root = join(home, ENGINE_DIRECTORY);
    const made = await outputFile(root, kept, "out_image");
    assert.ok(made !== undefined);
    assert.equal(await isCompact(made), false, "the step wrote it plain");
    const identity = await new FileIndex(join(root, "index")).hash(made);
    const plainBytes = (await stat(made)).size;

    // the entries were used a while ago: out of their grace
    const cache = join(root, "cache");
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    for (const key of await readdir(cache)) await utimes(join(cache, key), anHourAgo, anHourAgo);
    const lines: string[] = [];
    const compactor = new CacheCompactor({
      root: () => Promise.resolve(root),
      enabled: () => Promise.resolve(true),
      busy: () => !queue.idle,
      worker,
      log: (line) => lines.push(line),
    });
    t.after(() => compactor.stop());
    await compactor.request();
    assert.equal(await isCompact(made), true);
    assert.ok((await stat(made)).size < plainBytes / 2);
    assert.equal(await isCompact(frame), false, "a frame that arrived from outside the cache is never touched");
    assert.match(lines.join("\n"), /compressed 1 image file in \d+ s/);
    // the same file to every index, and the server's own index knows it by its new size
    assert.equal(await new FileIndex(join(home, "another-index")).hash(made), identity);
    const memo: unknown = JSON.parse(await readFile(join(root, "index", "hashes.json"), "utf8"));
    const known = isHashMemo(memo) ? memo[made] : undefined;
    assert.deepEqual([known?.size, known?.hash], [(await stat(made)).size, identity]);

    queue.enqueue(workflow(), [["node_jpeg"]]);
    const [second] = await settled(queue);
    assert.deepEqual(statuses(second), ["node_files:completed", "node_select:cached", "node_pick:cached", "node_jpeg:cached"]);
    assert.equal(await outputFile(root, second?.steps.at(-1)?.outputs ?? "", "out_image"), made);
    // and what is compressed stays so: another look has nothing to do
    await compactor.request();
    assert.equal(lines.length, 1);
  },
);
