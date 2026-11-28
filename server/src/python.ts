// The Python the worker runs in (server/worker): an environment of the app's own, in the configuration
// directory beside the settings, with the few packages the worker's arithmetic needs. It is made the first time
// it is wanted, from whichever Python 3 the system has, and never touches that Python's own packages or Siril's.
import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PYTHON_DIRECTORY } from "@fasterism/shared/configdir";
import { onPath } from "./sirilpath.ts";

/** What the worker imports: installed into the environment when it is made, and again when this list changes. */
export const PYTHON_PACKAGES = ["numpy", "scipy", "astropy", "pillow", "sep", "opencv-python-headless"] as const;

/** The oldest Python the worker's code is written for. */
const MINIMUM = [3, 10] as const;

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The directory of the environment: beside the settings file, whichever that is. */
export function pythonDirectory(settingsPath: string): string {
  return join(dirname(settingsPath), PYTHON_DIRECTORY);
}

/** The Python of the environment in `directory`. */
export function environmentPython(directory: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? join(directory, "Scripts", "python.exe") : join(directory, "bin", "python");
}

function run(program: string, args: readonly string[], timeout: number): Promise<{ readonly ok: boolean; readonly output: string }> {
  return new Promise((resolve) => {
    execFile(program, [...args], { timeout, windowsHide: true, maxBuffer: 16 << 20 }, (error, stdout, stderr) => {
      resolve({ ok: error === null, output: `${stdout}\n${stderr}`.trim() });
    });
  });
}

/** A Python 3 of the system that is new enough to make the environment with: PYTHON if it names one, else the first found. */
export async function systemPython(env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const named = env["FASTERISM_PYTHON"];
  const places = [
    ...(named === undefined ? [] : [named]),
    ...["python3.13", "python3.12", "python3.11", "python3.10", "python3", "python"].flatMap((name) => onPath(name, env) ?? []),
    "/opt/homebrew/bin/python3",
    "/usr/local/bin/python3",
    "/usr/bin/python3",
  ];
  for (const candidate of [...new Set(places)]) {
    if (!isFile(candidate)) continue;
    const said = await run(candidate, ["-c", "import sys; print(sys.version_info[0], sys.version_info[1])"], 20_000);
    const [major, minor] = said.output.split(/\s+/).map(Number);
    if (said.ok && major === MINIMUM[0] && (minor ?? 0) >= MINIMUM[1]) return candidate;
  }
  return undefined;
}

export class PythonError extends Error {
  override readonly name = "PythonError";
}

/** The packages the environment in `directory` was last given, as a line of text; "" for none. */
const stampFile = (directory: string): string => join(directory, "fasterism-packages.txt");
const STAMP = PYTHON_PACKAGES.join(" ");

/** Whether the environment in `directory` is there with every package the worker needs. */
export async function pythonReady(directory: string): Promise<boolean> {
  if (!isFile(environmentPython(directory))) return false;
  try {
    return (await readFile(stampFile(directory), "utf8")).trim() === STAMP;
  } catch {
    return false;
  }
}

const making = new Map<string, Promise<string>>();

/**
 * The Python of the environment in `directory`, made first if it is not there or lacks a package: a minute or
 * two the first time, and needs the network for the packages. Asked for by several at once, it is made once.
 * Throws PythonError with what to do when the system has no Python to make it with, or pip fails.
 */
export function ensurePython(directory: string, say: (message: string) => void = () => undefined): Promise<string> {
  let pending = making.get(directory);
  if (!pending) {
    pending = make(directory, say).finally(() => making.delete(directory));
    making.set(directory, pending);
  }
  return pending;
}

async function make(directory: string, say: (message: string) => void): Promise<string> {
  const python = environmentPython(directory);
  if (await pythonReady(directory)) return python;
  if (!isFile(python)) {
    const system = await systemPython();
    if (system === undefined)
      throw new PythonError(
        `No Python ${MINIMUM[0]}.${MINIMUM[1]} or newer was found on this computer. Install one (python.org, or your system's package manager) and start the app again; or name one in the FASTERISM_PYTHON environment variable.`,
      );
    say(`Making the app's Python environment in ${directory} (once)`);
    await mkdir(dirname(directory), { recursive: true });
    const made = await run(system, ["-m", "venv", directory], 180_000);
    if (!made.ok || !isFile(python))
      throw new PythonError(`The Python environment could not be made with ${system}: ${made.output.slice(-600)}`);
  }
  say(`Installing ${PYTHON_PACKAGES.join(", ")} into the app's Python environment`);
  const installed = await run(python, ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", ...PYTHON_PACKAGES], 900_000);
  if (!installed.ok)
    throw new PythonError(`The worker's Python packages could not be installed (is the network there?): ${installed.output.slice(-600)}`);
  await writeFile(stampFile(directory), `${STAMP}\n`);
  return python;
}
