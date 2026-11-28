// Where the app keeps what is the user's but not in their home directory: the settings, its own Python
// environment and the configuration file it runs Siril with. Plain text work on what the caller says of the system, so that it can be
// used where Node is not (the editor's test setup gets the values from Node itself) and checked for any system.

/** What the place depends on: the system, its environment variables and the user's home folder. */
export interface ConfigHost {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
}

/** The settings file in the configuration directory (server/src/settingsfile.ts). */
export const SETTINGS_FILE = "settings.json";
/** The configuration file Siril is run with, beside the settings file (server/src/sirilconfig.ts). */
export const SIRIL_INI_FILE = "siril.ini";
/** The directory of the Python environment the worker runs in, beside the settings file (server/src/python.ts). */
export const PYTHON_DIRECTORY = "python";

/** The per-user configuration directory of the app: `%APPDATA%\fasterism` on Windows, else `$XDG_CONFIG_HOME/fasterism` (or `~/.config`). */
export function configDirectory({ platform, env, home }: ConfigHost): string {
  if (platform === "win32") return `${env["APPDATA"] ?? `${home}\\AppData\\Roaming`}\\fasterism`;
  return `${env["XDG_CONFIG_HOME"] ?? `${home}/.config`}/fasterism`;
}

/** A file in that directory. */
export function configFile(host: ConfigHost, name: string): string {
  return `${configDirectory(host)}${host.platform === "win32" ? "\\" : "/"}${name}`;
}
