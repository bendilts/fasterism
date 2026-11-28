// Writes shared/src/tool/help/index.ts: one import for every help file in shared/src/tool/help/siril/ and
// shared/src/tool/help/app/ (its HELP, the settings, and its ABOUT, the tool), filed under its file name (the
// Siril command of the tool, or the app tool's id). Run after adding
// a help file: `node scripts/help-index.mjs`. shared/test/help.test.ts says when it is due.
import { readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "src", "tool", "help");

/** The help files of one directory, by key, in order. */
export function helpFiles(directory) {
  let names;
  try {
    names = readdirSync(join(root, directory));
  } catch {
    return [];
  }
  return names
    .filter((name) => name.endsWith(".ts"))
    .map((name) => name.slice(0, -3))
    .sort();
}

export function indexSource() {
  const lines = [
    "// Written by `node scripts/help-index.mjs` from the files of siril/ and app/: not to be edited by hand.",
    'import type { AboutIndex, HelpIndex } from "./help.ts";',
  ];
  const keys = [];
  const abouts = [];
  for (const directory of ["siril", "app"]) {
    for (const key of helpFiles(directory)) {
      // (a Siril command can be a word of the language: the import has a name of its own)
      const name = `help_${key}`;
      lines.push(`import * as ${name} from "./${directory}/${key}.ts";`);
      keys.push(`  ${key}: ${name}.HELP,`);
      abouts.push(`  ${key}: ${name}.ABOUT,`);
    }
  }
  lines.push("", 'export { COMMON_HELP } from "./common/shared.ts";', "", "/** The help of every tool that has some, by helpKey. */");
  lines.push("export const HELP_INDEX: HelpIndex = {", ...keys, "};", "");
  lines.push("/** What every tool is, by helpKey. */", "export const ABOUT_INDEX: AboutIndex = {", ...abouts, "};", "");
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(root, "index.ts"), indexSource());
  console.log(`wrote ${join(root, "index.ts")}`);
}
