// What the engine knows about files: their content hashes and their FITS keywords.
//
// Everything that travels along a line of a workflow is a file, and a file is identified by the SHA-256 of its
// content, never by its path: that is what makes a step's cache key the same wherever its inputs are stored.
// Hashing a night of 50 MB frames takes a while, so each hash is remembered with the size and modification
// time the file had (index/hashes.json in the engine directory) and only computed again when those change.
// Keywords are remembered by content hash (index/keywords.json).
//
// The content of a FITS file is everything in it but what is written differently each time the same image is
// written: the card that says when the file was made (DATE). Without it, the same image written again is the
// same file, and so is a step done again (to make the files the cache let go of: engine.ts) to what it gave
// before: everything after it stays cached.
//
// A compact file (docs/engine.md, "Compact image files": a tile-compressed image in the first extension, which
// the worker makes of a plain one) is identified as the plain file it was made from, which it says in its
// header (SBPLAIN), for as long as it is the file that said so: its seal (SBCHECK) is the identity of its own
// content, the seal left out, and a file changed since (a keyword written into it) is identified by its content
// again. So an image is the same whether the cache keeps it plain or compact, and changing the setting leaves
// what is cached cached.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, stat, type FileHandle } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { isBoolean, isNumber, isObject, isRecord, isSome, isString, type ValidatedType } from "@fasterism/shared/validator";
import { writeFileAtomic } from "../atomicwrite.ts";

/** Deterministic JSON: object keys sorted, no whitespace, undefined members left out. */
export function canonical(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("a non-finite number cannot be hashed");
    return (Object.is(value, -0) ? 0 : value).toString();
  }
  if (typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  throw new TypeError(`a ${typeof value} cannot be hashed`);
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const BLOCK = 2880;
const CARD = 80;
const FITS_ENDINGS = [".fit", ".fits", ".fts"];

/** What a compact file says of its identity (the module's comment), which is no part of the content of any file. */
const SEAL = ["SBPLAIN", "SBCHECK"];
/** The cards of a FITS header that differ each time the same image is written, and the seal. */
const VOLATILE_FITS = new Set(["DATE", ...SEAL]);
/** A header longer than this is not looked into: the file is hashed as it is. */
const LONGEST_FITS_HEADER = 4 << 20;

/** A header of a FITS file: its cards before END (80 characters each), and where the block after END begins. */
interface FitsHeader {
  readonly cards: readonly string[];
  readonly end: number;
}

async function headerAt(file: FileHandle, start: number): Promise<FitsHeader | undefined> {
  const cards: string[] = [];
  const block = Buffer.alloc(BLOCK);
  for (let position = start; position - start < LONGEST_FITS_HEADER; position += BLOCK) {
    const { bytesRead } = await file.read(block, 0, BLOCK, position);
    if (bytesRead < BLOCK) return undefined;
    for (let at = 0; at < BLOCK; at += CARD) {
      const card = block.toString("latin1", at, at + CARD);
      if (card.slice(0, 8).trim() === "END") return { cards, end: position + BLOCK };
      cards.push(card);
    }
  }
  return undefined;
}

/** The value of a card as it is written (a string without its quotes), or undefined. */
function rawValue(cards: readonly string[], name: string): string | undefined {
  const card = cards.find((one) => one.slice(0, 8).trim() === name && one.slice(8, 10) === "= ");
  if (card === undefined) return undefined;
  const value = cardValue(card.slice(10)).trim();
  return value.startsWith("'") ? value.slice(1, value.endsWith("'") && value.length > 1 ? -1 : undefined).trimEnd() : value;
}

/**
 * The headers of a FITS file: the primary one and, of a compact file, the extension's that has the image (its
 * primary header has no data, and the extension is a table that says ZIMAGE); undefined if `path` is no FITS
 * file.
 */
async function fitsHeaders(path: string): Promise<{ readonly headers: readonly FitsHeader[]; readonly compact: boolean } | undefined> {
  const file = await open(path, "r");
  try {
    const start = Buffer.alloc(9);
    const { bytesRead } = await file.read(start, 0, 9, 0);
    if (bytesRead < 9 || start.toString("latin1") !== "SIMPLE  =") return undefined;
    const primary = await headerAt(file, 0);
    if (primary === undefined) return undefined;
    if (rawValue(primary.cards, "NAXIS") !== "0") return { headers: [primary], compact: false };
    const extension = await headerAt(file, primary.end);
    const compact =
      extension !== undefined && rawValue(extension.cards, "XTENSION") === "BINTABLE" && rawValue(extension.cards, "ZIMAGE") === "T";
    return compact ? { headers: [primary, extension], compact } : { headers: [primary], compact };
  } finally {
    await file.close();
  }
}

/**
 * Whether the file at `path` is a plain FITS image of 32-bit floats, unscaled, of two or three axes: what the
 * compactor can keep compact (compactor.ts; docs/engine.md, "Compact image files"). A compact file is not, nor
 * a frame of integers, nor what is no FITS file or cannot be read.
 */
export async function isPlainFloatImage(path: string): Promise<boolean> {
  if (!FITS_ENDINGS.includes(extname(path).toLowerCase())) return false;
  const read = await fitsHeaders(path).catch(() => undefined);
  const cards = read?.compact === false ? read.headers[0]?.cards : undefined;
  if (cards === undefined) return false;
  const number = (name: string, otherwise: number): number => Number(rawValue(cards, name) ?? otherwise);
  const axes = rawValue(cards, "NAXIS");
  return rawValue(cards, "BITPIX") === "-32" && (axes === "2" || axes === "3") && number("BZERO", 0) === 0 && number("BSCALE", 1) === 1;
}

/** `signal` stops the reading part way: a frame is tens of megabytes, a stacked image can be gigabytes. */
async function sha256File(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  let from = 0;
  const read = FITS_ENDINGS.includes(extname(path).toLowerCase()) ? await fitsHeaders(path) : undefined;
  if (read) {
    hash.update("FITS");
    for (const { cards } of read.headers)
      for (const card of cards) if (!VOLATILE_FITS.has(card.slice(0, 8).trim())) hash.update(Buffer.from(card, "latin1"));
    from = read.headers.at(-1)?.end ?? 0;
  }
  const digest = await new Promise<string>((resolve, reject) => {
    createReadStream(path, { highWaterMark: 1 << 20, start: from, signal })
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
  const image = read?.compact === true ? read.headers[1] : undefined;
  if (image === undefined) return digest;
  // (a compact file is the plain file it was made from while it is still what was sealed)
  const plain = rawValue(image.cards, "SBPLAIN");
  return plain !== undefined && /^[0-9a-f]{64}$/.test(plain) && rawValue(image.cards, "SBCHECK") === digest ? plain : digest;
}

/** A file as it travels along a line. */
export interface FileRef {
  /** Absolute. */
  readonly path: string;
  /** What identifies it: the SHA-256 of its content (and of its sidecar's, if it has one). */
  readonly hash: string;
  readonly name: string;
  /**
   * A file that belongs to this one and travels with it: what registration measured of a frame (.reg.json).
   * A line carries files and nothing else, so what a later step needs to know about a frame is a file too.
   */
  readonly sidecar?: string;
}

export const isKeywords = isRecord(isSome(isString, isNumber, isBoolean));
/** The FITS header keywords of an image file, COMMENT and HISTORY left out. */
export type Keywords = ValidatedType<typeof isKeywords>;

const KEYWORD_SKIP = new Set(["", "COMMENT", "HISTORY", "END"]);

/** A header value as written ("'Light   '", "T", "300.0") → the value. */
function keywordValue(raw: string): string | number | boolean {
  const text = raw.trim();
  if (text.startsWith("'")) {
    const end = text.lastIndexOf("'");
    return text
      .slice(1, end > 0 ? end : undefined)
      .replaceAll("''", "'")
      .trim();
  }
  if (text === "T") return true;
  if (text === "F") return false;
  const number = Number(text.replace(/[dD]([+-]?\d+)$/, "e$1"));
  return text !== "" && !Number.isNaN(number) ? number : text;
}

/** The value part of a FITS card (after "= "), without the comment that may follow a "/". */
function cardValue(rest: string): string {
  if (rest.trimStart().startsWith("'")) {
    // a quoted string ends at the first quote that is not doubled
    const start = rest.indexOf("'");
    let at = start + 1;
    while (at < rest.length) {
      if (rest[at] === "'") {
        if (rest[at + 1] === "'") at++;
        else break;
      }
      at++;
    }
    return rest.slice(start, at + 1);
  }
  const slash = rest.indexOf("/");
  return slash < 0 ? rest : rest.slice(0, slash);
}

/**
 * The cards of a compact file's extension that describe the table and the compression, not the image (the FITS
 * convention for tile-compressed images); what describes the image is said by Z-cards in their place.
 */
const COMPRESSION_CARDS =
  /^(XTENSION|BITPIX|NAXIS\d*|PCOUNT|GCOUNT|TFIELDS|T(TYPE|FORM|UNIT|DIM|NULL|SCAL|ZERO)\d+|THEAP|ZIMAGE|ZCMPTYPE|ZTILE\d+|ZNAME\d+|ZVAL\d+|ZMASKCMP|ZQUANTIZ|ZDITHER0|ZBLANK|ZSCALE|ZZERO|ZTENSION|ZPCOUNT|ZGCOUNT|ZHECKSUM|ZDATASUM|ZBLOCKED|CHECKSUM|DATASUM)$/;
/** The Z-cards that say what the image's own header said. */
const IMAGE_CARDS: Readonly<Record<string, string>> = { ZSIMPLE: "SIMPLE", ZBITPIX: "BITPIX", ZNAXIS: "NAXIS", ZEXTEND: "EXTEND" };

async function fitsKeywords(path: string): Promise<Keywords> {
  const keywords: Keywords = {};
  const read = await fitsHeaders(path);
  if (read === undefined) return keywords;
  const image = read.compact ? read.headers[1] : read.headers[0];
  // (the image's own header began with SIMPLE, as the compact file does: ZSIMPLE says so where it is written)
  if (read.compact) keywords["SIMPLE"] = true;
  for (const card of image?.cards ?? []) {
    let name = card.slice(0, 8).trim();
    if (KEYWORD_SKIP.has(name) || SEAL.includes(name) || card.slice(8, 10) !== "= ") continue;
    if (read.compact) {
      if (name === "EXTNAME" && rawValue([card], name) === "COMPRESSED_IMAGE") continue;
      const axis = /^ZNAXIS(\d+)$/.exec(name)?.[1];
      const said = IMAGE_CARDS[name];
      if (axis !== undefined) name = `NAXIS${axis}`;
      else if (said !== undefined) name = said;
      else if (COMPRESSION_CARDS.test(name)) continue;
    }
    keywords[name] = keywordValue(cardValue(card.slice(10)));
  }
  return keywords;
}

/** The header keywords of a FITS file; of anything else, none. */
export async function readKeywords(path: string): Promise<Keywords> {
  return FITS_ENDINGS.includes(extname(path).toLowerCase()) ? fitsKeywords(path) : {};
}

/** Written after every step, and only a memory of work that can be done again: not worth forcing to the disk each time. */
const REBUILDABLE = { durable: false };

/** The remembered hashes. */
const HASHES = "hashes.json";

const isHashMemo = isRecord(isObject({ size: isNumber, mtimeMs: isNumber, hash: isString }));
const isKeywordMemo = isRecord(isKeywords);

async function readJson(path: string): Promise<unknown> {
  try {
    const data: unknown = JSON.parse(await readFile(path, "utf8"));
    return data;
  } catch {
    return undefined; // not there yet, or damaged: start over
  }
}

/**
 * Runs `work` on every item, at most `limit` at a time, and keeps the order. Once `signal` aborts no further
 * item is started, and the signal's reason is thrown: a night of frames is hundreds of items, and a cancelled
 * generation should not hash the rest of them first.
 */
export async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      signal?.throwIfAborted();
      const index = next++;
      const item = items[index];
      if (item !== undefined) results[index] = await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** The remembered hashes and keywords of one cache directory. */
export class FileIndex {
  readonly #directory: string;
  #hashes: Map<string, { size: number; mtimeMs: number; hash: string }> | undefined;
  #keywords: Map<string, Keywords> | undefined;
  #dirty = false;
  #flushing: Promise<unknown> = Promise.resolve();

  constructor(directory: string) {
    this.#directory = directory;
  }

  async #load(): Promise<{ hashes: Map<string, { size: number; mtimeMs: number; hash: string }>; keywords: Map<string, Keywords> }> {
    if (!this.#hashes || !this.#keywords) {
      const hashes = await readJson(join(this.#directory, HASHES));
      const keywords = await readJson(join(this.#directory, "keywords.json"));
      this.#hashes ??= new Map(isHashMemo(hashes) ? Object.entries(hashes) : []);
      this.#keywords ??= new Map(isKeywordMemo(keywords) ? Object.entries(keywords) : []);
    }
    return { hashes: this.#hashes, keywords: this.#keywords };
  }

  /** The content hash of a file. Throws if the file cannot be read, and when `signal` aborts while it is. */
  async hash(path: string, signal?: AbortSignal): Promise<string> {
    const { hashes } = await this.#load();
    const { size, mtimeMs } = await stat(path);
    const known = hashes.get(path);
    if (known && known.size === size && known.mtimeMs === mtimeMs) return known.hash;
    const hash = await sha256File(path, signal);
    hashes.set(path, { size, mtimeMs, hash });
    this.#dirty = true;
    return hash;
  }

  /** Files as they travel along a line: hashed (a few at a time), each once, sorted by hash. A set has no order of its own. Throws the reason of `signal` when that aborts. */
  async refs(files: readonly (string | { readonly path: string; readonly sidecar?: string })[], signal?: AbortSignal): Promise<FileRef[]> {
    const refs = await mapLimited(
      files,
      6,
      async (file): Promise<FileRef> => {
        const { path, sidecar } = typeof file === "string" ? { path: file, sidecar: undefined } : file;
        const hash = await this.hash(path, signal);
        if (sidecar === undefined) return { path, hash, name: basename(path) };
        return { path, hash: sha256(`${hash}:${await this.hash(sidecar, signal)}`), name: basename(path), sidecar };
      },
      signal,
    );
    return uniqueByHash(refs);
  }

  async keywords(file: FileRef): Promise<Keywords> {
    const { keywords } = await this.#load();
    const known = keywords.get(file.hash);
    if (known) return known;
    const read = await readKeywords(file.path);
    keywords.set(file.hash, read);
    this.#dirty = true;
    return read;
  }

  /** The keywords remembered of the file with this hash, if any: of a file that may no longer be there. */
  async knownKeywords(hash: string): Promise<Keywords | undefined> {
    return (await this.#load()).keywords.get(hash);
  }

  /** Takes the keywords of the file with this hash as said (those that came with a shared workflow: sharing.ts), unless they are known. */
  async learnKeywords(hash: string, said: Keywords): Promise<void> {
    const { keywords } = await this.#load();
    if (keywords.has(hash)) return;
    keywords.set(hash, said);
    this.#dirty = true;
  }

  /** Writes what was learned since the last time (one writing at a time: steps that end together each ask). */
  flush(): Promise<void> {
    const written = this.#flushing.then(() => this.#write());
    this.#flushing = written.catch(() => undefined);
    return written;
  }

  async #write(): Promise<void> {
    if (!this.#dirty || !this.#hashes || !this.#keywords) return;
    this.#dirty = false;
    await mkdir(this.#directory, { recursive: true });
    await writeFileAtomic(join(this.#directory, HASHES), JSON.stringify(Object.fromEntries(this.#hashes)), REBUILDABLE);
    await writeFileAtomic(join(this.#directory, "keywords.json"), JSON.stringify(Object.fromEntries(this.#keywords)), REBUILDABLE);
  }
}

const indexes = new Map<string, FileIndex>();

/**
 * The one index of a directory for as long as the server runs: generations that run side by side, and the real
 * previews, all learn into it and write it whole, so that none writes over what another learned.
 */
export function fileIndex(directory: string): FileIndex {
  let index = indexes.get(directory);
  if (!index) {
    index = new FileIndex(directory);
    indexes.set(directory, index);
  }
  return index;
}

/** A set: each file once, in the order of the hashes. */
export function uniqueByHash(files: readonly FileRef[]): FileRef[] {
  const byHash = new Map<string, FileRef>();
  for (const file of files) if (!byHash.has(file.hash)) byHash.set(file.hash, file);
  return [...byHash.values()].sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0));
}
