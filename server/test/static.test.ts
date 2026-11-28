import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { test } from "node:test";
import { resolveStatic, staticCandidate } from "../src/static.ts";

const dir = mkdtempSync(join(tmpdir(), "ib-static-"));
const web = join(dir, "web");
mkdirSync(web);
writeFileSync(join(web, "index.html"), "<html>");
writeFileSync(join(web, "main.js"), "1");
writeFileSync(join(dir, "secret.txt"), "no");

test("serves files, falls back to index.html for client routes only", async () => {
  assert.equal(await resolveStatic(web, "/main.js"), join(web, "main.js"));
  assert.equal(await resolveStatic(web, "/"), join(web, "index.html"));
  assert.equal(await resolveStatic(web, "/workflows/12"), join(web, "index.html"));
  assert.equal(await resolveStatic(web, "/missing.js"), undefined);
});

test("never leaves the web directory", async () => {
  assert.equal(await resolveStatic(web, "/../secret.txt"), undefined);
  assert.equal(await resolveStatic(web, "/%2e%2e/secret.txt"), undefined);
});

test("no path leaves the web directory, in the ways of Windows either", () => {
  const inside = "D:\\app\\web";
  assert.equal(staticCandidate(inside, "/main.js", win32), "D:\\app\\web\\main.js");
  assert.equal(staticCandidate(inside, "/assets/../main.js", win32), "D:\\app\\web\\main.js");
  assert.equal(staticCandidate(inside, "/", win32), inside);
  for (const path of [
    "/../secret.txt",
    "/..\\secret.txt",
    "\\..\\secret.txt",
    "//../secret.txt",
    "/assets/..\\..\\secret.txt",
    "/C:/Windows/win.ini",
    "/C:\\Windows\\win.ini",
    "/D:/app/web-other/x",
    "/x\0.js",
  ]) {
    assert.equal(staticCandidate(inside, path, win32), undefined, path);
  }
  // the name of a network share is a path inside like any other: the separators in front are not kept
  assert.equal(staticCandidate(inside, "//server/share/file.txt", win32), "D:\\app\\web\\server\\share\\file.txt");
  assert.equal(staticCandidate(inside, "\\\\server\\share\\file.txt", win32), "D:\\app\\web\\server\\share\\file.txt");
  assert.equal(staticCandidate("/app/web", "/../secret.txt", posix), undefined);
  assert.equal(staticCandidate("/app/web", "//etc/passwd", posix), "/app/web/etc/passwd");
  assert.equal(staticCandidate("/app/web", "/..name.js", posix), "/app/web/..name.js");
});

test("no build yet", async () => {
  assert.equal(await resolveStatic(join(dir, "nope"), "/"), undefined);
});
