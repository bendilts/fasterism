// Looking around the file system of the machine the server runs on, so the editor can offer a folder chooser.
import { readdir, stat } from "node:fs/promises";
import localPath, { type PlatformPath } from "node:path";
import type { DirectoryListing } from "@fasterism/shared/api";

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** `path` is not `root` or a folder below it. */
export class OutsideRootError extends Error {
  override readonly name = "OutsideRootError";
}

/** One thing in a folder, as much of it as a listing looks at (a Dirent is one). */
export interface FolderEntry {
  readonly name: string;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

/**
 * The file system a listing looks around in: this machine's, unless a test says otherwise. How paths are
 * written is part of it, so what is done on Windows can be checked on any system (with `path.win32`).
 */
export interface FileSystem {
  readonly platform: NodeJS.Platform;
  readonly path: PlatformPath;
  readdir(path: string): Promise<readonly FolderEntry[]>;
  isDirectory(path: string): Promise<boolean>;
}

export const LOCAL: FileSystem = {
  platform: process.platform,
  path: localPath,
  readdir: (path) => readdir(path, { withFileTypes: true }),
  isDirectory,
};

/**
 * The path of the top of the file system, above every folder there is. On Windows nothing on disk is that:
 * each drive is a top of its own, and without something above them there would be no way from one drive to
 * another. So the listing of this path is the drives there, and it is the `parent` of each drive's root.
 * Elsewhere it is another way to say "/".
 */
export const TOP = "";

/** Whether `path` is `root` or lies below it, going by the paths alone (links are not followed). */
export function isWithin(root: string, path: string, { relative, resolve, sep, isAbsolute }: PlatformPath = localPath): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

const DRIVE_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The drives of a Windows machine, as the folders of TOP: those whose root can be looked into just now. */
async function listDrives(system: FileSystem): Promise<DirectoryListing> {
  const roots = [...DRIVE_LETTERS].map((letter) => `${letter}:\\`);
  const there = await Promise.all(roots.map((root) => system.isDirectory(root)));
  // (named as Windows names them, "C:": the root's own name is empty)
  const directories = roots.filter((_, index) => there[index]).map((root) => ({ name: root.slice(0, 2), path: root }));
  return { path: TOP, parent: null, directories, files: [] };
}

/**
 * The folders and the files inside `path` (absolute), each sorted by name, without hidden ones. Links to
 * folders count as folders; everything else that is not a folder is listed as a file. File-system errors (ENOENT, ENOTDIR, EACCES...) pass through.
 *
 * `path` may also be TOP: on Windows that lists the drives, and a drive's root has it as its `parent`.
 *
 * With `root` (absolute), the listing is confined to that folder: a `path` outside it throws
 * OutsideRootError (TOP is outside it too), and the root itself has no parent.
 */
export async function listDirectories(path: string, root?: string, system: FileSystem = LOCAL): Promise<DirectoryListing> {
  const { dirname, isAbsolute, join, resolve } = system.path;
  const windows = system.platform === "win32";
  if (root !== undefined && !isAbsolute(root)) throw new TypeError(`not an absolute path: ${root}`);
  const top = root === undefined ? undefined : resolve(root);
  if (path === TOP) {
    if (top !== undefined) throw new OutsideRootError(`outside ${top}: the top of the file system`);
    if (windows) return listDrives(system);
    path = "/";
  }
  if (!isAbsolute(path)) throw new TypeError(`not an absolute path: ${path}`);
  const dir = resolve(path);
  if (top !== undefined && !isWithin(top, dir, system.path)) throw new OutsideRootError(`outside ${top}: ${dir}`);
  const entries = await system.readdir(dir);
  const directories: DirectoryListing["directories"] = [];
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const entryPath = join(dir, entry.name);
    if (entry.isDirectory() || (entry.isSymbolicLink() && (await system.isDirectory(entryPath)))) {
      directories.push({ name: entry.name, path: entryPath });
    } else {
      files.push(entry.name);
    }
  }
  const byName = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  directories.sort((a, b) => byName(a.name, b.name));
  files.sort(byName);
  const above = dirname(dir);
  // (the root of a drive, or of a network share, is as far up as a path goes on Windows: the drives are above it)
  const parent = dir === top ? null : above !== dir ? above : windows ? TOP : null;
  return { path: dir, parent, directories, files };
}
