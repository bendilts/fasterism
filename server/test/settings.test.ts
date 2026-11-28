import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { defaultSettings, SETTINGS_VERSION } from "@fasterism/shared/settings";
import { listDirectories, OutsideRootError } from "../src/directories.ts";
import { loadSettings, saveSettings, SettingsFileError } from "../src/settingsfile.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "ib-settings-")));

test("no settings file means default settings; saved settings load back", async () => {
  const path = join(dir, "config", "nested", "settings.json");
  assert.deepEqual(await loadSettings(path), defaultSettings());
  const settings = { ...defaultSettings(), homeDirectory: dir };
  await saveSettings(path, settings);
  await saveSettings(path, settings);
  assert.deepEqual(await loadSettings(path), settings);
  assert.deepEqual(readdirSync(dirname(path)), ["settings.json"]);
});

test("loading reports what is wrong with a settings file", async () => {
  const notJson = join(dir, "notjson.json");
  writeFileSync(notJson, "{ nope");
  await assert.rejects(loadSettings(notJson), /is not a valid settings file:\n {2}not JSON: /);

  const fromTheFuture = join(dir, "future.json");
  writeFileSync(fromTheFuture, JSON.stringify({ ...defaultSettings(), version: 99 }));
  await assert.rejects(loadSettings(fromTheFuture), (err) => {
    assert.ok(err instanceof SettingsFileError);
    assert.deepEqual(err.errors, [`settings.version is 99, newer than this version of the app understands (${SETTINGS_VERSION})`]);
    return true;
  });
});

test("listing a folder gives its visible subfolders and files, sorted, and its parent", async () => {
  const root = join(dir, "tree");
  for (const name of ["lights 10", "lights 2", "Darks", ".hidden"]) mkdirSync(join(root, name), { recursive: true });
  for (const name of ["notes.txt", "frame 10.fit", "frame 9.fit", ".DS_Store"]) writeFileSync(join(root, name), "");
  symlinkSync(join(root, "Darks"), join(root, "link"));
  assert.deepEqual(await listDirectories(root), {
    path: root,
    parent: dir,
    directories: ["Darks", "lights 2", "lights 10", "link"].map((name) => ({ name, path: join(root, name) })),
    files: ["frame 9.fit", "frame 10.fit", "notes.txt"],
  });
  // above the root there is nothing, except on Windows, where there are the other drives (the empty path)
  assert.equal((await listDirectories("/")).parent, process.platform === "win32" ? "" : null);
  // the top of the file system is the path that is empty: where there are no drives, another name for the root
  if (process.platform !== "win32") assert.deepEqual(await listDirectories(""), await listDirectories("/"));
  await assert.rejects(listDirectories("", root), OutsideRootError);
  await assert.rejects(listDirectories(join(root, "missing")), { code: "ENOENT" });
  await assert.rejects(listDirectories("relative"), TypeError);
});

test("a listing confined to a root stops at that root", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-root-")));
  mkdirSync(join(root, "lights", "night 1"), { recursive: true });
  mkdirSync(`${root}-sibling`);

  assert.equal((await listDirectories(root, root)).parent, null);
  assert.equal((await listDirectories(`${root}/`, root)).parent, null);
  assert.deepEqual(await listDirectories(join(root, "lights"), root), {
    path: join(root, "lights"),
    parent: root,
    directories: [{ name: "night 1", path: join(root, "lights", "night 1") }],
    files: [],
  });
  await assert.rejects(listDirectories(dirname(root), root), OutsideRootError);
  await assert.rejects(listDirectories(`${root}-sibling`, root), OutsideRootError);
  await assert.rejects(listDirectories(join(root, "lights", "..", ".."), root), OutsideRootError);
});
