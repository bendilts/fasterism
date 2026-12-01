// The shapes that cross the HTTP API. The server builds its responses as these types; the editor checks
// what it receives with the same validators.
import { isArray, isBoolean, isNullable, isNumber, isObject, isOption, isString, type ValidatedType } from "./validator.ts";

/** GET /api/health */
export const isHealth = isObject({
  ok: isBoolean,
  name: isString,
  node: isString,
  uptimeSeconds: isNumber,
});
export type Health = ValidatedType<typeof isHealth>;

/** The body of every response that is not a 2xx. */
export const isApiError = isObject({ error: isString });
export type ApiError = ValidatedType<typeof isApiError>;

// GET /api/settings answers with Settings (settings.ts); PUT /api/settings takes Settings and answers with
// what was saved.

/**
 * GET /api/directories?path=<absolute path>: the folders inside a folder of the machine the server runs on,
 * for choosing one, and its files, to show what is in it. Without `path` it lists the user's system home directory.
 *
 * With `within=home` the listing is confined to the home directory of the settings (if one is set and
 * exists; otherwise this does nothing): that is the folder listed without `path`, it has no `parent`, and a
 * `path` outside it is refused (403).
 */
export const isDirectoryListing = isObject({
  /** The listed directory, absolute. */
  path: isString,
  /** The directory above it; null at the top of the file system, or of what the listing is confined to. */
  parent: isNullable(isString),
  /** Its subdirectories, sorted by name; hidden ones (names starting with ".") are left out. */
  directories: isArray(isObject({ name: isString, path: isString })),
  /** The names of the files directly in it, sorted; hidden ones are left out. */
  files: isArray(isString),
});
export type DirectoryListing = ValidatedType<typeof isDirectoryListing>;

/**
 * GET /api/siril/executable?path=<the setting>: the program a value of the Siril setting stands for (without
 * `path`: the one used when the setting is empty), and whether it is there.
 */
export const isExecutableCheck = isObject({ executable: isString, exists: isBoolean });
export type ExecutableCheck = ValidatedType<typeof isExecutableCheck>;

/**
 * The body of POST /api/siril/check: where Siril is, as the Settings page has it (saved or not), in the form of
 * the setting (Settings["siril"]["path"]: the program, the application or its folder; null for the default).
 */
export const isSirilCheckRequest = isObject({ path: isNullable(isString) });
export type SirilCheckRequest = ValidatedType<typeof isSirilCheckRequest>;

/**
 * POST /api/siril/check: whether the app can work on this machine, one finding for each thing it needs (Siril
 * of a version it is written for, that Siril runs a script, the worker's own Python environment) or can use
 * (`optional`: StarNet, RC Astro's command line tool); `ok` when everything it needs is there. `recommended`: optional,
 * but the app counts on it in many places (StarNet: separating the stars), so it is asked for more firmly; `link`:
 * where to get what is missing.
 */
export const isSirilCheck = isObject({
  ok: isBoolean,
  /** The program that was looked at. */
  executable: isString,
  /** What it says its version is; null if it is not there or does not say. */
  version: isNullable(isString),
  checks: isArray(
    isObject({
      label: isString,
      ok: isBoolean,
      optional: isBoolean,
      detail: isString,
      recommended: isOption(isBoolean),
      link: isOption(isObject({ label: isString, url: isString })),
    }),
  ),
});
export type SirilCheck = ValidatedType<typeof isSirilCheck>;

/**
 * GET /api/siril/starnet: whether StarNet is set up, from what can be seen without running anything (the program
 * the app's Siril configuration names, and Siril's script StarNet.py), for the editor's notice when a workflow
 * needs it (docs/editor.md, "StarNet missing"). `detail` and `link` as the StarNet finding of a check has them.
 */
export const isStarnetStatus = isObject({
  ok: isBoolean,
  detail: isString,
  link: isNullable(isObject({ label: isString, url: isString })),
});
export type StarnetStatus = ValidatedType<typeof isStarnetStatus>;

/**
 * GET /api/setup/filters: the names in the FILTER header of the frames in the home directory (darks and biases
 * left out), the most used first, each with how many of the frames read have it and a folder that has some.
 * `read` of the `files` image files were read (a large archive is sampled). Frames with no FILTER are counted
 * apart: those of a colour sensor (with a Bayer pattern) and the rest.
 */
export const isFilterScan = isObject({
  files: isNumber,
  read: isNumber,
  filters: isArray(isObject({ name: isString, frames: isNumber, folder: isString })),
  colourFrames: isNumber,
  unfilteredFrames: isNumber,
});
export type FilterScan = ValidatedType<typeof isFilterScan>;

/**
 * POST /api/claude/check: whether the Claude panel can work on this machine, one finding per thing it needs, in
 * the order they are needed; `ok` when every one of them is.
 */
export const isClaudeCheck = isObject({
  ok: isBoolean,
  checks: isArray(isObject({ label: isString, ok: isBoolean, detail: isString })),
});
export type ClaudeCheck = ValidatedType<typeof isClaudeCheck>;

/**
 * What the cache of the engine keeps (GET /api/cache): how many steps' outputs, and how many bytes their files
 * take; and how much of the disk the home directory is on is free, of how much (null where the system does not say).
 */
export const isCacheSummary = isObject({
  entries: isNumber,
  bytes: isNumber,
  /** Of the entries, how many are records whose files the cache let go of, to keep within its size. */
  withoutFiles: isNumber,
  /**
   * Of the images the steps gave, how many are still plain, and how many bytes they take: what the compactor
   * has yet to compress (docs/engine.md, "Compact image files"), or everything while the settings say original.
   */
  uncompressedFiles: isNumber,
  uncompressedBytes: isNumber,
  freeBytes: isNullable(isNumber),
  diskBytes: isNullable(isNumber),
});
export type CacheSummary = ValidatedType<typeof isCacheSummary>;

/**
 * What a cleanup of the cache did (POST /api/cache/clear, POST /api/cache/apply-limits): how many entries it
 * removed, of how many more it let go of the files (keeping their records), how many bytes that freed, and what
 * is left (`entries`, `bytes`).
 */
export const isCacheCleanup = isObject({ removed: isNumber, emptied: isNumber, freedBytes: isNumber, entries: isNumber, bytes: isNumber });
export type CacheCleanup = ValidatedType<typeof isCacheCleanup>;
