// The picture that stands for each workflow of the library, where they are listed: the finished image of the
// workflow as far as one can be deduced (shared/src/execution/final.ts), out of what was last generated of the
// workflow as it is now. Nothing is generated for this: a workflow that gave no image yet has no picture.
import { join } from "node:path";
import { finalCandidates, pictureOf, type FinalCandidate } from "@fasterism/shared/execution/final";
import { WORKFLOW_FILE_EXTENSION } from "@fasterism/shared/workflow/file";
import { libraryPathParts, workflowsIn, type LibraryPictures } from "@fasterism/shared/workflow/library";
import { ENGINE_DIRECTORY } from "./engine/engine.ts";
import { previewFile } from "./engine/previews.ts";
import type { StepStatuses } from "./engine/statuses.ts";
import { libraryDirectory, listLibrary } from "./library.ts";
import { loadWorkflow } from "./workflowfile.ts";

/** The candidates of the workflow files read so far, each for as long as its file is not written again. */
const read = new Map<string, { readonly modified: number; readonly candidates: readonly FinalCandidate[] }>();

async function candidatesOf(file: string, modified: number): Promise<readonly FinalCandidate[]> {
  const known = read.get(file);
  if (known?.modified === modified) return known.candidates;
  let candidates: readonly FinalCandidate[];
  try {
    candidates = finalCandidates(await loadWorkflow(file));
  } catch {
    candidates = []; // not a workflow this build can read, or gone meanwhile: it is listed without a picture
  }
  read.set(file, { modified, candidates });
  return candidates;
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
    const candidates = await candidatesOf(file, modified);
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
