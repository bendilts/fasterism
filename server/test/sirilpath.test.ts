// Which Siril the app runs (src/sirilpath.ts): the program a value of the setting stands for, on every system's
// layout of an installation, the default where the setting names none, and what a Siril says its version is.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { defaultSettings } from "@fasterism/shared/settings";
import { saveSettings } from "../src/settingsfile.ts";
import {
  defaultSirilBinary,
  executableAt,
  executableExists,
  executableFor,
  fallbackExecutable,
  MINIMUM_SIRIL,
  onPath,
  sirilExecutable,
  sirilVersion,
  versionAtLeast,
} from "../src/sirilpath.ts";

/** A folder with an empty file at each of `files` (relative paths). */
function tree(files: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), "fasterism-sirilpath-"));
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}

test("the Siril setting may name the command line program, the application, or the folder it is installed in", () => {
  // macOS: the bundle, or the folder that holds it
  const mac = tree(["Applications/Siril.app/Contents/MacOS/siril-cli", "Applications/Siril.app/Contents/MacOS/siril"]);
  const cli = join(mac, "Applications", "Siril.app", "Contents", "MacOS", "siril-cli");
  assert.equal(executableAt(cli, "darwin"), cli);
  assert.equal(executableAt(join(mac, "Applications", "Siril.app"), "darwin"), cli);
  assert.equal(executableAt(`${join(mac, "Applications", "Siril.app")}/`, "darwin"), cli);
  assert.equal(executableAt(join(mac, "Applications"), "darwin"), cli);
  // the windowed program was picked: the command line program is its neighbour
  assert.equal(executableAt(join(mac, "Applications", "Siril.app", "Contents", "MacOS", "siril"), "darwin"), cli);

  // Windows: the installation folder, its bin, or either program in it
  const windows = tree(["Siril/bin/siril-cli.exe", "Siril/bin/siril.exe"]);
  const exe = join(windows, "Siril", "bin", "siril-cli.exe");
  assert.equal(executableAt(join(windows, "Siril"), "win32"), exe);
  assert.equal(executableAt(join(windows, "Siril", "bin"), "win32"), exe);
  assert.equal(executableAt(exe, "win32"), exe);
  assert.equal(executableAt(join(windows, "Siril", "bin", "siril.exe"), "win32"), exe);

  // Linux: a prefix with bin in it, or the directory of the program itself
  const linux = tree(["usr/bin/siril-cli"]);
  assert.equal(executableAt(join(linux, "usr"), "linux"), join(linux, "usr", "bin", "siril-cli"));
  assert.equal(executableAt(join(linux, "usr", "bin"), "linux"), join(linux, "usr", "bin", "siril-cli"));
  // (a layout of another system is not looked for)
  assert.equal(executableAt(join(mac, "Applications"), "linux"), join(mac, "Applications"));
  assert.equal(executableAt(join(linux, "usr"), "darwin"), join(linux, "usr"));

  // a windowed program with no command line program beside it, or any other file, is taken as it is
  const lonely = tree(["bin/siril", "bin/another"]);
  assert.equal(executableAt(join(lonely, "bin", "siril"), "linux"), join(lonely, "bin", "siril"));
  assert.equal(executableAt(join(lonely, "bin", "another"), "linux"), join(lonely, "bin", "another"));
  // a folder with no Siril in it, or nothing at all, is left as it is, for whoever runs it to say so
  assert.equal(executableAt(windows, "win32"), windows);
  assert.equal(executableAt(join(windows, "nothing"), "win32"), join(windows, "nothing"));
  assert.equal(executableExists(exe), true);
  assert.equal(executableExists(join(windows, "Siril")), false);
  assert.equal(executableExists(join(windows, "nothing")), false);
});

test("a program is found on the PATH, in the order of its directories, and with .exe first on Windows", () => {
  const first = tree(["starnet"]);
  const second = tree(["starnet", "siril-cli", "rc-astro.exe", "rc-astro"]);
  const env = { PATH: ["", join(first, "absent"), first, second].join(delimiter) };
  assert.equal(onPath("starnet", env, "linux"), join(first, "starnet"));
  assert.equal(onPath("siril-cli", env, "linux"), join(second, "siril-cli"));
  assert.equal(onPath("rc-astro", env, "linux"), join(second, "rc-astro"));
  assert.equal(onPath("rc-astro", env, "win32"), join(second, "rc-astro.exe"));
  // (a program without the ending is one on Windows too, where there is no other)
  assert.equal(onPath("siril-cli", env, "win32"), join(second, "siril-cli"));
  assert.equal(onPath("nothing", env, "linux"), undefined);
  assert.equal(onPath("starnet", {}, "linux"), undefined);
  // a directory of that name is no program
  const folder = tree(["siril-cli/readme.txt"]);
  assert.equal(onPath("siril-cli", { PATH: folder }, "linux"), undefined);
});

test("with no setting the program is the one SIRIL_BIN names, or else where Siril's installer puts it", async (t) => {
  assert.equal(defaultSirilBinary("darwin", {}), "/Applications/Siril.app/Contents/MacOS/siril-cli");
  assert.equal(defaultSirilBinary("win32", {}), join("C:\\Program Files", "Siril", "bin", "siril-cli.exe"));
  assert.equal(defaultSirilBinary("win32", { ProgramFiles: "D:\\Programs" }), join("D:\\Programs", "Siril", "bin", "siril-cli.exe"));
  // elsewhere: the one on the PATH, or where a package puts it
  const local = tree(["siril-cli"]);
  assert.equal(defaultSirilBinary("linux", { PATH: local }), join(local, "siril-cli"));
  assert.equal(defaultSirilBinary("linux", { PATH: "" }), "/usr/bin/siril-cli");

  const before = process.env["SIRIL_BIN"];
  t.after(() => {
    if (before === undefined) delete process.env["SIRIL_BIN"];
    else process.env["SIRIL_BIN"] = before;
  });
  const named = tree(["elsewhere/siril-cli"]);
  process.env["SIRIL_BIN"] = join(named, "elsewhere", "siril-cli");
  assert.equal(fallbackExecutable(), join(named, "elsewhere", "siril-cli"));
  assert.equal(executableFor(null), join(named, "elsewhere", "siril-cli"));
  delete process.env["SIRIL_BIN"];
  assert.equal(fallbackExecutable(), defaultSirilBinary());

  // the settings: no path is the default, a path is what it stands for on this system
  const settings = join(named, "config", "settings.json");
  assert.equal(await sirilExecutable(settings), executableFor(null));
  const installed = tree(["Siril.app/Contents/MacOS/siril-cli", "bin/siril-cli", "bin/siril-cli.exe"]);
  await saveSettings(settings, { ...defaultSettings(), siril: { ...defaultSettings().siril, path: installed } });
  assert.equal(await sirilExecutable(settings), executableAt(installed));
  assert.notEqual(await sirilExecutable(settings), installed);
  assert.equal(executableFor(join(installed, "nothing")), join(installed, "nothing"));
});

test("versions are compared number by number, not as text", () => {
  assert.equal(versionAtLeast("1.4.4", "1.4.0"), true);
  assert.equal(versionAtLeast("1.4.0", "1.4.0"), true);
  assert.equal(versionAtLeast("1.3.6", "1.4.0"), false);
  assert.equal(versionAtLeast("1.2.6", "1.4.0"), false);
  assert.equal(versionAtLeast("0.99.10", "1.4.0"), false);
  assert.equal(versionAtLeast("2.0.0", "1.4.0"), true);
  // 10 is more than 9, and a part that is not said is 0
  assert.equal(versionAtLeast("1.10.0", "1.9.3"), true);
  assert.equal(versionAtLeast("1.9.3", "1.10.0"), false);
  assert.equal(versionAtLeast("1.4", "1.4.0"), true);
  assert.equal(versionAtLeast("1.4", "1.4.1"), false);
  assert.equal(versionAtLeast("1.5", "1.4.9"), true);
  // what follows the numbers of a version in the making counts for nothing
  assert.equal(versionAtLeast("1.4.0-beta3", "1.4.0"), true);
  assert.equal(versionAtLeast("1.3.9-rc1", "1.4.0"), false);
  assert.equal(versionAtLeast("1.4.4", MINIMUM_SIRIL), true);
  assert.match(MINIMUM_SIRIL, /^\d+\.\d+\.\d+$/);
});

test(
  "what a Siril says its version is; a program that says none, or cannot be run, has none",
  { skip: process.platform === "win32" && "the stand-in for Siril is a shell script" },
  async () => {
    const root = tree([]);
    const standIn = (name: string, ...lines: string[]): string => {
      const path = join(root, name);
      writeFileSync(path, ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 });
      chmodSync(path, 0o755);
      return path;
    };
    assert.equal(await sirilVersion(standIn("plain", 'echo "siril 1.4.4"')), "1.4.4");
    // only when asked for it, and wherever it is said
    assert.equal(await sirilVersion(standIn("asked", '[ "$1" = "--version" ] && echo "siril 1.4.4"')), "1.4.4");
    assert.equal(await sirilVersion(standIn("stderr", 'echo "Siril 1.5.0-beta1" >&2')), "1.5.0-beta1");
    assert.equal(await sirilVersion(standIn("short", 'echo "This is siril 1.4"; exit 1')), "1.4");
    assert.equal(await sirilVersion(standIn("other", 'echo "v22.18.0"')), undefined);
    assert.equal(await sirilVersion(standIn("silent", "exit 0")), undefined);
    assert.equal(await sirilVersion(join(root, "nothing")), undefined);
  },
);
