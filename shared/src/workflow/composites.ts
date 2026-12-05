// Composites kept for re-use: the `.composite` files in the `Composites` folder of the home directory, and the
// folders they are sorted into. A file holds one composite step, whole (its sub-workflow and what it promotes),
// so it can be handed to someone else as it is. These are the file's form and the shapes that cross the API
// (the files themselves are the server's business: server/src/composites.ts).
//
// Like a workflow, a saved composite is named by its path in its library, the folders and its own name without
// the extension ("Stars/Shrink and sharpen"), and its name is the name of its file: whatever name the step in
// the file has is replaced with the file's when it is read.
//
// Putting one into a workflow copies the step: the workflow never refers to the file, and changing or deleting
// the file changes no workflow.
import { COMPOSITE } from "../tool/custom.ts";
import type { DeepReadonly } from "../tool/field.ts";
import {
  assertValid,
  isArray,
  isBoolean,
  isEqual,
  isLazy,
  isNumber,
  isObject,
  isOption,
  isSome,
  isString,
  isUnknown,
  type ValidatedType,
  type Validator,
} from "../validator.ts";
import { withNewSettings } from "./file.ts";
import { isCompositeParams, type CompositeStep } from "./graph.ts";
import { isLibraryPath } from "./library.ts";

/** The folder inside the home directory that holds the saved composites. Created when the first one is saved. */
export const COMPOSITES_DIRECTORY = "Composites";
/** Saved composites are JSON files with this extension. */
export const COMPOSITE_FILE_EXTENSION = ".composite";

export const COMPOSITE_FORMAT = "fasterism/composite";
/**
 * 2: the rows of the composite's canvas are of one height, as a workflow's of its version 2 are (workflow.ts).
 * fasterism.com writes these files too, from the workflows shared with it, and has to be told of a new version
 * (docs/composites.md, "The site makes these files too").
 */
export const COMPOSITE_VERSION = 2;

/** A composite step: valid inside as any composite step of a workflow is. */
export const isCompositeStep: Validator<CompositeStep> = isObject({
  tool: isEqual(COMPOSITE.id),
  params: isCompositeParams,
  label: isOption(isString),
});

/** The longest text a composite's file says of when to use it: more than that is cut off as it is read. */
export const MAX_GUIDANCE_LENGTH = 20_000;

/** What a `.composite` file holds. */
export const isCompositeFile = isObject({
  format: isEqual(COMPOSITE_FORMAT),
  version: isEqual(COMPOSITE_VERSION),
  step: isCompositeStep,
  /**
   * When and how the composite is to be used, in its author's words: for whoever has it among their composites,
   * and for an assistant that builds a workflow for them (docs/composites.md, "When to use it"). It is of the
   * file, not of the step: a workflow the composite is put into has none of it. Left out where there is none.
   */
  guidance: isOption(isString),
});
export type CompositeFile = ValidatedType<typeof isCompositeFile>;

const named = (step: DeepReadonly<CompositeStep>, name: string): DeepReadonly<CompositeStep> =>
  step.label === name ? step : { tool: step.tool, params: step.params, label: name };

/** What is said of when to use a composite, as it is kept: without the space around it, and no longer than a file says. */
export function tidyGuidance(guidance: string): string {
  return guidance.trim().slice(0, MAX_GUIDANCE_LENGTH);
}

/** A composite step as the content of a file called `name`, with when to use it. Shares the step: both are only ever read. */
export function compositeFile(step: DeepReadonly<CompositeStep>, name: string, guidance = ""): DeepReadonly<CompositeFile> {
  const said = tidyGuidance(guidance);
  return { format: COMPOSITE_FORMAT, version: COMPOSITE_VERSION, step: named(step, name), ...(said === "" ? {} : { guidance: said }) };
}

const hasGuidance = isObject({ guidance: isString });

/** What was read from a `.composite` file (parsed JSON) says of when to use it: "" if nothing. */
export function guidanceFrom(data: unknown): string {
  return hasGuidance(data) ? tidyGuidance(data.guidance) : "";
}

const hasStep = isObject({ step: isObject({ params: isUnknown }) });
const isVersion1 = isObject({ version: isEqual(1) });

/**
 * The composite step in what was read from a `.composite` file (parsed JSON), named `name`. Settings its
 * steps do not have yet, because their tools gained them since, are at their defaults, as in a workflow that is
 * opened. Throws ValidationError if it is no composite, or uses a tool this build does not have.
 */
export function compositeFrom(data: unknown, name: string): CompositeStep {
  // (a file of version 1 is read as one of this version: its rows and spans as they are now, file.ts)
  const params = (inside: unknown): unknown => withNewSettings(inside);
  const versioned: unknown = isVersion1(data) ? { ...data, version: COMPOSITE_VERSION } : data;
  const current: unknown = hasStep(versioned)
    ? { ...versioned, step: { ...versioned.step, params: params(versioned.step.params) } }
    : versioned;
  assertValid(isCompositeFile, current, "composite");
  return { tool: current.step.tool, params: current.step.params, label: name };
}

/** The text of a `.composite` file. Throws ValidationError rather than produce a file that could not be read back. */
export function serializeComposite(step: DeepReadonly<CompositeStep>, name: string, guidance = ""): string {
  const file = compositeFile(step, name, guidance);
  assertValid(isCompositeFile, file, "composite");
  return JSON.stringify(file, null, 2) + "\n";
}

export const isSavedComposite = isObject({
  /** The composite's name: the name of its file. */
  name: isString,
  path: isLibraryPath,
  /** When the file was last written, in milliseconds since 1970. */
  modified: isNumber,
  /** Why the file cannot be used here (it is no composite, or needs a tool this build does not have); undefined if it can. */
  problem: isOption(isString),
  /** When to use it, as its file says; undefined if it says nothing. */
  guidance: isOption(isString),
});
export type SavedComposite = ValidatedType<typeof isSavedComposite>;

export interface CompositeFolder {
  /** "" for the Composites folder itself. */
  name: string;
  path: string;
  /** Sorted by name, as are the composites. */
  folders: CompositeFolder[];
  composites: SavedComposite[];
}
export const isCompositeFolder: Validator<CompositeFolder> = isObject({
  name: isString,
  path: isLibraryPath,
  folders: isArray(isLazy((): Validator<CompositeFolder> => isCompositeFolder)),
  composites: isArray(isSavedComposite),
});

/** GET /api/composites, and the answer to everything that changes the saved composites: all of them. */
export const isCompositeLibrary = isObject({
  /** The absolute path of the Composites folder on the server's machine. */
  directory: isString,
  /** Everything but the trash. */
  root: isCompositeFolder,
  /**
   * The trash (TRASH_FOLDER, library.ts), as a folder of the composites; empty if there is none on disk yet.
   * Deleted composites wait there, under the path they had, to be restored or deleted for good; none of them
   * is offered as a step (GET /api/composites/steps).
   */
  trash: isCompositeFolder,
});
export type CompositeLibrary = ValidatedType<typeof isCompositeLibrary>;

/** Every composite in a folder and the folders inside it. */
export function compositesIn(folder: CompositeFolder): SavedComposite[] {
  return [...folder.composites, ...folder.folders.flatMap(compositesIn)];
}

/**
 * GET /api/composites/steps: every saved composite that can be used here, with the step itself, in the order
 * of the library (a folder's composites, then the folders in it). What the tool search offers.
 */
export const isCompositeSteps = isObject({
  composites: isArray(isObject({ name: isString, path: isLibraryPath, step: isCompositeStep, guidance: isOption(isString) })),
});
export type CompositeSteps = ValidatedType<typeof isCompositeSteps>;

const isCompositeKind = isSome(isEqual("composite"), isEqual("folder"));
export type CompositeKind = ValidatedType<typeof isCompositeKind>;

/**
 * POST /api/composites/save: writes a composite's file. `composite` is the content of a `.composite` file as
 * parsed JSON (compositeFile, or a file someone was given), which the server checks: 422 if it is not one.
 * If there is a composite at `path` already it is replaced only when `replace` says so, and the answer is 409
 * otherwise. Answers with the library.
 */
export const isCompositeSaveRequest = isObject({ path: isLibraryPath, composite: isUnknown, replace: isBoolean });
export type CompositeSaveRequest = ValidatedType<typeof isCompositeSaveRequest>;

/**
 * POST /api/composites/guidance: says when a saved composite is to be used, in place of what its file said ("" for
 * nothing). The file is written again with it, and is otherwise as it was. Answers with the library.
 */
export const isCompositeGuidanceRequest = isObject({ path: isLibraryPath, guidance: isString });

/** POST /api/composites/folder: a new folder. Answers with the library. */
export const isCompositeFolderRequest = isObject({ path: isLibraryPath });

/** POST /api/composites/move: renames a composite or a folder, moves it to another folder, or both. Answers with the library. */
export const isCompositeMoveRequest = isObject({ kind: isCompositeKind, from: isLibraryPath, to: isLibraryPath });

/**
 * POST /api/composites/delete: deletes for good a composite in the trash, or a folder that has nothing in it.
 * A composite that is not in the trash is put there instead (POST /api/composites/trash). Answers with the library.
 */
export const isCompositeDeleteRequest = isObject({ kind: isCompositeKind, path: isLibraryPath });

/** POST /api/composites/trash: puts a composite in the trash, under the path it has. */
export const isCompositeTrashRequest = isObject({ path: isLibraryPath });
/** The answer to it and to a restore: the composites, and where the composite is now (another name if that one was taken). */
export const isCompositeTrashResult = isObject({ library: isCompositeLibrary, path: isLibraryPath });
export type CompositeTrashResult = ValidatedType<typeof isCompositeTrashResult>;

/**
 * POST /api/composites/restore: takes a composite out of the trash, back to the path it had (another name if
 * that one is taken meanwhile). Folders of the trash it leaves empty go. Answers like the trash does.
 */
export const isCompositeRestoreRequest = isObject({ path: isLibraryPath });

/** POST /api/composites/empty-trash: deletes for good every composite in the trash, and the folders it leaves empty. Answers with the library. */

/** GET /api/composites/file?path=: a composite's file as it is on disk, to be downloaded, and what the file is called. */
export const isCompositeDownload = isObject({ fileName: isString, text: isString });
export type CompositeDownload = ValidatedType<typeof isCompositeDownload>;
