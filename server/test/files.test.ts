// What the engine knows about files (server/src/engine/files.ts): the hash that identifies one, the keywords of
// a FITS header, and what it remembers of both.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { canonical, fileIndex, FileIndex, mapLimited, readKeywords, sha256, uniqueByHash } from "../src/engine/files.ts";
import { card, fitsFile, layout, quoted, samples } from "./synthetic.ts";

async function directory(t: TestContext): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), "fasterism-files-"));
  t.after(() => rm(made, { recursive: true, force: true }));
  return made;
}

const plainHash = (content: Buffer | string): string => createHash("sha256").update(content).digest("hex");

/** A time a file is said to have been written at: a whole second, which every file system keeps as it is. */
const WRITTEN = new Date("2026-11-01T04:00:00Z");

/** Writes a file as if at that time (or `later` seconds after it): what is remembered of a file goes by its size and its time. */
async function writeAt(path: string, content: string, later = 0): Promise<void> {
  await writeFile(path, content);
  const when = new Date(WRITTEN.getTime() + later * 1000);
  await utimes(path, when, when);
}

/** An image of four pixels with these cards after the ones that say its layout. */
const frame = (cards: readonly string[], pixels: readonly number[] = [0.1, 0.2, 0.3, 0.4]): Buffer =>
  fitsFile([...layout(-32, 2, 2), ...cards], samples(-32, pixels));

test("two FITS files that differ only in when they were written are one file; any other difference makes another", async (t) => {
  const folder = await directory(t);
  const index = new FileIndex(join(folder, "index"));
  const hash = async (name: string, content: Buffer | string): Promise<string> => {
    const path = join(folder, name);
    await writeFile(path, content);
    return index.hash(path);
  };
  const cards = (date: string, exposure = 120, taken = "2026-11-01T04:00:00"): string[] => [
    card("EXPTIME", exposure),
    card("DATE", quoted(date), "file creation date"),
    card("DATE-OBS", quoted(taken)),
  ];
  const first = await hash("a.fit", frame(cards("2026-11-15T06:56:23")));
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(await hash("b.fit", frame(cards("2026-11-27T21:00:00"))), first, "written again later");
  assert.equal(await hash("c.fit", frame([card("EXPTIME", 120), card("DATE-OBS", quoted("2026-11-01T04:00:00"))])), first, "with no date");
  assert.notEqual(await hash("d.fit", frame(cards("2026-11-15T06:56:23"), [0.1, 0.2, 0.3, 0.5])), first, "another pixel");
  assert.notEqual(await hash("e.fit", frame(cards("2026-11-15T06:56:23", 60))), first, "another card");
  // (when it was taken is part of what it is)
  assert.notEqual(await hash("f.fit", frame(cards("2026-11-15T06:56:23", 120, "2026-11-02T04:00:00"))), first, "taken another night");

  // by the other endings a FITS file has, in capitals too; and the date is found in a later block of a long header
  assert.equal(await hash("g.fits", frame(cards("2027-01-01T00:00:00"))), first);
  assert.equal(await hash("h.FTS", frame(cards("2027-01-02T00:00:00"))), first);
  const filler = Array.from({ length: 40 }, (_, at) => card(`KEY${at}`, at));
  const long = (date: string): Buffer => frame([...filler, card("DATE", quoted(date))]);
  const longFirst = await hash("i.fit", long("2026-11-15T06:56:23"));
  assert.equal(await hash("j.fit", long("2026-11-27T21:00:00")), longFirst);
  assert.notEqual(longFirst, first);
});

test("a file that is not FITS is hashed as it is, whatever it is called", async (t) => {
  const folder = await directory(t);
  const index = new FileIndex(join(folder, "index"));
  const hash = async (name: string, content: Buffer | string): Promise<string> => {
    const path = join(folder, name);
    await writeFile(path, content);
    return index.hash(path);
  };
  assert.equal(await hash("notes.txt", "time 1"), plainHash("time 1"));
  assert.notEqual(await hash("other.txt", "time 2"), plainHash("time 1"));
  assert.equal(await hash("empty.bin", ""), plainHash(""));
  // called an image and none: too short for a header, or not starting as one
  assert.equal(await hash("short.fit", "SIMPLE  =                    T"), plainHash("SIMPLE  =                    T"));
  const noise = Buffer.alloc(2 * 2880, "x");
  assert.equal(await hash("noise.fit", noise), plainHash(noise));
  // and an image under another kind of name is every byte of it, its date too
  const dated = (date: string): Buffer => frame([card("DATE", quoted(date))]);
  assert.equal(await hash("image.dat", dated("2026-11-15T06:56:23")), plainHash(dated("2026-11-15T06:56:23")));
  assert.notEqual(await hash("later.dat", dated("2026-11-27T21:00:00")), plainHash(dated("2026-11-15T06:56:23")));
  // a file that is not there cannot be hashed
  await assert.rejects(index.hash(join(folder, "missing.fit")), /ENOENT/);
});

test("the keywords of a FITS header: texts, numbers and logicals as values, comments and remarks left out", async (t) => {
  const folder = await directory(t);
  const path = join(folder, "light.fit");
  await writeFile(
    path,
    fitsFile([
      card("SIMPLE", true, "conforms"),
      card("BITPIX", 16),
      card("NAXIS", 0),
      card("IMAGETYP", quoted("Light Frame"), "what it is"),
      card("FILTER", "'L       '"),
      card("OBJECT", quoted("O'Neill's")),
      card("SLASHED", "'a / b'", "the first slash is in the text"),
      card("NOTHING", "''"),
      card("EXPTIME", "               120.5", "seconds"),
      card("GAIN", 100),
      card("CCD-TEMP", -10.25),
      card("BIG", "1.5D3"),
      card("SMALL", "2.5E-2"),
      card("GUIDED", true),
      card("DITHERED", false, "T or F"),
      card("ODD", "as it is"),
      "COMMENT = this is a remark, whatever it looks like",
      "HISTORY calibrated",
      "NOVALUE   no equals sign where one belongs",
      "",
    ]),
  );
  assert.deepEqual(await readKeywords(path), {
    SIMPLE: true,
    BITPIX: 16,
    NAXIS: 0,
    IMAGETYP: "Light Frame",
    FILTER: "L",
    OBJECT: "O'Neill's",
    SLASHED: "a / b",
    NOTHING: "",
    EXPTIME: 120.5,
    GAIN: 100,
    "CCD-TEMP": -10.25,
    BIG: 1500,
    SMALL: 0.025,
    GUIDED: true,
    DITHERED: false,
    ODD: "as it is",
  });
});

test("the keywords of a long header are read to its end, and a file that is no FITS file has none", async (t) => {
  const folder = await directory(t);
  const long = join(folder, "long.fits");
  // (36 cards fill a block: these run into a third)
  const many = Array.from({ length: 80 }, (_, at) => card(`KEY${at}`, at));
  await writeFile(long, fitsFile([...layout(-32, 2, 2), ...many, card("LAST", quoted("the end"))], samples(-32, [0, 0, 0, 0])));
  const keywords = await readKeywords(long);
  assert.equal(Object.keys(keywords).length, 5 + 80 + 1);
  assert.equal(keywords["KEY79"], 79);
  assert.equal(keywords["LAST"], "the end");
  assert.equal(keywords["NAXIS1"], 2);

  const text = join(folder, "notes.txt");
  await writeFile(text, fitsFile([card("FILTER", quoted("L"))]));
  assert.deepEqual(await readKeywords(text), {}, "by its name it is no image");
  // a header that never ends gives what was read of it, without an error
  const cut = join(folder, "cut.fit");
  await writeFile(cut, "SIMPLE  =                    T");
  assert.deepEqual(await readKeywords(cut), {});
  await assert.rejects(readKeywords(join(folder, "missing.fit")), /ENOENT/);
});

// (made by the worker, server/worker/fitsio.py: plain.fit as fitsio.write writes an image, compact.fit that one
// made compact by fitsio.compact; docs/engine.md, "Compact image files")
// (fileURLToPath, not the URL's pathname, which on Windows is "/D:/…" and not a path)
const fixture = (name: string): string => fileURLToPath(new URL(`./fixtures/compact/${name}`, import.meta.url));

test("a compact file is the plain file it was made from, as long as it is still what it was sealed as", async (t) => {
  const folder = await directory(t);
  const index = new FileIndex(join(folder, "index"));
  const plain = await index.hash(fixture("plain.fit"));
  assert.equal(await index.hash(fixture("compact.fit")), plain);
  // (what the worker says of it is what the server works out: fitsio.identity)
  assert.equal(plain, "e3c9bd9a309427457c6914d1a42420fc5b54caeb6e1865fc519b76a84dd3bfd8");

  // a byte of the compressed data changed: the seal no longer holds, and the file is its content
  const data = await readFile(fixture("compact.fit"));
  const changed = Buffer.from(data);
  changed[changed.length - 2880 - 10] = (changed[changed.length - 2880 - 10] ?? 0) ^ 1;
  const broken = join(folder, "broken.fit");
  await writeFile(broken, changed);
  const brokenHash = await index.hash(broken);
  assert.notEqual(brokenHash, plain);
  // a keyword of the image's header changed (the extension's card FILTER), likewise
  const text = data.toString("latin1");
  const at = text.indexOf("FILTER  = 'Ha");
  assert.ok(at > 2880, "FILTER is in the extension's header");
  const retitled = join(folder, "retitled.fit");
  await writeFile(
    retitled,
    Buffer.concat([data.subarray(0, at), Buffer.from(card("FILTER", quoted("OIII")), "latin1"), data.subarray(at + 80)]),
  );
  assert.notEqual(await index.hash(retitled), plain);
  // but when it was written is not what it is, in the extension's header as in a plain one
  const dated = join(folder, "dated.fit");
  const date = text.indexOf("DATE    = ");
  assert.ok(date > 2880);
  await writeFile(
    dated,
    Buffer.concat([data.subarray(0, date), Buffer.from(card("DATE", quoted("2027-01-01T00:00:00")), "latin1"), data.subarray(date + 80)]),
  );
  assert.equal(await index.hash(dated), plain);
  // and the same file under another name is the same file
  await copyFile(fixture("compact.fit"), join(folder, "renamed.fits"));
  assert.equal(await index.hash(join(folder, "renamed.fits")), plain);
});

test("the keywords of a compact file are those of its image, as its plain file has them", async () => {
  const [plain, compact] = [await readKeywords(fixture("plain.fit")), await readKeywords(fixture("compact.fit"))];
  assert.deepEqual(compact, plain);
  assert.deepEqual(
    [compact["NAXIS"], compact["NAXIS1"], compact["NAXIS2"], compact["BITPIX"], compact["FILTER"], compact["EXPTIME"]],
    [2, 48, 32, -32, "Ha", 300],
  );
});

test("what is hashed is written one way only: keys in order, nothing for what is undefined, no number that is none", () => {
  assert.equal(canonical({ b: 1, a: [true, null, "x", { d: undefined, c: -0 }] }), '{"a":[true,null,"x",{"c":0}],"b":1}');
  assert.equal(canonical({ z: { y: 2, x: 1 }, a: "é" }), canonical({ a: "é", z: { x: 1, y: 2 } }));
  assert.equal(canonical([undefined, 1.5, 'a"b']), '[null,1.5,"a\\"b"]');
  assert.equal(canonical(undefined), "null");
  assert.equal(canonical(null), "null");
  assert.equal(canonical(1e21), "1e+21");
  assert.notEqual(canonical({ a: 1 }), canonical({ a: "1" }));
  for (const none of [NaN, Infinity, -Infinity]) assert.throws(() => canonical({ a: none }), TypeError);
  assert.throws(() => canonical({ a: () => 1 }), /a function cannot be hashed/);
  assert.throws(() => canonical(10n), /a bigint cannot be hashed/);
  assert.equal(sha256(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("work on many items is done a few at a time, in any order, and comes back in theirs", async () => {
  let running = 0;
  let most = 0;
  const items = [50, 5, 30, 1, 20, 10, 2];
  const results = await mapLimited(items, 3, async (ms) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, ms));
    running -= 1;
    return `waited ${ms}`;
  });
  assert.deepEqual(
    results,
    items.map((ms) => `waited ${ms}`),
  );
  assert.equal(most, 3);
  assert.deepEqual(await mapLimited([], 3, () => Promise.reject(new Error("never asked"))), []);
  // fewer items than may run at once: each is done once
  assert.deepEqual(await mapLimited(["a", "b"], 8, (item) => Promise.resolve(item.toUpperCase())), ["A", "B"]);
  // and what one of them throws is what the whole throws
  await assert.rejects(
    mapLimited([1, 2, 3], 2, (item) => (item === 2 ? Promise.reject(new Error("the second")) : Promise.resolve(item))),
    /the second/,
  );
});

test("work on many items stops when it is cancelled: nothing more is started, and the reason is what is thrown", async () => {
  const stopping = new AbortController();
  const started: number[] = [];
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  const work = mapLimited(
    [1, 2, 3, 4, 5, 6],
    2,
    async (item) => {
      started.push(item);
      await held;
      return item;
    },
    stopping.signal,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, [1, 2]);
  stopping.abort(new Error("cancelled by the user"));
  release();
  await assert.rejects(work, /cancelled by the user/);
  assert.deepEqual(started, [1, 2]);
  // cancelled before it began: nothing is done at all
  await assert.rejects(
    mapLimited([1], 1, () => Promise.reject(new Error("never asked")), stopping.signal),
    /cancelled by the user/,
  );
});

test("a set of files is each file once, whatever it is called, in the order of the hashes", async (t) => {
  const folder = await directory(t);
  const write = async (name: string, content: string): Promise<string> => {
    const path = join(folder, name);
    await writeFile(path, content);
    return path;
  };
  const [a, b, c] = [await write("a.txt", "one"), await write("b.txt", "two"), await write("c.txt", "one")];
  const index = new FileIndex(join(folder, "index"));
  const refs = await index.refs([c, b, a]);
  assert.equal(refs.length, 2);
  assert.deepEqual(refs.map((ref) => ref.hash).sort(), [plainHash("one"), plainHash("two")].sort());
  assert.ok((refs[0]?.hash ?? "") < (refs[1]?.hash ?? ""));
  // of two that are the same file, the one named first stands for both
  const one = refs.find((ref) => ref.hash === plainHash("one"));
  assert.deepEqual(one, { path: c, hash: plainHash("one"), name: "c.txt" });
  assert.deepEqual(await index.refs([]), []);

  // uniqueByHash alone does the same to files that are hashed already
  const ref = (name: string, hash: string) => ({ path: `/x/${name}`, hash, name });
  assert.deepEqual(uniqueByHash([ref("z", "ff"), ref("y", "0a"), ref("x", "ff"), ref("w", "7c")]), [
    ref("y", "0a"),
    ref("w", "7c"),
    ref("z", "ff"),
  ]);
});

test("a file's sidecar is part of what the file is: the same frame with other measurements is another file", async (t) => {
  const folder = await directory(t);
  const write = async (name: string, content: string): Promise<string> => {
    const path = join(folder, name);
    await writeFile(path, content);
    return path;
  };
  const frameA = await write("a.fit.txt", "the frame");
  const frameB = await write("b.fit.txt", "the frame");
  const measuredA = await write("a.reg.json", '{"fwhm":3.1}');
  const measuredB = await write("b.reg.json", '{"fwhm":4.2}');
  const index = new FileIndex(join(folder, "index"));
  const refs = await index.refs([{ path: frameA, sidecar: measuredA }, { path: frameB, sidecar: measuredB }, { path: frameA }, frameB]);
  // the frame alone (twice, so once), and the frame with each of its two sidecars
  assert.equal(refs.length, 3);
  const withA = refs.find((ref) => ref.sidecar === measuredA);
  const withB = refs.find((ref) => ref.sidecar === measuredB);
  const alone = refs.find((ref) => ref.sidecar === undefined);
  assert.equal(alone?.hash, plainHash("the frame"));
  assert.equal(withA?.hash, sha256(`${plainHash("the frame")}:${plainHash('{"fwhm":3.1}')}`));
  assert.equal(withB?.hash, sha256(`${plainHash("the frame")}:${plainHash('{"fwhm":4.2}')}`));
  assert.deepEqual([withA?.path, withA?.name], [frameA, "a.fit.txt"]);
  assert.equal("sidecar" in (alone ?? {}), false);
  // the same sidecar again is the same file again
  const again = await index.refs([{ path: frameB, sidecar: measuredA }]);
  assert.equal(again[0]?.hash, withA?.hash);
});

test("hashing a set stops when it is cancelled, with the reason", async (t) => {
  const folder = await directory(t);
  const paths: string[] = [];
  for (let at = 0; at < 10; at++) {
    paths.push(join(folder, `${at}.txt`));
    await writeFile(paths[at] ?? "", `file ${at}`);
  }
  const stopping = new AbortController();
  stopping.abort(new Error("cancelled by the user"));
  await assert.rejects(new FileIndex(join(folder, "index")).refs(paths, stopping.signal), /cancelled by the user/);
});

test("a hash is worked out again only when the file's size or time has changed", async (t) => {
  const folder = await directory(t);
  const path = join(folder, "frame.txt");
  const index = new FileIndex(join(folder, "index"));
  await writeAt(path, "first");
  const first = await index.hash(path);
  assert.equal(first, plainHash("first"));

  // other content of the same size at the same time is not seen: what is remembered answers, and that is the point
  await writeAt(path, "other");
  assert.equal(await index.hash(path), first);
  // a file written later is read again
  await writeAt(path, "other", 5);
  assert.equal(await index.hash(path), plainHash("other"));
  // and so is one of another size, whenever it says it was written
  await writeAt(path, "longer than before", 5);
  assert.equal(await index.hash(path), plainHash("longer than before"));
});

test("the hashes are remembered beyond the index that worked them out: the next one reads no file it knows", async (t) => {
  const folder = await directory(t);
  const path = join(folder, "frame.txt");
  await writeAt(path, "first");
  const index = new FileIndex(join(folder, "index"));
  const first = await index.hash(path);
  await index.flush();

  // (as above: content the size and the time do not give away, so only what was remembered can answer with the old hash)
  await writeAt(path, "other");
  const next = new FileIndex(join(folder, "index"));
  assert.equal(
    await next.hash(path),
    first,
    `nothing was remembered: the index directory holds ${(await readdir(join(folder, "index"))).join(", ")}`,
  );
});

test("the keywords of a file are remembered by its hash: asked again they are not read again, by the next index either", async (t) => {
  const folder = await directory(t);
  const path = join(folder, "light.fit");
  await writeFile(path, frame([card("FILTER", quoted("Ha")), card("EXPTIME", 300)]));
  const index = new FileIndex(join(folder, "index"));
  const [ref] = await index.refs([path]);
  assert.ok(ref);
  const keywords = await index.keywords(ref);
  assert.equal(keywords["FILTER"], "Ha");
  assert.equal(keywords["EXPTIME"], 300);

  // the file is gone (the cache let go of it): what it said is still known, under whatever path
  await rm(path);
  assert.deepEqual(await index.keywords({ ...ref, path: join(folder, "moved.fit") }), keywords);
  // nothing to write is nothing written; what was learned is written once it is asked for
  await index.flush();
  await index.flush();
  assert.ok((await readdir(join(folder, "index"))).includes("keywords.json"));
  assert.deepEqual(await new FileIndex(join(folder, "index")).keywords(ref), keywords);
  // a file never seen, and gone, has none to give
  await assert.rejects(new FileIndex(join(folder, "index")).keywords({ ...ref, hash: "0".repeat(64) }), /ENOENT/);
});

test("an index that learned nothing writes nothing, and there is one index of a directory for all who ask", async (t) => {
  const folder = await directory(t);
  const untouched = new FileIndex(join(folder, "none"));
  await untouched.flush();
  await assert.rejects(readdir(join(folder, "none")), /ENOENT/);

  const shared = fileIndex(join(folder, "index"));
  assert.equal(fileIndex(join(folder, "index")), shared);
  assert.notEqual(fileIndex(join(folder, "other")), shared);
  // what one learned the other knows, with no file in between
  const path = join(folder, "frame.txt");
  await writeAt(path, "first");
  const first = await shared.hash(path);
  await writeAt(path, "other");
  assert.equal(await fileIndex(join(folder, "index")).hash(path), first);
});
