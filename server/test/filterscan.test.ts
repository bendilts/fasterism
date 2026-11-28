import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { scanFilters } from "../src/filterscan.ts";

/** A FITS file that is a header and nothing else: one 2880-byte block of 80-character cards. */
function fits(path: string, keywords: Record<string, string>): void {
  const cards = [
    "SIMPLE  =                    T",
    ...Object.entries(keywords).map(([name, value]) => `${name.padEnd(8)}= '${value}'`),
    "END",
  ].map((card) => card.padEnd(80));
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, cards.join("").padEnd(2880));
}

test("the filters of the frames in the home directory, the most used first, without darks and biases", async () => {
  const home = mkdtempSync(join(tmpdir(), "fasterism-filterscan-"));
  for (let at = 0; at < 3; at++) fits(join(home, "M31", "lights", `Ha_${at}.fits`), { IMAGETYP: "Light Frame", FILTER: "Ha" });
  fits(join(home, "M31", "lights", "OIII_0.fits"), { IMAGETYP: "Light Frame", FILTER: "OIII" });
  fits(join(home, "M31", "flats", "OIII_flat.fits"), { IMAGETYP: "Flat Field", FILTER: "OIII" });
  // a filter wheel says where it stood on darks too: not a filter anybody images through as such
  fits(join(home, "calibration", "dark.fits"), { IMAGETYP: "Dark Frame", FILTER: "Dark" });
  fits(join(home, "calibration", "bias.fits"), { IMAGETYP: "Bias Frame", FILTER: "L" });
  fits(join(home, "OSC", "light.fits"), { IMAGETYP: "Light", BAYERPAT: "RGGB" });
  fits(join(home, "old", "light.fits"), { IMAGETYP: "Light" });
  writeFileSync(join(home, "notes.txt"), "not an image");

  assert.deepEqual(await scanFilters(home), {
    files: 9,
    read: 9,
    filters: [
      { name: "Ha", frames: 3, folder: "M31/lights" },
      { name: "OIII", frames: 2, folder: "M31/flats" },
    ],
    colourFrames: 1,
    unfilteredFrames: 1,
  });
  // a large archive is sampled, over all of it
  const sampled = await scanFilters(home, 3);
  assert.equal(sampled.read, 3);
  assert.equal(sampled.files, 9);
});
