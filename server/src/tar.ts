// Tar archives, as much of them as a shared workflow needs (docs/sharing.md): plain files with short names,
// written one after the other and read back as they arrive, without the whole archive ever being in memory or
// on disk. (The server has no dependencies to do it with, and the format is three lines: a header of 512 bytes
// for each file, its content filled up to a whole number of such blocks, and two empty blocks at the end.)
const BLOCK = 512;

/** A name does not fit into a header: longer than its 100 bytes, with no folder of at most 155 to put before it. */
export class TarNameError extends Error {
  override readonly name = "TarNameError";
}

function field(header: Buffer, at: number, length: number, text: string): void {
  header.write(text, at, length, "utf8");
}

/** The header of a file called `name` ("/" between its folders) of `size` bytes. */
export function tarHeader(name: string, size: number, modified = 0): Buffer {
  let prefix = "";
  let rest = name;
  if (Buffer.byteLength(rest) > 100) {
    // (the folders go into the prefix: split at the last "/" that leaves both parts short enough)
    const cut = [...name.matchAll(/\//g)]
      .map((match) => match.index)
      .findLast((at) => Buffer.byteLength(name.slice(0, at)) <= 155 && Buffer.byteLength(name.slice(at + 1)) <= 100);
    if (cut === undefined) throw new TarNameError(`the name is too long for an archive: ${name}`);
    prefix = name.slice(0, cut);
    rest = name.slice(cut + 1);
  }
  const header = Buffer.alloc(BLOCK);
  field(header, 0, 100, rest);
  field(header, 100, 8, "0000644\0");
  field(header, 108, 8, "0000000\0");
  field(header, 116, 8, "0000000\0");
  field(header, 124, 12, `${size.toString(8).padStart(11, "0")}\0`);
  field(header, 136, 12, `${Math.max(0, Math.floor(modified)).toString(8).padStart(11, "0")}\0`);
  field(header, 148, 8, "        "); // the checksum counts its own field as spaces
  field(header, 156, 1, "0");
  field(header, 257, 8, "ustar\x0000");
  field(header, 345, 155, prefix);
  let sum = 0;
  for (const byte of header) sum += byte;
  field(header, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
  return header;
}

/** What fills the content of a file of `size` bytes up to whole blocks. */
export function tarPadding(size: number): Buffer {
  return Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);
}

/** What ends an archive. */
export const TAR_END = Buffer.alloc(2 * BLOCK);

/** What arrives is no archive of the kind written here. */
export class TarError extends Error {
  override readonly name = "TarError";
}

export interface TarEntry {
  readonly name: string;
  readonly size: number;
  /** The content, as it arrives. What is not read of it is passed over when the next entry is asked for. */
  readonly content: AsyncIterable<Buffer>;
}

function text(header: Buffer, at: number, length: number): string {
  const part = header.subarray(at, at + length);
  const end = part.indexOf(0);
  return part.toString("utf8", 0, end < 0 ? length : end);
}

/** The files of an archive, in the order they are in it, each to be read before the next is asked for. */
export async function* tarEntries(source: AsyncIterable<Buffer>): AsyncGenerator<TarEntry> {
  const chunks = source[Symbol.asyncIterator]();
  let held: Buffer = Buffer.alloc(0);
  let ended = false;
  /** Up to `most` bytes of what arrives next, at least one unless nothing more arrives. */
  const some = async (most: number): Promise<Buffer> => {
    while (held.length === 0 && !ended) {
      const next = await chunks.next();
      if (next.done === true) ended = true;
      else held = next.value;
    }
    const taken = held.subarray(0, most);
    held = held.subarray(taken.length);
    return taken;
  };
  const exactly = async (length: number): Promise<Buffer | undefined> => {
    const parts: Buffer[] = [];
    for (let had = 0; had < length;) {
      const part = await some(length - had);
      if (part.length === 0) return had === 0 ? undefined : fail("it ends in the middle of a file");
      parts.push(part);
      had += part.length;
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts);
  };
  const fail = (why: string): never => {
    throw new TarError(`This is not an archive that can be read: ${why}`);
  };
  for (;;) {
    const header = await exactly(BLOCK);
    // (the end: two empty blocks, or nothing more at all)
    if (header === undefined || header.every((byte) => byte === 0)) return;
    if (!text(header, 257, 6).startsWith("ustar")) fail("a file in it has no header");
    const size = Number.parseInt(text(header, 124, 12).trim() || "0", 8);
    if (!Number.isSafeInteger(size) || size < 0) fail("a file in it has no size");
    const prefix = text(header, 345, 155);
    const name = `${prefix === "" ? "" : `${prefix}/`}${text(header, 0, 100)}`;
    const kind = text(header, 156, 1);
    let left = size + tarPadding(size).length;
    let unread = size;
    const content = (async function* (): AsyncGenerator<Buffer> {
      while (unread > 0) {
        const part = await some(unread);
        if (part.length === 0) fail("it ends in the middle of a file");
        unread -= part.length;
        left -= part.length;
        yield part;
      }
    })();
    // (only plain files are of interest: a folder, a link or anything else is passed over, content and all)
    if (kind === "0" || kind === "") yield { name, size, content };
    while (left > 0) {
      const part = await some(left);
      if (part.length === 0) fail("it ends in the middle of a file");
      left -= part.length;
    }
    unread = 0;
  }
}
