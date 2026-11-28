// The save history of one workflow: a log file that only ever grows, one line per save.
//
// Every change in the editor is a save, so a history of whole copies would be enormous. A line therefore holds
// a patch against the version before it (shared/src/delta.ts: about as small as the edit), and every
// KEYFRAME_EVERY-th line a whole copy instead, deflated, so that reading a version back never applies more than
// that many patches. Each line also has the content hash of its version: a version read back is checked
// against it, and a save knows by it whether the file it replaces is the version the history ends with.
//
//   {"format":"fasterism/workflow-history","version":1}
//   {"time":1794300000000,"label":"Created","hash":"…","full":"<base64 of the deflated JSON>"}
//   {"time":1794300004211,"label":"Add Files","hash":"…","patch":[{"path":["graph","nodes","node_1"],"value":{…}}, …]}
//   {"time":1794300009340,"label":"Add noise reduction","hash":"…","source":{"kind":"assistant","agent":"claude"},"patch":[…]}
//
// A line says who made the save (`source`) when it was not the user in the editor.
//
// A line is added in one write and flushed. What a history can still come to: a last line without its end (the
// power went during the write), which is cut off, and damage anywhere else, which is never repaired by cutting:
// the file is moved aside whole, as <name>.workflow.history.damaged-<time>, and a new history is started (tailOf).
import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rename, stat, truncate } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { applyPatch, canonicalJson, diff, isPatch, PatchError } from "@fasterism/shared/delta";
import { isEqual, isNumber, isObject, isOption, isString, type ValidatedType } from "@fasterism/shared/validator";
import { isSaveSource, type SaveInfo, type SaveSource } from "@fasterism/shared/workflow/library";

export const HISTORY_FORMAT = "fasterism/workflow-history";
export const HISTORY_VERSION = 1;
/** A whole copy is stored at least this often; the saves between two of them are patches. */
export const KEYFRAME_EVERY = 50;

const isHeader = isObject({ format: isEqual(HISTORY_FORMAT), version: isEqual(HISTORY_VERSION) });

const isEntry = isObject({
  time: isNumber,
  label: isString,
  /** SHA-256 of the canonical JSON of this version. */
  hash: isString,
  /** The whole version: base64 of its deflated JSON text. A line has this or `patch`. */
  full: isOption(isString),
  /** What turns the version before into this one. */
  patch: isOption(isPatch),
  /** Who made the save, when it was not the user in the editor. */
  source: isOption(isSaveSource),
});
type Entry = ValidatedType<typeof isEntry>;

/** A history file that cannot be used, or does not have what was asked of it. */
export class HistoryError extends Error {
  override readonly name: string = "HistoryError";
}

/** A history has no version of the number asked for: nothing is wrong with it. */
export class NoSuchVersionError extends HistoryError {
  override readonly name = "NoSuchVersionError";
}

const isErrnoException = isObject({ code: isString });

function hashOf(document: unknown): string {
  return createHash("sha256").update(canonicalJson(document)).digest("hex");
}

function pack(document: unknown): string {
  return deflateSync(Buffer.from(JSON.stringify(document), "utf8")).toString("base64");
}

function unpack(full: string): unknown {
  const document: unknown = JSON.parse(inflateSync(Buffer.from(full, "base64")).toString("utf8"));
  return document;
}

interface Log {
  readonly entries: readonly Entry[];
  /** How much of the file is whole lines: less than its size after a write that was cut short. */
  readonly validBytes: number;
  readonly size: number;
  /** What is wrong with the file, if one of its whole lines cannot be read. `entries` are then the ones before it. */
  readonly damage: string | undefined;
}

/**
 * Reads a history file. One that is not there has no entries. A last line without its end is what a write that
 * was cut short leaves, and is left out; a line that has its end and still cannot be read is `damage`.
 */
async function readLog(path: string): Promise<Log> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (err) {
    if (isErrnoException(err) && err.code === "ENOENT") return { entries: [], validBytes: 0, size: 0, damage: undefined };
    throw err;
  }
  const entries: Entry[] = [];
  let validBytes = 0;
  let damage: string | undefined;
  for (let start = 0, line = 0; start < bytes.length && damage === undefined; line++) {
    const end = bytes.indexOf(0x0a, start);
    if (end < 0) break; // a last line without its end: cut short
    let data: unknown;
    try {
      data = JSON.parse(bytes.toString("utf8", start, end));
    } catch {
      damage = `line ${line + 1} is not JSON`;
      break;
    }
    if (line === 0) {
      if (!isHeader(data)) damage = "it does not start as a workflow history this version of the app can read";
    } else if (isEntry(data) && (data.full !== undefined) !== (data.patch !== undefined)) {
      entries.push(data);
    } else {
      damage = `line ${line + 1} is not a save`;
    }
    start = end + 1;
    validBytes = start;
  }
  return { entries, validBytes, size: bytes.length, damage };
}

/** Reads a history to answer from it. Throws HistoryError if it is damaged: what it would answer is not the whole of it. */
async function readWhole(path: string): Promise<readonly Entry[]> {
  const log = await readLog(path);
  if (log.damage !== undefined) throw new HistoryError(`${path} is damaged: ${log.damage}`);
  return log.entries;
}

/** How the name of a history that was moved aside goes on (setAside), and what may follow it. */
const DAMAGED_SUFFIX = ".damaged-";
const DAMAGED_STAMP = /^[0-9TZ-]+$/;

/** The histories that were restarted since the server started and have no save yet, so that their first save can say so. */
const restarted = new Set<string>();

/**
 * Moves a history that cannot be read out of the way, next to where it was, so that a new one can be started
 * while nothing of the old one is lost: whatever is still readable in it stays for someone to get out by hand.
 * Throws HistoryError if it cannot be moved; it is then left exactly as it is.
 */
async function setAside(path: string, damage: string, now: number): Promise<void> {
  // (a time that can be part of a file name on every system: no colons)
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  let aside = `${path}${DAMAGED_SUFFIX}${stamp}`;
  for (let again = 2; (await stat(aside).catch(() => undefined)) !== undefined; again++)
    aside = `${path}${DAMAGED_SUFFIX}${stamp}-${again}`;
  try {
    await rename(path, aside);
  } catch (err) {
    throw new HistoryError(
      `${path} is damaged (${damage}) and could not be moved out of the way: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  tails.delete(path);
  restarted.add(path);
  console.warn(`fasterism: the workflow history ${path} is damaged (${damage}). It was moved to ${aside}, and a new history is started.`);
}

/**
 * The histories that were moved aside from `path` as damaged. They belong to the workflow as its history does:
 * library.ts moves and deletes them with it.
 */
export async function damagedHistories(path: string): Promise<{ readonly path: string; readonly suffix: string }[]> {
  const start = `${basename(path)}${DAMAGED_SUFFIX}`;
  let names: string[];
  try {
    names = await readdir(dirname(path));
  } catch {
    return []; // no folder, no histories
  }
  // (only what setAside makes: "X.workflow.history.damaged-1.workflow.history" is the history of another workflow)
  return names
    .filter((name) => name.startsWith(start) && DAMAGED_STAMP.test(name.slice(start.length)))
    .map((name) => ({ path: join(dirname(path), name), suffix: name.slice(basename(path).length) }));
}

/** A line of a history as the list of saves has it. (No `source` at all for a save of the user's own, as before sources were kept.) */
function infoOf(entry: Entry, version: number): SaveInfo {
  const info = { version, time: entry.time, label: entry.label };
  return entry.source === undefined ? info : { ...info, source: entry.source };
}

/** What a save needs to know of a history: how it ends. Remembered per file, for as long as the file is as it was left. */
interface Tail {
  readonly count: number;
  /** The hash of the last version; undefined when there is none. */
  readonly hash: string | undefined;
  /** How many patches follow the last whole copy. */
  readonly sinceFull: number;
  readonly size: number;
  readonly mtimeMs: number;
}
const tails = new Map<string, Tail>();

/**
 * How a history ends, making it fit to be added to. Two things can be in the way of that, and they are not
 * treated alike:
 *  - a last line without its end is a write that was cut short (the power went). Nothing was saved in it, and
 *    the next line would be joined to it, so it is cut off: that, and nothing else, is ever taken out of a history;
 *  - anything else that cannot be read (a line in the middle, the first line) is damage nobody here can
 *    explain, with saves after it that may be perfectly good. Such a file is never cut back: it is moved aside
 *    whole (setAside) and the history starts anew.
 */
async function tailOf(path: string, now: number): Promise<Tail> {
  const known = tails.get(path);
  let at = await stat(path).catch(() => undefined);
  if (known && at && known.size === at.size && known.mtimeMs === at.mtimeMs) return known;
  let log = await readLog(path);
  if (log.damage !== undefined) {
    await setAside(path, log.damage, now);
    log = { entries: [], validBytes: 0, size: 0, damage: undefined };
    at = undefined;
  } else if (log.size > log.validBytes) {
    await truncate(path, log.validBytes);
  }
  const lastFull = log.entries.findLastIndex((entry) => entry.full !== undefined);
  const tail: Tail = {
    count: log.entries.length,
    hash: log.entries.at(-1)?.hash,
    sinceFull: lastFull < 0 ? 0 : log.entries.length - 1 - lastFull,
    size: log.validBytes,
    mtimeMs: at?.mtimeMs ?? 0,
  };
  // read once: the file as it was just seen (not one that was cut back here, whose time is another now)
  if (at && at.size === log.validBytes) tails.set(path, tail);
  return tail;
}

/**
 * How a history ends: how many versions it has (the workflow's revision), and the content hash of the last.
 * A history that is damaged is moved aside by this, and has no versions then (tailOf); HistoryError if it
 * cannot be.
 */
export async function historyEnd(path: string, now = Date.now()): Promise<{ count: number; hash: string | undefined }> {
  const { count, hash } = await tailOf(path, now);
  return { count, hash };
}

/** The content hash a history keeps of a version with this content. */
export function contentHash(document: unknown): string {
  return hashOf(document);
}

/**
 * The labels of the saves nobody made in the editor: content that was found in a workflow's file and was not
 * what its history ended with. Which one it is depends on what the history had to say until then.
 */
export const FOUND_LABELS = {
  /** The history ends with other content: the file was changed by other means. */
  outside: "Changed outside Fasterism",
  /** There is no history: the file was put there by hand, or is older than the histories are. */
  unrecorded: "Before its history was kept",
  /** There is no history any more: it could not be read and was moved aside (setAside). */
  restarted: "History started again: the earlier one was damaged and set aside",
} as const;

export interface FoundVersion {
  /** The content the workflow file has. */
  readonly document: unknown;
  /** When the file was written. */
  readonly time: number;
}

export interface NewVersion {
  /** The content the workflow file now has. */
  readonly document: unknown;
  readonly label: string;
  readonly time: number;
  /** Who made it, when it was not the user in the editor. */
  readonly source?: SaveSource | undefined;
  /**
   * The content the file had until now, if it had any. When that is not what the history ends with (the file
   * was changed by something else, or has no history yet), it is put into the history first (as appendFound
   * does), so nothing that was ever in the file is lost and the patches stay a chain.
   */
  readonly replaces?: FoundVersion | undefined;
}

/**
 * Adds a version to a history, creating the file (and its folder) if need be. Returns what was added: nothing
 * if the history already ends with this content, and two entries if the replaced content had to be added first.
 */
export function appendVersion(path: string, version: NewVersion): Promise<SaveInfo[]> {
  return append(path, version.replaces, version, version.time);
}

/**
 * Adds what a workflow's file was found to hold to its history, as a save of its own with a label that says
 * why it is there (FOUND_LABELS). Returns what was added: nothing if the history ends with this content.
 */
export function appendFound(path: string, found: FoundVersion, now = Date.now()): Promise<SaveInfo[]> {
  return append(path, found, undefined, now);
}

async function append(path: string, found: FoundVersion | undefined, version: NewVersion | undefined, now: number): Promise<SaveInfo[]> {
  const tail = await tailOf(path, now);
  const lines: string[] = [];
  const added: SaveInfo[] = [];
  let { count, hash, sinceFull } = tail;
  const add = (entry: Entry): void => {
    lines.push(JSON.stringify(entry));
    added.push(infoOf(entry, count));
    count++;
    hash = entry.hash;
    sinceFull = entry.full !== undefined ? 0 : sinceFull + 1;
  };
  const whole = (document: unknown, time: number, label: string): Entry => ({
    time,
    label,
    hash: hashOf(document),
    full: pack(document),
    patch: undefined,
    source: undefined,
  });

  if (count === 0) lines.push(JSON.stringify({ format: HISTORY_FORMAT, version: HISTORY_VERSION }));
  if (found && hashOf(found.document) !== hash) {
    const label = count > 0 ? FOUND_LABELS.outside : restarted.has(path) ? FOUND_LABELS.restarted : FOUND_LABELS.unrecorded;
    add(whole(found.document, found.time, label));
  }
  if (version) {
    const newHash = hashOf(version.document);
    if (newHash !== hash) {
      if (found && sinceFull < KEYFRAME_EVERY - 1) {
        const patch = diff(found.document, version.document);
        add({ time: version.time, label: version.label, hash: newHash, full: undefined, patch, source: version.source });
      } else {
        add({ ...whole(version.document, version.time, version.label), source: version.source });
      }
    }
  }
  if (added.length > 0) {
    await mkdir(dirname(path), { recursive: true });
    // (flushed: a save that was answered is on the disk, not in a buffer the next power cut empties)
    await appendFile(path, lines.map((line) => `${line}\n`).join(""), { encoding: "utf8", flush: true });
    const at = await stat(path);
    tails.set(path, { count, hash, sinceFull, size: at.size, mtimeMs: at.mtimeMs });
    restarted.delete(path);
  }
  return added;
}

/** Every save in a history, oldest first. Throws HistoryError if the history is damaged. */
export async function listVersions(path: string): Promise<SaveInfo[]> {
  const entries = await readWhole(path);
  return entries.map(infoOf);
}

/** The content of one version: the nearest whole copy before it, and every patch from there. Throws HistoryError if there is no such version or the history is damaged. */
export async function readVersion(path: string, version: number): Promise<unknown> {
  const entries = await readWhole(path);
  const wanted = entries[version];
  if (!wanted || !Number.isInteger(version)) throw new NoSuchVersionError(`there is no version ${version} in ${path}`);
  let from = version;
  while (from > 0 && entries[from]?.full === undefined) from--;
  let document: unknown;
  try {
    for (const entry of entries.slice(from, version + 1)) {
      if (entry.full !== undefined) document = unpack(entry.full);
      else if (entry.patch !== undefined && document !== undefined) document = applyPatch(document, entry.patch);
      else throw new HistoryError(`${path} does not start with a whole version`);
    }
  } catch (err) {
    if (err instanceof HistoryError) throw err;
    if (err instanceof PatchError || err instanceof SyntaxError || isErrnoException(err)) {
      throw new HistoryError(`version ${version} cannot be read from ${path}: ${err instanceof Error ? err.message : err.code}`, {
        cause: err,
      });
    }
    throw err;
  }
  if (hashOf(document) !== wanted.hash)
    throw new HistoryError(`version ${version} in ${path} is damaged: its content is not what was saved`);
  return document;
}
