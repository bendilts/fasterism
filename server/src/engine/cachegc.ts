// Keeping the cache within the limits of the settings (shared/src/settings.ts, `cache`). An entry, cache/<key>/,
// is removed whole once it has not been used for longer than the maximum age. While all the entries together
// are bigger than the maximum size, their files go first and their records stay: the record of an entry says,
// by their hashes, what the step gave, and that is all the steps after it need to be found cached (engine.ts:
// the step is done again only when its files are needed). First the files of the entries that a step after
// them read (its record names their hashes among what arrived at it), used longest ago first: frames that were
// calibrated, corrected and registered, once the steps after them are done. Then those of every other entry,
// in the same order. Only when nothing but records is left are entries removed whole. A step whose entry is
// gone is generated again the next time it is needed; what still names it (a step's status, a picture's
// outputs id) finds it "no longer kept", as it does what has no files any more.
//
// When an entry was last used is the modification time of its directory: the engine sets it when it writes the
// entry, when a generation takes the entry from the cache, and when it hands out the entry's files (touchEntry).
//
// What the JPEG, TIFF and Write-up steps of the library's workflows gave is never touched, while it is still what
// they give as the workflows are now (`keep`: librarypictures.ts, libraryOutputs): it is what the workflows are
// made for, and what the library shows of them, and it is small. Once a workflow is edited upstream of such a step,
// or is deleted, what it gave goes as any other entry does. Only clearing the whole cache removes it all the same.
//
// Nothing is removed while a generation runs (the steps of one read what the steps before them gave), nor an
// entry used in the last few minutes: a real preview, or a download, may be reading its files.
//
// The compactor (compactor.ts) works on the same entries while nothing is generated: the two take turns
// (CacheLock), a cleanup between two of its batches, so that neither removes or rewrites what the other is at.
//
// The pictures (previews/) are not part of this: they are small, named by the image they are of, and are what
// the library shows of a workflow after the files themselves are gone. What is kept beside a picture for the
// editors (values.ts: about 5 MB of it for a colour image) is another matter: it is kept while a record of the
// cache names its image, among what a step gave or what arrived at one, and removed after that. A picture
// without it is made whole again when its step is next generated, as one from before it was kept.
import { lstat, readdir, readFile, rm, stat, utimes } from "node:fs/promises";
import { join } from "node:path";
import type { CacheCleanup, CacheSummary } from "@fasterism/shared/api";
import type { Settings } from "@fasterism/shared/settings";
import { isArray, isObject, isOption, isRecord, isString } from "@fasterism/shared/validator";

export const BYTES_PER_GB = 1e9;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How recently used an entry is kept whatever the limits say: something may be reading its files. */
export const GRACE_MS = 10 * 60 * 1000;

/**
 * One at a time on the cache: a cleanup, or a batch of the compactor (compactor.ts). Each waits for the one
 * before it, in the order they asked.
 */
export class CacheLock {
  #last: Promise<unknown> = Promise.resolve();

  /** Does `work` once whatever had the cache before is done; gives what it gives. */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#last.then(work);
    this.#last = turn.catch(() => undefined);
    return turn;
  }
}

export interface CacheLimits {
  readonly maxBytes: number;
  readonly maxAgeMs: number;
}

export function cacheLimits(settings: Settings): CacheLimits {
  return { maxBytes: settings.cache.maxSizeGB * BYTES_PER_GB, maxAgeMs: settings.cache.maxAgeDays * DAY_MS };
}

/** Marks the cache entry in `directory` as used now. An entry that is not there is left so. */
export async function touchEntry(directory: string): Promise<void> {
  const now = new Date();
  await utimes(directory, now, now).catch(() => undefined);
}

const isErrnoException = isObject({ code: isString });

/** The bytes of the files below `path`, links not followed. What vanishes meanwhile counts as nothing. */
async function sizeOf(path: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) total += await sizeOf(child);
    else
      total += await lstat(child).then(
        (stats) => stats.size,
        () => 0,
      );
  }
  return total;
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/** When the entry in `directory` was last used; undefined if it is not (any longer) an entry. */
async function lastUsed(directory: string): Promise<number | undefined> {
  try {
    const stats = await stat(directory);
    return stats.isDirectory() ? stats.mtimeMs : undefined;
  } catch {
    return undefined;
  }
}

export interface CollectOptions {
  readonly now?: number;
  readonly graceMs?: number;
  /** Asked before each removal: true stops the collection there (a generation has started). */
  readonly stop?: () => boolean;
  /** The cache keys of the entries left as they are whatever the limits say (libraryOutputs). */
  readonly keep?: ReadonlySet<string>;
}

interface Entry {
  /** Its cache key. */
  readonly name: string;
  readonly directory: string;
  readonly used: number;
  /** All of it, the record included. */
  bytes: number;
  /** Of what is in `files/`: what letting go of its files frees. */
  files: number;
  /** The hashes of what the step gave, and of what arrived at it, as its record says (none, for a record from before those were kept). */
  readonly gave: readonly string[];
  readonly read: readonly string[];
  /** Where the files it gave are, as its record says. */
  readonly paths: readonly string[];
}

/** As much of a record (engine.ts) as the cleanup goes by. */
const isRecordHashes = isObject({
  outputs: isRecord(isArray(isObject({ hash: isString, path: isString }))),
  inputs: isOption(isRecord(isArray(isString))),
});

async function hashesOf(directory: string): Promise<Pick<Entry, "gave" | "read" | "paths">> {
  try {
    const data: unknown = JSON.parse(await readFile(join(directory, "record.json"), "utf8"));
    if (isRecordHashes(data))
      return {
        gave: Object.values(data.outputs).flatMap((files) => files.map((file) => file.hash)),
        read: Object.values(data.inputs ?? {}).flat(),
        paths: Object.values(data.outputs).flatMap((files) => files.map((file) => file.path)),
      };
  } catch {
    // no record, or one that cannot be read: an entry all the same
  }
  return { gave: [], read: [], paths: [] };
}

/** The entries of the cache of the engine directory `root`, used longest ago first. */
async function entriesOf(root: string): Promise<Entry[]> {
  const cache = join(root, "cache");
  let names: string[];
  try {
    names = await readdir(cache);
  } catch (err) {
    if (isErrnoException(err) && err.code === "ENOENT") return [];
    throw err;
  }
  const entries: Entry[] = [];
  for (const name of names) {
    const directory = join(cache, name);
    const used = await lastUsed(directory);
    if (used !== undefined)
      entries.push({
        name,
        directory,
        used,
        bytes: await sizeOf(directory),
        files: await sizeOf(join(directory, "files")),
        ...(await hashesOf(directory)),
      });
  }
  return entries.sort((a, b) => a.used - b.used);
}

/** How many entries the cache of the engine directory `root` has, how many bytes they take, and how many of them are records whose files were let go. */
export async function cacheSize(root: string): Promise<Pick<CacheSummary, "entries" | "bytes" | "withoutFiles">> {
  const entries = await entriesOf(root);
  return {
    entries: entries.length,
    bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
    withoutFiles: (
      await Promise.all(entries.map(async (entry) => (await Promise.all(entry.paths.map(exists))).some((there) => !there)))
    ).filter(Boolean).length,
  };
}

/** What is kept beside a picture for the editors (values.ts, and the health worked out from it: previews.ts), by how its file name ends. */
const PICTURE_DATA = /^([0-9a-f]{64})\.(?:values\.bin|histogram\.bin|statistics\.json|health\.json)$/;

/** Removes what is kept beside the pictures of images that no record of `entries` names. Gives the bytes freed. */
async function prunePictureData(
  root: string,
  entries: readonly Entry[],
  now: number,
  graceMs: number,
  stop?: () => boolean,
): Promise<number> {
  const named = new Set(entries.flatMap((entry) => [...entry.gave, ...entry.read]));
  const directory = join(root, "previews");
  let names: string[];
  try {
    names = await readdir(directory);
  } catch {
    return 0;
  }
  let freed = 0;
  for (const name of names) {
    const hash = PICTURE_DATA.exec(name)?.[1];
    if (hash === undefined || named.has(hash)) continue;
    if (stop?.() === true) break;
    const path = join(directory, name);
    const stats = await stat(path).catch(() => undefined);
    // (made in the last minutes: its step may not have written its record yet)
    if (!stats || stats.mtimeMs > now - graceMs) continue;
    await rm(path, { force: true });
    freed += stats.size;
  }
  return freed;
}

/** Removes from the cache of the engine directory `root` what the limits do not leave room for. */
export async function collectGarbage(root: string, limits: CacheLimits, options: CollectOptions = {}): Promise<CacheCleanup> {
  const now = options.now ?? Date.now();
  const graceMs = options.graceMs ?? GRACE_MS;
  // used longest ago first: what is too old is at the start, and so is what goes first for room
  let entries = await entriesOf(root);
  let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  let removed = 0;
  let emptied = 0;
  let freedBytes = 0;
  let stopped = false;
  /** Whether `entry` may be touched now: not used since it was looked at, nor so recently that something may be reading it. Forgets one that is gone. */
  const mayGo = async (entry: Entry): Promise<boolean> => {
    if (options.keep?.has(entry.name) === true) return false;
    if (options.stop?.() === true) {
      stopped = true;
      return false;
    }
    const used = await lastUsed(entry.directory);
    if (used === undefined) {
      total -= entry.bytes;
      entries = entries.filter((other) => other !== entry);
      return false;
    }
    return used <= entry.used && used <= now - graceMs;
  };
  const removeWhole = async (entry: Entry): Promise<void> => {
    await rm(entry.directory, { recursive: true, force: true });
    entries = entries.filter((other) => other !== entry);
    total -= entry.bytes;
    removed += 1;
    freedBytes += entry.bytes;
  };

  // too old: removed whole
  for (const entry of [...entries]) {
    if (stopped || now - entry.used <= limits.maxAgeMs) break;
    if (await mayGo(entry)) await removeWhole(entry);
  }
  // too big: the files of what a later step read, then those of the rest
  if (!stopped && total > limits.maxBytes) {
    const read = new Set(entries.flatMap((entry) => entry.read));
    const withFiles = entries.filter((entry) => entry.files > 0);
    const wasRead = (entry: Entry): boolean => entry.gave.some((hash) => read.has(hash));
    for (const entry of [...withFiles.filter(wasRead), ...withFiles.filter((entry) => !wasRead(entry))]) {
      if (stopped || total <= limits.maxBytes) break;
      if (!(await mayGo(entry))) continue;
      await rm(join(entry.directory, "files"), { recursive: true, force: true });
      // (removing them changed the directory's modification time, which is when the entry was last used)
      const used = new Date(entry.used);
      await utimes(entry.directory, used, used).catch(() => undefined);
      total -= entry.files;
      entry.bytes -= entry.files;
      freedBytes += entry.files;
      entry.files = 0;
      emptied += 1;
    }
  }
  // and still too big (records, and entries that had nothing to let go of): removed whole
  for (const entry of [...entries]) {
    if (stopped || total <= limits.maxBytes) break;
    if (await mayGo(entry)) await removeWhole(entry);
  }
  if (!stopped) await prunePictureData(root, entries, now, graceMs, options.stop);
  return { removed, emptied, freedBytes, entries: entries.length, bytes: total };
}

/** Removes every entry of the cache of the engine directory `root`, however recently used. */
export function clearCache(root: string, options: Pick<CollectOptions, "stop"> = {}): Promise<CacheCleanup> {
  return collectGarbage(root, { maxBytes: 0, maxAgeMs: -1 }, { ...options, graceMs: 0, now: Date.now() + 1 });
}

/** How often the cache is looked at besides after each generation, and how long after the server starts the first time. */
const INTERVAL_MS = 60 * 60 * 1000;
const FIRST_MS = 60 * 1000;

export interface JanitorOptions {
  /** The engine directory; throws when there is none (no home directory set): nothing is done then. */
  root(): Promise<string>;
  /** The limits of the settings as they are now; throws when the settings cannot be read: nothing is done then. */
  limits(): Promise<CacheLimits>;
  /** Whether a generation is running: nothing is removed then. */
  busy(): boolean;
  /** The cache keys of the entries to leave alone (CollectOptions.keep); throws when they cannot be known: nothing is done then. */
  keep?(): Promise<ReadonlySet<string>>;
  /** Taken for each look, when there is one: the cache is the compactor's too (compactor.ts). */
  readonly lock?: CacheLock;
  readonly intervalMs?: number;
  readonly firstMs?: number;
}

/** Keeps the cache within its limits: some time after it starts, every hour after that, and whenever asked (after a generation). */
export class CacheJanitor {
  readonly #options: JanitorOptions;
  #timers: NodeJS.Timeout[] = [];
  #running: Promise<void> | undefined;
  #again = false;

  constructor(options: JanitorOptions) {
    this.#options = options;
  }

  start(): void {
    const first = setTimeout(() => void this.request(), this.#options.firstMs ?? FIRST_MS);
    const every = setInterval(() => void this.request(), this.#options.intervalMs ?? INTERVAL_MS);
    // (a server with nothing else to do stops all the same)
    first.unref();
    every.unref();
    this.#timers = [first, every];
  }

  stop(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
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
        await this.#once();
      } while (this.#again);
    })().finally(() => {
      this.#running = undefined;
    });
    this.#running = running;
    return running;
  }

  async #once(): Promise<void> {
    const { busy } = this.#options;
    if (busy()) return; // (asked again once the queue is idle)
    let root: string;
    let limits: CacheLimits;
    try {
      root = await this.#options.root();
      limits = await this.#options.limits();
    } catch {
      return; // no home directory yet, or settings that the other routes say are unusable
    }
    try {
      const collect = async (): Promise<CacheCleanup> => {
        // (asked once it is this one's turn: what the workflows give may have changed while it waited)
        const keep = this.#options.keep ? await this.#options.keep() : undefined;
        return collectGarbage(root, limits, { stop: busy, ...(keep === undefined ? {} : { keep }) });
      };
      const { removed, emptied, freedBytes, bytes } = await (this.#options.lock ? this.#options.lock.exclusive(collect) : collect());
      if (removed > 0 || emptied > 0)
        console.log(
          `fasterism: cache: removed ${removed} ${removed === 1 ? "entry" : "entries"} and the files of ${emptied} more (${gb(freedBytes)}); ${gb(bytes)} kept`,
        );
    } catch (err) {
      console.error("fasterism: cache cleanup failed:", err);
    }
  }
}

function gb(bytes: number): string {
  return `${(bytes / BYTES_PER_GB).toFixed(1)} GB`;
}
