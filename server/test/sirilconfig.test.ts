// The configuration file the app runs Siril with (src/sirilconfig.ts): reading and setting a value of an ini
// text, which of the user's own Siril configurations is the newest, and the app's own file with the StarNet it
// names. Everything here is in temporary directories, a home folder for the user among them: nothing of this
// machine's own Siril configuration is read or written, and no Siril is started.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import { SIRIL_INI_FILE } from "@fasterism/shared/configdir";
import { configuredStarnet, ensureSirilIni, iniValue, sirilIniPath, userSirilIni, withIniValue } from "../src/sirilconfig.ts";

const INI = [
  "# written by Siril",
  "[core]",
  "extension=.fit",
  "starnet_exe=/opt/starnet/run",
  "starnet_weights=",
  "mem_ratio = 0.9",
  "",
  "[astrometry]",
  "extension=.wcs",
  "default_obscode=",
  "",
  "[gui]",
  "theme=0",
  "",
].join("\n");

test("a value is read by its key in its group, and only there", () => {
  assert.equal(iniValue(INI, "core", "extension"), ".fit");
  assert.equal(iniValue(INI, "astrometry", "extension"), ".wcs");
  assert.equal(iniValue(INI, "core", "starnet_exe"), "/opt/starnet/run");
  assert.equal(iniValue(INI, "gui", "theme"), "0");
  // a key that is not there, not in that group, or there with nothing: none
  assert.equal(iniValue(INI, "core", "theme"), undefined);
  assert.equal(iniValue(INI, "gui", "extension"), undefined);
  assert.equal(iniValue(INI, "core", "starnet_weights"), undefined);
  assert.equal(iniValue(INI, "astrometry", "default_obscode"), undefined);
  // a group that is not there, and a text with no groups at all
  assert.equal(iniValue(INI, "photometry", "gain"), undefined);
  assert.equal(iniValue("extension=.fit\n", "core", "extension"), undefined);
  assert.equal(iniValue("", "core", "extension"), undefined);
  // a key is a whole key: one that only begins or ends like it is another
  assert.equal(iniValue(INI, "core", "starnet"), undefined);
  assert.equal(iniValue(INI, "core", "exe"), undefined);
  assert.equal(iniValue(INI, "cor", "extension"), undefined);
  // the value is everything after the first "=", without the spaces around it; Windows line ends are line ends
  assert.equal(iniValue("[core]\r\nswap_dir=C:\\Users\\A B\\swap  \r\nextension=.fit\r\n", "core", "swap_dir"), "C:\\Users\\A B\\swap");
  assert.equal(iniValue("[core]\r\nextension=.fit\r\n[gui]\r\ntheme=1\r\n", "gui", "theme"), "1");
  assert.equal(iniValue("[core]\ncopyright=a=b=c\n", "core", "copyright"), "a=b=c");
  // (the first of a key given twice)
  assert.equal(iniValue("[core]\nextension=.fit\nextension=.fits\n", "core", "extension"), ".fit");
});

test("a value is changed in place, added to its group, or added with its group; everything else stays as it is", () => {
  // changed where it is: the same lines but that one, comments and the other groups with their own keys of that name too
  const changed = withIniValue(INI, "core", "extension", ".fits");
  assert.deepEqual(
    changed.split("\n"),
    INI.split("\n").map((line, at) => (at === 2 ? "extension=.fits" : line)),
  );
  assert.equal(iniValue(changed, "core", "extension"), ".fits");
  assert.equal(iniValue(changed, "astrometry", "extension"), ".wcs");
  const inner = withIniValue(INI, "astrometry", "extension", ".axy");
  assert.equal(iniValue(inner, "core", "extension"), ".fit");
  assert.equal(iniValue(inner, "astrometry", "extension"), ".axy");
  assert.equal(inner.split("\n").length, INI.split("\n").length);
  // an empty value gets one
  assert.equal(iniValue(withIniValue(INI, "core", "starnet_weights", "/w.pb"), "core", "starnet_weights"), "/w.pb");
  assert.equal(withIniValue(INI, "core", "starnet_weights", "/w.pb").split("\n").length, INI.split("\n").length);

  // a key the group has not: one line more, in that group, and nothing else touched
  const added = withIniValue(INI, "gui", "font_scale", "100");
  assert.equal(iniValue(added, "gui", "font_scale"), "100");
  assert.equal(iniValue(added, "core", "font_scale"), undefined);
  assert.deepEqual(
    added.split("\n").filter((line) => line !== "font_scale=100"),
    INI.split("\n"),
  );
  const first = withIniValue(INI, "core", "wd", "/data");
  assert.equal(iniValue(first, "core", "wd"), "/data");
  assert.equal(iniValue(first, "astrometry", "wd"), undefined);
  for (const [section, key, value] of [
    ["core", "extension", ".fit"],
    ["core", "starnet_exe", "/opt/starnet/run"],
    ["astrometry", "extension", ".wcs"],
    ["gui", "theme", "0"],
  ] as const)
    assert.equal(iniValue(first, section, key), value);

  // a group that is not there is added at the end, after one empty line, whatever the text ended with
  for (const text of [INI, INI.trimEnd(), `${INI}\n\n\n`]) {
    const grouped = withIniValue(text, "photometry", "gain", "2.3");
    assert.equal(grouped, `${INI.trimEnd()}\n\n[photometry]\ngain=2.3\n`);
    assert.equal(iniValue(grouped, "photometry", "gain"), "2.3");
  }
  // and what was set is what is read back, set again or not
  const twice = withIniValue(withIniValue(INI, "photometry", "gain", "2.3"), "photometry", "gain", "1.1");
  assert.equal(iniValue(twice, "photometry", "gain"), "1.1");
  assert.equal(twice.match(/gain=/g)?.length, 1);
  // a text with nothing in it
  assert.equal(iniValue(withIniValue("", "core", "extension", ".fit"), "core", "extension"), ".fit");
});

/** What the command line program of StarNet is called: the name `ensureSirilIni` looks for on the PATH. */
const PROGRAM = "starnet2";

/** A folder with a file of that content at each relative path. */
function tree(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "fasterism-sirilconfig-"));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

test("the user's own Siril configuration is the newest one of where Siril keeps it on each system", () => {
  // macOS: the application's own folder first
  const mac = tree({
    "Library/Application Support/org.siril.Siril/siril/config.1.2.ini": "",
    "Library/Application Support/org.siril.Siril/siril/config.1.4.ini": "",
    "Library/Application Support/org.siril.Siril/siril/config.1.4.ini.bak": "",
    "Library/Application Support/org.siril.Siril/siril/notes.txt": "",
    "Library/Application Support/siril/config.1.6.ini": "",
  });
  assert.equal(userSirilIni("darwin", {}, mac), join(mac, "Library", "Application Support", "org.siril.Siril", "siril", "config.1.4.ini"));
  const plain = tree({ "Library/Application Support/siril/config.ini": "" });
  assert.equal(userSirilIni("darwin", {}, plain), join(plain, "Library", "Application Support", "siril", "config.ini"));

  // Linux: $XDG_CONFIG_HOME or ~/.config, then where a Flatpak keeps it; the versions are numbers (1.10 is after 1.4)
  const linux = tree({
    ".config/siril/config.1.4.ini": "",
    ".config/siril/config.1.9.ini": "",
    ".config/siril/config.1.10.ini": "",
    "elsewhere/siril/config.1.2.ini": "",
    ".var/app/org.siril.Siril/config/siril/config.1.4.ini": "",
  });
  assert.equal(userSirilIni("linux", {}, linux), join(linux, ".config", "siril", "config.1.10.ini"));
  assert.equal(
    userSirilIni("linux", { XDG_CONFIG_HOME: join(linux, "elsewhere") }, linux),
    join(linux, "elsewhere", "siril", "config.1.2.ini"),
  );
  // (a folder with no configuration in it is passed over)
  assert.equal(
    userSirilIni("linux", { XDG_CONFIG_HOME: join(linux, "nowhere") }, linux),
    join(linux, ".var", "app", "org.siril.Siril", "config", "siril", "config.1.4.ini"),
  );

  // Windows: %LOCALAPPDATA%, or where that is in the home folder
  const windows = tree({ "AppData/Local/siril/config.1.4.ini": "", "Other/siril/config.1.4.ini": "" });
  assert.equal(userSirilIni("win32", {}, windows), join(windows, "AppData", "Local", "siril", "config.1.4.ini"));
  assert.equal(userSirilIni("win32", { LOCALAPPDATA: join(windows, "Other") }, windows), join(windows, "Other", "siril", "config.1.4.ini"));

  // someone who has never run Siril has none
  const fresh = tree({});
  for (const platform of ["darwin", "linux", "win32"] as const) assert.equal(userSirilIni(platform, {}, fresh), undefined);
  // (the macOS folders are not looked into on Linux)
  assert.equal(userSirilIni("linux", {}, mac), undefined);
});

/**
 * Until the test ends, the user's home folder is `home` to whoever asks the system for it, and the PATH is
 * `path`: the Siril configuration and the StarNet that `ensureSirilIni` looks for are then the ones staged
 * here, and nothing of this machine's user is read.
 */
function withUser(t: TestContext, home: string, path: readonly string[] = []): void {
  const names = ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "LOCALAPPDATA", "PATH"] as const;
  const before = names.map((name) => [name, process.env[name]] as const);
  t.after(() => {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env["HOME"] = home;
  process.env["USERPROFILE"] = home;
  delete process.env["XDG_CONFIG_HOME"];
  delete process.env["LOCALAPPDATA"];
  process.env["PATH"] = path.join(delimiter);
}

/** Where Siril keeps its configuration in a home folder on this system, as a path relative to it. */
const OWN =
  process.platform === "darwin"
    ? "Library/Application Support/org.siril.Siril/siril/config.1.4.ini"
    : process.platform === "win32"
      ? "AppData/Local/siril/config.1.4.ini"
      : ".config/siril/config.1.4.ini";

/** The StarNet `ensureSirilIni` falls back on when none is named and none is on the PATH: where its installer puts it, if it is there on this machine. */
const INSTALLED_STARNET = ["/usr/local/bin", "/opt/homebrew/bin"]
  .map((directory) => `${directory}/${PROGRAM}`)
  .find((candidate) => existsSync(candidate));

test("the app's own configuration is beside the settings, and the StarNet it names counts only if it is there", async () => {
  const root = tree({ "config/siril.ini": INI, [`bin/${PROGRAM}`]: "" });
  const settings = join(root, "config", "settings.json");
  assert.equal(sirilIniPath(settings), join(root, "config", SIRIL_INI_FILE));
  assert.equal(sirilIniPath(settings), join(root, "config", "siril.ini"));

  assert.equal(await configuredStarnet(sirilIniPath(settings)), undefined);
  writeFileSync(sirilIniPath(settings), withIniValue(INI, "core", "starnet_exe", join(root, "bin", PROGRAM)));
  assert.equal(await configuredStarnet(sirilIniPath(settings)), join(root, "bin", PROGRAM));
  // none named, and no configuration at all
  writeFileSync(sirilIniPath(settings), "[core]\nextension=.fit\n");
  assert.equal(await configuredStarnet(sirilIniPath(settings)), undefined);
  assert.equal(await configuredStarnet(join(root, "config", "nothing.ini")), undefined);
});

test("for someone who has no Siril configuration the app's is a few lines of its own, with the StarNet on the PATH", async (t) => {
  const root = tree({ [`bin/${PROGRAM}`]: "" });
  withUser(t, join(root, "home"), [join(root, "empty"), join(root, "bin")]);
  assert.equal(userSirilIni(), undefined);
  const path = join(root, "made", "later", "siril.ini");
  assert.equal(await ensureSirilIni(path), path);
  const text = readFileSync(path, "utf8");
  assert.equal(iniValue(text, "core", "extension"), ".fit");
  assert.equal(iniValue(text, "core", "starnet_exe"), join(root, "bin", PROGRAM));
  assert.equal(await configuredStarnet(path), join(root, "bin", PROGRAM));
  // again: it is there, and nothing more is to be done to it
  await ensureSirilIni(path);
  assert.equal(readFileSync(path, "utf8"), text);

  // a configuration that names a StarNet is left as it is, byte for byte: the one on the PATH does not take its place
  writeFileSync(path, INI);
  await ensureSirilIni(path);
  assert.equal(readFileSync(path, "utf8"), INI);

  // one that names none is given the one on the PATH, and nothing else of it is changed
  writeFileSync(path, withIniValue(INI, "core", "starnet_exe", ""));
  await ensureSirilIni(path);
  const given = readFileSync(path, "utf8");
  assert.equal(iniValue(given, "core", "starnet_exe"), join(root, "bin", PROGRAM));
  assert.equal(given.match(/^starnet_exe=/gm)?.length, 1);
  assert.deepEqual(
    given.split("\n").filter((line) => !line.startsWith("starnet_exe=")),
    INI.split("\n").filter((line) => !line.startsWith("starnet_exe=")),
  );

  // with none on the PATH either, only one where StarNet's installer puts it is found (on a machine that has it)
  process.env["PATH"] = join(root, "empty");
  const bare = "[core]\nextension=.fit\n";
  writeFileSync(path, bare);
  await ensureSirilIni(path);
  assert.equal(iniValue(readFileSync(path, "utf8"), "core", "starnet_exe"), INSTALLED_STARNET);
  if (INSTALLED_STARNET === undefined) assert.equal(readFileSync(path, "utf8"), bare);
});

test("the app's configuration starts as a copy of the user's own, and follows what they set up there later; theirs is never written", async (t) => {
  const theirs = [
    "[core]",
    "extension=.fits",
    "mem_ratio=0.5",
    "starnet_exe=/their/starnet",
    "catalogue_gaia_astro=/their/gaia_astrometric.dat",
    "",
    "[gui]",
    "theme=1",
    "",
  ].join("\n");
  const root = tree({ [`home/${OWN}`]: theirs, [`bin/${PROGRAM}`]: "" });
  const own = join(root, "home", ...OWN.split("/"));
  withUser(t, join(root, "home"), [join(root, "bin")]);
  assert.equal(userSirilIni(), own);

  // made from theirs, whole: what they set up comes along, their StarNet before any on the PATH
  const path = join(root, "config", "siril.ini");
  await ensureSirilIni(path);
  assert.equal(readFileSync(path, "utf8"), theirs);

  // what the app's has of its own stays; what it lacks and they have of StarNet and the catalogues is taken over, and nothing else
  const kept = "[core]\nextension=.fit\nstarnet_exe=/the/apps/starnet\nwd=/data\n";
  writeFileSync(path, kept);
  await ensureSirilIni(path);
  const followed = readFileSync(path, "utf8");
  assert.equal(iniValue(followed, "core", "starnet_exe"), "/the/apps/starnet");
  assert.equal(iniValue(followed, "core", "extension"), ".fit");
  assert.equal(iniValue(followed, "core", "wd"), "/data");
  assert.equal(iniValue(followed, "core", "catalogue_gaia_astro"), "/their/gaia_astrometric.dat");
  assert.equal(iniValue(followed, "core", "mem_ratio"), undefined);
  assert.equal(iniValue(followed, "gui", "theme"), undefined);

  // set up in their Siril after the copy was made: seen the next time
  writeFileSync(own, withIniValue(theirs, "core", "catalogue_gaia_photo", "/their/gaia_photometric.dat"));
  await ensureSirilIni(path);
  assert.equal(iniValue(readFileSync(path, "utf8"), "core", "catalogue_gaia_photo"), "/their/gaia_photometric.dat");
  assert.equal(iniValue(readFileSync(path, "utf8"), "core", "starnet_exe"), "/the/apps/starnet");
  // a StarNet they name, where the app's names none, before the one on the PATH
  writeFileSync(path, "[core]\nextension=.fit\n");
  await ensureSirilIni(path);
  assert.equal(iniValue(readFileSync(path, "utf8"), "core", "starnet_exe"), "/their/starnet");

  // and theirs is as they left it
  assert.equal(readFileSync(own, "utf8"), withIniValue(theirs, "core", "catalogue_gaia_photo", "/their/gaia_photometric.dat"));
});
