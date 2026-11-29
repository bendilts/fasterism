// The picture that stands for each workflow of the library, where they are listed: the finished image of the
// workflow as far as one can be deduced (shared/src/execution/final.ts), out of what was last generated of the
// workflow as it is now. Nothing is generated for this: a workflow that gave no image yet has no picture.
//
// And what the cleanup of the cache keeps whatever its limits (engine/cachegc.ts): what the JPEG, TIFF and
// Write-up steps of the workflows gave, while it is still what they give as the workflows are now.
import { join } from "node:path";
import { finalCandidates, pictureOf, type FinalCandidate } from "@fasterism/shared/execution/final";
import { fingerprints } from "@fasterism/shared/execution/fingerprint";
import { flatten } from "@fasterism/shared/execution/plan";
import { JPEG, TIFF, WRITE_UP } from "@fasterism/shared/tool/custom";
import { WORKFLOW_FILE_EXTENSION } from "@fasterism/shared/workflow/file";
import { libraryPathParts, workflowsIn, type LibraryPictures } from "@fasterism/shared/workflow/library";
import { cacheKeyOf, ENGINE_DIRECTORY } from "./engine/engine.ts";
import { previewFile } from "./engine/previews.ts";
import type { StepStatuses } from "./engine/statuses.ts";
import { libraryDirectory, listLibrary } from "./library.ts";
import { loadWorkflow } from "./workflowfile.ts";

/** What a workflow file is read for here. */
interface Read {
  readonly candidates: readonly FinalCandidate[];
  /** The fingerprints of its JPEG, TIFF and Write-up steps. */
  readonly exported: readonly string[];
}

/** What the workflow files read so far are read for, each for as long as its file is not written again. */
const read = new Map<string, Read & { readonly modified: number }>();

/** The tools whose outputs are what a workflow is made for: the files that leave the app. */
const EXPORTS: ReadonlySet<string> = new Set([JPEG.id, TIFF.id, WRITE_UP.id]);

async function readOf(file: string, modified: number): Promise<Read> {
  const known = read.get(file);
  if (known?.modified === modified) return known;
  let found: Read;
  try {
    const workflow = await loadWorkflow(file);
    const steps = flatten(workflow);
    const prints = fingerprints(steps);
    found = {
      candidates: finalCandidates(workflow),
      exported: [...steps.values()].filter((step) => EXPORTS.has(step.tool.id)).flatMap((step) => prints.get(step.id) ?? []),
    };
  } catch {
    found = { candidates: [], exported: [] }; // not a workflow this build can read, or gone meanwhile: it is listed without a picture
  }
  read.set(file, { modified, ...found });
  return found;
}

/**
 * The cache keys of what the JPEG, TIFF and Write-up steps of the workflows of the library (not those in its
 * trash) gave when they were last done, if that is still what they give: the last attempt at the step as it is
 * now (its fingerprint) completed or was found cached. The cleanup of the cache leaves those entries alone
 * (docs/engine.md, "The cache").
 */
export async function libraryOutputs(home: string, statuses: StepStatuses): Promise<ReadonlySet<string>> {
  const library = await listLibrary(home);
  const exported: string[] = [];
  for (const { path, modified } of workflowsIn(library.root)) {
    const file = join(libraryDirectory(home), ...libraryPathParts(path)) + WORKFLOW_FILE_EXTENSION;
    exported.push(...(await readOf(file, modified)).exported);
  }
  const records = await statuses.lookup(exported);
  const keys = new Set<string>();
  for (const record of Object.values(records)) {
    if (record.status !== "completed" && record.status !== "cached") continue;
    const key = record.outputs === undefined ? undefined : cacheKeyOf(record.outputs);
    if (key !== undefined) keys.add(key);
  }
  return keys;
}

/** The id of the picture of every workflow in the library that has one (GET previewUrl(id)), by library path. */
export async function libraryPictures(home: string, statuses: StepStatuses): Promise<LibraryPictures["pictures"]> {
  const library = await listLibrary(home);
  const engine = join(home, ENGINE_DIRECTORY);
  const pictures: LibraryPictures["pictures"] = {};
  const files = new Set<string>();
  for (const { path, modified } of [...workflowsIn(library.root), ...workflowsIn(library.trash)]) {
    const file = join(libraryDirectory(home), ...libraryPathParts(path)) + WORKFLOW_FILE_EXTENSION;
    files.add(file);
    const { candidates } = await readOf(file, modified);
    const records = await statuses.lookup(candidates.map((candidate) => candidate.fingerprint));
    for (const candidate of candidates) {
      const picture = pictureOf(candidate, records[candidate.fingerprint]);
      // (the pictures can be cleared away while the statuses still name them)
      if (picture !== undefined && (await previewFile(engine, picture)) !== undefined) {
        pictures[path] = picture;
        break;
      }
    }
  }
  for (const file of read.keys()) if (!files.has(file)) read.delete(file);
  return pictures;
}
