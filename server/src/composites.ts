// The composites kept for re-use, on disk: `<home directory>/Composites`, created when the first one is saved.
//
//   Composites/Stars/Shrink and sharpen.composite     a composite step, named by its file
//
// A saved composite's name is its file name, whatever name the step in the file has. There is no history: a
// file is written whole when a composite is saved or uploaded, and is otherwise only moved, read and deleted.
// So a file put there by other means (one somebody sent) is a saved composite like any other.
//
//   Composites/Trash/Stars/Shrink and sharpen.composite    the same composite deleted: in the trash (TRASH_FOLDER),
//                                                          under the path it had, until restored or deleted for good
//
// The trash is kept by the app as the workflows' is (library.ts): it is listed apart, nothing in it is offered
// as a step, nothing new is saved into it, and it is not itself renamed, moved or deleted.
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  COMPOSITE_FILE_EXTENSION,
  compositeFrom,
  COMPOSITES_DIRECTORY,
  guidanceFrom,
  serializeComposite,
  type CompositeDownload,
  type CompositeFolder,
  type CompositeKind,
  type CompositeLibrary,
  type CompositeSteps,
} from "@fasterism/shared/workflow/composites";
import type { CompositeStep } from "@fasterism/shared/workflow/graph";
import {
  isInLibraryFolder,
  isInTrash,
  libraryNameError,
  libraryPathIn,
  libraryPathParts,
  restoredPath,
  splitLibraryPath,
  TRASH_FOLDER,
} from "@fasterism/shared/workflow/library";
import { ValidationError } from "@fasterism/shared/validator";
import { writeFileAtomic } from "./atomicwrite.ts";
import { byName, exists, hasCode, LibraryError, removeEmptyFolder, sameFile } from "./library.ts";

/** The Composites folder of a home directory. */
export function compositesDirectory(home: string): string {
  return join(home, COMPOSITES_DIRECTORY);
}

/** Where a composite's file, or a folder, is on disk. The path is checked again here: nothing outside the Composites folder can be named. */
function place(home: string, kind: CompositeKind, path: string): { readonly target: string; readonly name: string } {
  const parts = libraryPathParts(path);
  for (const part of parts) {
    const error = libraryNameError(part);
    if (error !== undefined) throw new LibraryError(400, `${error} (got ${JSON.stringify(part)})`);
  }
  const name = parts.at(-1);
  if (name === undefined)
    throw new LibraryError(400, kind === "composite" ? "a composite needs a name" : "the Composites folder itself cannot be changed");
  const directory = compositesDirectory(home);
  return kind === "composite"
    ? { target: join(directory, ...parts.slice(0, -1), name + COMPOSITE_FILE_EXTENSION), name }
    : { target: join(directory, ...parts), name };
}

const describe = (kind: CompositeKind, path: string): string => `the ${kind} “${path}”`;

/** Refuses unless what is at `target` is there and is what it is said to be. */
async function mustBe(target: string, kind: CompositeKind, path: string): Promise<void> {
  const info = await stat(target).catch(() => undefined);
  if (!info || (kind === "folder" ? !info.isDirectory() : !info.isFile()))
    throw new LibraryError(404, `There is no ${kind} “${path}” (any more).`);
}

/** Why a file's text is no composite that can be used here, in a line. */
function problemOf(err: unknown): string {
  if (err instanceof ValidationError) {
    const [first = "it is not a composite", ...more] = err.errors;
    return more.length > 0 ? `${first} (and ${more.length} more)` : first;
  }
  if (err instanceof SyntaxError) return "the file is not JSON";
  return err instanceof Error ? err.message : String(err);
}

/** What a composite's file holds: the step, and what it says of when to use it ("" if nothing). */
interface Saved {
  readonly step: CompositeStep;
  readonly guidance: string;
}

/** The composite step a file holds, named `name`. Throws (ValidationError, SyntaxError) if it holds none that can be used here. */
async function read(file: string, name: string): Promise<Saved> {
  const data: unknown = JSON.parse(await readFile(file, "utf8"));
  return { step: compositeFrom(data, name), guidance: guidanceFrom(data) };
}

/** A folder, everything in it, and the steps of the composites that can be used, by their paths. */
async function listFolder(directory: string, name: string, path: string, steps: Map<string, Saved>): Promise<CompositeFolder> {
  const folder: CompositeFolder = { name, path, folders: [], composites: [] };
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (path === "" && isInTrash(entry.name)) continue; // (listed apart)
    const entryPath = join(directory, entry.name);
    const info = await stat(entryPath).catch(() => undefined); // follows links; undefined for a link to nothing
    if (!info) continue;
    if (info.isDirectory()) {
      if (libraryNameError(entry.name) === undefined)
        folder.folders.push(await listFolder(entryPath, entry.name, libraryPathIn(path, entry.name), steps));
    } else if (entry.name.endsWith(COMPOSITE_FILE_EXTENSION)) {
      const composite = entry.name.slice(0, -COMPOSITE_FILE_EXTENSION.length);
      if (libraryNameError(composite) !== undefined) continue;
      const compositePath = libraryPathIn(path, composite);
      let problem: string | undefined;
      let guidance = "";
      try {
        const saved = await read(entryPath, composite);
        steps.set(compositePath, saved);
        guidance = saved.guidance;
      } catch (err) {
        problem = problemOf(err);
      }
      folder.composites.push({
        name: composite,
        path: compositePath,
        modified: info.mtimeMs,
        ...(problem === undefined ? {} : { problem }),
        ...(guidance === "" ? {} : { guidance }),
      });
    }
  }
  folder.folders.sort(byName);
  folder.composites.sort(byName);
  return folder;
}

async function listAll(home: string): Promise<{ library: CompositeLibrary; steps: Map<string, Saved> }> {
  const directory = compositesDirectory(home);
  const steps = new Map<string, Saved>();
  let root: CompositeFolder;
  let trash: CompositeFolder = { name: TRASH_FOLDER, path: TRASH_FOLDER, folders: [], composites: [] };
  try {
    root = await listFolder(directory, "", "", steps);
    // (by whatever case it has on disk, as it is told apart: isInTrash; its steps are not to be used)
    const onDisk = (await readdir(directory)).find((name) => isInTrash(name));
    const folder = onDisk === undefined ? undefined : join(directory, onDisk);
    if (folder !== undefined && (await stat(folder).catch(() => undefined))?.isDirectory())
      trash = await listFolder(folder, TRASH_FOLDER, TRASH_FOLDER, new Map());
  } catch (err) {
    // no composite was ever saved: the folder is made when the first one is
    if (!hasCode(err, "ENOENT")) throw err;
    root = { name: "", path: "", folders: [], composites: [] };
  }
  return { library: { directory, root, trash }, steps };
}

/** Every saved composite and folder. A file that cannot be used is listed with why (`problem`). */
export async function listComposites(home: string): Promise<CompositeLibrary> {
  return (await listAll(home)).library;
}

/** The saved composites that can be used, each with its step, in the order of the library. */
export async function compositeSteps(home: string): Promise<CompositeSteps> {
  const { library, steps } = await listAll(home);
  const composites: CompositeSteps["composites"] = [];
  const list = (folder: CompositeFolder): void => {
    for (const { name, path } of folder.composites) {
      const saved = steps.get(path);
      if (saved) composites.push({ name, path, step: saved.step, ...(saved.guidance === "" ? {} : { guidance: saved.guidance }) });
    }
    folder.folders.forEach(list);
  };
  list(library.root);
  return { composites };
}

/**
 * Writes a composite's file, with the folders it is in. `content` is what a `.composite` file holds, as parsed
 * JSON, from wherever: it is refused (422) if it is no composite that can be used here. One that is there
 * already is replaced only if `replace` says so (409 otherwise).
 */
export async function saveComposite(home: string, path: string, content: unknown, replace: boolean): Promise<void> {
  const { target, name } = place(home, "composite", path);
  if (isInTrash(path)) throw new LibraryError(400, "Nothing is saved into the trash: it only holds what was deleted.");
  let text: string;
  try {
    text = serializeComposite(compositeFrom(content, name), name, guidanceFrom(content));
  } catch (err) {
    if (err instanceof ValidationError)
      throw new LibraryError(422, `That is not a composite this build of the app can use: ${problemOf(err)}`, { cause: err });
    throw err;
  }
  if (!replace && (await exists(target))) throw new LibraryError(409, `There already is ${describe("composite", path)}.`);
  await mkdir(dirname(target), { recursive: true });
  await writeFileAtomic(target, text);
}

/**
 * Says when a saved composite is to be used, in place of what its file said: the file is written again with it,
 * its step as it was read (so with the settings its tools gained since). One that cannot be used here is left
 * alone (422), and nothing in the trash is changed.
 */
export async function setCompositeGuidance(home: string, path: string, guidance: string): Promise<void> {
  const { target, name } = place(home, "composite", path);
  if (isInTrash(path)) throw new LibraryError(400, "What is in the trash is only restored or deleted.");
  await mustBe(target, "composite", path);
  let text: string;
  try {
    text = serializeComposite((await read(target, name)).step, name, guidance);
  } catch (err) {
    if (err instanceof ValidationError || err instanceof SyntaxError)
      throw new LibraryError(422, `That composite cannot be used here, and is left as it is: ${problemOf(err)}`, { cause: err });
    throw err;
  }
  await writeFileAtomic(target, text);
}

/** A composite's file as it is, to be downloaded: also one that cannot be used here. */
export async function compositeDownload(home: string, path: string): Promise<CompositeDownload> {
  const { target, name } = place(home, "composite", path);
  try {
    return { fileName: name + COMPOSITE_FILE_EXTENSION, text: await readFile(target, "utf8") };
  } catch (err) {
    if (hasCode(err, "ENOENT") || hasCode(err, "EISDIR"))
      throw new LibraryError(404, `There is no composite “${path}” (any more).`, { cause: err });
    throw err;
  }
}

/** Makes a new folder, with the folders it is in. Refuses if there is one of that name already. */
export async function createCompositeFolder(home: string, path: string): Promise<void> {
  const { target } = place(home, "folder", path);
  if (isInTrash(path)) throw new LibraryError(400, "Nothing new is made in the trash: it only holds what was deleted.");
  if (await exists(target)) throw new LibraryError(409, `There already is ${describe("folder", path)}.`);
  await mkdir(target, { recursive: true });
}

/** Refuses the trash itself, which the app keeps: it is not renamed, moved or deleted. */
function notTheTrash(kind: CompositeKind, path: string): void {
  if (kind === "folder" && isInTrash(path) && libraryPathParts(path).length === 1)
    throw new LibraryError(400, "The trash is kept by the app: it cannot be renamed, moved or deleted.");
}

/**
 * Moves a composite or a folder to another path: another name, another folder, or both. Refuses if the target
 * exists, and to move a folder into itself. Nothing is moved into the trash or out of it this way
 * (trashComposite, restoreComposite), but within it, it can be.
 */
export async function moveComposite(home: string, kind: CompositeKind, from: string, to: string): Promise<void> {
  if (from === to) return;
  notTheTrash(kind, from);
  if (isInTrash(from) !== isInTrash(to))
    throw new LibraryError(
      400,
      isInTrash(to) ? "A composite goes to the trash by being deleted." : `“${from}” is in the trash: restore it instead.`,
    );
  await move(home, kind, from, to);
}

/** moveComposite without the trash's rules. */
async function move(home: string, kind: CompositeKind, from: string, to: string): Promise<void> {
  if (from === to) return;
  const source = place(home, kind, from);
  const target = place(home, kind, to);
  if (kind === "folder" && isInLibraryFolder(from, to)) throw new LibraryError(400, "A folder cannot be moved into itself.");
  await mustBe(source.target, kind, from);
  if ((await exists(target.target)) && !(await sameFile(source.target, target.target))) {
    throw new LibraryError(409, `There already is ${describe(kind, to)}.`);
  }
  await mkdir(dirname(target.target), { recursive: true });
  await rename(source.target, target.target);
}

/**
 * Deletes a composite's file that is in the trash, or a folder that is empty on disk (see removeEmptyFolder).
 * There is no way back. A composite that is not in the trash goes there first (trashComposite).
 */
export async function deleteComposite(home: string, kind: CompositeKind, path: string): Promise<void> {
  const { target } = place(home, kind, path);
  notTheTrash(kind, path);
  await mustBe(target, kind, path);
  if (kind === "composite") {
    if (!isInTrash(path))
      throw new LibraryError(400, `“${path}” is not in the trash: a composite goes there before it is deleted for good.`);
    await rm(target, { force: true });
  } else await removeEmptyFolder(target, path);
}

/** `path`, or if there is something of that kind there already, the first of "name (2)", "name (3)", … that is free. */
async function freePath(home: string, kind: CompositeKind, path: string): Promise<string> {
  const { parent, name } = splitLibraryPath(path);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? path : libraryPathIn(parent, `${name} (${n})`);
    if (!(await exists(place(home, kind, candidate).target))) return candidate;
  }
}

/** Puts a composite in the trash, under the path it has. Returns its path there. */
export async function trashComposite(home: string, path: string): Promise<string> {
  if (isInTrash(path)) throw new LibraryError(400, `“${path}” is in the trash already.`);
  await mustBe(place(home, "composite", path).target, "composite", path);
  const to = await freePath(home, "composite", libraryPathIn(TRASH_FOLDER, path));
  await move(home, "composite", path, to);
  return to;
}

/** Takes a composite out of the trash to the path it had, or a free one beside it. Returns where it is now. The folders of the trash it leaves empty go. */
export async function restoreComposite(home: string, path: string): Promise<string> {
  if (!isInTrash(path) || libraryPathParts(path).length < 2) throw new LibraryError(400, `“${path}” is not in the trash.`);
  await mustBe(place(home, "composite", path).target, "composite", path);
  const to = await freePath(home, "composite", restoredPath(path));
  await move(home, "composite", path, to);
  for (let folder = splitLibraryPath(path).parent; libraryPathParts(folder).length > 1; folder = splitLibraryPath(folder).parent) {
    try {
      await deleteComposite(home, "folder", folder);
    } catch (err) {
      if (err instanceof LibraryError) break; // not empty: neither is anything it is in
      throw err;
    }
  }
  return to;
}

/**
 * Deletes for good every composite in the trash, and then the folders of the trash that are empty. What is in
 * the trash that is not a composite stays, with the folders it is in.
 */
export async function emptyCompositeTrash(home: string): Promise<void> {
  const { trash } = await listComposites(home);
  const empty = async (folder: CompositeFolder): Promise<void> => {
    for (const inner of folder.folders) await empty(inner);
    for (const composite of folder.composites) await deleteComposite(home, "composite", composite.path);
    if (folder.path !== TRASH_FOLDER) {
      await deleteComposite(home, "folder", folder.path).catch((err: unknown) => {
        if (!(err instanceof LibraryError)) throw err;
      });
    }
  };
  await empty(trash);
}
