import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { renameOver, writeFileAtomic } from "../src/atomicwrite.ts";

const dir = mkdtempSync(join(tmpdir(), "fasterism-atomic-"));

/** A file-system error as Node makes them. */
function errno(code: string): Error {
  return Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
}

test("a file is replaced whole, and nothing is left beside it, written or failed", async () => {
  const path = join(dir, "settings.json");
  await writeFileAtomic(path, "one");
  await writeFileAtomic(path, "two");
  await writeFileAtomic(path, "three ✓", { durable: false });
  assert.equal(readFileSync(path, "utf8"), "three ✓");
  assert.deepEqual(readdirSync(dir), ["settings.json"]);

  // a target that cannot be replaced (it is a folder with something in it): the old stays, the new is cleaned up
  mkdirSync(join(dir, "folder"));
  writeFileSync(join(dir, "folder", "inside"), "");
  await assert.rejects(writeFileAtomic(join(dir, "folder"), "text"));
  assert.deepEqual(readdirSync(dir).sort(), ["folder", "settings.json"]);
  await assert.rejects(writeFileAtomic(join(dir, "nowhere", "file"), "text"), { code: "ENOENT" });
});

test("what is written is synced to the disk before it takes the place of the old file, unless the file is one that can be made again", async (t) => {
  const done: string[] = [];
  const realOpen = fs.open;
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const file = await realOpen(...args);
    const sync = file.sync.bind(file);
    file.sync = () => {
      done.push("sync");
      return sync();
    };
    return file;
  });
  const realRename = fs.rename;
  t.mock.method(fs, "rename", (...args: Parameters<typeof fs.rename>) => {
    done.push("rename");
    return realRename(...args);
  });
  // (what the module imported by name is the built-in module's own export, which follows the mock only when told to)
  syncBuiltinESMExports();
  try {
    await writeFileAtomic(join(dir, "document.workflow"), "content");
    assert.deepEqual(done, ["sync", "rename"]);
    done.length = 0;
    await writeFileAtomic(join(dir, "hashes.json"), "{}", { durable: false });
    assert.deepEqual(done, ["rename"]);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("on Windows a rename that is refused while another program holds the file is tried again; elsewhere, and for other reasons, it fails at once", async () => {
  const attempts = (failures: readonly string[]): { rename(from: string, to: string): Promise<void>; made: number } => {
    const state = {
      made: 0,
      rename(): Promise<void> {
        const code = failures[state.made++];
        return code === undefined ? Promise.resolve() : Promise.reject(errno(code));
      },
    };
    return state;
  };
  const delaysMs = [1, 1, 1];

  const held = attempts(["EPERM", "EBUSY", "EACCES"]);
  await renameOver("a", "b", { platform: "win32", rename: held.rename, delaysMs });
  assert.equal(held.made, 4);

  // held for longer than it is waited for: the last refusal is the error
  const stuck = attempts(["EPERM", "EPERM", "EPERM", "EBUSY", "EPERM"]);
  await assert.rejects(renameOver("a", "b", { platform: "win32", rename: stuck.rename, delaysMs }), { code: "EBUSY" });
  assert.equal(stuck.made, 4);

  const missing = attempts(["ENOENT"]);
  await assert.rejects(renameOver("a", "b", { platform: "win32", rename: missing.rename, delaysMs }), { code: "ENOENT" });
  assert.equal(missing.made, 1);

  for (const platform of ["darwin", "linux"] as const) {
    const refused = attempts(["EPERM"]);
    await assert.rejects(renameOver("a", "b", { platform, rename: refused.rename, delaysMs }), { code: "EPERM" });
    assert.equal(refused.made, 1);
  }
});
