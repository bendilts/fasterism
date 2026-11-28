// The images of a workflow as the app's own arithmetic in Node reads and writes them
// (server/src/engine/pixels/fits.ts): one Float32Array for each channel, rows from the top, values in [0,1].
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readFits, writeFits } from "../src/engine/pixels/fits.ts";
import { card, fitsFile, imageOf, layout, quoted, samples, writeRaw } from "./synthetic.ts";

async function directory(t: TestContext): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), "fasterism-fits-"));
  t.after(() => rm(made, { recursive: true, force: true }));
  return made;
}

/** The cards of the header of a file, by name, as written. */
async function header(path: string): Promise<Map<string, string>> {
  const data = await readFile(path);
  const cards = new Map<string, string>();
  for (let at = 0; at < data.length; at += 80) {
    const line = data.toString("latin1", at, at + 80);
    const name = line.slice(0, 8).trim();
    if (name === "END") break;
    cards.set(name, line);
  }
  return cards;
}

const numbers = (channel: Float32Array | undefined): number[] => [...(channel ?? [])];

test("a grey image is read back as it was written: its size and every value, to the last bit", async (t) => {
  const path = join(await directory(t), "grey.fit");
  // (values a 32-bit float holds exactly and ones it does not, in and beyond the range)
  const image = imageOf(5, 3, 1, (x, y) => (x + 5 * y) / 14 + (x === 4 ? 0.3 : 0) - (y === 2 ? 0.2 : 0));
  await writeFits(path, image);
  const read = await readFits(path);
  assert.deepEqual([read.width, read.height, read.channels.length, read.bottomUp], [5, 3, 1, false]);
  assert.deepEqual(numbers(read.channels[0]), numbers(image.channels[0]));
  assert.deepEqual(read.cards, []);

  // the file is what any program takes for an image of 32-bit floats: whole blocks, the layout said first
  const data = await readFile(path);
  assert.equal(data.length, 2 * 2880);
  const cards = await header(path);
  assert.deepEqual([...cards.keys()], ["SIMPLE", "BITPIX", "NAXIS", "NAXIS1", "NAXIS2"]);
  // (in the fixed format: the value ends in column 30)
  assert.deepEqual(
    [...cards.values()].map((line) => line.slice(0, 30)),
    [card("SIMPLE", true), card("BITPIX", -32), card("NAXIS", 2), card("NAXIS1", 5), card("NAXIS2", 3)].map((line) => line.slice(0, 30)),
  );
  // big-endian, the top row first: the second sample of the file is the pixel right of the top left one
  assert.equal(data.readFloatBE(2880 + 4), image.channels[0]?.[1]);
});

test("a colour image keeps its three channels, each whole and in their order", async (t) => {
  const path = join(await directory(t), "colour.fit");
  const image = imageOf(4, 3, 3, (x, y, channel) => (channel + 1) / 4 + x / 100 + y / 1000);
  await writeFits(path, image);
  const read = await readFits(path);
  assert.deepEqual([read.width, read.height, read.channels.length], [4, 3, 3]);
  for (const channel of [0, 1, 2]) assert.deepEqual(numbers(read.channels[channel]), numbers(image.channels[channel]));
  const cards = await header(path);
  assert.equal(cards.get("NAXIS")?.slice(0, 30), card("NAXIS", 3).slice(0, 30));
  assert.equal(cards.get("NAXIS3")?.slice(0, 30), card("NAXIS3", 3).slice(0, 30));
  // one channel after the other, not pixel by pixel: the 13th sample is the first of green
  assert.equal((await readFile(path)).readFloatBE(2880 + 12 * 4), image.channels[1]?.[0]);
});

test("the cards of the header go along with the image, all but those that say how the data is laid out", async (t) => {
  const folder = await directory(t);
  const kept = [
    card("FILTER", quoted("Ha"), "what it was taken through"),
    card("EXPTIME", 300.5),
    card("OBJECT", quoted("O'Neill 7")),
    "COMMENT a line about the image".padEnd(80),
    "HISTORY stacked from 12 frames".padEnd(80),
    card("DATE-OBS", quoted("2026-11-01T04:00:00")),
  ];
  // as a camera's software writes it: 16 bits unsigned, with cards about the layout among the others
  const source = join(folder, "source.fit");
  await writeRaw(
    source,
    [
      ...layout(16, 2, 1),
      card("EXTEND", true),
      card("BZERO", 32768),
      card("BSCALE", 1),
      ...kept.slice(0, 3),
      card("DATAMIN", 0),
      card("DATAMAX", 65535),
      "".padEnd(80),
      ...kept.slice(3),
    ],
    samples(16, [-32768, 32767]),
  );
  const read = await readFits(source);
  assert.deepEqual(read.cards, kept);

  // written again, as floats, it says its new layout and everything else as it was
  const target = join(folder, "target.fit");
  await writeFits(target, read);
  const cards = await header(target);
  assert.deepEqual(
    [...cards.keys()],
    ["SIMPLE", "BITPIX", "NAXIS", "NAXIS1", "NAXIS2", "FILTER", "EXPTIME", "OBJECT", "COMMENT", "HISTORY", "DATE-OBS"],
  );
  assert.equal(cards.get("BITPIX")?.slice(0, 30), card("BITPIX", -32).slice(0, 30));
  const again = await readFits(target);
  assert.deepEqual(again.cards, kept);
  assert.deepEqual(numbers(again.channels[0]), [0, 1]);
});

test("a header longer than one block is read to its end, and written as long", async (t) => {
  const folder = await directory(t);
  const many = Array.from({ length: 60 }, (_, index) => card(`KEY${index}`, index));
  const path = join(folder, "long.fit");
  await writeFits(
    path,
    imageOf(2, 2, 1, (x, y) => x / 2 + y / 4, many),
  );
  assert.equal((await readFile(path)).length, 3 * 2880);
  const read = await readFits(path);
  assert.deepEqual(read.cards, many);
  assert.deepEqual(numbers(read.channels[0]), [0, 0.5, 0.25, 0.75]);
});

test("a file that says it is stored from the bottom row is read the right way up, and written back as it was stored", async (t) => {
  const folder = await directory(t);
  // three rows of two pixels; the file's first row is 0.1, 0.2
  const stored = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map(Math.fround);
  const write = async (name: string, order: string | undefined): Promise<string> => {
    const path = join(folder, name);
    await writeRaw(path, [...layout(-32, 2, 3), ...(order === undefined ? [] : [card("ROWORDER", quoted(order))])], samples(-32, stored));
    return path;
  };
  const upsideDown = [0.5, 0.6, 0.3, 0.4, 0.1, 0.2].map(Math.fround);

  const bottomUp = await readFits(await write("bottom-up.fit", "BOTTOM-UP"));
  assert.equal(bottomUp.bottomUp, true);
  assert.deepEqual(numbers(bottomUp.channels[0]), upsideDown);
  // one that says the other, and one that says nothing, are stored from the top
  for (const [name, order] of [
    ["top-down.fit", "TOP-DOWN"],
    ["unsaid.fit", undefined],
  ] as const) {
    const read = await readFits(await write(name, order));
    assert.equal(read.bottomUp, false, name);
    assert.deepEqual(numbers(read.channels[0]), stored, name);
  }
  // (the word may be written small)
  assert.equal((await readFits(await write("small.fit", "bottom-up"))).bottomUp, true);

  // what is made of it is stored the way it was, and says so: the same bytes of data
  const again = join(folder, "again.fit");
  await writeFits(again, bottomUp);
  assert.match((await header(again)).get("ROWORDER") ?? "", /'BOTTOM-UP'/);
  const data = await readFile(again);
  assert.deepEqual(
    Array.from({ length: 6 }, (_, index) => data.readFloatBE(2880 + index * 4)),
    stored,
  );
  assert.deepEqual(numbers((await readFits(again)).channels[0]), upsideDown);
});

test("16-bit unsigned samples, stored signed with BZERO as cameras write them, are read over the whole range", async (t) => {
  const path = join(await directory(t), "camera.fit");
  const levels = [0, 1, 1000, 32768, 65534, 65535];
  await writeRaw(
    path,
    [...layout(16, 3, 2), card("BZERO", 32768), card("BSCALE", 1)],
    samples(
      16,
      levels.map((level) => level - 32768),
    ),
  );
  const read = await readFits(path);
  assert.deepEqual([read.width, read.height], [3, 2]);
  assert.deepEqual(
    numbers(read.channels[0]),
    levels.map((level) => Math.fround(level / 65535)),
  );
});

test("the other kinds of samples: 8 and 32 bits, signed 16 bits, doubles, and floats in camera units", async (t) => {
  const folder = await directory(t);
  const read = async (name: string, cards: readonly string[], data: Buffer): Promise<number[]> => {
    const path = join(folder, name);
    await writeRaw(path, cards, data);
    return numbers((await readFits(path)).channels[0]);
  };
  const close = (actual: readonly number[], expected: readonly number[], what: string): void => {
    assert.equal(actual.length, expected.length, what);
    actual.forEach((value, index) => assert.ok(Math.abs(value - (expected[index] ?? NaN)) < 1e-7, `${what}: ${actual.join(", ")}`));
  };

  close(await read("bytes.fit", layout(8, 3, 1), samples(8, [0, 51, 255])), [0, 0.2, 1], "8 bits");
  // signed 16 bits with no BZERO, as some programs write them: the range from the least to the greatest
  close(await read("signed.fit", layout(16, 3, 1), samples(16, [-32768, 0, 32767])), [0, 32768 / 65535, 1], "16 bits, signed");
  close(
    await read("long.fit", [...layout(32, 3, 1), card("BZERO", 2147483648), card("BSCALE", 1)], samples(32, [-2147483648, 0, 2147483647])),
    [0, 2147483648 / 4294967295, 1],
    "32 bits",
  );
  close(await read("doubles.fit", layout(-64, 3, 1), samples(-64, [0, 0.123456789, 1])), [0, 0.123456789, 1], "doubles");
  // floats within 0 and 1 are the values; ones that count in camera units are brought into that range
  close(await read("unit.fit", layout(-32, 3, 1), samples(-32, [0, 0.25, 1.5])), [0, 0.25, 1.5], "floats");
  close(await read("adu.fit", layout(-32, 3, 1), samples(-32, [0, 6553.5, 65535])), [0, 0.1, 1], "floats in camera units");
  // what is no number is black
  close(await read("holes.fit", layout(-32, 3, 1), samples(-32, [NaN, 0.5, -Infinity])), [0, 0.5, 0], "holes");
});

test("a float image is in camera units, as Siril takes one, when a sample of it is above 10, wherever that sample is", async (t) => {
  const folder = await directory(t);
  const first = async (name: string, values: readonly number[], width = values.length, height = 1): Promise<number> => {
    const path = join(folder, name);
    await writeRaw(path, layout(-32, width, height), samples(-32, values));
    return (await readFits(path)).channels[0]?.[0] ?? NaN;
  };
  // (tried with Siril 1.4.4: a largest sample of 10 is read as it is, of 10.1 the image is divided by 65535)
  assert.equal(await first("five.fit", [0.5, 5]), 0.5);
  assert.equal(await first("ten.fit", [0.5, 10]), 0.5);
  assert.equal(await first("above.fit", [0.5, 10.1]), Math.fround(0.5 / 65535));
  // one sample far down a tall image counts as much as any other
  const tall = Array.from({ length: 4176 }, (_, row) => (row === 33 ? 20 : 0.5));
  assert.equal(await first("tall.fit", tall, 1, 4176), Math.fround(0.5 / 65535));
  // what is no number, or infinite, is 0 before anything is looked at, and makes nothing camera units
  assert.equal(await first("infinite.fit", [0.5, Infinity, NaN]), 0.5);
});

test("signed 16-bit samples with none below zero are the values as they are", async (t) => {
  const path = join(await directory(t), "positive.fit");
  await writeRaw(path, layout(16, 3, 1), samples(16, [0, 1000, 32767]));
  assert.deepEqual(
    numbers((await readFits(path)).channels[0]),
    [0, 1000, 32767].map((level) => Math.fround(level / 65535)),
  );
});

test("of the planes of a file the three colours are taken, and of two only the first", async (t) => {
  const folder = await directory(t);
  const planes = async (count: number): Promise<number[][]> => {
    const path = join(folder, `${count}.fit`);
    const values = Array.from({ length: count * 2 }, (_, index) => Math.fround((index + 1) / 10));
    await writeRaw(path, layout(-32, 2, 1, count), samples(-32, values));
    return (await readFits(path)).channels.map(numbers);
  };
  const tenths = (...values: number[]): number[] => values.map((value) => Math.fround(value / 10));
  assert.deepEqual(await planes(3), [tenths(1, 2), tenths(3, 4), tenths(5, 6)]);
  assert.deepEqual(await planes(4), [tenths(1, 2), tenths(3, 4), tenths(5, 6)]); // (the fourth is no colour)
  assert.deepEqual(await planes(2), [tenths(1, 2)]);
});

test("what cannot be read is refused in words that name the file", async (t) => {
  const folder = await directory(t);
  const refused = async (name: string, content: Buffer | string, message: RegExp): Promise<void> => {
    const path = join(folder, name);
    await writeFile(path, content);
    await assert.rejects(readFits(path), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, message);
      assert.ok(error.message.includes(path), error.message);
      return true;
    });
  };
  await refused("text.fit", "not an image at all", /is not a FITS file: its header does not end/);
  await refused("endless.fit", Buffer.alloc(2 * 2880, 0x20), /is not a FITS file: its header does not end/);
  await refused("empty.fit", fitsFile([card("SIMPLE", true), card("BITPIX", 16), card("NAXIS", 0)]), /holds no image/);
  await refused("line.fit", fitsFile([card("SIMPLE", true), card("BITPIX", -32), card("NAXIS", 1), card("NAXIS1", 4)]), /holds no image/);
  await refused("short.fit", fitsFile(layout(-32, 100, 100), samples(-32, [0.5, 0.5])), /is shorter than its header says/);
  await refused("wide.fit", fitsFile(layout(64, 2, 1), samples(64, [1, 2])), /has samples of 64 bits, which are not read here/);
  await assert.rejects(readFits(join(folder, "missing.fit")), /ENOENT/);
});
