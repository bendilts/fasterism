#!/usr/bin/env node
// `npm run icons`: makes the app's icon font of the icons the app uses, and no others (docs/README.md, "Icons").
//
// The icons are Material Symbols (Outlined, weight 400), drawn by name through the font's ligatures
// (`<span data-icon="close">`, web/src/styles.scss). The whole font is about half a megabyte for some thousands
// of icons, of which the app draws some dozens: so the font the app carries, `web/src/icons/`, holds only those.
// Google Fonts makes such a font when asked for it with the names (`icon_names`, sorted); this asks, and writes
// the font and, beside it, `names.json`: the names it was made of. It needs the network; nothing else here does,
// because the font is committed.
//
// Which icons the app uses is read from its source (`iconsUsed`), generously: a name that is not found there is
// not in the font, and is drawn as its letters. `server/test/icons.test.ts` fails when `names.json` is not what
// the source uses, which is how a new icon says that this is to be run again.
//
//   npm run icons            make the font again (when the names changed, or with --force)
//   npm run icons -- --check say whether the font is of the icons used, and change nothing
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
export const FONT = join(root, "web", "src", "icons", "material-symbols-outlined.woff2");
export const NAMES = join(root, "web", "src", "icons", "names.json");

/** Every icon there is, by name: the list that comes with the whole font (the package is here for this alone). */
export function allIcons() {
  const list = readFileSync(join(root, "node_modules", "@material-symbols", "font-400", "index.d.ts"), "utf8");
  return new Set([...list.matchAll(/^\s*"([a-z0-9_]+)",?$/gm)].map((match) => match[1]));
}

function sourcesIn(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && [".ts", ".html", ".scss"].includes(extname(entry.name)) && !entry.name.endsWith(".spec.ts"))
    .map((entry) => join(entry.parentPath, entry.name));
}

/**
 * The icons the app's source uses, sorted. An icon is named in one of four ways, and all four are read:
 *  - `data-icon="close"` in a template;
 *  - `[attr.data-icon]="open ? 'folder_open' : 'folder'"`: every quoted name in the expression;
 *  - `content: 'arrow_forward'` in a stylesheet (with the `icon-font` mixin);
 *  - a name held in the code and given to a template (`icon: 'home'`, `icons = { error: 'error' }`). Nothing in
 *    the code says which of its texts are icons, so every quoted text of a `.ts` file that is in the list of
 *    the icons there are counts. That takes in some that are no icon here ('error' as a level), which costs a few hundred
 *    bytes each and can never leave a used icon out.
 * The first three are taken as they are written, in the list or not: the font knows names the list has dropped
 * ('expand_more'), and a name Google Fonts does not know is left out of the font without a word.
 * A name put together from pieces (`'arrow_' + way`) is not found: write the names out.
 */
export function iconsUsed() {
  const all = allIcons();
  const used = new Set();
  // (a name written where only an icon can be is one whatever the list says: the font knows older names the list has dropped)
  const take = (name) => used.add(name);
  const takeIfIcon = (name) => all.has(name) && used.add(name);
  for (const file of sourcesIn(join(root, "web", "src"))) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/data-icon="([a-z0-9_]+)"/g)) take(match[1]);
    for (const match of text.matchAll(/\[attr\.data-icon\]="([^"]*)"/g)) {
      // (not what something is compared with: `direction === 'ascending' ? 'arrow_upward' : 'arrow_downward'`)
      for (const name of match[1].replaceAll(/[!=]==?\s*'[^']*'/g, "").matchAll(/'([a-z0-9_]+)'/g)) take(name[1]);
    }
    if (file.endsWith(".scss")) for (const match of text.matchAll(/content:\s*'([a-z0-9_]+)'/g)) take(match[1]);
    if (file.endsWith(".ts")) for (const match of text.matchAll(/(['"])([a-z0-9_]+)\1/g)) takeIfIcon(match[2]);
  }
  return [...used].sort();
}

/** The names the committed font was made of. */
export function iconsInFont() {
  return existsSync(NAMES) ? JSON.parse(readFileSync(NAMES, "utf8")) : [];
}

async function make(names) {
  // (a browser's name, without which the answer is a font of an older kind; nothing of this machine or its user is sent)
  const headers = { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36" };
  const address = `https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@24,400,0,0&icon_names=${names.join(",")}`;
  const sheet = await fetch(address, { headers });
  if (!sheet.ok) throw new Error(`Google Fonts answered ${sheet.status} to the list of icons.`);
  const font = /src:\s*url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)\s*format\('woff2'\)/.exec(await sheet.text())?.[1];
  if (!font) throw new Error("Google Fonts gave no woff2 font for the list of icons.");
  const file = await fetch(font, { headers });
  if (!file.ok) throw new Error(`Google Fonts answered ${file.status} to the font.`);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 4).toString("latin1") !== "wOF2") throw new Error("What Google Fonts gave is no woff2 font.");
  writeFileSync(FONT, bytes);
  writeFileSync(NAMES, `${JSON.stringify(names, null, 2)}\n`);
  return bytes.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const used = iconsUsed();
  const had = iconsInFont();
  const same = used.length === had.length && used.every((name, at) => name === had[at]);
  const added = used.filter((name) => !had.includes(name));
  const gone = had.filter((name) => !used.includes(name));
  if (process.argv.includes("--check")) {
    console.log(
      same
        ? `The icon font is of the ${used.length} icons the app uses.`
        : `The icon font is not of the icons the app uses: npm run icons.`,
    );
    if (added.length > 0) console.log(`  not in it: ${added.join(", ")}`);
    if (gone.length > 0) console.log(`  no longer used: ${gone.join(", ")}`);
    process.exit(same ? 0 : 1);
  }
  if (same && existsSync(FONT) && !process.argv.includes("--force")) {
    console.log(`The icon font is already of the ${used.length} icons the app uses (--force makes it again).`);
  } else {
    const size = await make(used);
    console.log(`The icon font is made of ${used.length} icons: ${(size / 1000).toFixed(1)} kB.`);
    if (added.length > 0 && had.length > 0) console.log(`  new in it: ${added.join(", ")}`);
    if (gone.length > 0) console.log(`  no longer in it: ${gone.join(", ")}`);
  }
}
