// Small images made up for the tests of what reads and writes pixels (fits.test.ts, files.test.ts,
// pixels.test.ts, pyworker.test.ts): FITS files put together card by card and sample by sample, so that a test
// says exactly what is in the file it reads, and images written the way the app writes them.
import { writeFile } from "node:fs/promises";
import { writeFits, type FitsImage } from "../src/engine/pixels/fits.ts";

const BLOCK = 2880;
const CARD = 80;

/** A text as the value of a card: quoted, a quote in it doubled, at least eight characters long. */
export const quoted = (text: string): string => `'${text.replaceAll("'", "''").padEnd(8)}'`;

/** One card of a header: `NAME    = value / comment`. A number or a logical is right-aligned as the standard has it; a text is taken as written. */
export function card(name: string, value: string | number | boolean, comment = ""): string {
  const written = typeof value === "string" ? value : (typeof value === "boolean" ? (value ? "T" : "F") : String(value)).padStart(20);
  return `${name.padEnd(8)}= ${written}${comment === "" ? "" : ` / ${comment}`}`.padEnd(CARD).slice(0, CARD);
}

/** The cards every image starts with: what its samples are and how many. */
export function layout(bitpix: number, width: number, height: number, planes = 1): string[] {
  return [
    card("SIMPLE", true),
    card("BITPIX", bitpix),
    card("NAXIS", planes > 1 ? 3 : 2),
    card("NAXIS1", width),
    card("NAXIS2", height),
    ...(planes > 1 ? [card("NAXIS3", planes)] : []),
  ];
}

const padded = (bytes: Buffer, fill: number): Buffer =>
  Buffer.concat([bytes, Buffer.alloc((BLOCK - (bytes.length % BLOCK)) % BLOCK, fill)]);

/** A FITS file: the cards (END is added), then the data, each filled up to whole blocks. */
export function fitsFile(cards: readonly string[], data: Uint8Array = new Uint8Array(0)): Buffer {
  const header = Buffer.from([...cards.map((line) => line.padEnd(CARD).slice(0, CARD)), "END".padEnd(CARD)].join(""), "latin1");
  return Buffer.concat([padded(header, 0x20), padded(Buffer.from(data), 0)]);
}

/** Samples as a FITS file stores them: big-endian, one after the other. */
export function samples(bitpix: 8 | 16 | 32 | 64 | -32 | -64, values: readonly number[]): Buffer {
  const bytes = Math.abs(bitpix) / 8;
  const data = Buffer.alloc(values.length * bytes);
  values.forEach((value, index) => {
    const at = index * bytes;
    if (bitpix === 8) data.writeUInt8(value, at);
    else if (bitpix === 16) data.writeInt16BE(value, at);
    else if (bitpix === 32) data.writeInt32BE(value, at);
    else if (bitpix === 64) data.writeBigInt64BE(BigInt(value), at);
    else if (bitpix === -32) data.writeFloatBE(value, at);
    else data.writeDoubleBE(value, at);
  });
  return data;
}

/** What an image is made of here: its value at a pixel of a channel, x from the left and y from the top. */
export type Pixel = (x: number, y: number, channel: number) => number;

/** An image in memory, as fits.ts has one: a channel is its rows from the top, one after the other. */
export function imageOf(width: number, height: number, channels: number, value: Pixel, cards: readonly string[] = []): FitsImage {
  return {
    width,
    height,
    channels: Array.from({ length: channels }, (_, channel) =>
      Float32Array.from({ length: width * height }, (_unused, index) => value(index % width, Math.floor(index / width), channel)),
    ),
    cards: cards.map((line) => line.padEnd(CARD).slice(0, CARD)),
    bottomUp: false,
  };
}

/** Writes such an image as the app writes one (32-bit floats, stored from the top), and gives it back. */
export async function writeImage(
  path: string,
  width: number,
  height: number,
  channels: number,
  value: Pixel,
  cards: readonly string[] = [],
): Promise<FitsImage> {
  const image = imageOf(width, height, channels, value, cards);
  await writeFits(path, image);
  return image;
}

/** Writes a file put together by hand (fitsFile). */
export async function writeRaw(path: string, cards: readonly string[], data?: Uint8Array): Promise<void> {
  await writeFile(path, fitsFile(cards, data));
}

/** The largest difference between two channels, sample by sample; infinite where they are not of one length. */
export function farthest(a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined): number {
  if (a === undefined || b === undefined || a.length !== b.length) return Infinity;
  let most = 0;
  for (let index = 0; index < a.length; index++) most = Math.max(most, Math.abs((a[index] ?? 0) - (b[index] ?? 0)));
  return most;
}
