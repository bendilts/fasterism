// Reading and writing the images of a workflow in Node, which the server's tests make and check their images
// with: the same files, the same way round, as the Python worker's fitsio.py. An
// image in memory is one Float32Array for each channel, `width × height` values in [0,1] row by row from the
// top; a file that says ROWORDER BOTTOM-UP is stored the other way up. Plain files only (fitsio.plain_copy makes
// one of a compact file).
import { open, readFile } from "node:fs/promises";

const BLOCK = 2880;
/**
 * Siril takes a float image to be in camera units when a sample of it is above this, and divides it by 65535
 * (tried with Siril 1.4.4: every sample counts, DATAMAX does not; server/worker/fitsio.py has the same).
 */
export const CAMERA_UNITS_ABOVE = 10;
const CARD = 80;
/** What describes the layout of the data, which a file written here says anew. */
const STRUCTURAL = new Set([
  "SIMPLE",
  "BITPIX",
  "NAXIS",
  "NAXIS1",
  "NAXIS2",
  "NAXIS3",
  "EXTEND",
  "BZERO",
  "BSCALE",
  "DATAMIN",
  "DATAMAX",
  "END",
  "",
]);

export interface FitsImage {
  readonly width: number;
  readonly height: number;
  readonly channels: Float32Array[];
  /** The cards of the header that go with an image made from this one: all but the layout of the data. */
  readonly cards: readonly string[];
  /** The file is stored from the bottom row. */
  readonly bottomUp: boolean;
}

function numberOf(card: string): number {
  const value = card.slice(10).split("/")[0] ?? "";
  return Number(value.trim());
}

export async function readFits(path: string): Promise<FitsImage> {
  const data = await readFile(path);
  const cards: string[] = [];
  const values = new Map<string, string>();
  let offset = 0;
  let ended = false;
  while (!ended) {
    if (offset + BLOCK > data.length) throw new Error(`${path} is not a FITS file: its header does not end`);
    for (let at = 0; at < BLOCK; at += CARD) {
      const card = data.toString("latin1", offset + at, offset + at + CARD);
      const name = card.slice(0, 8).trim();
      if (name === "END") {
        ended = true;
        break;
      }
      if (card.slice(8, 10) === "= ") values.set(name, card);
      if (!STRUCTURAL.has(name)) cards.push(card);
    }
    offset += BLOCK;
  }
  const read = (name: string, fallback: number): number => {
    const card = values.get(name);
    const value = card === undefined ? Number.NaN : numberOf(card);
    return Number.isFinite(value) ? value : fallback;
  };
  const bitpix = read("BITPIX", -32);
  const axes = read("NAXIS", 2);
  const width = read("NAXIS1", 0);
  const height = read("NAXIS2", 0);
  const planes = axes >= 3 ? read("NAXIS3", 1) : 1;
  if (axes < 2 || width < 1 || height < 1) throw new Error(`${path} holds no image`);
  const bzero = read("BZERO", 0);
  const bscale = read("BSCALE", 1);
  const bottomUp = /'BOTTOM-UP\s*'/i.test(values.get("ROWORDER") ?? "");
  const pixels = width * height;
  const bytes = Math.abs(bitpix) / 8;
  if (offset + planes * pixels * bytes > data.length) throw new Error(`${path} is shorter than its header says`);
  const view = new DataView(data.buffer, data.byteOffset + offset, planes * pixels * bytes);
  const count = Math.min(3, planes) === 2 ? 1 : Math.min(3, planes);
  const channels: Float32Array[] = [];
  let largest = 0;
  let smallest = 0;
  for (let c = 0; c < count; c++) {
    const channel = new Float32Array(pixels);
    const base = c * pixels * bytes;
    for (let y = 0; y < height; y++) {
      const row = (bottomUp ? height - 1 - y : y) * width;
      const from = base + y * width * bytes;
      for (let x = 0; x < width; x++) {
        const at = from + x * bytes;
        let value: number;
        if (bitpix === -32) value = view.getFloat32(at);
        else if (bitpix === -64) value = view.getFloat64(at);
        else if (bitpix === 16) value = view.getInt16(at) * bscale + bzero;
        else if (bitpix === 8) value = view.getUint8(at) * bscale + bzero;
        else if (bitpix === 32) value = view.getInt32(at) * bscale + bzero;
        else throw new Error(`${path} has samples of ${bitpix} bits, which are not read here`);
        if (!Number.isFinite(value)) value = 0;
        if (value > largest) largest = value;
        if (value < smallest) smallest = value;
        channel[row + x] = value;
      }
    }
    channels.push(channel);
  }
  // integers by their range; floats in camera units as Siril takes them (what is no number or infinite is 0 by now)
  const top = bitpix === 8 ? 255 : bitpix === 16 ? 65535 : bitpix === 32 ? 4294967295 : largest > CAMERA_UNITS_ABOVE ? 65535 : 1;
  // (signed 16 bits with no BZERO: moved up into the unsigned range only where a sample is below zero, as Siril
  // and the worker, server/worker/fitsio.py, take such a file)
  const shift = bitpix === 16 && bzero === 0 && smallest < 0 ? 32768 : 0;
  if (top !== 1 || shift !== 0)
    for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] = ((channel[i] ?? 0) + shift) / top;
  return { width, height, channels, cards, bottomUp };
}

const card = (name: string, value: string, comment = ""): string =>
  `${name.padEnd(8)}= ${value.padStart(20)}${comment === "" ? "" : ` / ${comment}`}`.padEnd(CARD).slice(0, CARD);

/** Writes an image as 32-bit floats, with the cards of the image it was made from, stored the way up that one was. */
export async function writeFits(
  path: string,
  image: Pick<FitsImage, "width" | "height" | "channels" | "cards" | "bottomUp">,
): Promise<void> {
  const { width, height, channels } = image;
  const header = [
    card("SIMPLE", "T", "file does conform to FITS standard"),
    card("BITPIX", "-32", "number of bits per data pixel"),
    card("NAXIS", channels.length > 1 ? "3" : "2", "number of data axes"),
    card("NAXIS1", String(width), "length of data axis 1"),
    card("NAXIS2", String(height), "length of data axis 2"),
    ...(channels.length > 1 ? [card("NAXIS3", String(channels.length), "length of data axis 3")] : []),
    ...image.cards,
    "END".padEnd(CARD),
  ];
  const headerBytes = Math.ceil((header.length * CARD) / BLOCK) * BLOCK;
  const pixels = width * height;
  const dataBytes = Math.ceil((channels.length * pixels * 4) / BLOCK) * BLOCK;
  const out = Buffer.alloc(headerBytes + dataBytes);
  out.fill(" ", 0, headerBytes);
  out.write(header.join(""), 0, "latin1");
  const view = new DataView(out.buffer, out.byteOffset + headerBytes, dataBytes);
  channels.forEach((channel, c) => {
    const base = c * pixels * 4;
    for (let y = 0; y < height; y++) {
      const row = (image.bottomUp ? height - 1 - y : y) * width;
      const to = base + y * width * 4;
      for (let x = 0; x < width; x++) view.setFloat32(to + x * 4, channel[row + x] ?? 0);
    }
  });
  const file = await open(path, "w");
  try {
    await file.write(out);
  } finally {
    await file.close();
  }
}
