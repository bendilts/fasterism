// Which Siril the app runs: the one the settings name (Settings › Siril), else SIRIL_BIN, else where Siril's
// installer puts it. The settings may name the command line program itself (siril-cli) or the folder Siril is
// installed in (on macOS the Siril.app bundle, or the folder that holds it), which is what a folder chooser can
// pick; the program is then looked for inside it.
import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { delimiter, join } from "node:path";
import { loadSettings } from "./settingsfile.ts";

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** A program of this name on the PATH, if there is one. */
export function onPath(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const names = platform === "win32" ? [`${name}.exe`, name] : [name];
  for (const directory of (env["PATH"] ?? "").split(delimiter)) {
    if (directory === "") continue;
    for (const candidate of names) if (isFile(join(directory, candidate))) return join(directory, candidate);
  }
  return undefined;
}

/** Where Siril's installer puts its command line program, on each system. */
export function defaultSirilBinary(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  if (platform === "darwin") return "/Applications/Siril.app/Contents/MacOS/siril-cli";
  if (platform === "win32") return join(env["ProgramFiles"] ?? "C:\\Program Files", "Siril", "bin", "siril-cli.exe");
  return onPath("siril-cli", env, platform) ?? "/usr/bin/siril-cli";
}

/** Where in an installation folder the command line program may be, on each system. */
function candidates(folder: string, platform: NodeJS.Platform): string[] {
  if (platform === "darwin") {
    const bundle = /\.app[\\/]?$/i.test(folder) ? [folder] : [join(folder, "Siril.app")];
    return bundle.map((app) => join(app, "Contents", "MacOS", "siril-cli"));
  }
  const name = platform === "win32" ? "siril-cli.exe" : "siril-cli";
  return [join(folder, "bin", name), join(folder, name)];
}

/**
 * The program `path` stands for: the command line program beside it when it is Siril's windowed program, itself
 * when it is another file, the program inside it when it is an installation folder that has one. Otherwise
 * `path` as it is, for whoever runs it to say it is not there.
 */
export function executableAt(path: string, platform: NodeJS.Platform = process.platform): string {
  if (isFile(path)) {
    // (the application itself was picked: the command line program is its neighbour)
    const beside = path.replace(/([\\/])siril(\.exe)?$/i, (_, slash: string, exe: string | undefined) => `${slash}siril-cli${exe ?? ""}`);
    return beside !== path && isFile(beside) ? beside : path;
  }
  if (!isDirectory(path)) return path;
  return candidates(path, platform).find(isFile) ?? path;
}

/** The program used when the settings name none. */
export function fallbackExecutable(): string {
  return process.env["SIRIL_BIN"] ?? defaultSirilBinary();
}

/** The program for a path as the settings have it (null: none named). */
export function executableFor(path: string | null): string {
  return executableAt(path ?? fallbackExecutable());
}

/** The Siril the settings in `settingsPath` say the app is to run. */
export async function sirilExecutable(settingsPath: string): Promise<string> {
  return executableFor((await loadSettings(settingsPath)).siril.path);
}

/** Whether there is a file at `path`. */
export function executableExists(path: string): boolean {
  return isFile(path);
}

/** "1.4.4": what the Siril at `binary` says its version is; undefined if it cannot be run or says nothing that reads as one. */
export function sirilVersion(binary: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(binary, ["--version"], { timeout: 20_000, windowsHide: true }, (_error, stdout, stderr) => {
      resolve(/siril\s+(\d+\.\d+(?:\.\d+)?[\w.-]*)/i.exec(`${stdout}\n${stderr}`)?.[1]);
    });
  });
}

/** The oldest Siril the app's commands are written for. */
export const MINIMUM_SIRIL = "1.4.0";

/** Whether version `have` is at least `want`, comparing their numbers part by part. */
export function versionAtLeast(have: string, want: string): boolean {
  const numbers = (text: string): number[] => text.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const [a, b] = [numbers(have), numbers(want)];
  for (let at = 0; at < Math.max(a.length, b.length); at++) {
    const difference = (a[at] ?? 0) - (b[at] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}
