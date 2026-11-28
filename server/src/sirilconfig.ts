// The configuration file the app runs Siril with: its own, beside the settings, so that nothing the app does
// (the working directory it sets, a preference a command changes) reaches the Siril the user works in. It
// starts as a copy of the user's own Siril configuration where there is one, which brings along what they have
// set up there and the app relies on: where StarNet is, their star catalogues, their memory limits.
import { existsSync, readdirSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { SIRIL_INI_FILE } from "@fasterism/shared/configdir";
import { onPath } from "./sirilpath.ts";

/** The app's Siril configuration file: beside the settings file, whichever that is. */
export function sirilIniPath(settingsPath: string): string {
  return join(dirname(settingsPath), SIRIL_INI_FILE);
}

/** The directories Siril keeps its own configuration in, on each system. */
function userConfigDirectories(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  if (platform === "darwin")
    return [
      join(home, "Library", "Application Support", "org.siril.Siril", "siril"),
      join(home, "Library", "Application Support", "siril"),
    ];
  if (platform === "win32") return [join(env["LOCALAPPDATA"] ?? join(home, "AppData", "Local"), "siril")];
  return [join(env["XDG_CONFIG_HOME"] ?? join(home, ".config"), "siril"), join(home, ".var", "app", "org.siril.Siril", "config", "siril")];
}

/** The user's own Siril configuration file: the newest `config.<version>.ini` of those directories, if there is one. */
export function userSirilIni(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string | undefined {
  for (const directory of userConfigDirectories(platform, env, home)) {
    let names: string[];
    try {
      names = readdirSync(directory);
    } catch {
      continue;
    }
    const found = names
      .filter((name) => /^config(\.[\d.]+)?\.ini$/.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const newest = found.at(-1);
    if (newest !== undefined) return join(directory, newest);
  }
  return undefined;
}

/** The value of `key` in the `[section]` of an ini text; undefined if it is not there or empty. */
export function iniValue(text: string, section: string, key: string): string | undefined {
  let within = false;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^\[(.+)\]\s*$/.exec(line);
    if (heading) within = heading[1] === section;
    else if (within && line.startsWith(`${key}=`)) return line.slice(key.length + 1).trim() || undefined;
  }
  return undefined;
}

/** The ini text with `key` of `[section]` set to `value`: the line changed, or added to the section, or the section added. */
export function withIniValue(text: string, section: string, key: string, value: string): string {
  const lines = text.split(/\r?\n/);
  let start = -1;
  let end = lines.length;
  for (let at = 0; at < lines.length; at++) {
    const heading = /^\[(.+)\]\s*$/.exec(lines[at] ?? "");
    if (!heading) continue;
    if (heading[1] === section) start = at;
    else if (start >= 0 && at > start) {
      end = at;
      break;
    }
  }
  if (start < 0) return `${text.replace(/\s*$/, "")}\n\n[${section}]\n${key}=${value}\n`;
  for (let at = start + 1; at < end; at++) {
    if ((lines[at] ?? "").startsWith(`${key}=`)) {
      lines[at] = `${key}=${value}`;
      return lines.join("\n");
    }
  }
  lines.splice(start + 1, 0, `${key}=${value}`);
  return lines.join("\n");
}

/**
 * What the user sets up in their own Siril and the app's copy should have too, whenever it is set there: where
 * StarNet is, and their star catalogues. Read from their configuration each time, so that what they set up
 * after the copy was made is seen all the same.
 */
const FOLLOWED: readonly (readonly [section: string, key: string])[] = [
  ["core", "starnet_exe"],
  ["core", "starnet_weights"],
  ["core", "catalogue_gaia_astro"],
  ["core", "catalogue_gaia_photo"],
  ["core", "asnet_dir"],
];

/**
 * The app's Siril configuration file, made first if it is not there: from the user's own where there is one,
 * else a few lines. What the user's own names of StarNet and the catalogues is taken over where the app's has
 * none (`FOLLOWED`); and where neither names a StarNet and one is on the PATH or where its installer puts it,
 * that one is written into it, so that star removal works without a visit to Siril's preferences.
 */
export async function ensureSirilIni(path: string): Promise<string> {
  const own = userSirilIni();
  if (!existsSync(path)) {
    await mkdir(dirname(path), { recursive: true });
    if (own !== undefined) await copyFile(own, path);
    else await writeFile(path, "[core]\nextension=.fit\nforce_16bit=false\n");
  }
  const before = await readFile(path, "utf8");
  let text = before;
  if (own !== undefined) {
    const theirs = await readFile(own, "utf8").catch(() => "");
    for (const [section, key] of FOLLOWED) {
      const value = iniValue(theirs, section, key);
      if (value !== undefined && iniValue(text, section, key) === undefined) text = withIniValue(text, section, key, value);
    }
  }
  if (iniValue(text, "core", "starnet_exe") === undefined) {
    const starnet =
      onPath("starnet2") ?? ["/usr/local/bin/starnet2", "/opt/homebrew/bin/starnet2"].find((candidate) => existsSync(candidate));
    if (starnet !== undefined) text = withIniValue(text, "core", "starnet_exe", starnet);
  }
  if (text !== before) await writeFile(path, text);
  return path;
}

/** Where the StarNet is that the app's Siril configuration names; undefined for none. */
export async function configuredStarnet(path: string): Promise<string | undefined> {
  try {
    const named = iniValue(await readFile(path, "utf8"), "core", "starnet_exe");
    return named !== undefined && existsSync(named) ? named : undefined;
  } catch {
    return undefined;
  }
}

/** The file of the script StarNet's authors keep for Siril, which the star removal runs (`pyscript StarNet.py`). */
export const STARNET_SCRIPT = "StarNet.py";

/** Where Siril keeps its copy of its scripts repository, on each system (GLib's data directory, `siril-scripts`). */
function scriptRepositories(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  if (platform === "darwin") return [join(home, "Library", "Application Support", "org.siril.Siril", "siril-scripts")];
  if (platform === "win32") return [join(env["LOCALAPPDATA"] ?? join(home, "AppData", "Local"), "siril-scripts")];
  return [
    join(env["XDG_DATA_HOME"] ?? join(home, ".local", "share"), "siril-scripts"),
    join(home, ".var", "app", "org.siril.Siril", "data", "siril-scripts"),
  ];
}

/**
 * Where Siril finds StarNet.py, if it is on this machine: in its copy of the scripts repository (the folder of
 * StarNet's authors, StarNetAstro, or any other one level down) or in one of the script folders the app's Siril
 * configuration names (`script_path`). Undefined for none.
 */
export async function starnetScript(
  ini: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): Promise<string | undefined> {
  const named = iniValue(await readFile(ini, "utf8").catch(() => ""), "gui", "script_path") ?? "";
  const folders = [...scriptRepositories(platform, env, home), ...named.split(";").filter((folder) => folder.trim() !== "")];
  for (const folder of folders) {
    const here = join(folder, STARNET_SCRIPT);
    if (existsSync(here)) return here;
    let entries: string[];
    try {
      entries = readdirSync(folder);
    } catch {
      continue;
    }
    for (const entry of ["StarNetAstro", ...entries.filter((name) => name !== "StarNetAstro")]) {
      const inside = join(folder, entry, STARNET_SCRIPT);
      if (existsSync(inside)) return inside;
    }
  }
  return undefined;
}
