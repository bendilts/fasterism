// The settings file: the JSON text of a settings document (shared/src/settings.ts). It lives outside the
// user's chosen home directory, since that directory is itself a setting.
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { configFile, SETTINGS_FILE } from "@fasterism/shared/configdir";
import { defaultSettings, parseSettings, serializeSettings, type Settings } from "@fasterism/shared/settings";
import { isObject, isString, ValidationError } from "@fasterism/shared/validator";
import { writeFileAtomic } from "./atomicwrite.ts";

/** A settings file that could not be used. `errors` has one message per problem. */
export class SettingsFileError extends Error {
  readonly path: string;
  readonly errors: readonly string[];
  constructor(path: string, errors: readonly string[], options?: ErrorOptions) {
    super(`${path} is not a valid settings file:\n${errors.map((e) => `  ${e}`).join("\n")}`, options);
    this.name = "SettingsFileError";
    this.path = path;
    this.errors = errors;
  }
}

/** Where the settings are kept unless the server is told otherwise: the per-user configuration directory. */
export function defaultSettingsPath(): string {
  return configFile({ platform: process.platform, env: process.env, home: homedir() }, SETTINGS_FILE);
}

const isErrnoException = isObject({ code: isString });

/**
 * Reads the settings, upgraded to the current version if an older app wrote them. No file yet means the
 * default settings. Throws SettingsFileError if the file's content cannot be used.
 */
export async function loadSettings(path: string): Promise<Settings> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (isErrnoException(err) && err.code === "ENOENT") return defaultSettings();
    throw err;
  }
  try {
    return parseSettings(text);
  } catch (err) {
    if (err instanceof ValidationError) throw new SettingsFileError(path, err.errors, { cause: err });
    if (err instanceof SyntaxError) throw new SettingsFileError(path, [`not JSON: ${err.message}`], { cause: err });
    throw err;
  }
}

/** Checks and writes the settings, creating the file's directory if needed. */
export async function saveSettings(path: string, settings: Settings): Promise<void> {
  const text = serializeSettings(settings);
  await mkdir(dirname(path), { recursive: true });
  await writeFileAtomic(path, text);
}
