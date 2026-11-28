// Fasterism is Siril's: nothing of it names the program its users may have come from, nor that program's own
// tools, in its code, its help, its documents or the guidance an assistant reads (CLAUDE.md, docs/brand/README.md).
// This test reads every text file of the repository that is ours and fails on such a name, so that one cannot
// creep back in through a comment, a help text or a knowledge card.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const FOLDERS = [
  "shared/src",
  "shared/test",
  "server/src",
  "server/test",
  "server/worker",
  "web/src",
  "scripts",
  "knowledge",
  "docs",
  ".claude",
];
const FILES = ["README.md", "CLAUDE.md"];
const TEXT = new Set([".ts", ".mjs", ".js", ".py", ".md", ".html", ".scss", ".css", ".json"]);
/** The names that must not appear: the program, its own file format and scripting language, and its tools named after it. */
const FORBIDDEN =
  /pixinsight|\bxisf\b|\bpjsr\b|\bMARS\b|DynamicBackgroundExtraction|MultiscaleGradientCorrection|BackgroundNeutralization|LinearFit\b|SubframeSelector|ImageIntegration|StarAlignment|LocalNormalization|CurvesTransformation|HistogramTransformation/;
const THIS = fileURLToPath(import.meta.url);

function* files(folder: string): Generator<string> {
  for (const name of readdirSync(folder)) {
    if (name === "node_modules" || name === "dist" || name === ".angular") continue;
    const path = join(folder, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (TEXT.has(extname(name)) && path !== THIS) yield path;
  }
}

test("nothing of the repository names the program its users may have come from, or its tools", () => {
  const found: string[] = [];
  const paths = [...FOLDERS.flatMap((folder) => [...files(join(root, folder))]), ...FILES.map((file) => join(root, file))];
  for (const path of paths) {
    readFileSync(path, "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (FORBIDDEN.test(line)) found.push(`${relative(root, path)}:${index + 1}: ${line.trim().slice(0, 120)}`);
      });
  }
  assert.deepEqual(found, []);
});
