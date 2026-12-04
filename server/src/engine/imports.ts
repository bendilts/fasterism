// What came with the shared workflows that were imported (docs/sharing.md): the files the steps after the
// masters read, and the pictures of the steps that are not run here.
//
// It is <home directory>/.fasterism/imports/: `files/<hash>/<name>` for each file (with its sidecar beside
// it), the hash being what the file is known by on a line (FileRef.hash), and `pictures/` for the pictures,
// named as those of the engine's own are (previews.ts). Nothing here can be made again, so neither the cleanup
// of the cache nor "Clear cache" touches it; and everything is named by its content, so two workflows that
// share a master share its file.
import { createWriteStream } from "node:fs";
import { access, mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { mayFetchFrom } from "@fasterism/shared/sharing";
import type { FlatStep } from "@fasterism/shared/execution/plan";
import type { ImportedFile } from "@fasterism/shared/workflow/imported";
import type { FileIndex, FileRef } from "./files.ts";

export function importsDirectory(root: string): string {
  return join(root, "imports");
}

/** Where the pictures that came with imported workflows are, in the engine directory `root`. */
export function importedPictures(root: string): string {
  return join(importsDirectory(root), "pictures");
}

/** The folder of one file that came with an imported workflow, and of its sidecar. */
export function importedFileDirectory(root: string, hash: string): string {
  return join(importsDirectory(root), "files", hash);
}

/** Where a file that came with an imported workflow is, with its sidecar. */
export function importedFilePaths(root: string, file: ImportedFile): { readonly path: string; readonly sidecar?: string } {
  const directory = importedFileDirectory(root, file.hash);
  return { path: join(directory, file.name), ...(file.sidecar === undefined ? {} : { sidecar: join(directory, file.sidecar) }) };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** A file that a step of a shared workflow is to give is not in this installation. */
export class ImportMissing extends Error {
  override readonly name = "ImportMissing";
}

/** The longest sidecar that is fetched. */
const MAX_SIDECAR_BYTES = 64 << 20;

/** The files being fetched just now, by where they go: two steps that need one wait for the one fetch. */
const fetching = new Map<string, Promise<void>>();

function megabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
}

/** Fetches `url` into `path`, written beside it and renamed into place once whole; no more than `most` bytes are taken. */
async function fetchInto(
  url: string,
  path: string,
  most: number,
  signal: AbortSignal | undefined,
  said: (bytes: number) => void,
): Promise<void> {
  const response = await fetch(url, { redirect: "error", ...(signal === undefined ? {} : { signal }) });
  if (!response.ok || response.body === null) throw new Error(`the site answered ${response.status}`);
  await mkdir(dirname(path), { recursive: true });
  const part = `${path}.${process.pid}.part`;
  let taken = 0;
  const counted = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      taken += chunk.length;
      if (taken > most) return done(new Error("it is bigger than the workflow says"));
      said(taken);
      done(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body), counted, createWriteStream(part));
    await rename(part, path);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

/**
 * Fetches a file that a shared workflow names and that did not come with it, and its sidecar, from where the
 * workflow says (`from`), into the place it would have had; then it must be the file it is named as (its
 * hash), or it is removed again. Throws ImportMissing with why it could not be had.
 */
async function fetchImported(
  root: string,
  file: ImportedFile,
  index: FileIndex,
  signal: AbortSignal | undefined,
  progress: ((message: string) => void) | undefined,
): Promise<void> {
  const place = importedFilePaths(root, file);
  const from = file.from ?? "";
  if (!mayFetchFrom(from))
    throw new ImportMissing(
      `“${file.name}” did not come with this workflow, and where it says to fetch it from is no address to fetch from`,
    );
  const base = from.endsWith("/") ? from : `${from}/`;
  let fetched = fetching.get(place.path);
  if (!fetched) {
    fetched = (async () => {
      let last = 0;
      const said = (bytes: number): void => {
        // (said every few megabytes: it is a status line, not a meter)
        if (bytes - last < 4e6 && bytes !== file.size) return;
        last = bytes;
        progress?.(`Fetching ${file.name}: ${megabytes(bytes)} of ${megabytes(file.size)}`);
      };
      progress?.(`Fetching ${file.name} (${megabytes(file.size)})`);
      try {
        if (place.sidecar !== undefined && file.sidecar !== undefined)
          await fetchInto(`${base}${encodeURIComponent(file.sidecar)}`, place.sidecar, MAX_SIDECAR_BYTES, signal, () => undefined);
        await fetchInto(`${base}${encodeURIComponent(file.name)}`, place.path, file.size, signal, said);
      } catch (err) {
        if (signal?.aborted === true) throw signal.reason;
        throw new ImportMissing(
          `“${file.name}” could not be fetched from ${new URL(base).host}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const hash = (await index.refs([place], signal))[0]?.hash;
      if (hash !== file.hash) {
        await rm(importedFileDirectory(root, file.hash), { recursive: true, force: true });
        throw new ImportMissing(`“${file.name}”, fetched from ${new URL(base).host}, is not the file this workflow names`);
      }
    })();
    fetching.set(place.path, fetched);
    void fetched.catch(() => undefined).finally(() => fetching.delete(place.path));
  }
  await fetched;
}

/**
 * What a step that came with a shared workflow gives here, by output port: the files that came with it, as they
 * travel along a line; one that did not come and says where it is kept is fetched first (`fetchImported`,
 * saying how far it is to `progress`). Throws ImportMissing if one that is to be there is not, or cannot be had. With `listed`, also what it gave
 * that did not come, as files that are not there (where they would be, had they come): what the engine knows of
 * a step whose files the cache let go of, their names and hashes, which is enough for whatever reads no pixels.
 */
export async function importedOutputs(
  root: string,
  step: FlatStep,
  index: FileIndex,
  signal?: AbortSignal,
  listed = false,
  progress?: (message: string) => void,
): Promise<Record<string, FileRef[]>> {
  const outputs: Record<string, FileRef[]> = {};
  if (listed) {
    for (const [port, files] of Object.entries(step.node.imported?.listed ?? {})) {
      outputs[port] = files
        .map((file) => ({ path: join(importedFileDirectory(root, file.hash), file.name), hash: file.hash, name: file.name }))
        .sort((a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0));
    }
  }
  for (const [port, files] of Object.entries(step.node.imported?.files ?? {})) {
    const places = files.map((file) => importedFilePaths(root, file));
    for (const [at, place] of places.entries()) {
      const there = (await exists(place.path)) && (place.sidecar === undefined || (await exists(place.sidecar)));
      if (there) continue;
      const file = files[at];
      // (one that says where it is kept is fetched now, the first time it is needed: docs/sharing.md)
      if (file?.from !== undefined) await fetchImported(root, file, index, signal, progress);
      else throw new ImportMissing(`“${file?.name ?? ""}” came with this workflow and is not here (any more): import the workflow again`);
    }
    outputs[port] = await index.refs(places, signal);
  }
  return outputs;
}
