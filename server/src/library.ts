// The workflow library on disk: `<home directory>/Workflows`, created when first needed.
//
//   Workflows/Nebulae/Wizard SHO.workflow                    a workflow, named by its file
//   Workflows/.history/Nebulae/Wizard SHO.workflow.history   its save history (workflowhistory.ts)
//   Workflows/.history/Nebulae/Wizard SHO.workflow.history.damaged-<time>   a history that could not be read, set aside
//
// A workflow's title is its file name: whatever title the file's content has is replaced with the name when it
// is read, so a file renamed or copied by other means is still titled as it is called. The history lies in a
// hidden folder of its own that mirrors the library's folders, and follows a workflow that is moved here.
//
//   Workflows/Trash/Nebulae/Wizard SHO.workflow              the same workflow deleted: in the trash (TRASH_FOLDER),
//                                                            under the path it had, until restored or deleted for good
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { upgraded, WORKFLOW_FILE_EXTENSION } from "@fasterism/shared/workflow/file";
import {
  isInLibraryFolder,
  isInTrash,
  libraryNameError,
  libraryPathIn,
  libraryPathParts,
  restoredPath,
  splitLibraryPath,
  TRASH_FOLDER,
  WORKFLOWS_DIRECTORY,
  type Library,
  type LibraryFolder,
  type LibraryKind,
  SAVE_CONFLICT_STATUS,
  type OpenedWorkflow,
  type SaveResult,
  type WorkflowVersion,
  type SaveInfo,
  type SaveSource,
} from "@fasterism/shared/workflow/library";
import { isObject, isString } from "@fasterism/shared/validator";
import { emptyWorkflow, isWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import {
  appendFound,
  appendVersion,
  contentHash,
  damagedHistories,
  HistoryError,
  historyEnd,
  listVersions,
  NoSuchVersionError,
  readVersion,
} from "./workflowhistory.ts";
import { loadWorkflow, saveWorkflow, WorkflowFileError } from "./workflowfile.ts";

const HISTORY_DIRECTORY = ".history";
const HISTORY_FILE_EXTENSION = `${WORKFLOW_FILE_EXTENSION}.history`;

/** Something asked of the library that cannot be done; `status` is the HTTP status that says what kind of problem it is. */
export class LibraryError extends Error {
  override readonly name: string = "LibraryError";
  readonly status: number;
  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

/** A save refused because the workflow is not at the revision it was made to: with the workflow as it is now, if it can be read. */
export class SaveConflictError extends LibraryError {
  override readonly name = "SaveConflictError";
  readonly current: OpenedWorkflow | undefined;
  constructor(message: string, current: OpenedWorkflow | undefined) {
    super(SAVE_CONFLICT_STATUS, message);
    this.current = current;
  }
}

const isErrnoException = isObject({ code: isString });
export const hasCode = (err: unknown, code: string): boolean => isErrnoException(err) && err.code === code;

export const byName = (a: { name: string }, b: { name: string }): number =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

/** The Workflows folder of a home directory. */
export function libraryDirectory(home: string): string {
  return join(home, WORKFLOWS_DIRECTORY);
}

interface Place {
  /** The workflow file, or the folder. */
  readonly target: string;
  /** The workflow's history file, or the folder with the histories of what is in the folder. */
  readonly history: string;
  readonly name: string;
}

/** Where something of the library is on disk. The path is checked again here: nothing outside the library can be named. */
function place(home: string, kind: LibraryKind, path: string): Place {
  const parts = libraryPathParts(path);
  for (const part of parts) {
    const error = libraryNameError(part);
    if (error !== undefined) throw new LibraryError(400, `${error} (got ${JSON.stringify(part)})`);
  }
  const name = parts.at(-1);
  if (name === undefined)
    throw new LibraryError(400, kind === "workflow" ? "a workflow needs a name" : "the library itself cannot be changed");
  const directory = libraryDirectory(home);
  const folders = parts.slice(0, -1);
  return kind === "workflow"
    ? {
        target: join(directory, ...folders, name + WORKFLOW_FILE_EXTENSION),
        history: join(directory, HISTORY_DIRECTORY, ...folders, name + HISTORY_FILE_EXTENSION),
        name,
      }
    : { target: join(directory, ...parts), history: join(directory, HISTORY_DIRECTORY, ...parts), name };
}

/** The file of a workflow of the library. */
export function workflowFile(home: string, path: string): string {
  return place(home, "workflow", path).target;
}

const describe = (kind: LibraryKind, path: string): string => `the ${kind} “${path}”`;

export async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined)) !== undefined;
}

/** Refuses unless what is at `target` is there and is what it is said to be: a folder is not moved or deleted as a workflow, nor a file as a folder. */
async function mustBe(target: string, kind: LibraryKind, path: string): Promise<void> {
  const info = await stat(target).catch(() => undefined);
  if (!info || (kind === "folder" ? !info.isDirectory() : !info.isFile()))
    throw new LibraryError(404, `There is no ${kind} “${path}” (any more).`);
}

/** Whether two paths name one and the same file: a name that differs only in case, where the file system does not tell those apart. */
export async function sameFile(a: string, b: string): Promise<boolean> {
  const [first, second] = await Promise.all([stat(a).catch(() => undefined), stat(b).catch(() => undefined)]);
  return first !== undefined && second !== undefined && first.ino === second.ino && first.dev === second.dev;
}

async function listFolder(directory: string, name: string, path: string): Promise<LibraryFolder> {
  const folder: LibraryFolder = { name, path, folders: [], workflows: [] };
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (path === "" && isInTrash(entry.name)) continue; // (listed apart)
    const entryPath = join(directory, entry.name);
    const info = await stat(entryPath).catch(() => undefined); // follows links; undefined for a link to nothing
    if (!info) continue;
    if (info.isDirectory()) {
      if (libraryNameError(entry.name) === undefined)
        folder.folders.push(await listFolder(entryPath, entry.name, libraryPathIn(path, entry.name)));
    } else if (entry.name.endsWith(WORKFLOW_FILE_EXTENSION)) {
      const workflow = entry.name.slice(0, -WORKFLOW_FILE_EXTENSION.length);
      if (libraryNameError(workflow) === undefined)
        folder.workflows.push({ name: workflow, path: libraryPathIn(path, workflow), modified: info.mtimeMs });
    }
  }
  folder.folders.sort(byName);
  folder.workflows.sort(byName);
  return folder;
}

/** Everything in the library, the trash apart. Creates the Workflows folder if it is not there yet. */
export async function listLibrary(home: string): Promise<Library> {
  const directory = libraryDirectory(home);
  await mkdir(directory, { recursive: true });
  // (by whatever case it has on disk, as it is told apart: isInTrash)
  const onDisk = (await readdir(directory)).find((name) => isInTrash(name));
  const trash = onDisk === undefined ? undefined : join(directory, onDisk);
  return {
    directory,
    root: await listFolder(directory, "", ""),
    trash:
      trash !== undefined && (await isFolder(trash))
        ? await listFolder(trash, TRASH_FOLDER, TRASH_FOLDER)
        : { name: TRASH_FOLDER, path: TRASH_FOLDER, folders: [], workflows: [] },
  };
}

async function isFolder(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isDirectory() ?? false;
}

const titled = (workflow: Workflow, title: string): Workflow => (workflow.title === title ? workflow : { ...workflow, title });

/**
 * Reads a workflow. Its title is its name. If the file is not what its history ends with (it was changed by
 * other means, has no history yet, or its history was damaged and has been set aside), what it holds now is
 * added to the history first, under a label that says which (FOUND_LABELS in workflowhistory.ts), so that the
 * revision given stands for exactly the content given.
 */
export async function openWorkflow(home: string, path: string): Promise<OpenedWorkflow> {
  const { target, history, name } = place(home, "workflow", path);
  try {
    const workflow = titled(await loadWorkflow(target), name);
    const onDisk = await contentOf(target);
    if (onDisk) await appendFound(history, onDisk);
    return { path, workflow, revision: (await historyEnd(history)).count };
  } catch (err) {
    if (hasCode(err, "ENOENT")) throw new LibraryError(404, `There is no workflow “${path}” (any more).`, { cause: err });
    if (err instanceof WorkflowFileError || err instanceof HistoryError) throw new LibraryError(422, err.message, { cause: err });
    throw err;
  }
}

/** What a workflow file holds now, as far as it can be read as JSON at all, and when it was written. Undefined if there is no such file. */
async function contentOf(file: string): Promise<{ document: unknown; time: number } | undefined> {
  try {
    const [text, info] = await Promise.all([readFile(file, "utf8"), stat(file)]);
    let document: unknown;
    try {
      document = JSON.parse(text);
    } catch {
      document = text; // not a workflow, but still what was there: kept in the history as it is
    }
    return { document, time: info.mtimeMs };
  } catch (err) {
    if (hasCode(err, "ENOENT")) return undefined;
    throw err;
  }
}

/**
 * Replaces the content of an existing workflow's file, and adds the new content to its history. Returns what
 * was added to the history, and the revision the workflow then has. A workflow that is not there is not
 * created: it was moved or deleted, and whoever is still saving to it should be told.
 *
 * `base` is the revision the change was made to. If the workflow is at another one by now, or its file is no
 * longer what that revision left (changed by other means), the save is refused (SaveConflictError) and
 * nothing is written. The refusal has the workflow as it is now, read as opening it would (so what was changed
 * by other means is in the history by then, and has a revision): whoever sent the save makes the change to
 * that instead, and saves again.
 */
export async function saveLibraryWorkflow(
  home: string,
  path: string,
  workflow: Workflow,
  label: string,
  base: number,
  now = Date.now(),
  source?: SaveSource,
): Promise<SaveResult> {
  if (isInTrash(path)) throw inTrash(path);
  const { target, history, name } = place(home, "workflow", path);
  const replaces = await contentOf(target);
  if (!replaces) throw new LibraryError(404, `There is no workflow “${path}” (any more): it was moved, renamed or deleted.`);
  const end = await usable(historyEnd(history, now));
  if (end.count !== base || end.hash !== contentHash(replaces.document)) {
    // (a file that is no workflow just now, half written by something else perhaps, is a conflict all the same)
    const current = await openWorkflow(home, path).catch((err: unknown) => {
      if (err instanceof LibraryError) return undefined;
      throw err;
    });
    throw new SaveConflictError(`“${path}” has been changed somewhere else since it was opened here.`, current);
  }
  const document = titled(workflow, name);
  try {
    await saveWorkflow(target, document);
  } catch (err) {
    if (err instanceof WorkflowFileError) throw new LibraryError(400, err.message, { cause: err });
    throw err;
  }
  const saves = await usable(appendVersion(history, { document, label, time: now, replaces, source }));
  return { saves, revision: end.count + saves.length };
}

/** What was asked of a history, or the refusal that says why its file cannot be used: the user's to put right, not a failure of the server. */
async function usable<T>(asked: Promise<T>): Promise<T> {
  try {
    return await asked;
  } catch (err) {
    if (err instanceof HistoryError) throw new LibraryError(422, err.message, { cause: err });
    throw err;
  }
}

/** Makes a new, empty workflow, or a new folder, with the folders it is in. Refuses if there is one of that name already. */
export async function createInLibrary(home: string, kind: LibraryKind, path: string, now = Date.now()): Promise<void> {
  const { target, history, name } = place(home, kind, path);
  if (isInTrash(path)) throw new LibraryError(400, "Nothing new is made in the trash: it only holds what was deleted.");
  if (await exists(target)) throw new LibraryError(409, `There already is ${describe(kind, path)}.`);
  if (kind === "folder") {
    await mkdir(target, { recursive: true });
    return;
  }
  await mkdir(dirname(target), { recursive: true });
  const document = titled(emptyWorkflow(), name);
  await saveWorkflow(target, document);
  await usable(appendVersion(history, { document, label: "Create", time: now }));
}

const inTrash = (path: string): LibraryError => new LibraryError(400, `“${path}” is in the trash: restore it first to change it.`);

/** Refuses the trash itself, which the app keeps: it is not renamed, moved or deleted. */
function notTheTrash(kind: LibraryKind, path: string): void {
  if (kind === "folder" && isInTrash(path) && libraryPathParts(path).length === 1)
    throw new LibraryError(400, "The trash is kept by the app: it cannot be renamed, moved or deleted.");
}

/**
 * Moves a workflow or a folder to another path: another name, another folder, or both. The histories go
 * along. Refuses if the target exists, and to move a folder into itself. Nothing is moved into the trash or
 * out of it this way (trashInLibrary, restoreFromLibrary), but within it, it can be.
 */
export async function moveInLibrary(home: string, kind: LibraryKind, from: string, to: string): Promise<void> {
  if (from === to) return;
  notTheTrash(kind, from);
  if (isInTrash(from) !== isInTrash(to))
    throw new LibraryError(
      400,
      isInTrash(to) ? "A workflow goes to the trash by being deleted." : `“${from}” is in the trash: restore it instead.`,
    );
  await move(home, kind, from, to);
}

/** moveInLibrary without the trash's rules. */
async function move(home: string, kind: LibraryKind, from: string, to: string): Promise<void> {
  const source = place(home, kind, from);
  const target = place(home, kind, to);
  if (kind === "folder" && isInLibraryFolder(from, to)) throw new LibraryError(400, "A folder cannot be moved into itself.");
  await mustBe(source.target, kind, from);
  if ((await exists(target.target)) && !(await sameFile(source.target, target.target))) {
    throw new LibraryError(409, `There already is ${describe(kind, to)}.`);
  }
  await mkdir(dirname(target.target), { recursive: true });
  await rename(source.target, target.target);
  // a history left at the target by something deleted by other means is in the way, and is not this one's
  if (!(await sameFile(source.history, target.history))) await rm(target.history, { recursive: true, force: true });
  if (await exists(source.history)) {
    await mkdir(dirname(target.history), { recursive: true });
    await rename(source.history, target.history);
  }
  // (a folder's are inside it and have gone along; the histories themselves are never read here, damaged or not)
  if (kind === "workflow") {
    for (const damaged of await damagedHistories(source.history)) {
      await mkdir(dirname(target.history), { recursive: true });
      await rename(damaged.path, target.history + damaged.suffix);
    }
  }
}

/** What a file manager leaves in a folder it has shown. A folder with nothing else in it is empty. */
const LEFTOVERS = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

/** How many of the things in the way are named when a folder is not deleted. */
const NAMED = 3;

/**
 * Deletes a workflow in the trash and its history, or a folder that is empty. There is no way back.
 *
 * Empty means empty on disk, not empty as the library shows it: the library leaves out what is not a workflow
 * (notes, pictures, hidden folders), and none of that is deleted unseen. Only what file managers leave behind
 * (LEFTOVERS) does not count, and goes with the folder. The folder itself is then removed as an empty one, so
 * anything that got into it meanwhile stops that too.
 */
export async function deleteFromLibrary(home: string, kind: LibraryKind, path: string): Promise<void> {
  const { target, history } = place(home, kind, path);
  notTheTrash(kind, path);
  await mustBe(target, kind, path);
  if (kind === "workflow") {
    if (!isInTrash(path))
      throw new LibraryError(400, `“${path}” is not in the trash: a workflow goes there before it is deleted for good.`);
    await rm(target, { force: true });
    await rm(history, { recursive: true, force: true });
    for (const damaged of await damagedHistories(history)) await rm(damaged.path, { force: true });
    return;
  }
  await removeEmptyFolder(target, path);
  // (the histories of workflows that were in it once and were deleted by other means: nothing shows them)
  await rm(history, { recursive: true, force: true });
}

/**
 * Removes a folder that is empty on disk, with what file managers leave behind (LEFTOVERS); refuses (409),
 * naming what is in the way, if anything else is in it. `path` is what the folder is called in the refusal.
 */
export async function removeEmptyFolder(target: string, path: string): Promise<void> {
  const names = await readdir(target);
  const inTheWay = names
    .filter((name) => !LEFTOVERS.has(name.toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  if (inTheWay.length > 0) throw notEmpty(path, inTheWay);
  for (const name of names) await rm(join(target, name), { force: true });
  try {
    // (a link to a folder is taken out of the library as the link it is; the folder it leads to is not the library's)
    if ((await lstat(target)).isSymbolicLink()) await rm(target);
    else await rmdir(target);
  } catch (err) {
    if (hasCode(err, "ENOTEMPTY") || hasCode(err, "EEXIST")) throw notEmpty(path, await readdir(target).catch(() => []));
    throw err;
  }
}

function notEmpty(path: string, inTheWay: readonly string[]): LibraryError {
  const named = inTheWay.slice(0, NAMED).map((name) => `“${name}”`);
  const more = inTheWay.length - named.length;
  // (by name, since what is in the way may be something the library does not show: the folder looks empty there)
  const list = inTheWay.length === 0 ? "" : `: it has ${named.join(", ")}${more > 0 ? ` and ${more} more` : ""} in it`;
  return new LibraryError(409, `The folder “${path}” is not empty${list}.`);
}

/** `path`, or if there is something of that kind there already, the first of "name (2)", "name (3)", … that is free. */
async function freePath(home: string, kind: LibraryKind, path: string): Promise<string> {
  const { parent, name } = splitLibraryPath(path);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? path : libraryPathIn(parent, `${name} (${n})`);
    if (!(await exists(place(home, kind, candidate).target))) return candidate;
  }
}

/**
 * Puts a workflow that was made elsewhere (one that is imported: sharing.ts) into the library at `path`, or
 * beside it under the first of "name (2)", … if that is taken, with a history that begins with it. Returns where it is.
 */
export async function addToLibrary(home: string, path: string, workflow: Workflow, label: string, now = Date.now()): Promise<string> {
  if (isInTrash(path)) throw new LibraryError(400, "Nothing new is made in the trash: it only holds what was deleted.");
  const free = await freePath(home, "workflow", path);
  const { target, history, name } = place(home, "workflow", free);
  await mkdir(dirname(target), { recursive: true });
  const document = titled(workflow, name);
  await saveWorkflow(target, document);
  await usable(appendVersion(history, { document, label, time: now }));
  return free;
}

/** Puts a workflow in the trash, with its history, under the path it has. Returns its path there. */
export async function trashInLibrary(home: string, path: string): Promise<string> {
  if (isInTrash(path)) throw new LibraryError(400, `“${path}” is in the trash already.`);
  await mustBe(place(home, "workflow", path).target, "workflow", path);
  const to = await freePath(home, "workflow", libraryPathIn(TRASH_FOLDER, path));
  await move(home, "workflow", path, to);
  return to;
}

/** Takes a workflow out of the trash to the path it had, or a free one beside it. Returns where it is now. The folders of the trash it leaves empty go. */
export async function restoreFromLibrary(home: string, path: string): Promise<string> {
  if (!isInTrash(path) || libraryPathParts(path).length < 2) throw new LibraryError(400, `“${path}” is not in the trash.`);
  await mustBe(place(home, "workflow", path).target, "workflow", path);
  const to = await freePath(home, "workflow", restoredPath(path));
  await move(home, "workflow", path, to);
  await pruneTrash(home, splitLibraryPath(path).parent);
  return to;
}

/** Removes `folder` of the trash, and the folders it is in (the trash itself kept), as long as each is empty. */
async function pruneTrash(home: string, folder: string): Promise<void> {
  for (let path = folder; libraryPathParts(path).length > 1; path = splitLibraryPath(path).parent) {
    try {
      await deleteFromLibrary(home, "folder", path);
    } catch (err) {
      if (err instanceof LibraryError) return; // not empty: neither is anything it is in
      throw err;
    }
  }
}

/**
 * Deletes for good every workflow in the trash, with its history, and then the folders of the trash that are
 * empty. What is in the trash that is not a workflow stays, with the folders it is in. Returns the paths of
 * the workflows deleted.
 */
export async function emptyTrash(home: string): Promise<string[]> {
  const { trash } = await listLibrary(home);
  const deleted: string[] = [];
  const empty = async (folder: LibraryFolder): Promise<void> => {
    for (const inner of folder.folders) await empty(inner);
    for (const workflow of folder.workflows) {
      await deleteFromLibrary(home, "workflow", workflow.path);
      deleted.push(workflow.path);
    }
    if (folder.path !== TRASH_FOLDER) {
      await deleteFromLibrary(home, "folder", folder.path).catch((err: unknown) => {
        if (!(err instanceof LibraryError)) throw err;
      });
    }
  };
  await empty(trash);
  return deleted;
}

/** Every save of a workflow, oldest first. */
export async function workflowHistory(home: string, path: string): Promise<SaveInfo[]> {
  const { history } = place(home, "workflow", path);
  try {
    return await listVersions(history);
  } catch (err) {
    if (err instanceof HistoryError) throw new LibraryError(422, err.message, { cause: err });
    throw err;
  }
}

/** The workflow as one of its saves left it, titled as it is called now. */
export async function workflowVersion(home: string, path: string, version: number): Promise<WorkflowVersion> {
  const { history, name } = place(home, "workflow", path);
  let document: unknown;
  try {
    // (a version from before a tool gained a setting is shown with that setting at its default, like a file is)
    document = upgraded(await readVersion(history, version));
  } catch (err) {
    // (asked for a save that is not there, or of a history that cannot be read)
    if (err instanceof HistoryError) throw new LibraryError(err instanceof NoSuchVersionError ? 404 : 422, err.message, { cause: err });
    throw err;
  }
  const errors = isWorkflow.getErrors(document, "workflow");
  if (!isWorkflow(document)) {
    throw new LibraryError(
      422,
      `That version is not a workflow this build of the app can show:\n${errors.map((e) => `  ${e}`).join("\n")}`,
    );
  }
  return { path, workflow: titled(document, name) };
}
