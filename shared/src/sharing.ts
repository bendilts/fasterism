// Sharing a workflow as one file, and taking one in (docs/sharing.md): the shapes that cross the API.
import { isArray, isEqual, isNumber, isObject, isOption, isRecord, isString, type ValidatedType } from "./validator.ts";
import { isContentHash, isImportedStep } from "./workflow/imported.ts";
import { isLibraryPath } from "./workflow/library.ts";

/** A shared workflow is one file with this extension: an archive of the workflow, its masters and its pictures. */
export const SHARED_WORKFLOW_EXTENSION = ".fasterism";

/** POST /api/workflows/share/plan: what sharing the workflow at this library path would put into the file. Answers with SharePlan. */
export const isSharePlanRequest = isObject({ path: isLibraryPath });
export type SharePlanRequest = ValidatedType<typeof isSharePlanRequest>;

export const isSharePlan = isObject({
  /** What the file is called. */
  fileName: isString,
  /** How many steps are shared as they were run: those up to the masters. */
  kept: isNumber,
  /** How many steps the workflow has that do something, those included. */
  steps: isNumber,
  /** The files that travel with the workflow: what the steps after the masters read. */
  files: isArray(isObject({ name: isString, size: isNumber, from: isString })),
  /** How many pictures of the steps go along. */
  pictures: isNumber,
  /** The size of the whole file, in bytes. */
  bytes: isNumber,
});
export type SharePlan = ValidatedType<typeof isSharePlan>;

/** Where the file of the workflow at a library path is to be had (a download). */
export function shareUrl(path: string): string {
  return `/api/workflows/share?path=${encodeURIComponent(path)}`;
}

/** Where a shared workflow is sent to be imported: the file itself is the body of the POST. Answers with ImportResult. */
export const IMPORT_URL = "/api/workflows/import";

/** Where the imported workflow is in the library. */
export const isImportResult = isObject({ path: isLibraryPath });
export type ImportResult = ValidatedType<typeof isImportResult>;

export const SHARE_FORMAT = "fasterism/share";

/**
 * `share.json` of a shared workflow: what the file is, for whoever shows it without importing it (a page that
 * lists shared workflows). Nothing an import needs.
 */
export const isShareManifest = isObject({
  format: isEqual(SHARE_FORMAT),
  version: isEqual(1),
  title: isString,
  /** When the file was made (ISO 8601). */
  created: isString,
  /** How many steps the workflow has that do something, and how many of them are shared as they were run. */
  steps: isNumber,
  kept: isNumber,
  /**
   * The finished image, where the workflow has a JPEG step that was generated: the file the step gave
   * (`file`, its name in the archive), and of the image that step was given, the id of its picture (which is
   * in `pictures/`, small and large) and its size in pixels.
   */
  final: isOption(
    isObject({ file: isString, bytes: isNumber, picture: isOption(isContentHash), width: isOption(isNumber), height: isOption(isNumber) }),
  ),
  /** Whether `writeup.json` is in the file: what the workflow's Write-up step gave. */
  writeup: isOption(isEqual(true)),
});
export type ShareManifest = ValidatedType<typeof isShareManifest>;

/**
 * `runs.json` of a shared workflow: what the steps after the masters gave where the workflow was made, by the
 * id of the flat step, each as a step shared as it was run says it (`ImportedStep`, with no files). An import
 * does not read it: those steps are run where the workflow is imported. It is for showing the workflow as it
 * was, with the pictures and the numbers of every step.
 */
export const isShareRuns = isRecord(isImportedStep);
export type ShareRuns = ValidatedType<typeof isShareRuns>;

/**
 * `source.json` of a shared workflow that comes without its files: where they are kept, the address of a folder
 * that has each as `<hash>/<name>`, to be fetched when a step first needs it.
 */
export const isShareSource = isObject({ files: isString });
export type ShareSource = ValidatedType<typeof isShareSource>;

/**
 * Whether files may be fetched from an address: over https, or from this machine (a site being tried out).
 * Nothing is fetched from anywhere else, whatever a workflow says.
 */
export function mayFetchFrom(address: string): boolean {
  // (the host spelled out, so that nothing before an "@" passes for it)
  return /^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/[^\s]*$/.test(address) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/[^\s]*$/.test(address);
}
