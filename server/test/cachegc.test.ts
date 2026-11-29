import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CacheJanitor, cacheSize, clearCache, collectGarbage, touchEntry } from "../src/engine/cachegc.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 11, 12);

interface Made {
  readonly bytes: number;
  readonly daysAgo: number;
  /** What the record says the step gave, and what arrived at it, by hash: a record of "{}" without either. */
  readonly gave?: string;
  readonly read?: readonly string[];
}

/** An engine directory whose cache has an entry per name, `bytes` big, last used `daysAgo` before NOW. */
function engineWith(entries: Record<string, Made>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-cachegc-")));
  for (const [name, { bytes, daysAgo, gave, read }] of Object.entries(entries)) {
    const directory = join(root, "cache", name);
    mkdirSync(join(directory, "files"), { recursive: true });
    const path = join(directory, "files", "out.fit");
    writeFileSync(path, Buffer.alloc(bytes));
    const record =
      gave === undefined ? {} : { outputs: { out_image: [{ path, hash: gave, name: "out.fit" }] }, inputs: { in_image: read ?? [] } };
    writeFileSync(join(directory, "record.json"), JSON.stringify(record));
    const used = new Date(NOW - daysAgo * DAY);
    utimesSync(directory, used, used);
  }
  return root;
}

const left = (root: string): string[] => readdirSync(join(root, "cache")).sort();
/** The entries that still have their files. */
const withFiles = (root: string): string[] => left(root).filter((name) => existsSync(join(root, "cache", name, "files")));
const hash = (letter: string): string => letter.repeat(64);
/** The bytes of a record as engineWith writes it, for an entry that gave `gave` and read `read`. */
const recordBytes = (root: string, name: string, gave: string, read: readonly string[]): number =>
  JSON.stringify({
    outputs: { out_image: [{ path: join(root, "cache", name, "files", "out.fit"), hash: gave, name: "out.fit" }] },
    inputs: { in_image: read },
  }).length;

test("entries not used for longer than the maximum age are removed", async () => {
  const root = engineWith({ old: { bytes: 10, daysAgo: 8 }, recent: { bytes: 10, daysAgo: 6 } });
  const collected = await collectGarbage(root, { maxBytes: 1e9, maxAgeMs: 7 * DAY }, { now: NOW });
  assert.deepEqual(left(root), ["recent"]);
  assert.equal(collected.removed, 1);
  assert.equal(collected.freedBytes, 12); // (the file and its record)
  assert.equal(collected.bytes, 12);
  assert.equal(collected.entries, 1);
});

test("while the cache is too big, the files of the entries used longest ago go first, and their records stay", async () => {
  const root = engineWith({ a: { bytes: 100, daysAgo: 3 }, b: { bytes: 100, daysAgo: 1 }, c: { bytes: 100, daysAgo: 2 } });
  const first = await collectGarbage(root, { maxBytes: 250, maxAgeMs: 7 * DAY }, { now: NOW });
  assert.deepEqual(left(root), ["a", "b", "c"]);
  assert.deepEqual(withFiles(root), ["b", "c"]);
  assert.deepEqual(first, { removed: 0, emptied: 1, freedBytes: 100, entries: 3, bytes: 206 });
  await collectGarbage(root, { maxBytes: 150, maxAgeMs: 7 * DAY }, { now: NOW });
  assert.deepEqual(withFiles(root), ["b"]);
  // with nothing but records left to let go of, entries go whole, used longest ago first
  const last = await collectGarbage(root, { maxBytes: 3, maxAgeMs: 7 * DAY }, { now: NOW });
  assert.deepEqual(left(root), ["b"]);
  assert.deepEqual(withFiles(root), []);
  assert.deepEqual(last, { removed: 2, emptied: 1, freedBytes: 104, entries: 1, bytes: 2 });
});

test("the files that a step after them read go before those of the rest, however recently used", async () => {
  // calibrated (read by the registration), registered (read by nothing that is kept), and a stack read by nothing
  const root = engineWith({
    calibrated: { bytes: 100, daysAgo: 1, gave: hash("a"), read: [hash("r")] },
    registered: { bytes: 100, daysAgo: 1.5, gave: hash("b"), read: [hash("a")] },
    stacked: { bytes: 100, daysAgo: 3, gave: hash("c"), read: [hash("x")] },
  });
  const all = (await cacheSize(root)).bytes;
  await collectGarbage(root, { maxBytes: all - 50, maxAgeMs: 7 * DAY }, { now: NOW });
  assert.deepEqual(withFiles(root), ["registered", "stacked"]);
  await collectGarbage(root, { maxBytes: all - 150, maxAgeMs: 7 * DAY }, { now: NOW });
  assert.deepEqual(withFiles(root), ["registered"]);
  // and what is left is counted as entries without their files
  const size = await cacheSize(root);
  assert.equal(size.entries, 3);
  assert.equal(size.withoutFiles, 2);
  assert.equal(
    size.bytes,
    100 +
      recordBytes(root, "calibrated", hash("a"), [hash("r")]) +
      recordBytes(root, "registered", hash("b"), [hash("a")]) +
      recordBytes(root, "stacked", hash("c"), [hash("x")]),
  );
});

test("what is kept beside a picture goes once no record names its image; the picture itself stays", async () => {
  const root = engineWith({
    old: { bytes: 10, daysAgo: 9, gave: hash("a"), read: [] },
    kept: { bytes: 10, daysAgo: 1, gave: hash("b"), read: [hash("c")] },
  });
  const previews = join(root, "previews");
  mkdirSync(previews);
  const old = new Date(NOW - DAY);
  for (const id of ["a", "b", "c", "d"])
    for (const end of ["jpg", "values.bin", "histogram.bin", "statistics.json"]) {
      const path = join(previews, `${hash(id)}.${end}`);
      writeFileSync(path, "x");
      utimesSync(path, old, old);
    }
  await collectGarbage(root, { maxBytes: 1e9, maxAgeMs: 7 * DAY }, { now: NOW });
  assert.deepEqual(left(root), ["kept"]);
  assert.deepEqual(readdirSync(previews).sort(), [
    `${hash("a")}.jpg`,
    `${hash("b")}.histogram.bin`,
    `${hash("b")}.jpg`,
    `${hash("b")}.statistics.json`,
    `${hash("b")}.values.bin`,
    `${hash("c")}.histogram.bin`,
    `${hash("c")}.jpg`,
    `${hash("c")}.statistics.json`,
    `${hash("c")}.values.bin`,
    `${hash("d")}.jpg`,
  ]);
});

test("an entry used in the last minutes stays, whatever the limits; a cache that is not there is nothing to do", async () => {
  const root = engineWith({ a: { bytes: 100, daysAgo: 30 }, b: { bytes: 100, daysAgo: 30 } });
  await touchEntry(join(root, "cache", "a"));
  const now = Date.now();
  await collectGarbage(root, { maxBytes: 0, maxAgeMs: DAY }, { now });
  assert.deepEqual(left(root), ["a"]);
  assert.deepEqual(await collectGarbage(join(root, "missing"), { maxBytes: 0, maxAgeMs: 0 }), {
    removed: 0,
    emptied: 0,
    freedBytes: 0,
    entries: 0,
    bytes: 0,
  });
});

test("what is to be kept is neither removed nor let go of its files, however old, while the rest goes", async () => {
  const root = engineWith({ kept: { bytes: 100, daysAgo: 30 }, old: { bytes: 100, daysAgo: 30 }, big: { bytes: 100, daysAgo: 1 } });
  await collectGarbage(root, { maxBytes: 0, maxAgeMs: 7 * DAY }, { now: NOW, keep: new Set(["kept"]) });
  assert.deepEqual(left(root), ["kept"]);
  assert.deepEqual(withFiles(root), ["kept"]);
  // (the janitor asks what to keep each time it looks; clearing the cache keeps nothing)
  const janitor = new CacheJanitor({
    root: () => Promise.resolve(root),
    limits: () => Promise.resolve({ maxBytes: 0, maxAgeMs: 0 }),
    busy: () => false,
    keep: () => Promise.resolve(new Set(["kept"])),
  });
  await janitor.request();
  assert.deepEqual(left(root), ["kept"]);
  await clearCache(root);
  assert.deepEqual(left(root), []);
});

test("nothing is removed while a generation runs", async () => {
  const root = engineWith({ a: { bytes: 100, daysAgo: 30 } });
  let busy = true;
  const janitor = new CacheJanitor({
    root: () => Promise.resolve(root),
    limits: () => Promise.resolve({ maxBytes: 0, maxAgeMs: 0 }),
    busy: () => busy,
  });
  await janitor.request();
  assert.deepEqual(left(root), ["a"]);
  busy = false;
  await janitor.request();
  assert.deepEqual(left(root), []);
});

test("clearing removes every entry, however recently used; the size counts what is there", async () => {
  const root = engineWith({ a: { bytes: 100, daysAgo: 0 }, b: { bytes: 50, daysAgo: 1 } });
  await touchEntry(join(root, "cache", "a"));
  assert.deepEqual(await cacheSize(root), { entries: 2, bytes: 154, withoutFiles: 0 });
  assert.deepEqual(await clearCache(root), { removed: 2, emptied: 0, freedBytes: 154, entries: 0, bytes: 0 });
  assert.deepEqual(left(root), []);
  assert.deepEqual(await cacheSize(join(root, "missing")), { entries: 0, bytes: 0, withoutFiles: 0 });
});
