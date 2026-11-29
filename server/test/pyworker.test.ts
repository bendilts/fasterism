// The engine's real worker (server/worker): each job done by a Python process of its own, started the way the
// engine starts one (server/src/engine/worker.ts), on small images made up here.
//
// These tests need what is not on every machine, and each skips itself, saying why, where it is missing:
//   - the worker's Python environment: the app's own, beside its settings (server/src/python.ts), or the Python
//     that FASTERISM_TEST_PYTHON names. It is only ever run, never made or changed, here;
//   - for the tests that have Siril do something, Siril: the one FASTERISM_TEST_SIRIL names, else SIRIL_BIN,
//     else where its installer puts it (server/src/sirilpath.ts). Siril is started by the worker and by nothing
//     else, with a configuration file of the test's own in a temporary directory.
// `FASTERISM_TEST_PYTHON=/nowhere node --test test/pyworker.test.ts` runs them as a machine with neither does.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { isStepResults, type SkyMatchResults } from "@fasterism/shared/execution/results";
import { autoStretch } from "@fasterism/shared/picture/stretch";
import {
  decodeHistogram,
  decodeValues,
  isPictureStatistics,
  type ChannelStatistics,
  type PictureValues,
} from "@fasterism/shared/picture/values";
import { colorizeImage } from "@fasterism/shared/tool/colorize";
import { flattenBand, flattenSettingsOf, largeScalesOf, WHOLE_IMAGE } from "@fasterism/shared/tool/flatten";
import { BLEND, COLORIZE, FLATTEN, STACK } from "@fasterism/shared/tool/custom";
import { defaultParams } from "@fasterism/shared/tool/definition";
import { isArray, isNumber, isObject } from "@fasterism/shared/validator";
import { readFits, type FitsImage } from "../src/engine/pixels/fits.ts";
import { pictureDataOptions } from "../src/engine/values.ts";
import { LocalWorker, WorkerError, type WorkerJob, type WorkerOutputs } from "../src/engine/worker.ts";
import { environmentPython, pythonDirectory } from "../src/python.ts";
import { defaultSettingsPath } from "../src/settingsfile.ts";
import { ensureSirilIni, sirilIniPath } from "../src/sirilconfig.ts";
import { executableFor } from "../src/sirilpath.ts";
import { card, farthest, layout, quoted, samples, writeImage, writeRaw, type Pixel } from "./synthetic.ts";

const python = process.env["FASTERISM_TEST_PYTHON"] ?? environmentPython(pythonDirectory(defaultSettingsPath()));
const siril = process.env["FASTERISM_TEST_SIRIL"] ?? executableFor(null);
const noPython = !existsSync(python) && "the worker's Python environment is not on this machine";
const noSiril = noPython || (!existsSync(siril) && "Siril is not on this machine");
/** A test that has Siril do something: seconds, not the fraction of one the others take. */
const WITH_SIRIL = { skip: noSiril, timeout: 180_000 };

/** Everything the tests write, removed when they are done; and what stops a job that is still at work then. */
let scratch: Promise<string> | undefined;
const ending = new AbortController();
const scratchDirectory = (): Promise<string> => (scratch ??= mkdtemp(join(tmpdir(), "fasterism-pyworker-")));
after(async () => {
  ending.abort(new Error("the tests have ended"));
  if (scratch) await rm(await scratch, { recursive: true, force: true });
});

/** The worker for what Python does by itself: told of a Siril that is not there, so that none can be started by mistake. */
const worker = new LocalWorker({
  environment: () => Promise.resolve({ python, siril: "/nowhere/siril-cli", sirilIni: "/nowhere/siril.ini" }),
});

/** The worker with Siril: run with a configuration file of the tests' own, as the app runs it with one of its own. */
let sirilIni: Promise<string> | undefined;
const withSiril = new LocalWorker({
  environment: async () => {
    sirilIni ??= scratchDirectory().then((directory) => ensureSirilIni(sirilIniPath(join(directory, "configuration", "settings.json"))));
    return { python, siril, sirilIni: await sirilIni };
  },
});

interface Bench {
  /** A directory of the test's own. */
  readonly folder: string;
  /** A job with a cache entry of its own, laid out as the engine lays one out: its files in `files`, the log beside them. */
  job(op: string, more?: Partial<WorkerJob>): WorkerJob;
  run(job: WorkerJob, on?: LocalWorker): Promise<WorkerOutputs>;
}

let benches = 0;
async function bench(t: TestContext): Promise<Bench> {
  const folder = join(await scratchDirectory(), `test-${++benches}`);
  await mkdir(folder);
  // (a test that fails or runs out of time leaves no process behind: the job is killed, and what it started with it)
  const stopping = new AbortController();
  t.after(() => stopping.abort(new Error("the test has ended")));
  let entries = 0;
  return {
    folder,
    job(op, more = {}) {
      const entry = join(folder, `entry-${++entries}`);
      return { op, name: "Step", params: {}, inputs: {}, outDir: join(entry, "files"), log: join(entry, "console.log"), ...more };
    },
    async run(job, on = worker) {
      // (the engine makes the entry before it has the step run: engine.ts)
      await mkdir(job.outDir, { recursive: true });
      return on.run(job, stopping.signal);
    },
  };
}

const W = 64;
const H = 48;
/** A ramp from black in the upper left corner to white in the lower right: no two pixels alike, so nothing can be turned over unseen. */
const RAMP: Pixel = (x, y) => (x + W * y) / (W * H - 1);
/** A linear image as it comes off a stack: all of it far down in the range. */
const DARK: Pixel = (x, y, channel) => 0.001 + (x + W * y) / 1e6 + channel / 2000;
const COLOURS: Pixel = (x, y, channel) => [x / (W - 1), y / (H - 1), ((x + 2 * y) % 5) / 4][channel] ?? 0;

const image = async (path: string): Promise<FitsImage> => readFits(path);
const only = (made: WorkerOutputs, port = "out_image"): string => {
  const files = made.outputs[port] ?? [];
  assert.equal(files.length, 1, `${port} gives ${files.length} files`);
  return files[0]?.path ?? "";
};

const close = (actual: FitsImage | PictureValues, expected: readonly ArrayLike<number>[], what: string, tolerance = 1e-6): void => {
  assert.equal(actual.channels.length, expected.length, `${what}: ${actual.channels.length} channels`);
  expected.forEach((channel, at) => {
    const off = farthest(actual.channels[at], channel);
    assert.ok(off <= tolerance, `${what}, channel ${at}: off by ${off}`);
  });
};

const mapped = (source: FitsImage, value: (v: number, index: number, channel: number) => number): number[][] =>
  source.channels.map((channel, c) => Array.from(channel, (v, index) => value(v, index, c)));

const failsWith = (message: RegExp) => (error: unknown) => {
  assert.ok(error instanceof WorkerError, String(error));
  assert.match(error.message, message);
  return true;
};

/** The middle of some numbers: of an even count, the mean of the two in the middle. */
function middle(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[half] ?? 0) : ((sorted[half - 1] ?? 0) + (sorted[half] ?? 0)) / 2;
}

/** The statistics of a channel as the engine has them (shared/src/picture/values.ts): the samples at 0 and at 1 or above are left out of all but the least and the greatest. */
function statisticsOf(channel: ArrayLike<number>): ChannelStatistics {
  const all = Array.from(channel);
  const within = all.filter((v) => v > 0 && v < 1);
  const kept = within.length > 0 ? within : all;
  const median = middle(kept);
  return {
    median,
    mad: middle(kept.map((v) => Math.abs(v - median))),
    minimum: Math.min(...all),
    maximum: Math.max(...all),
    mean: kept.reduce((sum, v) => sum + v, 0) / kept.length,
  };
}

const sameStatistics = (actual: readonly ChannelStatistics[], expected: readonly ChannelStatistics[], what: string): void => {
  assert.equal(actual.length, expected.length, what);
  expected.forEach((channel, at) => {
    for (const name of ["median", "mad", "minimum", "maximum", "mean"] as const)
      assert.ok(
        Math.abs((actual[at]?.[name] ?? NaN) - channel[name]) < 1e-8,
        `${what}, channel ${at}: ${name} is ${actual[at]?.[name]}, not ${channel[name]}`,
      );
  });
};

/** The size of a JPEG, from the frame header in it. */
function jpegSize(data: Buffer): { width: number; height: number } {
  assert.equal(data.readUInt16BE(0), 0xffd8, "not a JPEG");
  for (let at = 2; at + 9 < data.length;) {
    assert.equal(data[at], 0xff, "not a JPEG");
    const marker = data[at + 1] ?? 0;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    at += 2 + data.readUInt16BE(at + 2);
  }
  throw new Error("a JPEG without a frame");
}

const bytesOf = async (path: string): Promise<ArrayBuffer> => new Uint8Array(await readFile(path)).buffer;

/** What the engine asks of `preview` for the image at `path` (server/src/engine/previews.ts), into `directory`. */
function previewOptions(directory: string, more: Record<string, unknown> = {}) {
  const data = pictureDataOptions(directory, "0".repeat(64));
  return {
    data,
    options: { path: join(directory, "small.jpg"), size: 800, large: { path: join(directory, "large.jpg"), size: 2048 }, data, ...more },
  };
}

test(
  "a picture of a dark image is stretched for the screen, and its real values, histogram and statistics are kept beside it",
  { skip: noPython },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const path = join(folder, "dark.fit");
    const source = await writeImage(path, W, H, 1, DARK);
    const { data, options } = previewOptions(folder);
    const made = await run(job("preview", { name: "preview", inputs: { in_image: [{ path }] }, options }));
    // the image was taken to be linear; its size is the image's own
    assert.deepEqual(made, { ok: true, outputs: {}, message: `linear ${W}x${H}` });

    // both pictures, as large as the image (it is smaller than either may be)
    assert.deepEqual(jpegSize(await readFile(join(folder, "small.jpg"))), { width: W, height: H });
    assert.deepEqual(jpegSize(await readFile(join(folder, "large.jpg"))), { width: W, height: H });
    // the values of the small picture: the image itself, not stretched
    const values = decodeValues(await bytesOf(data.values));
    assert.deepEqual([values.width, values.height, values.channels.length], [W, H, 1]);
    assert.deepEqual([...(values.channels[0] ?? [])], [...(source.channels[0] ?? [])]);
    // the histogram of the whole image: every pixel counted once, at the level of 16 bits nearest to it
    const histogram = decodeHistogram(await bytesOf(data.histogram));
    assert.deepEqual([histogram.bins, histogram.channels.length], [65536, 1]);
    const counted = new Uint32Array(65536);
    for (const v of source.channels[0] ?? []) {
      const level = Math.round(Math.fround(v * 65535));
      counted[level] = (counted[level] ?? 0) + 1;
    }
    assert.equal(
      histogram.channels[0]?.reduce((sum, count) => sum + count, 0),
      W * H,
    );
    assert.deepEqual(histogram.channels[0], counted);
    // the statistics, and the stretch the picture was given: the automatic one of those statistics
    const statistics: unknown = JSON.parse(await readFile(data.statistics, "utf8"));
    assert.deepEqual(isPictureStatistics.getErrors(statistics, "statistics"), []);
    assert.ok(isPictureStatistics(statistics));
    sameStatistics(statistics.channels, [statisticsOf(source.channels[0] ?? [])], "the image");
    const expected = autoStretch(statistics.channels);
    assert.ok(expected !== null && statistics.stretch !== null);
    for (const name of ["c0", "m", "c1"] as const) assert.ok(Math.abs(statistics.stretch[name] - expected[name]) < 1e-12, name);
    assert.ok(statistics.stretch.m > 0 && statistics.stretch.m < 0.05, "a dark image is brightened a lot");
  },
);

test("a bright image, and one the worker is told not to stretch, is pictured as it is", { skip: noPython }, async (t) => {
  const { folder, job, run } = await bench(t);
  const bright = join(folder, "bright.fit");
  await writeImage(bright, W, H, 1, (x, y) => 0.2 + RAMP(x, y, 0) / 2);
  const dark = join(folder, "dark.fit");
  await writeImage(dark, W, H, 1, DARK);
  const stretchOf = async (directory: string): Promise<unknown> => {
    const statistics: unknown = JSON.parse(await readFile(pictureDataOptions(directory, "0".repeat(64)).statistics, "utf8"));
    assert.ok(isPictureStatistics(statistics));
    return statistics.stretch;
  };
  const picture = async (name: string, path: string, more: Record<string, unknown> = {}): Promise<WorkerOutputs> => {
    const directory = join(folder, name);
    await mkdir(directory);
    const made = await run(job("preview", { inputs: { in_image: [{ path }] }, options: previewOptions(directory, more).options }));
    assert.equal(await stretchOf(directory), null, name);
    assert.deepEqual(jpegSize(await readFile(join(directory, "small.jpg"))), { width: W, height: H });
    return made;
  };
  const [asItIs, toldNot] = await Promise.all([picture("bright", bright), picture("told", dark, { stretch: false })]);
  assert.equal(asItIs.message, `${W}x${H}`);
  assert.equal(toldNot.message, `${W}x${H}`);

  // with nothing asked for but a picture, a picture is all there is (the picture at full size: fullPictureFile)
  const alone = join(folder, "alone");
  await mkdir(alone);
  const made = await run(
    job("preview", { inputs: { in_image: [{ path: dark }] }, options: { path: join(alone, "full.jpg"), size: 1 << 30 } }),
  );
  assert.equal(made.message, `linear ${W}x${H}`);
  assert.deepEqual(await readdir(alone), ["full.jpg"]);
});

test(
  "a picture is the image reduced by a whole factor, each pixel the mean of a block; the values are those of the small one",
  { skip: noPython },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const path = join(folder, "colour.fit");
    const width = 203;
    const height = 121;
    const source = await writeImage(path, width, height, 3, (x, y, channel) => 0.1 + ((x * (channel + 1) + 3 * y) % 97) / 200);
    const { data, options } = previewOptions(folder);
    const made = await run(
      job("preview", {
        inputs: { in_image: [{ path }] },
        options: { ...options, size: 50, large: { path: options.large.path, size: 100 } },
      }),
    );
    assert.equal(made.message, `${width}x${height}`);
    // the large one by 3 (203 pixels into at most 100), the small one by 2 more; what does not fill a block is left out
    assert.deepEqual(jpegSize(await readFile(join(folder, "large.jpg"))), { width: 67, height: 40 });
    assert.deepEqual(jpegSize(await readFile(join(folder, "small.jpg"))), { width: 33, height: 20 });
    const values = decodeValues(await bytesOf(data.values));
    assert.deepEqual([values.width, values.height, values.channels.length], [33, 20, 3]);
    const reduced = source.channels.map((channel) =>
      Array.from({ length: 33 * 20 }, (_, index) => {
        let sum = 0;
        for (let dy = 0; dy < 6; dy++)
          for (let dx = 0; dx < 6; dx++) sum += channel[(Math.floor(index / 33) * 6 + dy) * width + (index % 33) * 6 + dx] ?? 0;
        return sum / 36;
      }),
    );
    close(values, reduced, "the reduced values");
    // the histogram and the statistics are of the whole image, every channel of it
    const histogram = decodeHistogram(await bytesOf(data.histogram));
    assert.equal(histogram.channels.length, 3);
    for (const channel of histogram.channels)
      assert.equal(
        channel.reduce((sum, count) => sum + count, 0),
        width * height,
      );
    const statistics: unknown = JSON.parse(await readFile(data.statistics, "utf8"));
    assert.ok(isPictureStatistics(statistics));
    sameStatistics(statistics.channels, source.channels.map(statisticsOf), "the whole image");
  },
);

test("the statistics of an image leave out what is empty and what is burnt out, in every channel", { skip: noPython }, async (t) => {
  const { folder, job, run } = await bench(t);
  const path = join(folder, "stacked.fit");
  // a border registration left empty, a burnt-out star, and sky between
  const source = await writeImage(path, W, H, 3, (x, y, channel) =>
    x < 4 || y < 3 ? 0 : x > 58 && y > 44 ? 1 : 0.05 + channel / 100 + ((x * 7 + y * 13) % 31) / 1000,
  );
  const made = await run(job("statistics", { name: "statistics", inputs: { in_image: [{ path }] } }));
  assert.equal(made.message, `${W}x${H}`);
  assert.deepEqual(made.outputs, {});
  const isMeasured = isObject({
    channels: isArray(isObject({ median: isNumber, mad: isNumber, minimum: isNumber, maximum: isNumber, mean: isNumber })),
    width: isNumber,
    height: isNumber,
  });
  const results: unknown = made.results;
  assert.ok(isMeasured(results), JSON.stringify(results));
  assert.deepEqual([results.width, results.height, results.channels.length], [W, H, 3]);
  sameStatistics(results.channels, source.channels.map(statisticsOf), "the image");
  for (const channel of results.channels) {
    assert.deepEqual([channel.minimum, channel.maximum], [0, 1]);
    assert.ok(channel.median > 0.05 && channel.median < 0.1, "the median is the sky's");
  }
});

test(
  "a rectangle of an image is given pixel by pixel at the image's own size, or every few pixels where that is too many",
  { skip: noPython },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const path = join(folder, "colour.fit");
    const source = await writeImage(path, W, H, 3, COLOURS);
    const sample = async (name: string, options: Record<string, unknown>): Promise<{ made: WorkerOutputs; values: PictureValues }> => {
      const target = join(folder, `${name}.bin`);
      const made = await run(
        job("regionsamples", { name: "region", inputs: { in_image: [{ path }] }, options: { path: target, ...options } }),
      );
      return { made, values: decodeValues(await bytesOf(target)) };
    };
    const part = (left: number, top: number, right: number, bottom: number, step = 1): number[][] =>
      source.channels.map((channel) => {
        const out: number[] = [];
        for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) out.push(channel[y * W + x] ?? 0);
        return out;
      });

    const [whole, sparse, clamped] = await Promise.all([
      sample("whole", { box: { left: 10, top: 5, right: 20, bottom: 9 } }),
      sample("sparse", { box: { left: 10, top: 5, right: 20, bottom: 9 }, most: 10 }),
      sample("clamped", { box: { left: -5, top: 40, right: 100, bottom: 100 } }),
    ]);
    // the size of the image, the rectangle taken and the step
    assert.equal(whole.made.message, `${W}x${H} 10,5,20,9 1`);
    assert.deepEqual([whole.values.width, whole.values.height], [10, 4]);
    close(whole.values, part(10, 5, 20, 9), "the rectangle", 0);
    // 40 pixels where 10 are wanted: every second each way
    assert.equal(sparse.made.message, `${W}x${H} 10,5,20,9 2`);
    assert.deepEqual([sparse.values.width, sparse.values.height], [5, 2]);
    close(sparse.values, part(10, 5, 20, 9, 2), "every second pixel", 0);
    // what of a rectangle is beside the image is left off
    assert.equal(clamped.made.message, `${W}x${H} 0,40,64,48 1`);
    close(clamped.values, part(0, 40, 64, 48), "what is on the image", 0);
    // and one that is beside it altogether is refused
    await assert.rejects(
      run(
        job("regionsamples", {
          inputs: { in_image: [{ path }] },
          options: { path: join(folder, "none.bin"), box: { left: 70, top: 0, right: 80, bottom: 10 } },
        }),
      ),
      failsWith(/^the rectangle is not on the image \(64 × 48\)$/),
    );
  },
);

/** What the worker reads of the image at `path`: all of it, as `regionsamples` gives it. */
async function readByWorker(bench: Bench, path: string, name: string): Promise<PictureValues> {
  const { width, height } = await readFits(path);
  const target = join(bench.folder, `${name}.bin`);
  await bench.run(
    bench.job("regionsamples", {
      inputs: { in_image: [{ path }] },
      options: { path: target, box: { left: 0, top: 0, right: width, bottom: height } },
    }),
  );
  return decodeValues(await bytesOf(target));
}

test(
  "the worker and the app's own arithmetic in Node read the same image out of a file, whatever its samples are",
  { skip: noPython },
  async (t) => {
    const made = await bench(t);
    const files: [string, readonly string[], Buffer][] = [
      [
        "unsigned 16 bits",
        [...layout(16, 3, 2), card("BZERO", 32768), card("BSCALE", 1)],
        samples(16, [-32768, -32767, -31768, 0, 32766, 32767]),
      ],
      ["signed 16 bits", layout(16, 3, 2), samples(16, [-32768, -1, 0, 1, 1000, 32767])],
      ["8 bits", layout(8, 3, 2), samples(8, [0, 1, 51, 128, 254, 255])],
      [
        "32 bits",
        [...layout(32, 3, 2), card("BZERO", 2147483648), card("BSCALE", 1)],
        samples(32, [-2147483648, -1, 0, 1, 1000000, 2147483647]),
      ],
      ["doubles", layout(-64, 3, 2), samples(-64, [0, 0.123456789, 0.25, 0.5, 0.999, 1])],
      ["floats in camera units", layout(-32, 3, 2), samples(-32, [0, 655.35, 6553.5, 32767.5, 65000, 65535])],
      [
        "stored from the bottom",
        [...layout(-32, 3, 2), card("ROWORDER", quoted("BOTTOM-UP"))],
        samples(-32, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
      ],
      [
        "said to be stored from the top",
        [...layout(-32, 3, 2), card("ROWORDER", quoted("TOP-DOWN"))],
        samples(-32, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6]),
      ],
      ["colour", layout(-32, 2, 1, 3), samples(-32, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6])],
      ["four planes", layout(-32, 2, 1, 4), samples(-32, [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8])],
      ["two planes", layout(-32, 2, 1, 2), samples(-32, [0.1, 0.2, 0.3, 0.4])],
      ["a hole", layout(-32, 3, 2), samples(-32, [0.1, NaN, 0.3, 0.4, 0.5, 0.6])],
    ];
    await Promise.all(
      files.map(async ([name, cards, data], at) => {
        const path = join(made.folder, `file-${at}.fit`);
        await writeRaw(path, cards, data);
        const [byWorker, byNode] = [await readByWorker(made, path, `file-${at}`), await readFits(path)];
        assert.deepEqual([byWorker.width, byWorker.height], [byNode.width, byNode.height], name);
        close(byWorker, byNode.channels, name, 1e-7);
      }),
    );
  },
);

test("a file of signed 16-bit samples that are all positive is the same image to the worker and to Node", { skip: noPython }, async (t) => {
  const made = await bench(t);
  const path = join(made.folder, "positive.fit");
  await writeRaw(path, layout(16, 3, 1), samples(16, [0, 1000, 32767]));
  const [byWorker, byNode] = [await readByWorker(made, path, "positive"), await readFits(path)];
  assert.deepEqual([...(byNode.channels[0] ?? [])], [...(byWorker.channels[0] ?? [])]);
});

test("one infinite sample does not make the worker take the whole image for one in camera units", { skip: noPython }, async (t) => {
  const made = await bench(t);
  const path = join(made.folder, "infinite.fit");
  await writeRaw(path, layout(-32, 3, 1), samples(-32, [0.25, 0.5, Infinity]));
  const byWorker = await readByWorker(made, path, "infinite");
  assert.deepEqual([...(byWorker.channels[0] ?? [])].slice(0, 2), [0.25, 0.5]);
});

test(
  "Lightness mask: the lightness of the image, of a grey one that of its grey, white where it is bright or, inverted, dark",
  { skip: noPython },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const grey = join(folder, "grey.fit");
    const greySource = await writeImage(grey, W, H, 1, RAMP);
    const colour = join(folder, "colour.fit");
    const colourSource = await writeImage(colour, W, H, 3, COLOURS);
    // CIE L* of sRGB values with a D50 white, from 0 to 1
    const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lightness = (luminance: number): number =>
      1.16 * (luminance > 0.008856 ? Math.cbrt(luminance) : 7.787 * luminance + 16 / 116) - 0.16;
    const ofGrey = Array.from(greySource.channels[0] ?? [], (v) => lightness(linear(v)));
    const ofColour = Array.from(colourSource.channels[0] ?? [], (_, index) =>
      lightness(
        Math.min(
          1,
          0.222491 * linear(colourSource.channels[0]?.[index] ?? 0) +
            0.716888 * linear(colourSource.channels[1]?.[index] ?? 0) +
            0.060621 * linear(colourSource.channels[2]?.[index] ?? 0),
        ),
      ),
    );
    const mask = async (path: string, invert: boolean): Promise<FitsImage> =>
      image(only(await run(job("lightnessmask", { params: { invert }, inputs: { in_image: [{ path }] } }))));
    const [plain, inverted, coloured] = await Promise.all([mask(grey, false), mask(grey, true), mask(colour, false)]);
    close(plain, [ofGrey], "of a grey image");
    assert.deepEqual([plain.channels[0]?.[0], plain.channels[0]?.[W * H - 1]], [0, 1]);
    // (the middle of the values is far above the middle of lightness)
    assert.ok(Math.abs(lightness(linear(0.5)) - 0.534) < 0.001);
    close(inverted, [ofGrey.map((v) => 1 - v)], "inverted");
    // of a colour image: one channel, green counting for most
    assert.equal(coloured.channels.length, 1);
    close(coloured, [ofColour], "of a colour image");
  },
);

test(
  "Blend images: a weighted sum, divided by the weights if asked, or the images screened onto each other",
  { skip: noPython },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const write = async (name: string, value: Pixel, width = W, height = H): Promise<{ path: string; values: Float32Array }> => {
      const path = join(folder, name);
      return { path, values: (await writeImage(path, width, height, 1, value)).channels[0] ?? new Float32Array() };
    };
    const a = await write("a.fit", RAMP);
    const b = await write("b.fit", (x) => x / (W - 1) / 2);
    const c = await write("c.fit", (_x, y) => y / (H - 1) / 4);
    const two = { in_a: [{ path: a.path }], in_b: [{ path: b.path }] };
    const blend = async (params: Record<string, unknown>, inputs: WorkerJob["inputs"] = two): Promise<FitsImage> =>
      image(only(await run(job("blend", { params: { ...defaultParams(BLEND), ...params }, inputs }))));
    const each = (value: (a: number, b: number, c: number) => number): number[][] => [
      Array.from(a.values, (v, index) => Math.min(1, Math.max(0, value(v, b.values[index] ?? 0, c.values[index] ?? 0)))),
    ];

    const [mean, sum, three, screened] = await Promise.all([
      blend({}),
      blend({ wa: 0.5, wb: 1.5, normalize: false }),
      blend({ wa: 1, wb: 2, wc: 3 }, { ...two, in_c: [{ path: c.path }] }),
      blend({ mode: "screen", wa: 1, wb: 0.5 }),
    ]);
    close(
      mean,
      each((A, B) => (A + B) / 2),
      "the mean of two",
      1e-7,
    );
    // not divided, what goes beyond white is white
    close(
      sum,
      each((A, B) => 0.5 * A + 1.5 * B),
      "a sum",
      1e-7,
    );
    assert.equal(sum.channels[0]?.[W * H - 1], 1);
    close(
      three,
      each((A, B, C) => (A + 2 * B + 3 * C) / 6),
      "three, weighted",
      1e-7,
    );
    // screened: brighter than either, never beyond white, and nothing is divided
    close(
      screened,
      each((A, B) => 1 - (1 - A) * (1 - 0.5 * B)),
      "screened",
      1e-7,
    );
    // what was worked out is said in the step's log
    assert.equal((await readFile(join(folder, "entry-1", "console.log"), "utf8")).trim(), "blend: (1*A + 1*B)/2");

    // both images are needed, and of one size
    await assert.rejects(
      run(job("blend", { params: defaultParams(BLEND), inputs: { in_a: [{ path: a.path }] } })),
      failsWith(/^nothing arrives on in_b$/),
    );
    const small = await write("small.fit", () => 0.5, 16, 12);
    await assert.rejects(
      run(job("blend", { params: defaultParams(BLEND), inputs: { in_a: [{ path: a.path }], in_b: [{ path: small.path }] } })),
      failsWith(/^the image on “B” is 16 × 12 pixels and the one on “A” 64 × 48: the images of a blend have to be of one size$/),
    );
  },
);

test(
  "Auto crop cuts away the border that carries no data, with a margin, and says the rectangle it kept",
  { skip: noPython },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const width = 200;
    const height = 150;
    // data from column 6 to 197 and from row 5 to 146; nothing round it
    const covered: Pixel = (x, y) => (x >= 6 && x < 198 && y >= 5 && y < 147 ? 0.2 + ((x * 3 + y * 7) % 50) / 100 : 0);
    const path = join(folder, "registered.fit");
    const source = await writeImage(path, width, height, 1, covered);
    const params = { coverage: 0.95, margin: 4, threshold: 0 };
    const made = await run(job("autocrop", { params, inputs: { in_image: [{ path }] } }));
    // (the rectangle with data, less the margin on every side; trimmed: left, top, right, bottom)
    assert.equal(made.message, "184 × 134 px (trimmed 10 / 9 / 6 / 7)");
    assert.deepEqual(made.results, { kind: "autocrop", width, height, left: 10, top: 9, right: 194, bottom: 143 });
    assert.ok(isStepResults(made.results));
    const cropped = await image(only(made));
    assert.deepEqual([cropped.width, cropped.height], [184, 134]);
    const part = (left: number, top: number, right: number, bottom: number): number[][] => {
      const out: number[] = [];
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) out.push(source.channels[0]?.[y * width + x] ?? 0);
      return [out];
    };
    close(cropped, part(10, 9, 194, 143), "what was kept", 0);

    // with others connected, what all of them have in common: this one has data from column 9 only, and to row 140
    const other = join(folder, "other.fit");
    await writeImage(other, width, height, 1, (x, y) => (x >= 9 && y < 141 ? 0.5 : 0));
    const common = await run(
      job("autocrop", { params: { ...params, margin: 0 }, inputs: { in_image: [{ path }], in_others: [{ path: other }] } }),
    );
    assert.deepEqual(common.results, { kind: "autocrop", width, height, left: 9, top: 5, right: 198, bottom: 141 });
    close(await image(only(common)), part(9, 5, 198, 141), "what both have", 0);

    // an empty band wider than the coverage allows for fails every row that crosses it, until the coverage is lowered
    const banded = join(folder, "banded.fit");
    await writeImage(banded, width, height, 1, (x) => (x >= 40 ? 0.5 : 0));
    await assert.rejects(
      run(job("autocrop", { params, inputs: { in_image: [{ path: banded }] } })),
      failsWith(/^almost nothing is covered \(0 × 0 px of 200 × 150\); lower the coverage or the threshold$/),
    );
    const lowered = await run(
      job("autocrop", { params: { ...params, coverage: 0.75, margin: 0 }, inputs: { in_image: [{ path: banded }] } }),
    );
    assert.deepEqual(lowered.results, { kind: "autocrop", width, height, left: 40, top: 0, right: 200, bottom: 150 });

    // what is of another size was not registered to it; and an image that is nearly empty is not cropped to nothing
    const small = join(folder, "small.fit");
    await writeImage(small, 100, 75, 1, () => 0.5);
    await assert.rejects(
      run(job("autocrop", { params, inputs: { in_image: [{ path }], in_others: [{ path: small }] } })),
      failsWith(/^one of the others is 100 × 75 and the image 200 × 150: they have to be registered to the same frame$/),
    );
    const sliver = join(folder, "sliver.fit");
    await writeImage(sliver, width, height, 1, (x, y) => (x < 30 && y < 30 ? 0.5 : 0));
    await assert.rejects(
      run(job("autocrop", { params, inputs: { in_image: [{ path: sliver }] } })),
      failsWith(/^almost nothing is covered \(.* px of 200 × 150\); lower the coverage or the threshold$/),
    );
  },
);

test(
  "Auto crop crops a master whose stack said what every frame covers to that, and to what all of them share with others",
  { skip: noPython },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const width = 200;
    const height = 150;
    // masters with data everywhere (where only some of the frames reached, a master is darker, not 0)
    const master = async (name: string, area: Record<string, number> | null): Promise<{ path: string; sidecar?: string }> => {
      const path = join(folder, `${name}.fit`);
      await writeImage(path, width, height, 1, (x, y) => (y >= 130 ? 0.1 : 0.3) + ((x + y) % 7) / 100);
      if (area === null) return { path };
      const sidecar = join(folder, `${name}.coverage.json`);
      await writeFile(sidecar, JSON.stringify({ coverage: { width, height, frames: 4, ...area } }));
      return { path, sidecar };
    };
    const params = { coverage: 0.95, margin: 2, threshold: 0 };
    const oiii = await master("oiii", { left: 0, top: 4, right: 192, bottom: 128 });
    const made = await run(job("autocrop", { params, inputs: { in_image: [oiii] } }));
    assert.deepEqual(made.results, { kind: "autocrop", width, height, left: 2, top: 6, right: 190, bottom: 126 });
    assert.equal(made.message, "188 × 120 px (trimmed 2 / 6 / 10 / 24)");

    // with others: the rectangle all of them share; a master without a sidecar counts with where it holds data
    const ha = await master("ha", { left: 8, top: 0, right: 200, bottom: 140 });
    const plain = await master("plain", null);
    const common = await run(job("autocrop", { params: { ...params, margin: 0 }, inputs: { in_image: [ha], in_others: [oiii, plain] } }));
    assert.deepEqual(common.results, { kind: "autocrop", width, height, left: 8, top: 4, right: 192, bottom: 128 });

    // a sidecar of an image of another size (cropped or scaled since it was stacked) is not taken
    const stale = { path: oiii.path, sidecar: join(folder, "stale.coverage.json") };
    await writeFile(
      stale.sidecar,
      JSON.stringify({ coverage: { width: 400, height, left: 0, top: 4, right: 192, bottom: 128, frames: 4 } }),
    );
    const ignored = await run(job("autocrop", { params: { ...params, margin: 0 }, inputs: { in_image: [stale] } }));
    assert.deepEqual(ignored.results, { kind: "autocrop", width, height, left: 0, top: 0, right: 200, bottom: 150 });
  },
);

test("what the worker cannot do is its answer in words, never a process that ended without one", { skip: noPython }, async (t) => {
  const { folder, job, run } = await bench(t);
  const path = join(folder, "image.fit");
  await writeImage(path, W, H, 1, RAMP);
  const text = join(folder, "notes.fit");
  await writeFile(text, "not an image");
  const said = async (given: WorkerJob): Promise<string> => {
    let message = "";
    await assert.rejects(run(given), (error: unknown) => {
      assert.ok(error instanceof WorkerError, String(error));
      message = error.message;
      return true;
    });
    assert.doesNotMatch(message, /ended without an answer|could not be read|Traceback/);
    return message;
  };
  const unknown = job("nothing at all", { inputs: { in_image: [{ path }] } });
  assert.equal(await said(unknown), "the worker has no operation “nothing at all”");
  // (what went wrong is in the step's log, with where, for whoever looks into it)
  assert.match(await readFile(unknown.log, "utf8"), /Traceback[\s\S]*the worker has no operation “nothing at all”/);
  assert.equal(await said(job("lightnessmask", { inputs: { in_image: [] } })), "nothing arrives on in_image");
  assert.match(await said(job("lightnessmask", { inputs: { in_image: [{ path: text }] } })), /FITS/);
  assert.match(
    await said(job("preview", { inputs: { in_image: [{ path: join(folder, "gone.fit") }] }, options: { path: join(folder, "p.jpg") } })),
    /No such file/,
  );
  assert.match(
    await said(job("stack", { params: defaultParams(STACK), inputs: { in_frames: [{ path: text.replace(".fit", ".tif") }] } })),
    /^Stack takes FITS files; notes\.tif is not one/,
  );
  assert.equal(await said(job("stack", { params: defaultParams(STACK), inputs: { in_frames: [] } })), "No frames arrive to stack");
  // a step that is Siril commands, with no Siril where the worker is told it is: said before anything is started
  assert.equal(
    await said(job("siril", { inputs: { in_image: [{ path }] }, options: { script: { lines: ["neg"] } } })),
    "Siril was not found at /nowhere/siril-cli: say where it is in Settings › Siril",
  );
  assert.equal(await said(job("siril", { inputs: { in_image: [{ path }] } })), "the worker was given no script for this step");
  // nothing of all that left a file, or the room it worked in, behind
  for (const entry of (await readdir(folder)).filter((name) => name.startsWith("entry-")))
    assert.deepEqual(
      (await readdir(join(folder, entry))).filter((name) => name !== "console.log" && name !== "files"),
      [],
      entry,
    );
});

test(
  "a step that is Siril commands: the image is loaded, the commands are run, and what they leave is the result",
  WITH_SIRIL,
  async (t) => {
    const { folder, job, run } = await bench(t);
    const path = join(folder, "image.fit");
    const source = await writeImage(path, W, H, 1, RAMP, [card("FILTER", quoted("Ha"))]);
    const given = job("siril", { tool: "tool_siril_neg", inputs: { in_image: [{ path }] }, options: { script: { lines: ["neg"] } } });
    const made = await run(given, withSiril);
    assert.deepEqual(made, { ok: true, outputs: { out_image: [{ path: join(given.outDir, "Step.fit") }] }, message: null });
    // the negative, pixel for pixel where it was: nothing turned over on the way through Siril
    const result = await image(only(made));
    assert.deepEqual([result.width, result.height, result.channels.length], [W, H, 1]);
    close(
      result,
      mapped(source, (v) => 1 - v),
      "the negative",
    );
    assert.ok(
      result.cards.some((line) => line.startsWith(card("FILTER", quoted("Ha")).trimEnd())),
      "the header of the image goes through Siril with it",
    );
    // what Siril said is the step's log; the room it worked in is gone
    const log = await readFile(given.log, "utf8");
    assert.match(log, /Running command: neg/);
    assert.match(log, /Script execution finished successfully/);
    assert.deepEqual((await readdir(join(given.outDir, ".."))).sort(), ["console.log", "files"]);
    assert.deepEqual(await readdir(given.outDir), ["Step.fit"]);
    // and the image that arrived is as it was
    assert.deepEqual([...((await image(path)).channels[0] ?? [])], [...(source.channels[0] ?? [])]);
  },
);

test(
  "a Siril step over a set, through a mask: one run for all of them, each named after its frame, the mask the same for all",
  WITH_SIRIL,
  async (t) => {
    const { folder, job, run } = await bench(t);
    const frames = [join(folder, "light 1.fit"), join(folder, "light 2.fit")];
    const sources: FitsImage[] = [];
    for (const [at, path] of frames.entries()) sources.push(await writeImage(path, W, H, 1, (x, y) => (RAMP(x, y, 0) + at) / 4));
    // white on the upper half, black on the lower, and half in the row between
    const weight = (y: number): number => (y < H / 2 ? 1 : y === H / 2 ? 0.5 : 0);
    const mask = join(folder, "mask.fit");
    await writeImage(mask, W, H, 1, (_x, y) => weight(y));
    const sidecar = join(folder, "light 2.reg.json");
    await writeFile(sidecar, "{}");
    const given = job("siril", {
      tool: "tool_siril_neg",
      map: "in_image",
      inputs: { in_image: [{ path: frames[0] ?? "" }, { path: frames[1] ?? "", sidecar }], in_mask: [{ path: mask }] },
      options: { script: { lines: ["neg"] } },
    });
    const made = await run(given, withSiril);
    assert.deepEqual(made.outputs, {
      out_image: [{ path: join(given.outDir, "light 1.fit") }, { path: join(given.outDir, "light 2.fit"), sidecar }],
    });
    for (const [at, source] of sources.entries())
      close(
        await image(made.outputs["out_image"]?.[at]?.path ?? ""),
        mapped(source, (v, index) => {
          const w = weight(Math.floor(index / W));
          return (1 - v) * w + v * (1 - w);
        }),
        `frame ${at + 1}`,
      );
    // one start of Siril did both
    assert.equal((await readFile(given.log, "utf8")).match(/Welcome to siril/g)?.length, 1);
    assert.equal((await readFile(given.log, "utf8")).match(/Running command: neg/g)?.length, 2);
  },
);

test("a Siril step with its mask inverted acts where the mask is black, on every channel of a colour image", WITH_SIRIL, async (t) => {
  const { folder, job, run } = await bench(t);
  const path = join(folder, "colour.fit");
  const source = await writeImage(path, W, H, 3, COLOURS);
  const weight = (x: number): number => (x < W / 2 ? 1 : 0);
  const mask = join(folder, "mask.fit");
  await writeImage(mask, W, H, 1, (x) => weight(x));
  const given = job("siril", {
    tool: "tool_siril_neg",
    maskInverted: true,
    inputs: { in_image: [{ path }], in_mask: [{ path: mask }] },
    options: { script: { lines: ["neg"] } },
  });
  const result = await image(only(await run(given, withSiril)));
  assert.equal(result.channels.length, 3);
  close(
    result,
    mapped(source, (v, index) => (weight(index % W) === 1 ? v : 1 - v)),
    "the negative where the mask is black",
  );
});

/**
 * A stand-in for Siril that runs StarNet.py as Siril is seen to (server/worker/pyscripts.py): it reads the
 * script on its standard input, goes into each directory it is told to, and for a `pyscript` line says `said`
 * and writes the files `writes` there; a `save` saves the image loaded as it is; and it ends as Siril does
 * after a script of its own, whatever that said: "finished successfully", unless `fails` (Siril's own failure
 * of the line, a script it does not find).
 */
async function pyscriptSiril(folder: string, said: readonly string[], writes: readonly string[] = [], fails?: string): Promise<string> {
  const file = join(folder, `siril-${++standIns}`);
  const lines = [
    `#!${python}`,
    "import os, shutil, sys",
    "print('log: Python module is up-to-date', flush=True)",
    "loaded = None",
    "for raw in sys.stdin.read().splitlines():",
    "    line = raw.strip()",
    "    word, _, rest = line.partition(' ')",
    "    rest = rest.strip('\"')",
    "    print('log: Running command: ' + word, flush=True)",
    "    if word == 'cd':",
    "        os.chdir(rest)",
    "    elif word == 'load':",
    "        loaded = os.path.abspath(rest + '.fit')",
    "    elif word == 'save':",
    "        shutil.copyfile(loaded, rest + '.fit')",
    "    elif word == 'pyscript':",
    "        print('log: given ' + line, flush=True)",
    `        if ${JSON.stringify(fails ?? "")}:`,
    `            print('log: ' + ${JSON.stringify(fails ?? "")}, flush=True)`,
    "            print('log: Script execution failed.', flush=True)",
    "            sys.exit(1)",
    `        for said in ${JSON.stringify(said)}:`,
    "            print('log: ' + said, flush=True)",
    `        for name in ${JSON.stringify(writes)}:`,
    "            shutil.copyfile(loaded, name)",
    "print('log: Script execution finished successfully.', flush=True)",
  ];
  await writeFile(file, lines.join("\n") + "\n", { mode: 0o755 });
  return file;
}
let standIns = 0;

test(
  "StarNet.py that failed, as Siril goes on after it and saves the image untouched, fails the step with the script's own words",
  { skip: noPython || (process.platform === "win32" && "the stand-in for Siril is a script with a #! line") },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const path = join(folder, "image.fit");
    await writeImage(path, W, H, 1, RAMP);
    const starnet = (lines: readonly string[]): WorkerJob =>
      job("siril", {
        tool: "tool_siril_starnet",
        inputs: { in_image: [{ path }] },
        options: {
          script: {
            lines,
            extras: [{ port: "out_stars", file: "subtract_mask_image.fit", required: true }],
            pyscript: { name: "StarNet.py", speaker: "StarNet: ", done: ["Working: Done", "update_key FILTER"], program: "starnet" },
          },
        },
      });
    const LINE = "pyscript StarNet.py --linear --stride=512 --no-upsample --protect-highlights --masks=subtract";
    const on = async (said: readonly string[], writes: readonly string[] = [], fails?: string): Promise<LocalWorker> => {
      const siril = await pyscriptSiril(folder, said, writes, fails);
      return new LocalWorker({
        environment: () => Promise.resolve({ python, siril, sirilIni: join(folder, "siril.ini"), starnet: "/opt/star net/starnet2" }),
      });
    };
    const message = async (worker: LocalWorker): Promise<string> => {
      let words = "";
      await assert.rejects(run(starnet([LINE]), worker), (error: unknown) => {
        assert.ok(error instanceof WorkerError, String(error));
        words = error.message;
        return true;
      });
      return words;
    };
    // an option the script does not know: what its arguments' parser says
    const usage = [
      "usage: StarNet.py [-h] [--exe EXE] [--weights WEIGHTS]",
      "                  [--masks MASKS] [--sequence]",
      "StarNet.py: error: unrecognized arguments: --bogus",
      "PyQt6 is installed",
    ];
    assert.equal(await message(await on(usage)), "StarNet.py did not do its work: unrecognized arguments: --bogus");
    // no StarNet: the script's message, of several lines, as far as it goes
    const missing = [
      "OK! This script is compatible with this version of Siril.",
      "StarNet: StarNet ('starnet2') was not found in a standard CLI installer location or on PATH.",
      "Download the StarNet2 CLI installer from https://starnetastro.com/cli-tools/starnet/ and run the installer.",
      "numpy is installed",
    ];
    assert.equal(
      await message(await on(missing)),
      "StarNet.py did not do its work: StarNet ('starnet2') was not found in a standard CLI installer location or on PATH. " +
        "Download the StarNet2 CLI installer from https://starnetastro.com/cli-tools/starnet/ and run the installer.",
    );
    // StarNet itself stopped
    const stopped = ["StarNet: StarNet 2.6.2 found", "Path: /usr/local/bin/starnet2", "StarNet: StarNet exited with status 3."];
    assert.equal(await message(await on(stopped)), "StarNet.py did not do its work: StarNet exited with status 3.");
    // nothing said at all
    assert.equal(await message(await on([])), "StarNet.py did not do its work (it said nothing of why)");
    // done, but without the stars it was asked for
    const done = ["StarNet: Info [input]: Reading input.tif", "StarNet: Working: Done!", "input command:update_key FILTER Starless"];
    assert.equal(await message(await on(done)), "StarNet.py did not write subtract_mask_image.fit");
    // a Siril without the script
    assert.match(
      await message(await on([], [], "Error in line 6 ('pyscript'): file not found.")),
      /^Siril did not find its script StarNet\.py: it comes with Siril's scripts repository/,
    );
    // done, and the stars written: the starless image and the stars leave on their ports, and the script was told
    // where the app's Siril configuration says StarNet is
    const given = starnet([LINE]);
    const made = await run(given, await on(done, ["subtract_mask_image.fit"]));
    assert.deepEqual(Object.keys(made.outputs).sort(), ["out_image", "out_stars"]);
    const ran = await readFile(join(dirname(given.outDir), "console.log"), "utf8");
    assert.match(ran, /Working: Done/);
    assert.ok(ran.includes(`given ${LINE} "--exe=/opt/star net/starnet2"`), ran);
  },
);

test(
  "an RC Astro step without the tool, or without its licence, fails saying what does the same with Siril's tools",
  { skip: noPython || (process.platform === "win32" && "the stand-in for RC Astro's tool is a shell script") },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const path = join(folder, "image.fit");
    await writeImage(path, W, H, 1, RAMP);
    const step = (product: string): WorkerJob =>
      job("rcastro", { tool: "tool_app_blurxterminator", inputs: { in_image: [{ path }] }, options: { product, arguments: [] } });
    const said = async (product: string, rcastro?: string): Promise<string> => {
      const worker = new LocalWorker({
        environment: () =>
          Promise.resolve({ python, siril: "/nowhere/siril-cli", sirilIni: "/nowhere/siril.ini", ...(rcastro ? { rcastro } : {}) }),
      });
      let words = "";
      await assert.rejects(run(step(product), worker), (error: unknown) => {
        assert.ok(error instanceof WorkerError, String(error));
        words = error.message;
        return true;
      });
      return words;
    };
    const SIRIL_BLOCKS = "Without RC Astro's tool, the standard blocks Linear channel (Siril) and Linear colour (Siril)";
    // not there
    const absent = await said("bxt");
    assert.match(absent, /^RC Astro's command line tool was not found on this computer: install it from rc-astro\.com/);
    assert.ok(absent.includes(SIRIL_BLOCKS), absent);
    assert.match(absent, /swap one in for the RC Astro block, or use a Deconvolution step here$/);
    // there, and not licensed: what it said of why, how to activate it, and what to swap in
    const refusing = join(folder, "rc-astro");
    await writeFile(refusing, `#!/bin/sh\necho '{"event": "error", "message": "No valid licence for NoiseXTerminator"}'\nexit 77\n`, {
      mode: 0o755,
    });
    const unlicensed = await said("nxt", refusing);
    assert.match(
      unlicensed,
      /^RC Astro's tool is not licensed for this on this computer \(No valid licence for NoiseXTerminator\): activate it/,
    );
    assert.ok(unlicensed.includes(SIRIL_BLOCKS), unlicensed);
    assert.match(unlicensed, /or use a Denoise \(NL-Bayes\) step here$/);
    // StarXTerminator's stand-in is StarNet
    assert.match(
      await said("sxt", refusing),
      /Without RC Astro's tool, Star removal \(StarNet\), which is free, takes the stars out instead/,
    );
    // any other failure is said as it is, with nothing to swap in
    const failing = join(folder, "rc-astro-failing");
    await writeFile(failing, `#!/bin/sh\necho '{"event": "error", "message": "out of memory"}'\nexit 1\n`, { mode: 0o755 });
    assert.equal(await said("bxt", failing), "RC Astro's tool failed: out of memory");
  },
);

const FRAMES = 4;
/** Frames of one scene, each a little brighter than the one before: their mean is the scene at the middle brightness. */
const SCENE: Pixel = (x, y) => 0.1 + RAMP(x, y, 0) / 2;
async function writeFrames(folder: string): Promise<{ path: string }[]> {
  const frames: { path: string }[] = [];
  for (let at = 0; at < FRAMES; at++) {
    const path = join(folder, `light_${at}.fit`);
    await writeImage(path, W, H, 1, (x, y) => SCENE(x, y, 0) + at / 100);
    frames.push({ path });
  }
  return frames;
}

/** One stack that two tests look at: four frames, clipped by sigma as the step is told, not normalized. */
let stacking: Promise<{ readonly job: WorkerJob; readonly made: WorkerOutputs }> | undefined;
const stackedOnce = (): Promise<{ readonly job: WorkerJob; readonly made: WorkerOutputs }> =>
  (stacking ??= (async () => {
    const folder = join(await scratchDirectory(), "stack");
    await mkdir(folder);
    const entry = join(folder, "entry");
    const job: WorkerJob = {
      op: "stack",
      tool: "tool_app_stack",
      name: "Stack",
      params: { ...defaultParams(STACK), rejection: "winsorized", normalization: "none" },
      inputs: { in_frames: await writeFrames(folder) },
      outDir: join(entry, "files"),
      log: join(entry, "console.log"),
      options: { read: [] },
    };
    await mkdir(job.outDir, { recursive: true });
    return { job, made: await withSiril.run(job, ending.signal) };
  })());

test(
  "Stack: a few frames made one image, their mean where nothing is rejected, with what Siril said of it as the step's results",
  WITH_SIRIL,
  async () => {
    const { job, made } = await stackedOnce();
    // the image alone: no rejection map is made that no line asks for
    // (with its sidecar: what all the frames cover, here the whole image)
    const sidecar = join(job.outDir, "Stack.coverage.json");
    assert.deepEqual(made.outputs, { out_image: [{ path: join(job.outDir, "Stack.fit"), sidecar }] });
    assert.deepEqual((await readdir(job.outDir)).sort(), ["Stack.coverage.json", "Stack.fit"]);
    assert.deepEqual(JSON.parse(await readFile(sidecar, "utf8")), {
      coverage: { width: W, height: H, left: 0, top: 0, right: W, bottom: H, frames: FRAMES },
    });
    const result = await image(only(made));
    assert.deepEqual([result.width, result.height, result.channels.length], [W, H, 1]);
    close(
      result,
      [Array.from({ length: W * H }, (_, index) => SCENE(index % W, Math.floor(index / W), 0) + (FRAMES - 1) / 200)],
      "the mean of the frames",
    );
    // the results: how many frames, the rejection by its name, the share rejected in each channel, the noise of the result
    assert.deepEqual(isStepResults.getErrors(made.results, "results"), []);
    const results: unknown = made.results;
    assert.ok(isObject({ noise: isArray(isNumber) })(results));
    assert.deepEqual(results, {
      kind: "integration",
      rejection: "winsorized sigma clipping",
      rejected: [{ low: 0, high: 0 }],
      stacked: FRAMES,
      total: FRAMES,
      noise: results.noise,
    });
    assert.equal(results.noise.length, 1);
    assert.match(made.message ?? "", /^4 of 4 frames stacked, rejected 0\.00% low and 0\.00% high/);
    assert.match(await readFile(job.log, "utf8"), /Pixel rejection \.+ winsorized sigma clipping/);
  },
);

test(
  "Stack says of a clipping by sigma that rejected nothing of a few frames that it cannot reject anything of so few",
  WITH_SIRIL,
  async () => {
    const { made } = await stackedOnce();
    assert.equal(
      made.message,
      "4 of 4 frames stacked, rejected 0.00% low and 0.00% high: a clipping by sigma cannot reject anything of 4 frames (percentile clipping can); all cover 64 × 48 px of 64 × 48",
    );
  },
);

test(
  "Stack chooses the rejection by the number of frames when it is left to, and makes the rejection maps a line asks for",
  WITH_SIRIL,
  async (t) => {
    const { folder, job, run } = await bench(t);
    const frames = await writeFrames(folder);
    const given = job("stack", {
      tool: "tool_app_stack",
      name: "Stack",
      params: defaultParams(STACK),
      inputs: { in_frames: frames },
      options: { read: ["out_rejection_low", "out_rejection_high"] },
    });
    assert.equal(defaultParams(STACK).rejection, "auto");
    const made = await run(given, withSiril);
    assert.deepEqual(made.outputs, {
      out_image: [{ path: join(given.outDir, "Stack.fit"), sidecar: join(given.outDir, "Stack.coverage.json") }],
      out_rejection_low: [{ path: join(given.outDir, "Stack_low_rejmap.fit") }],
      out_rejection_high: [{ path: join(given.outDir, "Stack_high_rejmap.fit") }],
    });
    assert.match(made.message ?? "", /^4 of 4 frames stacked \(percentile clipping, as there are fewer than 6\), rejected /);
    assert.ok(isStepResults(made.results));
    assert.ok(made.results.kind === "integration");
    assert.equal(made.results.rejection, "percentile clipping");
    // the image and both maps are images of the frames' size
    for (const port of ["out_image", "out_rejection_low", "out_rejection_high"]) {
      const read = await image(only(made, port));
      assert.deepEqual([read.width, read.height, read.channels.length], [W, H, 1], port);
    }
    // only one of the maps asked for: only that one is given
    const one = await run(
      job("stack", {
        name: "Stack",
        params: defaultParams(STACK),
        inputs: { in_frames: frames },
        options: { read: ["out_rejection_high"] },
      }),
      withSiril,
    );
    assert.deepEqual(Object.keys(one.outputs), ["out_image", "out_rejection_high"]);
  },
);

test(
  "Stack says in a sidecar of the master the largest rectangle that every frame covers, where some frames reach further",
  WITH_SIRIL,
  async (t) => {
    const { folder, job, run } = await bench(t);
    // four frames as registration leaves them: 0 where a frame does not cover the reference. Two lack the
    // bottom 8 rows, one the right 4 columns; and one has zeros inside (pixels clipped in calibration), which
    // make no hole: a stray one, and a patch of them with data all round
    const lacking: ((x: number, y: number) => boolean)[] = [
      (_x, y) => y >= H - 8,
      (_x, y) => y >= H - 8,
      (x) => x >= W - 4,
      (x: number, y: number) => (x === 30 && y === 20) || (x >= 12 && x < 20 && y >= 10 && y < 18),
    ];
    const frames: { path: string }[] = [];
    for (const [at, empty] of lacking.entries()) {
      const path = join(folder, `shifted_${at}.fit`);
      await writeImage(path, W, H, 1, (x, y) => (empty(x, y) ? 0 : SCENE(x, y, 0) + at / 100));
      frames.push({ path });
    }
    const made = await run(job("stack", { name: "Stack", params: defaultParams(STACK), inputs: { in_frames: frames } }), withSiril);
    const sidecar = made.outputs["out_image"]?.[0]?.sidecar ?? "";
    assert.deepEqual(JSON.parse(await readFile(sidecar, "utf8")), {
      coverage: { width: W, height: H, left: 0, top: 0, right: W - 4, bottom: H - 8, frames: 4 },
    });
    assert.match(made.message ?? "", /; all cover 60 × 40 px of 64 × 48$/);
  },
);

test(
  "Sky matching gives the sky of a frame that covers the whole image, never one turned against the others, however flat its sky looks",
  { skip: noPython, timeout: 120_000 },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const width = 384;
    const height = 256;
    const random = seeded(11);
    const stars = Array.from({ length: 90 }, () => ({
      x: 8 + random() * (width - 16),
      y: 8 + random() * (height - 16),
      light: 0.5 + 6 * random(),
    }));
    // frames at the first angle cover everything, each with a glow in a corner of its own (so that the sky most of
    // them agree on is flat); frames turned 58° (registered onto the first) cover a rotated rectangle in the middle,
    // where their sky is flat: measured only where each has data, a turned frame is the most like all of them
    const angle = (58 * Math.PI) / 180;
    const inside = (x: number, y: number): boolean => {
      const u = (x - width / 2) * Math.cos(angle) + (y - height / 2) * Math.sin(angle);
      const v = -(x - width / 2) * Math.sin(angle) + (y - height / 2) * Math.cos(angle);
      return Math.abs(u) < 0.42 * width && Math.abs(v) < 0.42 * height;
    };
    const frames = [
      ...[
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
        [0.5, 0],
      ].map(([cu = 0, cv = 0], at) => ({
        sky: (u: number, v: number) => 0.004 + 0.0003 * at + 0.008 * Math.exp(-((u - cu) ** 2 + (v - cv) ** 2) / (2 * 0.3 ** 2)),
        empty: () => false,
      })),
      ...[0, 1, 2].map((at) => ({ sky: () => 0.006 + 0.0005 * at, empty: (x: number, y: number) => !inside(x, y) })),
    ];
    const entries: { path: string; sidecar?: string }[] = [];
    for (const [at, frame] of frames.entries()) {
      const noise = seeded(200 + at);
      const path = join(folder, `light_${at}.fit`);
      await writeImage(path, width, height, 1, (x, y) => {
        if (frame.empty(x, y)) return 0;
        let starlight = 0;
        for (const star of stars) {
          const d2 = (x - star.x) ** 2 + (y - star.y) ** 2;
          if (d2 < 100) starlight += (star.light / (Math.PI * 3)) * Math.exp(-d2 / 3);
        }
        const gaussian = Math.sqrt(-2 * Math.log(1 - noise())) * Math.cos(2 * Math.PI * noise());
        return 0.02 + starlight + frame.sky(x / width, y / height) + 0.0004 * gaussian;
      });
      const sidecar = join(folder, `light_${at}.reg.json`);
      await writeFile(sidecar, JSON.stringify({ fwhm: 2.9, wfwhm: 3, roundness: 0.9, quality: 1, background: 0.02, stars: 90 }));
      entries.push({ path, sidecar });
    }
    const made = await run(job("skymatch", { params: { detail: 128, transparency: true, clip: 3 }, inputs: { in_frames: entries } }));
    const choice = isStepResults(made.results) && made.results.kind === "skymatch" ? made.results : undefined;
    assert.ok(choice, JSON.stringify(made.results));
    const reference = Number(/light_(\d)\.fit/.exec(choice.reference)?.[1]);
    assert.ok(reference < 5, `the sky of ${choice.reference}, a turned frame, was given to all`);
    // and the frames that cover everything keep one sky to the corners: theirs, not a continuation of a turned one
    const skies = await Promise.all(
      [0, 1, 2, 3, 4].map(
        async (at) =>
          (await image((made.outputs["out_files"] ?? []).find((each) => each.path.endsWith(`light_${at}.fit`))?.path ?? "")).channels[0],
      ),
    );
    const own = (x: number, y: number): number => 0.02 + (frames[reference]?.sky(x / width, y / height) ?? 0);
    const block = 16;
    for (const [at, values] of skies.entries()) {
      let worst = 0;
      for (let by = 0; by + block <= height; by += block)
        for (let bx = 0; bx + block <= width; bx += block) {
          const apart: number[] = [];
          for (let y = by; y < by + block; y++)
            for (let x = bx; x < bx + block; x++)
              if (stars.every((star) => (x - star.x) ** 2 + (y - star.y) ** 2 >= 100))
                apart.push((values?.[y * width + x] ?? 0) - own(x, y));
          if (apart.length >= (block * block) / 4) worst = Math.max(worst, Math.abs(middle(apart)));
        }
      assert.ok(worst < 6e-4, `light_${at}.fit: a block's sky is ${worst} off the reference's`);
    }
  },
);

test(
  "Colourize gives the pixels the editor's live picture works out, of a grey image and of a colour one",
  { skip: noPython },
  async (t) => {
    const { folder, job, run } = await bench(t);
    for (const [name, channels, value] of [
      ["grey", 1, RAMP],
      ["colour", 3, COLOURS],
    ] as const) {
      const path = join(folder, `${name}.fit`);
      const source = await writeImage(path, W, H, channels, value);
      for (const params of [defaultParams(COLORIZE), { hue: 0, saturation: 1 }, { hue: 240, saturation: 1 }, { hue: 33, saturation: 0 }]) {
        const made = await image(only(await run(job("colorize", { params, inputs: { in_image: [{ path }] } }))));
        const expected = [0, 1, 2].map(() => new Float32Array(W * H));
        colorizeImage(source.channels, { hue: Number(params["hue"]), saturation: Number(params["saturation"]) }, expected);
        close(made, expected, `${name}, ${JSON.stringify(params)}`, 1e-5);
      }
    }
  },
);

test(
  "Flatten large scales gives the pixels the editor's live picture works out, and lowers a broad glow",
  { skip: noPython, timeout: 120_000 },
  async (t) => {
    const { folder, job, run } = await bench(t);
    // (not a whole number of blocks either way: the pixels past the last whole block are left out of the means)
    const width = 771;
    const height = 509;
    const glow = (x: number, y: number, c: number): number =>
      0.01 + 0.001 * c + 0.004 * Math.exp(-((x - 400) ** 2 + (y - 250) ** 2) / (2 * 150 ** 2)) + 0.0005 * Math.sin(x / 7) * Math.cos(y / 5);
    for (const channels of [1, 3]) {
      const path = join(folder, `glow${channels}.fit`);
      const source = await writeImage(path, width, height, channels, glow);
      for (const params of [defaultParams(FLATTEN), { share: 0.6, sigma: 40 }, { share: 0.2, sigma: 7 }]) {
        const made = await image(only(await run(job("flatten", { params, inputs: { in_image: [{ path }] } }))));
        const settings = flattenSettingsOf(params);
        const scales = source.channels.map((channel) => largeScalesOf(channel, width, height, settings.sigma));
        const expected = source.channels.map(() => new Float32Array(width * height));
        flattenBand(source.channels, width, 0, height, scales, settings.share, WHOLE_IMAGE, expected);
        close(made, expected, `${channels} channel(s), ${JSON.stringify(params)}`, 2e-6);
      }
    }
    // the glow lowered against the sky: by the share of what of it a blur as wide as itself keeps (about 0.3 · 0.45)
    const made = await image(
      only(await run(job("flatten", { params: defaultParams(FLATTEN), inputs: { in_image: [{ path: join(folder, "glow1.fit") }] } }))),
    );
    const values = made.channels[0] ?? new Float32Array();
    const rise = (values[250 * width + 400] ?? 0) - (values[20 * width + 20] ?? 0);
    const before = glow(400, 250, 0) - glow(20, 20, 0);
    assert.ok(rise < 0.92 * before && rise > 0.8 * before, `the glow rises ${rise} above the sky, from ${before}`);
  },
);

/** A seeded source of numbers in [0, 1), so that the made-up frames are the same on every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test(
  "Sky matching gives every frame the reference's sky: glows and haze taken out, the subject, the empty borders and the stars' light kept, a trail left out",
  { skip: noPython, timeout: 120_000 },
  async (t) => {
    const { folder, job, run } = await bench(t);
    const width = 384;
    const height = 256;
    const random = seeded(7);
    const stars = Array.from({ length: 90 }, () => ({
      x: 8 + random() * (width - 16),
      y: 8 + random() * (height - 16),
      light: 0.5 + 6 * random(),
    }));
    // the subject: a nebula with a dark lane across it, the same in every frame
    const nebula = (x: number, y: number): number =>
      0.01 * Math.exp(-((x - 200) ** 2 + (y - 120) ** 2) / (2 * 50 ** 2)) * (1 - 0.6 * Math.exp(-((x + y - 330) ** 2) / (2 * 6 ** 2)));
    const frames = [
      // a sky with no shape of its own, and every pixel; then glows, haze, other seeing and empty borders
      { k: 1, seeing: 1.3, sky: () => 0, empty: () => false },
      {
        k: 0.92,
        seeing: 1.0,
        sky: (u: number, v: number) => 0.004 + 0.003 * u - 0.002 * v + 0.004 * (u - 0.5) ** 2,
        empty: (x: number, y: number) => x + y < 120,
      },
      {
        k: 0.8,
        seeing: 1.6,
        sky: (u: number, v: number) => 0.006 - 0.002 * u + 0.003 * v + 0.003 * (v - 0.5) ** 2,
        empty: (x: number) => x > width - 80,
      },
      {
        k: 1.05,
        seeing: 2.0,
        sky: (u: number, v: number) => 0.003 + 0.001 * u + 0.001 * v - 0.003 * (u - 0.5) ** 2,
        empty: (x: number, y: number) => y > height - 50 && x < 150,
      },
    ];
    // a satellite across the last frame
    const trail = (x: number, y: number): number => 0.05 * Math.exp(-((y - (0.3 * x + 40)) ** 2) / (2 * 1.5 ** 2));
    const truth = (x: number, y: number): number => 0.02 + nebula(x, y);
    const entries: { path: string; sidecar?: string }[] = [];
    for (const [at, frame] of frames.entries()) {
      const noise = seeded(100 + at);
      const path = join(folder, `light_${at}.fit`);
      const spread = 2 * frame.seeing ** 2;
      await writeImage(path, width, height, 1, (x, y) => {
        if (frame.empty(x, y)) return 0;
        let starlight = 0;
        for (const star of stars) {
          const d2 = (x - star.x) ** 2 + (y - star.y) ** 2;
          if (d2 < 100) starlight += (star.light / (Math.PI * spread)) * Math.exp(-d2 / spread);
        }
        const gaussian = Math.sqrt(-2 * Math.log(1 - noise())) * Math.cos(2 * Math.PI * noise());
        return frame.k * (truth(x, y) + starlight) + frame.sky(x / width, y / height) + (at === 3 ? trail(x, y) : 0) + 0.0004 * gaussian;
      });
      const sidecar = join(folder, `light_${at}.reg.json`);
      await writeFile(
        sidecar,
        JSON.stringify({ fwhm: 2.355 * frame.seeing, wfwhm: 3, roundness: 0.9, quality: 1, background: 0.02, stars: 90 }),
      );
      entries.push({ path, sidecar });
    }
    // given the flat frame as the reference: every frame gets its sky
    const flat = entries[0];
    assert.ok(flat);
    const made = await run(
      job("skymatch", { params: { detail: 128, transparency: true, clip: 3 }, inputs: { in_frames: entries, in_reference: [flat] } }),
    );
    const given = made.outputs["out_files"] ?? [];
    assert.equal(given.length, 4);
    // each frame under its own name, with its sidecar
    assert.deepEqual(
      given.map((file) => [file.path.split("/").at(-1), file.sidecar]),
      entries.map((entry, at) => [`light_${at}.fit`, entry.sidecar]),
    );
    const matching: SkyMatchResults | undefined =
      isStepResults(made.results) && made.results.kind === "skymatch" ? made.results : undefined;
    assert.ok(matching, JSON.stringify(made.results));
    assert.deepEqual([matching.reference, matching.chosen], ["light_0.fit", false]);
    for (const [at, frame] of frames.entries()) {
      const found: SkyMatchResults["frames"][number] | undefined = matching.frames.find((each) => each.name === `light_${at}.fit`);
      const factor = found?.transparency[0];
      assert.ok(
        typeof factor === "number" && Math.abs(factor / frame.k - 1) < 0.02,
        `light_${at}.fit: transparency ${factor}, not ${frame.k}`,
      );
      assert.equal(found?.reference, at === 0);
    }
    assert.match(
      made.message ?? "",
      /^4 of 4 frames matched to the sky of light_0\.fit \(transparency 0\.8\d\d to 1\.0\d\d, sky moved by up to /,
    );

    const block = 16;
    for (const [at, frame] of frames.entries()) {
      const file = given.find((each) => each.path.endsWith(`light_${at}.fit`));
      const matched = await image(file?.path ?? "");
      const values = matched.channels[0] ?? new Float32Array();
      // the empty borders stay exactly 0, and nothing else is
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          assert.equal(values[y * width + x] === 0, frame.empty(x, y), `light_${at}.fit at ${x}, ${y}: ${values[y * width + x]}`);
      // the sky of every block is the reference's, the nebula and its lane as they are, where the frames' own skies
      // differ by up to 0.01 (away from the stars, whose seeing differs, and the trail)
      const clear = (x: number, y: number): boolean =>
        !frame.empty(x, y) &&
        stars.every((star) => (x - star.x) ** 2 + (y - star.y) ** 2 >= 100) &&
        (at !== 3 || Math.abs(y - (0.3 * x + 40)) >= 10);
      let worst = 0;
      for (let by = 0; by + block <= height; by += block)
        for (let bx = 0; bx + block <= width; bx += block) {
          const apart: number[] = [];
          for (let y = by; y < by + block; y++)
            for (let x = bx; x < bx + block; x++) {
              if (!clear(x, y)) continue;
              apart.push((values[y * width + x] ?? 0) - truth(x, y));
            }
          if (apart.length < (block * block) / 4) continue;
          worst = Math.max(worst, Math.abs(middle(apart)));
        }
      assert.ok(worst < 4e-4, `light_${at}.fit: a block's sky is ${worst} off the reference's`);
    }

    // with none given, the step chooses one, and every frame gets the same sky: the frames agree with each other
    const chosen = await run(job("skymatch", { params: { detail: 128, transparency: true, clip: 3 }, inputs: { in_frames: entries } }));
    const choice = isStepResults(chosen.results) && chosen.results.kind === "skymatch" ? chosen.results : undefined;
    assert.ok(choice, JSON.stringify(chosen.results));
    assert.equal(choice.chosen, true);
    const own = choice.frames.find((each) => each.name === choice.reference);
    assert.ok(own?.reference, `${choice.reference} is no frame of the set`);
    assert.ok(Math.abs((own.transparency[0] ?? 0) - 1) < 0.01, `the reference's transparency is ${own.transparency[0]}`);
    const skies = await Promise.all(
      frames.map(
        async (_, at) =>
          (await image((chosen.outputs["out_files"] ?? []).find((each) => each.path.endsWith(`light_${at}.fit`))?.path ?? "")).channels[0],
      ),
    );
    const clearOf =
      (at: number) =>
      (x: number, y: number): boolean =>
        !(frames[at]?.empty(x, y) ?? true) &&
        stars.every((star) => (x - star.x) ** 2 + (y - star.y) ** 2 >= 100) &&
        (at !== 3 || Math.abs(y - (0.3 * x + 40)) >= 10);
    const first = skies[0] ?? new Float32Array();
    for (let at = 1; at < frames.length; at++) {
      const values = skies[at] ?? new Float32Array();
      const clear = clearOf(at);
      let worst = 0;
      for (let by = 0; by + block <= height; by += block)
        for (let bx = 0; bx + block <= width; bx += block) {
          const apart: number[] = [];
          for (let y = by; y < by + block; y++)
            for (let x = bx; x < bx + block; x++) if (clear(x, y)) apart.push((values[y * width + x] ?? 0) - (first[y * width + x] ?? 0));
          if (apart.length >= (block * block) / 4) worst = Math.max(worst, Math.abs(middle(apart)));
        }
      assert.ok(worst < 6e-4, `light_${at}.fit: a block's sky is ${worst} off light_0.fit's`);
    }
  },
);
