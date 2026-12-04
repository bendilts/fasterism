// Sharing a workflow as one file, and importing one (docs/sharing.md).
//
// The file is a tar archive (tar.ts) called `<title>.fasterism`:
//   workflow.json            the workflow, its steps up to the masters carrying what their runs gave (`imported`)
//   keywords.json            the header keywords of the frames those steps gave, by content hash: the frames
//                            themselves stay behind, and a Write-up is made of their keywords
//   share.json               what the file is: its title, its finished image (shared/src/sharing.ts)
//   runs.json                what the steps after the masters gave where the workflow was made: for showing it
//   writeup.json             what its Write-up step gave, if it has one
//   pictures/<id>.jpg …      the pictures of every step, as the engine keeps them (previews.ts)
//   final/image.jpg          the finished image: what its JPEG step gave
//   files/<hash>/<name>      the files the steps after the masters read, each with its sidecar beside it
// `workflow.json` comes first, and says what else is to be in the archive: nothing it does not name is taken
// out of one. Everything is named by its content hash, so the parts can be kept apart from the workflow (a web
// site that hands out the workflow alone and the rest as it is asked for) without anything else changing.
//
// Importing puts the files and the pictures into the engine's `imports` folder (engine/imports.ts) and the
// workflow into the library. Nothing of an archive is trusted: the names in it are checked against what the
// workflow says, and each file's content against the hash it is named by.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { fingerprints } from "@fasterism/shared/execution/fingerprint";
import { flatten, type FlatStep } from "@fasterism/shared/execution/plan";
import { sharedCut, withImported, withoutFolders, withSources } from "@fasterism/shared/execution/sharing";
import { isPictureSize } from "@fasterism/shared/generation";
import {
  isShareSource,
  mayFetchFrom,
  SHARE_FORMAT,
  SHARED_WORKFLOW_EXTENSION,
  type ShareManifest,
  type SharePlan,
  type ShareRuns,
} from "@fasterism/shared/sharing";
import { JPEG, WRITE_UP } from "@fasterism/shared/tool/custom";
import { isPlainFileName, type ImportedFile, type ImportedStep } from "@fasterism/shared/workflow/imported";
import { parseWorkflow, serializeWorkflow } from "@fasterism/shared/workflow/file";
import { libraryNameError } from "@fasterism/shared/workflow/library";
import type { Workflow } from "@fasterism/shared/workflow/workflow";
import { ValidationError } from "@fasterism/shared/validator";
import { isRecord } from "@fasterism/shared/validator";
import { ENGINE_DIRECTORY, recordedFiles, type Environment } from "./engine/engine.ts";
import { fileIndex, isKeywords, type FileRef, type Keywords } from "./engine/files.ts";
import { importedFileDirectory, importedFilePaths, importedPictures, importsDirectory } from "./engine/imports.ts";
import { previewFile, previewSizeFile, stretchedPictures } from "./engine/previews.ts";
import { Arriving, PreviewError, type StatusSource } from "./engine/realpreview.ts";
import { addToLibrary, libraryDirectory } from "./library.ts";
import { TAR_END, TarError, tarEntries, tarHeader, TarNameError, tarPadding } from "./tar.ts";

/** A workflow that cannot be shared as it is, or a file that is no shared workflow: said to the user as it is. */
export class ShareError extends Error {
  override readonly name = "ShareError";
  /** 409: something has to be generated first. 422: the file cannot be used. */
  readonly status: 409 | 422;
  constructor(status: 409 | 422, message: string) {
    super(message);
    this.status = status;
  }
}

const WORKFLOW_ENTRY = "workflow.json";
const KEYWORDS_ENTRY = "keywords.json";
/** What the file is, the runs of the steps after the masters, the finished image and the write-up: for whoever shows the workflow (shared/src/sharing.ts). */
const MANIFEST_ENTRY = "share.json";
const RUNS_ENTRY = "runs.json";
const FINAL_ENTRY = "final/image.jpg";
const WRITEUP_ENTRY = "writeup.json";
/** Of a file that comes without the workflow's files: where they are kept (`ShareSource`). */
const SOURCE_ENTRY = "source.json";
/** What is kept of a picture, by how the name of each file ends after the picture's id (previews.ts). */
const PICTURE_FILES = [".jpg", ".large.jpg", ".json", ".size.json"];

/** One file of the archive: what it is called there, and where it is on disk. */
interface Entry {
  readonly name: string;
  readonly size: number;
  /** A file on disk, or else what is made for the archive (`data`). */
  readonly path?: string;
  readonly data?: Buffer;
}

/** A workflow as it is shared: the document, and the files that go with it. */
export interface Share {
  readonly fileName: string;
  /** In the order they are sent: the workflow first. */
  readonly entries: readonly Entry[];
  readonly plan: SharePlan;
}

async function sizeOf(path: string): Promise<number | undefined> {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What sharing `workflow` puts into the file: nothing is generated for it, so what the steps after the masters
 * read has to be there (generated as the workflow is now, and still kept). Throws ShareError where it is not.
 */
export async function shareOf(workflow: Workflow, env: Environment, statuses: StatusSource): Promise<Share> {
  const home = await env.home();
  const root = join(home, ENGINE_DIRECTORY);
  const steps = flatten(workflow);
  const prints = fingerprints(steps);
  const cut = sharedCut(steps);
  const arriving = new Arriving(steps, env, statuses, home, root, workflow.title);
  const records = await statuses.lookup([...prints.values()]);
  const entries = new Map<string, Entry>();
  const files: SharePlan["files"] = [];
  const listedFiles = new Set<string>();
  const pictures = new Set<string>();
  const add = async (name: string, path: string, needed: boolean): Promise<number> => {
    const size = await sizeOf(path);
    if (size === undefined) {
      if (needed) throw new ShareError(409, `“${basename(path)}” is no longer there to share: generate the workflow again, then share it`);
      return 0;
    }
    entries.set(name, { name, path, size });
    return size;
  };
  const addPicture = async (id: string): Promise<boolean> => {
    const small = await previewFile(root, id);
    if (small === undefined) return false;
    // (whichever folder has it, the engine's own or that of the imports, has all of it)
    for (const ending of PICTURE_FILES) await add(`pictures/${id}${ending}`, join(dirname(small), `${id}${ending}`), false);
    pictures.add(id);
    return true;
  };
  const addFile = async (
    step: FlatStep,
    file: FileRef | ImportedFile,
    path: string,
    sidecar: string | undefined,
  ): Promise<ImportedFile> => {
    if (!isPlainFileName(file.name)) throw new ShareError(422, `“${file.name}” has a name that cannot be shared`);
    const size = await add(`files/${file.hash}/${file.name}`, path, true);
    if (sidecar !== undefined) await add(`files/${file.hash}/${basename(sidecar)}`, sidecar, true);
    // (each file once, however many steps give it)
    if (!listedFiles.has(file.hash)) files.push({ name: file.name, size, from: step.label });
    listedFiles.add(file.hash);
    return { name: file.name, hash: file.hash, size, ...(sidecar === undefined ? {} : { sidecar: basename(sidecar) }) };
  };

  // what a step gave besides what travels: named, and its keywords taken along, for what reads no pixels (a Write-up)
  const index = fileIndex(join(root, "index"));
  const keywords: Record<string, Keywords> = {};
  const noted = async (file: { readonly hash: string; readonly name: string; readonly path?: string }): Promise<void> => {
    if (Object.hasOwn(keywords, file.hash)) return;
    const known =
      (await index.knownKeywords(file.hash)) ??
      (file.path === undefined
        ? undefined
        : await index.keywords({ path: file.path, hash: file.hash, name: file.name }).catch(() => undefined));
    if (known !== undefined) keywords[file.hash] = known;
  };
  const listedOn = async (step: FlatStep, port: string, outputs: string | undefined): Promise<readonly FileRef[]> => {
    if (outputs !== undefined) return (await recordedFiles(root, outputs, port)) ?? [];
    // (a step that is not cached, Files, is read as it is now; anything else was not generated as it is)
    if (env.runner(step)?.cached !== false) return [];
    return arriving.gave(step.id, port).catch(() => []);
  };

  const imported = new Map<string, ImportedStep>();
  const runs: ShareRuns = {};
  let final: ShareManifest["final"];
  let writeup = false;
  try {
    for (const id of cut.kept) {
      const step = steps.get(id);
      if (!step) continue;
      // a step that came with a shared workflow itself goes on as it came, with what came with it
      const came = step.node.imported;
      if (came !== undefined) {
        for (const list of Object.values(came.files)) {
          for (const file of list) {
            const place = importedFilePaths(root, file);
            await addFile(step, file, place.path, place.sidecar);
            await noted({ ...file, path: place.path });
          }
        }
        for (const file of Object.values(came.listed ?? {}).flat()) await noted(file);
        for (const picture of Object.values(came.images ?? {})) await addPicture(picture);
        continue;
      }
      const record = records[prints.get(id) ?? ""];
      const carried = cut.carried.filter((source) => source.step === id);
      const given: Record<string, ImportedFile[]> = {};
      for (const { port } of carried) {
        let gave: readonly FileRef[];
        try {
          gave = await arriving.gave(id, port);
        } catch (err) {
          if (!(err instanceof PreviewError)) throw err;
          throw new ShareError(
            409,
            `What “${step.label}” gives is not there to share: it has not been generated as it is now, or the cache has let go of it. Generate the workflow, then share it`,
          );
        }
        given[port] = [];
        for (const file of gave) {
          given[port].push(await addFile(step, file, file.path, file.sidecar));
          await noted(file);
        }
      }
      const done = record !== undefined && record.status !== "error" ? record : undefined;
      const listed: Record<string, { name: string; hash: string }[]> = {};
      for (const port of step.tool.outputs) {
        if (done === undefined || Object.hasOwn(given, port.id)) continue;
        const gave = (await listedOn(step, port.id, done.outputs)).filter((file) => isPlainFileName(file.name));
        if (gave.length === 0) continue;
        listed[port.id] = gave.map((file) => ({ name: file.name, hash: file.hash }));
        for (const file of gave) await noted(file);
      }
      const images: Record<string, string> = {};
      for (const [port, picture] of Object.entries(done?.images ?? {})) if (await addPicture(picture)) images[port] = picture;
      imported.set(id, {
        status: done?.status === "skipped" ? "skipped" : "done",
        message: done?.message ?? null,
        counts: done?.counts ?? Object.fromEntries(Object.entries(given).map(([port, list]) => [port, list.length])),
        ...(Object.keys(images).length === 0 ? {} : { images, stretched: await stretchedPictures(root, images) }),
        ...(done?.results === undefined ? {} : { results: done.results }),
        files: given,
        ...(Object.keys(listed).length === 0 ? {} : { listed }),
      });
    }
    // What the steps after the cut gave here is not theirs to carry (they are run where the workflow is
    // imported), but a page that shows the workflow shows it of them: their pictures and what they measured.
    for (const step of steps.values()) {
      if (cut.kept.has(step.id)) continue;
      const record = records[prints.get(step.id) ?? ""];
      if (record === undefined || record.status === "error") continue;
      const images: Record<string, string> = {};
      for (const [port, picture] of Object.entries(record.images ?? {})) if (await addPicture(picture)) images[port] = picture;
      runs[step.id] = {
        status: record.status === "skipped" ? "skipped" : "done",
        message: record.message,
        counts: record.counts ?? {},
        ...(Object.keys(images).length === 0 ? {} : { images, stretched: await stretchedPictures(root, images) }),
        ...(record.results === undefined ? {} : { results: record.results }),
        files: {},
      };
    }
    // the finished image: what the first JPEG step that was generated gave, and the picture of what it was given
    for (const step of steps.values()) {
      const outputs = records[prints.get(step.id) ?? ""]?.outputs;
      if (step.tool.id !== JPEG.id || step.mapped !== undefined || outputs === undefined) continue;
      const [file] = (await recordedFiles(root, outputs, JPEG.outputs[0].id)) ?? [];
      const size = file === undefined ? undefined : await sizeOf(file.path);
      if (file === undefined || size === undefined) continue;
      entries.set(FINAL_ENTRY, { name: FINAL_ENTRY, path: file.path, size });
      const source = step.inputs[JPEG.inputs[0].id]?.[0];
      const given = source === undefined ? undefined : (imported.get(source.step)?.images ?? runs[source.step]?.images)?.[source.port];
      const sizeFile = given === undefined ? undefined : await previewSizeFile(root, given);
      let pixels: { width?: number; height?: number } = {};
      try {
        const read: unknown = sizeFile === undefined ? undefined : JSON.parse(await readFile(sizeFile, "utf8"));
        if (isPictureSize(read)) pixels = { width: read.width, height: read.height };
      } catch {
        // (a picture without its size: the page that shows it finds out as it loads)
      }
      final = { file: FINAL_ENTRY, bytes: size, ...(given === undefined ? {} : { picture: given }), ...pixels };
      break;
    }
    for (const step of steps.values()) {
      const outputs = records[prints.get(step.id) ?? ""]?.outputs;
      if (step.tool.id !== WRITE_UP.id || outputs === undefined) continue;
      const [file] = (await recordedFiles(root, outputs, WRITE_UP.outputs[0].id)) ?? [];
      if (file === undefined || (await add(WRITEUP_ENTRY, file.path, false)) === 0) continue;
      writeup = true;
      break;
    }
  } finally {
    await arriving.flush();
    await index.flush();
  }

  // sound: the workflow that was given, with what some of its steps carry, which serializeWorkflow checks
  const made = (name: string, text: string): Entry => {
    const data = Buffer.from(text);
    return { name, size: data.length, data };
  };
  const manifest: ShareManifest = {
    format: SHARE_FORMAT,
    version: 1,
    title: workflow.title,
    created: new Date().toISOString(),
    steps: steps.size,
    kept: cut.kept.size,
    ...(final === undefined ? {} : { final }),
    ...(writeup ? { writeup: true } : {}),
  };
  // (the workflow first, then what is small, the files last)
  const list = [
    made(WORKFLOW_ENTRY, serializeWorkflow(withoutFolders(withImported(workflow, imported)) as Workflow)),
    made(MANIFEST_ENTRY, JSON.stringify(manifest, null, 1)),
    made(RUNS_ENTRY, JSON.stringify(runs)),
    made(KEYWORDS_ENTRY, JSON.stringify(keywords)),
    ...[...entries.values()].sort((a, b) => Number(a.name.startsWith("files/")) - Number(b.name.startsWith("files/"))),
  ];
  let bytes = TAR_END.length;
  try {
    for (const entry of list) bytes += tarHeader(entry.name, entry.size).length + entry.size + tarPadding(entry.size).length;
  } catch (err) {
    if (err instanceof TarNameError) throw new ShareError(422, `A file of this workflow has a name too long to share: ${err.message}`);
    throw err;
  }
  const title = libraryNameError(workflow.title) === undefined ? workflow.title : "Workflow";
  const fileName = `${title}${SHARED_WORKFLOW_EXTENSION}`;
  return {
    fileName,
    entries: list,
    plan: { fileName, kept: cut.kept.size, steps: steps.size, files, pictures: pictures.size, bytes },
  };
}

/** The archive of a share, as it is sent. */
export function shareStream(share: Share): Readable {
  return Readable.from(
    (async function* (): AsyncGenerator<Buffer> {
      for (const entry of share.entries) {
        yield tarHeader(entry.name, entry.size, Date.now() / 1000);
        if (entry.data !== undefined) yield entry.data;
        else if (entry.path !== undefined && entry.size > 0) {
          let sent = 0;
          // (as much as was said, whatever happens to the file meanwhile: the header has gone out)
          for await (const chunk of createReadStream(entry.path, { end: entry.size - 1 }) as AsyncIterable<Buffer>) {
            sent += chunk.length;
            yield chunk;
          }
          if (sent !== entry.size) throw new Error(`${entry.path} changed while it was being shared`);
        }
        yield tarPadding(entry.size);
      }
      yield TAR_END;
    })(),
  );
}

/** The longest `workflow.json` that is read: a workflow of thousands of steps with all they measured is a few megabytes. */
const MAX_WORKFLOW_BYTES = 64 << 20;
/** The longest sidecar and the longest file of a picture that are taken out of an archive. */
const MAX_SMALL_BYTES = 64 << 20;

const isKeywordsFile = isRecord(isKeywords);

async function whole(content: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of content) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Writes what arrives beside `path` and renames it into place once it is whole. */
async function writeInto(path: string, content: AsyncIterable<Buffer>): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const part = `${path}.${process.pid}.part`;
  try {
    await pipeline(Readable.from(content), createWriteStream(part));
    await rename(part, path);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

/**
 * Takes in a shared workflow as it arrives (the archive `shareStream` makes): its files and pictures into the
 * engine's `imports` folder of the home directory, the workflow into the library under its title (or `name`),
 * beside whatever is called that already. Returns its library path. Throws ShareError for a file that is no
 * shared workflow, or one whose content is not what it says.
 */
export async function importShare(home: string, source: AsyncIterable<Buffer>, name?: string): Promise<string> {
  const root = join(home, ENGINE_DIRECTORY);
  const unusable = (why: string): ShareError => new ShareError(422, `This file cannot be imported: ${why}`);
  let workflow: Workflow | undefined;
  /** Where each file the workflow names goes, by its name in the archive, and how long it may be. */
  const wanted = new Map<string, { readonly path: string; readonly size?: number }>();
  const files: { readonly file: ImportedFile; readonly step: FlatStep }[] = [];
  /** The hashes the workflow names, of what came and of what did not: those whose keywords are taken. */
  const named = new Set<string>();
  let keywords: Record<string, Keywords> = {};
  /** Where the files that did not come are kept (`source.json`), if the file says. */
  let keptAt: string | undefined;
  try {
    for await (const entry of tarEntries(source)) {
      if (workflow === undefined) {
        if (entry.name !== WORKFLOW_ENTRY) throw unusable("it does not begin with a workflow");
        if (entry.size > MAX_WORKFLOW_BYTES) throw unusable("its workflow is too big");
        try {
          // (sound: a workflow that was checked, its folders left empty, whoever made the file)
          workflow = withoutFolders(parseWorkflow((await whole(entry.content)).toString("utf8"))) as Workflow;
        } catch (err) {
          if (err instanceof SyntaxError) throw unusable("its workflow cannot be read");
          if (err instanceof ValidationError) throw unusable(`its workflow is not one this version of the app reads (${err.message})`);
          throw err;
        }
        for (const step of flatten(workflow).values()) {
          const came = step.node.imported;
          if (came === undefined) continue;
          for (const file of Object.values(came.files).flat()) {
            const place = importedFilePaths(root, file);
            wanted.set(`files/${file.hash}/${file.name}`, { path: place.path, size: file.size });
            if (place.sidecar !== undefined && file.sidecar !== undefined)
              wanted.set(`files/${file.hash}/${file.sidecar}`, { path: place.sidecar });
            files.push({ file, step });
            named.add(file.hash);
          }
          for (const file of Object.values(came.listed ?? {}).flat()) named.add(file.hash);
          for (const picture of Object.values(came.images ?? {})) {
            for (const ending of PICTURE_FILES)
              wanted.set(`pictures/${picture}${ending}`, { path: join(importedPictures(root), `${picture}${ending}`) });
          }
        }
        continue;
      }
      if (entry.name === SOURCE_ENTRY) {
        if (entry.size > MAX_SMALL_BYTES) throw unusable("it does not say where its files are kept");
        let said: unknown;
        try {
          said = JSON.parse((await whole(entry.content)).toString("utf8"));
        } catch {
          said = undefined;
        }
        if (!isShareSource(said) || !mayFetchFrom(said.files))
          throw unusable("where it says its files are kept is no address to fetch from");
        keptAt = said.files.endsWith("/") ? said.files : `${said.files}/`;
        continue;
      }
      if (entry.name === KEYWORDS_ENTRY) {
        if (entry.size > MAX_SMALL_BYTES) throw unusable("its keywords are too big");
        let said: unknown;
        try {
          said = JSON.parse((await whole(entry.content)).toString("utf8"));
        } catch {
          throw unusable("its keywords cannot be read");
        }
        if (!isKeywordsFile(said)) throw unusable("its keywords cannot be read");
        keywords = said;
        continue;
      }
      const place = wanted.get(entry.name);
      // (what the workflow does not name is passed over)
      if (place === undefined) continue;
      if (place.size === undefined ? entry.size > MAX_SMALL_BYTES : entry.size !== place.size)
        throw unusable(`“${basename(entry.name)}” is not of the size the workflow says`);
      await writeInto(place.path, entry.content);
    }
  } catch (err) {
    if (err instanceof TarError) throw unusable("it is not a shared workflow, or only a part of one");
    throw err;
  }
  if (workflow === undefined) throw unusable("it is empty");

  const later = new Set<string>();
  // every file the workflow says came with it is here now, and is what it is named as
  const index = fileIndex(join(root, "index"));
  try {
    for (const { file, step } of files) {
      const place = importedFilePaths(root, file);
      let hash: string | undefined;
      try {
        hash = (await index.refs([place]))[0]?.hash;
      } catch {
        hash = undefined;
      }
      if (hash === undefined) {
        // (a file that says where its files are kept need not bring them: each is fetched when a step first needs it)
        if (keptAt !== undefined) {
          later.add(file.hash);
          continue;
        }
        throw unusable(`“${file.name}”, which ${step.label} gives, is not in it`);
      }
      if (hash !== file.hash) {
        // (what is not the file it is named as is not kept under that name)
        await rm(importedFileDirectory(root, file.hash), { recursive: true, force: true });
        throw unusable(`“${file.name}”, which ${step.label} gives, is not the file the workflow names`);
      }
    }
    // (the keywords of the frames that stayed behind, and of what came: as the engine would have read them)
    for (const [hash, said] of Object.entries(keywords)) if (named.has(hash)) await index.learnKeywords(hash, said);
  } finally {
    await index.flush();
  }

  const title = name ?? workflow.title;
  if (later.size > 0 && keptAt !== undefined) {
    const kept = keptAt;
    // sound: the workflow that was checked, some of its files with where they are fetched from
    workflow = withSources(workflow, (file) => (later.has(file.hash) ? `${kept}${file.hash}/` : undefined)) as Workflow;
  }
  return addToLibrary(home, libraryNameError(title) === undefined ? title : "Imported workflow", workflow, "Import");
}

/** What was imported less than this long ago is never removed: its workflow may not be in the library yet. */
const PRUNE_GRACE_MS = 10 * 60 * 1000;

/** Every content hash that an `imported` of a document names: of its files, its pictures and what it lists. */
function namedIn(value: unknown, into: Set<string>, inside = false): void {
  if (typeof value === "string") {
    if (inside && /^[0-9a-f]{64}$/.test(value)) into.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) namedIn(item, into, inside);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) namedIn(item, into, inside || key === "imported");
  }
}

/**
 * Removes from the engine's `imports` folder of the home directory what no workflow of the library names any
 * more, the trash counted (what is there can be restored): the files and pictures that came with shared
 * workflows since deleted for good. Looked at after a workflow is deleted for good. A workflow that cannot be
 * read keeps everything (nothing is removed on a guess), and so does a failure of any kind: it is tidying.
 */
export async function pruneImports(home: string, now = Date.now()): Promise<void> {
  const root = join(home, ENGINE_DIRECTORY);
  const named = new Set<string>();
  const old = async (path: string): Promise<boolean> => now - (await stat(path)).mtimeMs > PRUNE_GRACE_MS;
  try {
    const files = await readdir(join(importsDirectory(root), "files")).catch(() => []);
    const pictures = await readdir(importedPictures(root)).catch(() => []);
    if (files.length === 0 && pictures.length === 0) return;
    const library = libraryDirectory(home);
    for (const entry of await readdir(library, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".workflow")) continue;
      namedIn(JSON.parse(await readFile(join(entry.parentPath, entry.name), "utf8")), named);
    }
    for (const hash of files) {
      const directory = importedFileDirectory(root, hash);
      if (!named.has(hash) && (await old(directory))) await rm(directory, { recursive: true, force: true });
    }
    for (const name of pictures) {
      const path = join(importedPictures(root), name);
      if (!named.has(name.split(".")[0] ?? "") && (await old(path))) await rm(path, { force: true });
    }
  } catch (err) {
    console.error("fasterism: what came with deleted shared workflows was not tidied away:", err instanceof Error ? err.message : err);
  }
}
