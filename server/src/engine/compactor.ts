// Keeping the images of the cache compact, behind the generations (docs/engine.md, "Compact image files").
//
// A step writes its images plain, 32-bit floats as they are, whatever the settings say: compressing them is
// no part of generating. While the setting `cache.imageFiles` is "compact", the compactor comes along behind,
// while nothing is generated, queued or previewed (`busy`), and has the worker write each plain image of the
// cache again tile-compressed (the operation `compactFiles`, server/worker/ops_cache.py: fitsio.compact, into
// a file beside it renamed over it once whole). A compact file keeps the identity of the plain file it was made
// from (files.ts), so nothing cached is the less cached for it, and a record, which names its files by path and
// by hash, stays as it was. The index of hashes, which remembers each file's hash with its size and time, is
// told the new ones (FileIndex.hash, once the file is compact: and that is checked to be the plain one's).
//
// What it compresses: the images a record names among what its step gave, that are files of the entry's own
// `files/` (not a link, not a file that arrived and is given on as it is, not one that shares its content with
// another name), plain 32-bit floats of two or three axes. Not of an entry used in the last minutes
// (GRACE_MS: a preview or a download may be reading it), nor of one that has no record yet (it is being
// written). The entries used most recently go first: they are those the cache keeps longest.
//
// It stops the moment work arrives: it is asked every few tenths of a second while a batch is at work, and
// then puts the file `stop` beside the batch's job, after which the worker begins no other image (the ones
// begun are finished: a second or so). The rest is done once all is quiet again. It takes turns with the
// cleanup of the cache (CacheLock: one batch at a time), so the two never work on the same entry at once, and
// the cleanup sees the room the compressed files take (it measures them each time).
import { lstat, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { isArray, isBoolean, isNumber, isObject, isOption, isRecord, isString } from "@fasterism/shared/validator";
import { BYTES_PER_GB, GRACE_MS, type CacheLock } from "./cachegc.ts";
import { fileIndex, isPlainFloatImage } from "./files.ts";
import type { ImageWorker } from "./worker.ts";

/** How many images one job of the worker is given: its start (a second) is worth it, and the cleanup waits for no more. */
const BATCH = 12;
/** How many of them it compresses at a time: the machine stays usable meanwhile. */
const THREADS = 3;
/** How often it is asked whether work has arrived, while a batch is at work. */
const POLL_MS = 250;
/** How long after the server starts it first looks, how often it looks besides, and how soon again after being stopped. */
const FIRST_MS = 2 * 60 * 1000;
const INTERVAL_MS = 10 * 60 * 1000;
const RETRY_MS = 30 * 1000;

/** How many images of the cache are plain, and how many bytes they take. */
export interface Uncompressed {
  readonly files: number;
  readonly bytes: number;
}

const isOutputs = isObject({ outputs: isRecord(isArray(isObject({ path: isString }))) });

/** An entry of the cache, and the plain images of its own it gave. */
interface Candidates {
  readonly directory: string;
  /** When it was last used (cachegc.ts): the modification time of its directory. */
  readonly used: number;
  readonly images: readonly { readonly path: string; readonly bytes: number }[];
}

/** A file the worker would not compress, by its path, size and time: not given it again until it changes. */
const refusalKey = (path: string, size: number, mtimeMs: number): string => `${path}\n${size}\n${mtimeMs}`;

async function lastUsed(directory: string): Promise<number | undefined> {
  return stat(directory).then(
    (stats) => (stats.isDirectory() ? stats.mtimeMs : undefined),
    () => undefined,
  );
}

/** The plain images that the entry in `directory` gave, of its own (the module's comment); none for an entry without a record. */
async function plainImagesOf(directory: string, refused?: ReadonlySet<string>): Promise<{ path: string; bytes: number }[]> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(join(directory, "record.json"), "utf8"));
  } catch {
    return [];
  }
  if (!isOutputs(data)) return [];
  const own = join(directory, "files");
  const paths = new Set(
    Object.values(data.outputs)
      .flat()
      .map((file) => file.path)
      .filter((path) => {
        const inside = relative(own, path);
        return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
      }),
  );
  const images: { path: string; bytes: number }[] = [];
  for (const path of paths) {
    const stats = await lstat(path).catch(() => undefined);
    // (a link, or a file whose content another name shares: compressing it would free nothing)
    if (!stats?.isFile() || stats.nlink > 1) continue;
    if (refused?.has(refusalKey(path, stats.size, stats.mtimeMs))) continue;
    if (await isPlainFloatImage(path)) images.push({ path, bytes: stats.size });
  }
  return images;
}

async function entryDirectories(root: string): Promise<string[]> {
  const cache = join(root, "cache");
  const names = await readdir(cache).catch(() => []);
  return names.map((name) => join(cache, name));
}

/** How much of what the cache of the engine directory `root` keeps is still plain images (Settings › Cache). */
export async function uncompressedImages(root: string): Promise<Uncompressed> {
  let files = 0;
  let bytes = 0;
  for (const directory of await entryDirectories(root))
    for (const image of await plainImagesOf(directory)) {
      files += 1;
      bytes += image.bytes;
    }
  return { files, bytes };
}

/** What the worker says of each image it began (ops_cache.py). */
const isCompactResults = isObject({
  files: isArray(
    isObject({ path: isString, compacted: isBoolean, before: isOption(isNumber), after: isOption(isNumber), error: isOption(isString) }),
  ),
});

export interface CompactorOptions {
  /** The engine directory; throws when there is none (no home directory set): nothing is done then. */
  root(): Promise<string>;
  /** Whether the settings say "compact" (`cache.imageFiles`); throws when they cannot be read: nothing is done then. */
  enabled(): Promise<boolean>;
  /** Whether there is other work: a generation running or queued, a job of the worker (a real preview). */
  busy(): boolean;
  /** Who does the compressing: a worker of its own, outside the pool of the steps (it never takes their places). */
  readonly worker: ImageWorker;
  /** Shared with the cleanup of the cache (cachegc.ts). */
  readonly lock?: CacheLock;
  readonly graceMs?: number;
  readonly batch?: number;
  readonly threads?: number;
  readonly pollMs?: number;
  readonly firstMs?: number;
  readonly intervalMs?: number;
  readonly retryMs?: number;
  readonly now?: () => number;
  /** Where the line it says after each round goes (the server's console). */
  readonly log?: (line: string) => void;
}

/** What one round did: how many images it compressed, their bytes before and after, whether it was stopped, and what is left plain. */
export interface CompactionRound {
  readonly compacted: number;
  readonly before: number;
  readonly after: number;
  readonly stopped: boolean;
  readonly left: Uncompressed;
}

/** Compresses the plain images of the cache while there is nothing else to do (the module's comment). */
export class CacheCompactor {
  readonly #options: CompactorOptions;
  #timers: NodeJS.Timeout[] = [];
  /** The next look asked for by a round: once an entry is out of its grace, or once the work that stopped it may be over. */
  #soon: { readonly at: number; readonly timer: NodeJS.Timeout } | undefined;
  #running: Promise<void> | undefined;
  #again = false;
  readonly #ending = new AbortController();
  readonly #refused = new Set<string>();

  constructor(options: CompactorOptions) {
    this.#options = options;
  }

  start(): void {
    const first = setTimeout(() => void this.request(), this.#options.firstMs ?? FIRST_MS);
    const every = setInterval(() => void this.request(), this.#options.intervalMs ?? INTERVAL_MS);
    first.unref();
    every.unref();
    this.#timers = [first, every];
  }

  /** Stops looking, and stops the batch at work (an image half written is left beside its plain file, and removed next time). */
  stop(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
    if (this.#soon) clearTimeout(this.#soon.timer);
    this.#soon = undefined;
    this.#ending.abort(new Error("The server is stopping"));
  }

  /** Looks at the cache now, or once more after the look under way. Never throws: what fails is logged. */
  request(): Promise<void> {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    const running = (async () => {
      do {
        this.#again = false;
        await this.#round().catch((err: unknown) => {
          console.error("fasterism: compressing the cache failed:", err);
        });
      } while (this.#again && !this.#ending.signal.aborted);
    })().finally(() => {
      this.#running = undefined;
    });
    this.#running = running;
    return running;
  }

  #later(at: number): void {
    if (this.#ending.signal.aborted || (this.#soon && this.#soon.at <= at)) return;
    if (this.#soon) clearTimeout(this.#soon.timer);
    const timer = setTimeout(
      () => {
        this.#soon = undefined;
        void this.request();
      },
      Math.max(0, at - this.#now()),
    );
    timer.unref();
    this.#soon = { at, timer };
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }

  async #round(): Promise<CompactionRound | undefined> {
    const { busy } = this.#options;
    const retry = (): undefined => {
      this.#later(this.#now() + (this.#options.retryMs ?? RETRY_MS));
      return undefined;
    };
    if (busy()) return retry();
    let root: string;
    try {
      if (!(await this.#options.enabled())) return undefined;
      root = await this.#options.root();
    } catch {
      return undefined; // no home directory yet, or settings that cannot be read
    }
    const started = Date.now();
    const graceMs = this.#options.graceMs ?? GRACE_MS;
    const now = this.#now();
    const found: Candidates[] = [];
    let waiting: number | undefined;
    let total: Uncompressed = { files: 0, bytes: 0 };
    for (const directory of await entryDirectories(root)) {
      const used = await lastUsed(directory);
      if (used === undefined) continue;
      const images = await plainImagesOf(directory, this.#refused);
      if (images.length === 0) continue;
      total = { files: total.files + images.length, bytes: total.bytes + images.reduce((sum, image) => sum + image.bytes, 0) };
      if (used > now - graceMs) waiting = Math.min(waiting ?? Infinity, used + graceMs);
      else found.push({ directory, used, images });
    }
    // (used most recently first: what the cache keeps longest)
    found.sort((a, b) => b.used - a.used);
    const queue = found.flatMap((entry) => entry.images.map((image) => ({ entry, ...image })));
    let compacted = 0;
    let before = 0;
    let after = 0;
    let stopped = false;
    let ended = false;
    if (queue.length > 0) {
      const work = await mkdtemp(join(tmpdir(), "fasterism-compact-"));
      try {
        const size = Math.max(1, this.#options.batch ?? BATCH);
        for (let at = 0; at < queue.length && !stopped && !ended && !this.#ending.signal.aborted; at += size) {
          const batch = queue.slice(at, at + size);
          const run = async (): Promise<void> => {
            if (!(await this.#options.enabled().catch(() => false))) {
              ended = true; // (the setting is original now)
              return;
            }
            if (busy()) {
              stopped = true;
              return;
            }
            // (not used since it was looked at: otherwise it waits for its grace to pass)
            const still = new Map<string, boolean>();
            for (const { entry } of batch)
              if (!still.has(entry.directory)) {
                const unused = (await lastUsed(entry.directory)) === entry.used;
                if (!unused) waiting = Math.min(waiting ?? Infinity, this.#now() + graceMs);
                still.set(entry.directory, unused);
              }
            const paths = batch.filter(({ entry }) => still.get(entry.directory) === true).map(({ path }) => path);
            if (paths.length === 0) return;
            const done = await this.#batch(root, paths, work, join(work, `stop-${at}`));
            compacted += done.compacted;
            before += done.before;
            after += done.after;
            if (done.stopped) stopped = true;
          };
          await (this.#options.lock ? this.#options.lock.exclusive(run) : run());
        }
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    }
    const left = { files: total.files - compacted, bytes: total.bytes - before };
    if (compacted > 0 || stopped) {
      const seconds = ((Date.now() - started) / 1000).toFixed(0);
      (this.#options.log ?? console.log)(
        `fasterism: cache: compressed ${compacted} image ${compacted === 1 ? "file" : "files"} in ${seconds} s, ${gb(before)} to ${gb(after)}` +
          `${stopped ? ", and stopped: there is other work" : ""}; ${left.files} (${gb(left.bytes)}) still uncompressed`,
      );
    }
    if (stopped) retry();
    else if (waiting !== undefined) this.#later(waiting + 1000);
    return { compacted, before, after, stopped, left };
  }

  /** One job of the worker on `paths`; the file `stop` is put there as soon as there is other work. */
  async #batch(
    root: string,
    paths: readonly string[],
    work: string,
    stop: string,
  ): Promise<{ compacted: number; before: number; after: number; stopped: boolean }> {
    const index = fileIndex(join(root, "index"));
    const identities = new Map<string, string>();
    for (const path of paths) {
      // (a file half compressed by a batch that was stopped on the way, left beside its plain file)
      await removeLeftovers(path);
      const hash = await index.hash(path).catch(() => undefined);
      if (hash !== undefined) identities.set(path, hash);
    }
    let stopped = false;
    const watch = setInterval(() => {
      if (stopped || !this.#options.busy()) return;
      stopped = true;
      void writeFile(stop, "").catch(() => undefined);
    }, this.#options.pollMs ?? POLL_MS);
    let rows;
    try {
      const made = await this.#options.worker.run(
        {
          op: "compactFiles",
          name: "compact",
          params: {},
          inputs: {},
          outDir: work,
          log: `${stop}.log`,
          options: { paths, stop, threads: this.#options.threads ?? THREADS },
        },
        this.#ending.signal,
      );
      rows = isCompactResults(made.results) ? made.results.files : [];
    } finally {
      clearInterval(watch);
    }
    let compacted = 0;
    let before = 0;
    let after = 0;
    for (const row of rows) {
      if (!row.compacted) {
        const stats = await stat(row.path).catch(() => undefined);
        if (stats) this.#refused.add(refusalKey(row.path, stats.size, stats.mtimeMs));
        if (row.error !== undefined) console.error(`fasterism: cache: ${row.path} is kept uncompressed: ${row.error}`);
        continue;
      }
      compacted += 1;
      before += row.before ?? 0;
      after += row.after ?? 0;
      // (the index learns the file's new size and time, with its hash, which is to be the plain file's)
      const hash = await index.hash(row.path).catch(() => undefined);
      const was = identities.get(row.path);
      if (hash !== undefined && was !== undefined && hash !== was)
        console.error(`fasterism: cache: ${row.path}, compressed, is no longer identified as the plain file it was made from`);
    }
    await index.flush().catch(() => undefined);
    return { compacted, before, after, stopped: stopped || paths.length > rows.length };
  }
}

function gb(bytes: number): string {
  return bytes >= BYTES_PER_GB / 10 ? `${(bytes / BYTES_PER_GB).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

/** How old a leftover half-compressed file must be before it is taken away: younger, another process may be writing it. */
const LEFTOVER_MS = 10 * 60 * 1000;

/**
 * Takes away the files that a stopped or killed compaction left beside `path` (`<file>.<pid>.compact`, and the
 * `<file>.compact` of earlier versions), leaving those still young enough to be another process's work in hand.
 */
async function removeLeftovers(path: string): Promise<void> {
  const folder = dirname(path);
  const name = basename(path);
  const names = await readdir(folder).catch(() => [] as string[]);
  const now = Date.now();
  for (const other of names) {
    if (other !== `${name}.compact` && !(other.startsWith(`${name}.`) && /^\d+\.compact$/.test(other.slice(name.length + 1)))) continue;
    const at = join(folder, other);
    const made = await stat(at).catch(() => undefined);
    if (made !== undefined && now - made.mtimeMs > LEFTOVER_MS) await rm(at, { force: true });
  }
}
