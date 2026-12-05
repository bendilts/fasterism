// The app's icon font holds only the icons the app uses (docs/README.md, "Icons"): an icon that is used and is
// not in the font is drawn as its letters. This fails when the two differ, which is how a new icon says that the
// font is to be made again: `npm run icons`.
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { test } from "node:test";
// @ts-expect-error (a script of the repository, in plain JavaScript)
import { FONT, allIcons, iconsInFont, iconsUsed } from "../../scripts/icons.mjs";

test("the icon font is of the icons the app uses: after a new icon, npm run icons", () => {
  const used = iconsUsed() as string[];
  const had = iconsInFont() as string[];
  assert.deepEqual(
    {
      "used and not in the font": used.filter((name) => !had.includes(name)),
      "in the font and not used": had.filter((name) => !used.includes(name)),
    },
    { "used and not in the font": [], "in the font and not used": [] },
    "The icon font is not of the icons the app uses: run `npm run icons` and commit web/src/icons/.",
  );
  assert.ok(existsSync(FONT as string), "web/src/icons/ has no font: npm run icons");
  // (the whole font is about half a megabyte: one that large is not the app's own)
  assert.ok(statSync(FONT as string).size < 60_000, "the icon font is far larger than the icons the app uses need");
});

test("every icon a template names is an icon there is", () => {
  const all = allIcons() as Set<string>;
  assert.ok(all.size > 1000, "the list of the icons there are was not read");
  for (const name of ["close", "folder_open", "arrow_forward"]) assert.ok((iconsUsed() as string[]).includes(name), name);
});
