// What a step of a shared workflow carries in place of a run of its own (docs/sharing.md).
//
// A workflow is shared without the frames it was made from: the steps up to its masters are not run where it is
// imported (their frames are not there), and each says here what its run gave where the workflow came from: its
// status line, how many files left each output, what it measured, the pictures of its images, and the files
// that came with the workflow, which are those a step after the masters reads. Such a step is never run and is
// not to be changed: what it shows is how the masters were made.
//
// The files and the pictures are named by their content hashes, as everywhere in the engine: they are kept by
// those in the engine's `imports` folder (server/src/sharing.ts), and the document says nothing of where.
import { isStepResults } from "../execution/results.ts";
import {
  defineValidator,
  isArray,
  isEqual,
  isNullable,
  isNumber,
  isObject,
  isOption,
  isRecord,
  isSome,
  isString,
  type ValidatedType,
} from "../validator.ts";

/** A content hash: what a file or a picture is known by. */
export const isContentHash = defineValidator(
  (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value),
  (_, path) => `${path} is not a content hash (64 hex digits)`,
);

/** The name of a file in a folder: no path, and nothing that leads out of the folder it is put in. */
export const isPlainFileName = defineValidator(
  (value: unknown): value is string =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    value !== "." &&
    value !== ".." &&
    !/[/\\:\u0000-\u001f]/.test(value),
  (_, path) => `${path} is not the name of a file (a name with no path in it)`,
);

/** A file that came with the workflow: the image, and the sidecar that travels with it if it has one (a master's coverage). */
export const isImportedFile = isObject({
  name: isPlainFileName,
  /** What the file is known by on a line: its content hash, or that of the file and its sidecar together (FileRef.hash). */
  hash: isContentHash,
  /** In bytes, the sidecar not counted. */
  size: isNumber,
  sidecar: isOption(isPlainFileName),
  /**
   * Where the file is fetched from the first time a step needs it, if it did not come with the workflow: the
   * address of the folder that has it, and its sidecar, under their names (a workflow downloaded from a site
   * that keeps its files: docs/sharing.md, "Files fetched when they are needed").
   */
  from: isOption(isString),
});
export type ImportedFile = ValidatedType<typeof isImportedFile>;

export const isImportedStep = isObject({
  /** How its run ended where the workflow came from: done, or skipped as nothing arrived (docs/tools.md, "Empty inputs"). */
  status: isSome(isEqual("done"), isEqual("skipped")),
  /** Its status line. */
  message: isNullable(isString),
  /** How many files it gave, by output port (StepCounts). */
  counts: isRecord(isNumber),
  /** The pictures of what it gave, by output port: their ids (StepImages). */
  images: isOption(isRecord(isContentHash)),
  /** Of those, the ports whose picture was stretched for the screen (StretchedPictures). */
  stretched: isOption(isArray(isString)),
  /** What its run measured. */
  results: isOption(isStepResults),
  /** By output port: the files that came with the workflow. */
  files: isRecord(isArray(isImportedFile)),
  /**
   * By output port: what else it gave, each file by its name and hash and no more. The files themselves did not
   * come, so nothing can be run on them; but what is said of them elsewhere by their hashes (their header
   * keywords, which a Write-up reads) holds here too.
   */
  listed: isOption(isRecord(isArray(isObject({ name: isPlainFileName, hash: isContentHash })))),
});
export type ImportedStep = ValidatedType<typeof isImportedStep>;
