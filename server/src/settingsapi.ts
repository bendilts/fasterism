// The settings routes: reading and saving the settings, and browsing folders to pick the home directory.
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import type { DirectoryListing } from "@fasterism/shared/api";
import { upgradeSettings, type Settings } from "@fasterism/shared/settings";
import { isObject, isString, ValidationError } from "@fasterism/shared/validator";
import { HttpError, route } from "./api.ts";
import { isDirectory, listDirectories, LOCAL, OutsideRootError, TOP, type FileSystem } from "./directories.ts";
import { loadSettings, saveSettings } from "./settingsfile.ts";

const isErrnoException = isObject({ code: isString });

/**
 * Why a folder could not be listed, in words. The path may be anything a person typed into the chooser, so
 * none of this is the server's failure: it is said with a status that says whose it is.
 */
const LIST_FAILURES: Record<string, [status: number, reason: string]> = {
  ENOENT: [404, "no such folder"],
  ENOTDIR: [400, "not a folder"],
  EACCES: [403, "no permission to read this folder"],
  EPERM: [403, "no permission to read this folder"],
  ENAMETOOLONG: [400, "not a path a folder can have (too long)"],
  ELOOP: [400, "a link that leads back to itself"],
  EINVAL: [400, "not a path a folder can have"],
  // (a character no path can have, as Node says it before the system is asked)
  ERR_INVALID_ARG_VALUE: [400, "not a path a folder can have"],
};

/** What the file system itself gives as the reason (a drive with nothing in it, a share that does not answer): EBUSY, EIO, UNKNOWN... */
const SYSTEM_CODE = /^(E[A-Z0-9]+|UNKNOWN)$/;

/** Adds the settings routes. `settingsPath` is the settings file; `system` is the file system the folder chooser looks around in. */
export function registerSettingsRoutes(settingsPath: string, system: FileSystem = LOCAL): void {
  route("GET", "/api/settings", (): Promise<Settings> => loadSettings(settingsPath));

  route("PUT", "/api/settings", async ({ body }): Promise<Settings> => {
    let settings: Settings;
    try {
      settings = upgradeSettings(body);
    } catch (err) {
      if (err instanceof ValidationError) throw new HttpError(400, err.message);
      throw err;
    }
    const home = settings.homeDirectory;
    if (home !== null) {
      if (!isAbsolute(home)) throw new HttpError(400, `the home directory must be an absolute path (got ${home})`);
      if (!(await isDirectory(home))) throw new HttpError(400, `the home directory is not an existing folder: ${home}`);
    }
    await saveSettings(settingsPath, settings);
    return settings;
  });

  route("GET", "/api/directories", async ({ url }): Promise<DirectoryListing> => {
    const within = url.searchParams.get("within");
    if (within !== null && within !== "home") throw new HttpError(400, `unknown value for within: ${within}`);
    // Confined to the home directory of the settings, when there is one that still exists; otherwise the
    // whole file system is open, as it is for choosing the home directory itself.
    let root: string | undefined;
    if (within === "home") {
      const home = (await loadSettings(settingsPath)).homeDirectory;
      if (home !== null && system.path.isAbsolute(home) && (await system.isDirectory(home))) root = home;
    }
    // (an empty path is TOP: on Windows the drives, which are above every drive's root)
    const path = url.searchParams.get("path") ?? root ?? homedir();
    if (path !== TOP && !system.path.isAbsolute(path)) throw new HttpError(400, `not an absolute path: ${path}`);
    try {
      return await listDirectories(path, root, system);
    } catch (err) {
      if (err instanceof OutsideRootError)
        throw new HttpError(403, `outside the home directory: ${path === TOP ? "the top of the file system" : path}`);
      if (!isErrnoException(err)) throw err;
      const failure = LIST_FAILURES[err.code];
      if (failure) throw new HttpError(failure[0], `${failure[1]}: ${path}`);
      if (SYSTEM_CODE.test(err.code)) throw new HttpError(400, `this folder cannot be read (${err.code}): ${path}`);
      throw err;
    }
  });
}
