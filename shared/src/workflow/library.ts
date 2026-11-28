// The workflow library: the `.workflow` files the app keeps in the `Workflows` folder of the home directory,
// the folders they are sorted into, and each file's save history. These are the shapes that cross the API
// (the files themselves are the server's business: server/src/library.ts).
//
// A workflow is named by its path in the library: the folders it is in and its own name, joined with "/",
// without the file extension ("Nebulae/Wizard SHO"). Its name is its title: there is no other.
import {
  isArray,
  isEqual,
  isInteger,
  isLazy,
  isNumber,
  isObject,
  isOption,
  isRecord,
  isSome,
  isString,
  refine,
  type ValidatedType,
  type Validator,
} from "../validator.ts";
import { isWorkflow } from "./workflow.ts";

/** The folder inside the home directory that holds the workflows. Created when first needed. */
export const WORKFLOWS_DIRECTORY = "Workflows";

const FORBIDDEN_CHARACTERS = /[\\/:*?"<>|\u0000-\u001f]/;
const MAX_NAME_LENGTH = 120;
/** Names Windows keeps for its devices, alone or before a dot ("NUL", "com1.txt"): no file can have them there. */
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/**
 * Why `name` cannot be the name of a workflow or of a folder; undefined if it can. A name is a file name on
 * whatever system the server runs on, so it has to be one everywhere.
 */
export function libraryNameError(name: string): string | undefined {
  if (name.trim() === "") return "A name is needed";
  if (name !== name.trim()) return "A name cannot start or end with a space";
  if (name.startsWith(".")) return "A name cannot start with a dot";
  if (name.endsWith(".")) return "A name cannot end with a dot";
  if (FORBIDDEN_CHARACTERS.test(name)) return 'A name cannot contain any of \\ / : * ? " < > |';
  if (RESERVED_NAME.test(name)) return `“${name}” is a name Windows keeps for itself`;
  if (name.length > MAX_NAME_LENGTH) return `A name cannot be longer than ${MAX_NAME_LENGTH} characters`;
  return undefined;
}

/** The names a library path is made of, outermost folder first. None for the library itself (""). */
export function libraryPathParts(path: string): string[] {
  return path === "" ? [] : path.split("/");
}

/** The path of what is called `name` inside the folder `parent` ("" for the library itself). */
export function libraryPathIn(parent: string, name: string): string {
  return parent === "" ? name : `${parent}/${name}`;
}

/** The folder a path is in ("" for the library itself), and its own name. */
export function splitLibraryPath(path: string): { parent: string; name: string } {
  const parts = libraryPathParts(path);
  return { parent: parts.slice(0, -1).join("/"), name: parts.at(-1) ?? "" };
}

/** Whether `path` is `folder` or something inside it. */
export function isInLibraryFolder(folder: string, path: string): boolean {
  return folder === "" || path === folder || path.startsWith(`${folder}/`);
}

/** A path in the library: names that can each be a file name, joined with "/". "" is the library itself. */
export const isLibraryPath = refine(isString, (path, where) =>
  libraryPathParts(path).flatMap((part) => {
    const error = libraryNameError(part);
    return error === undefined ? [] : [`${where}: ${error} (got ${JSON.stringify(part)})`];
  }),
);

export const isLibraryWorkflow = isObject({
  /** The workflow's name, which is its title. */
  name: isString,
  path: isLibraryPath,
  /** When the file was last written, in milliseconds since 1970. */
  modified: isNumber,
});
export type LibraryWorkflow = ValidatedType<typeof isLibraryWorkflow>;

export interface LibraryFolder {
  /** "" for the library itself. */
  name: string;
  path: string;
  /** Sorted by name, as are the workflows. */
  folders: LibraryFolder[];
  workflows: LibraryWorkflow[];
}
export const isLibraryFolder: Validator<LibraryFolder> = isObject({
  name: isString,
  path: isLibraryPath,
  folders: isArray(isLazy((): Validator<LibraryFolder> => isLibraryFolder)),
  workflows: isArray(isLibraryWorkflow),
});

/**
 * The folder of the library that deleted workflows go to, under the path they had (a workflow deleted from
 * "Nebulae/Wizard SHO" is "Trash/Nebulae/Wizard SHO"), until they are restored there or deleted for good. The
 * app keeps it: it is listed apart from the rest (Library.trash), nothing new is made in it, nothing is saved
 * to what is in it, and it cannot itself be renamed, moved or deleted.
 */
export const TRASH_FOLDER = "Trash";

/** Whether `path` is the trash or something in it. (Told apart by its first name in any case: some file systems do not.) */
export function isInTrash(path: string): boolean {
  return libraryPathParts(path)[0]?.toLowerCase() === TRASH_FOLDER.toLowerCase();
}

/** Where something in the trash was before it was deleted, and is restored to. */
export function restoredPath(path: string): string {
  return libraryPathParts(path).slice(1).join("/");
}

/** GET /api/workflows, and the answer to everything that changes the library: all of it. */
export const isLibrary = isObject({
  /** The absolute path of the Workflows folder on the server's machine. */
  directory: isString,
  /** Everything but the trash. */
  root: isLibraryFolder,
  /** The trash (TRASH_FOLDER), as a folder of the library; empty if there is none on disk yet. */
  trash: isLibraryFolder,
});
export type Library = ValidatedType<typeof isLibrary>;

/**
 * GET /api/workflows/pictures: for every workflow that has one, by its path, the id of the picture that stands
 * for it (GET previewUrl(id), generation.ts): its JPEG or TIFF if it has made one, or else the image furthest along
 * that it has generated as it is now (execution/final.ts).
 */
export const isLibraryPictures = isObject({ pictures: isRecord(isString) });
export type LibraryPictures = ValidatedType<typeof isLibraryPictures>;

/** Every workflow in a folder and the folders inside it. */
export function workflowsIn(folder: LibraryFolder): LibraryWorkflow[] {
  return [...folder.workflows, ...folder.folders.flatMap(workflowsIn)];
}

const isLibraryKind = isSome(isEqual("workflow"), isEqual("folder"));
export type LibraryKind = ValidatedType<typeof isLibraryKind>;

/** POST /api/workflows/create: a new, empty workflow, or a new folder. Answers with the library. */
export const isCreateRequest = isObject({ kind: isLibraryKind, path: isLibraryPath });
export type CreateRequest = ValidatedType<typeof isCreateRequest>;

/** POST /api/workflows/move: renames a workflow or a folder, moves it to another folder, or both. A workflow's history goes with it. Answers with the library. */
export const isMoveRequest = isObject({ kind: isLibraryKind, from: isLibraryPath, to: isLibraryPath });
export type MoveRequest = ValidatedType<typeof isMoveRequest>;

/**
 * POST /api/workflows/delete: deletes for good a workflow in the trash with its history, or a folder that has
 * nothing in it. A workflow that is not in the trash is put there instead (POST /api/workflows/trash). Answers
 * with the library.
 */
export const isDeleteRequest = isObject({ kind: isLibraryKind, path: isLibraryPath });
export type DeleteRequest = ValidatedType<typeof isDeleteRequest>;

/** POST /api/workflows/trash: puts a workflow in the trash, with its history, under the path it has. */
export const isTrashRequest = isObject({ path: isLibraryPath });
export type TrashRequest = ValidatedType<typeof isTrashRequest>;
/** The answer: the library, and where in the trash the workflow is now (another name if that one was taken). */
export const isTrashResult = isObject({ library: isLibrary, path: isLibraryPath });
export type TrashResult = ValidatedType<typeof isTrashResult>;

/**
 * POST /api/workflows/restore: takes a workflow out of the trash, back to the path it had (another name if
 * that one is taken meanwhile). Folders of the trash it leaves empty go. Answers like the trash does: with
 * where the workflow is now.
 */
export const isRestoreRequest = isObject({ path: isLibraryPath });
export type RestoreRequest = ValidatedType<typeof isRestoreRequest>;

/** POST /api/workflows/empty-trash: deletes for good every workflow in the trash, and the folders it leaves empty. Answers with the library. */

/**
 * GET /api/workflows/file?path=: a workflow, titled with its name, and its revision: how many saves its
 * history has. Whoever saves says which revision the change was made to (`base`), so that several editors of
 * the same workflow (windows, and whatever else saves through the API or writes the file) cannot each
 * overwrite what the other did.
 */
export const isOpenedWorkflow = isObject({ path: isLibraryPath, workflow: isWorkflow, revision: isInteger });
export type OpenedWorkflow = ValidatedType<typeof isOpenedWorkflow>;

/** GET /api/workflows/version?path=&version=: the workflow as one of its saves left it, titled with its name now. */
export const isWorkflowVersion = isObject({ path: isLibraryPath, workflow: isWorkflow });
export type WorkflowVersion = ValidatedType<typeof isWorkflowVersion>;

/**
 * Who made a save, when it was not the user in the editor: an assistant (an AI working through
 * `npm run workflow`, server/src/assistant), and which one where that is known. A save without a source is the
 * user's own. `agent` is a short name in lower case; the ones the app knows by name are in AGENT_NAMES, and any
 * other is shown as it is.
 */
export const isSaveSource = isObject({
  kind: isEqual("assistant"),
  agent: isOption(
    refine(isString, (agent, where) =>
      /^[a-z0-9][a-z0-9 ._-]{0,39}$/.test(agent) ? [] : [`${where} is not a short name in lower case (got ${JSON.stringify(agent)})`],
    ),
  ),
});
export type SaveSource = ValidatedType<typeof isSaveSource>;

/** The assistants the app knows by name, by the `agent` of a save's source. */
export const AGENT_NAMES: Readonly<Record<string, string>> = { claude: "Claude", gpt: "GPT", gemini: "Gemini" };

/** Who a source is, in words: "Claude", or "an AI assistant" where it is not known which. */
export function sourceName(source: SaveSource): string {
  if (source.agent === undefined) return "an AI assistant";
  return Object.hasOwn(AGENT_NAMES, source.agent) ? (AGENT_NAMES[source.agent] ?? source.agent) : source.agent;
}

/** Whether two saves were made by the same hand: both by the user, or both by the same assistant. */
export function sameSource(a: SaveSource | undefined, b: SaveSource | undefined): boolean {
  return a?.kind === b?.kind && a?.agent === b?.agent;
}

/**
 * PUT /api/workflows/file: replaces the file of an existing workflow. `label` says what was changed ("Add
 * Files"). `base` is the revision the sender has: if the workflow is at another one by now (it was saved from
 * elsewhere), nothing is saved and the answer is 409 (SAVE_CONFLICT_STATUS) with the workflow as it is now
 * (isSaveConflict), for the sender to make the change to that instead (workflow/rebase.ts) and save again.
 * `client` is who saves, if they also listen for changes (LIVE_PATH): they are not told of their own save.
 * `source` is who made the change, when it was not the user in the editor: it is kept with the save in the history.
 */
export const isSaveRequest = isObject({
  path: isLibraryPath,
  workflow: isWorkflow,
  label: isString,
  base: isInteger,
  client: isOption(isString),
  source: isOption(isSaveSource),
});
export type SaveRequest = ValidatedType<typeof isSaveRequest>;

/** The HTTP status of a save refused because its `base` is not the workflow's revision any more. */
export const SAVE_CONFLICT_STATUS = 409;

/**
 * The body of a save refused with SAVE_CONFLICT_STATUS: besides the error, the workflow as it is now, with the
 * revision to make the next save to. Without `current` when the file cannot be read as a workflow just now.
 */
export const isSaveConflict = isObject({ error: isString, current: isOption(isOpenedWorkflow) });
export type SaveConflict = ValidatedType<typeof isSaveConflict>;

/**
 * The WebSocket on which an editor hears at once what others do to the workflow it has open: saves from other
 * windows and through the API, and changes made to the file itself. Text messages of JSON, both ways.
 */
export const LIVE_PATH = "/api/workflows/live";

/**
 * What an editor says on the live socket.
 *  - `watch`: which workflow it has open and at which revision, and who it is (the `client` of its saves). If
 *    the workflow is at another revision, it is told so at once (`changed`), as after every change from then
 *    on. Said again whenever it opens another workflow; one connection watches one workflow.
 *  - `unwatch`: it has none open any more.
 */
export const isLiveRequest = isSome(
  isObject({ type: isEqual("watch"), path: isLibraryPath, revision: isInteger, client: isString }),
  isObject({ type: isEqual("unwatch") }),
);
export type LiveRequest = ValidatedType<typeof isLiveRequest>;

/**
 * What an editor is told on the live socket about the workflow it watches.
 *  - `changed`: it is at another revision now: the whole of it, as GET /api/workflows/file would give it.
 *  - `moved`: it has another path now (renamed, moved, or a folder it is in was). The connection watches it there.
 *  - `gone`: it was deleted. The connection watches nothing any more.
 */
export const isLiveEvent = isSome(
  isObject({ type: isEqual("changed"), current: isOpenedWorkflow }),
  isObject({ type: isEqual("moved"), from: isLibraryPath, to: isLibraryPath }),
  isObject({ type: isEqual("gone"), path: isLibraryPath }),
);
export type LiveEvent = ValidatedType<typeof isLiveEvent>;

/** One save of a workflow, in its history. */
export const isSaveInfo = isObject({
  /** Counts the saves of this workflow, from 0. */
  version: isInteger,
  /** When it was saved, in milliseconds since 1970 on the server's clock. */
  time: isNumber,
  /** What was changed, as the editor called it. */
  label: isString,
  /** Who made it, when it was not the user in the editor. */
  source: isOption(isSaveSource),
});
export type SaveInfo = ValidatedType<typeof isSaveInfo>;

/** GET /api/workflows/history?path=: every save, oldest first. */
export const isSaveList = isObject({ saves: isArray(isSaveInfo) });
export type SaveList = ValidatedType<typeof isSaveList>;

/** The answer to a save: what it added to the history, and the workflow's revision now, the `base` of the next save. */
export const isSaveResult = isObject({ saves: isArray(isSaveInfo), revision: isInteger });
export type SaveResult = ValidatedType<typeof isSaveResult>;

/** Saves less than this apart belong to one sitting, and are shown as one entry of the history. */
export const HISTORY_IDLE_MS = 2 * 60 * 1000;
/** The most saves shown as one entry. */
export const HISTORY_GROUP_SIZE = 20;

/**
 * The saves as the history shows them: in groups, each a run of saves by one hand (`sameSource`: the user's
 * are never in one entry with an assistant's, nor one assistant's with another's) with no pause of `idleMs` or
 * more in it and at most `size` long. Oldest group first, and oldest save first in each. A group once full or followed
 * by a pause never changes again, so its first save's version identifies it.
 */
export function groupSaves(saves: readonly SaveInfo[], idleMs = HISTORY_IDLE_MS, size = HISTORY_GROUP_SIZE): SaveInfo[][] {
  const groups: SaveInfo[][] = [];
  for (const save of saves) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    if (group && previous && group.length < size && save.time - previous.time < idleMs && sameSource(save.source, previous.source))
      group.push(save);
    else groups.push([save]);
  }
  return groups;
}
