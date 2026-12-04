// The workflow library routes: listing, opening and saving the workflows kept in the home directory's
// Workflows folder, creating, moving and deleting them and their folders, and reading a workflow's save
// history. library.ts does the work; these routes check what they are sent and say what went wrong. And the
// live socket, on which the editors that have a workflow open hear of what these routes, and anything else,
// do to it (live.ts).
import { isAbsolute } from "node:path";
import {
  isCreateRequest,
  isDeleteRequest,
  isLibraryPath,
  isMoveRequest,
  isRestoreRequest,
  isSaveRequest,
  isTrashRequest,
  LIVE_PATH,
  splitLibraryPath,
  type Library,
  type OpenedWorkflow,
  type SaveList,
  type SaveResult,
  type TrashResult,
  type WorkflowVersion,
} from "@fasterism/shared/workflow/library";
import type { Validator } from "@fasterism/shared/validator";
import { HttpError, route, socketRoute, type ApiRequest } from "./api.ts";
import { isDirectory } from "./directories.ts";
import {
  createInLibrary,
  deleteFromLibrary,
  emptyTrash,
  LibraryError,
  listLibrary,
  moveInLibrary,
  openWorkflow,
  restoreFromLibrary,
  SaveConflictError,
  saveLibraryWorkflow,
  trashInLibrary,
  workflowFile,
  workflowHistory,
  workflowVersion,
} from "./library.ts";
import { LiveWorkflows } from "./live.ts";
import { loadSettings } from "./settingsfile.ts";
import { pruneImports } from "./sharing.ts";

export function checked<T>(validator: Validator<T>, body: unknown): T {
  if (!validator(body)) throw new HttpError(400, validator.getErrors(body, "request").join("; "));
  return body;
}

function pathOf(url: URL): string {
  const path = url.searchParams.get("path");
  if (path === null || path === "") throw new HttpError(400, "which workflow? (no path given)");
  return checked(isLibraryPath, path);
}

/** The home directory the settings name, or the refusal (503) that says why there is none to use. */
export async function homeDirectoryOf(settingsPath: string): Promise<string> {
  const { homeDirectory } = await loadSettings(settingsPath);
  // not 409: that is what a save is refused with when the workflow was changed elsewhere, which this is not
  if (homeDirectory === null)
    throw new HttpError(
      503,
      "No home directory is set yet: choose one in the settings, and the workflows are kept in its Workflows folder.",
    );
  if (!isAbsolute(homeDirectory) || !(await isDirectory(homeDirectory))) {
    throw new HttpError(503, `The home directory of the settings is not an existing folder: ${homeDirectory}`);
  }
  return homeDirectory;
}

/**
 * Adds the library routes. `settingsPath` is the settings file, which says where the home directory is.
 * Returns the live workflows, to stop watching their files with (`close`).
 */
export function registerLibraryRoutes(settingsPath: string): LiveWorkflows {
  const home = (): Promise<string> => homeDirectoryOf(settingsPath);

  // One at a time: a save reads the file it replaces and adds to a history that is a chain, and neither a
  // second save nor a move may come in between.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const result = last.then(task);
    last = result.catch(() => undefined);
    return result;
  };
  const library = <T>(method: string, path: string, handler: (home: string, req: ApiRequest) => Promise<T>): void => {
    route(method, path, (req): Promise<T> =>
      inTurn(async () => {
        try {
          return await handler(await home(), req);
        } catch (err) {
          if (err instanceof SaveConflictError) throw new HttpError(err.status, err.message, { current: err.current });
          if (err instanceof LibraryError) throw new HttpError(err.status, err.message);
          throw err;
        }
      }),
    );
  };

  // (reading a workflow for those who watch it takes its turn like everything else: it may add to the history)
  const live = new LiveWorkflows({
    open: (path) =>
      inTurn(async () => {
        try {
          return await openWorkflow(await home(), path);
        } catch (err) {
          if (err instanceof LibraryError || err instanceof HttpError) return undefined;
          throw err;
        }
      }),
    file: async (path) => workflowFile(await home(), path),
  });
  socketRoute(LIVE_PATH, (connection) => live.connect(connection));

  library("GET", "/api/workflows", (home): Promise<Library> => listLibrary(home));

  library("POST", "/api/workflows/create", async (home, { body }): Promise<Library> => {
    const { kind, path } = checked(isCreateRequest, body);
    await createInLibrary(home, kind, path);
    return listLibrary(home);
  });

  library("POST", "/api/workflows/move", async (home, { body }): Promise<Library> => {
    const { kind, from, to } = checked(isMoveRequest, body);
    await moveInLibrary(home, kind, from, to);
    live.moved(kind, from, to);
    return listLibrary(home);
  });

  library("POST", "/api/workflows/delete", async (home, { body }): Promise<Library> => {
    const { kind, path } = checked(isDeleteRequest, body);
    await deleteFromLibrary(home, kind, path);
    live.gone(kind, path);
    // (what came with a shared workflow goes once no workflow names it any more: docs/sharing.md)
    if (kind === "workflow") await pruneImports(home);
    return listLibrary(home);
  });

  // (who has a workflow open lets go of it when it goes to the trash: nothing is to be saved to it there)
  library("POST", "/api/workflows/trash", async (home, { body }): Promise<TrashResult> => {
    const { path } = checked(isTrashRequest, body);
    const to = await trashInLibrary(home, path);
    live.gone("workflow", path);
    return { library: await listLibrary(home), path: to };
  });

  library("POST", "/api/workflows/restore", async (home, { body }): Promise<TrashResult> => {
    const { path } = checked(isRestoreRequest, body);
    const to = await restoreFromLibrary(home, path);
    live.moved("workflow", path, to);
    return { library: await listLibrary(home), path: to };
  });

  library("POST", "/api/workflows/empty-trash", async (home): Promise<Library> => {
    for (const path of await emptyTrash(home)) live.gone("workflow", path);
    await pruneImports(home);
    return listLibrary(home);
  });

  library("GET", "/api/workflows/file", (home, { url }): Promise<OpenedWorkflow> => openWorkflow(home, pathOf(url)));

  library("PUT", "/api/workflows/file", async (home, { body }): Promise<SaveResult> => {
    const { path, workflow, label, base, client, source } = checked(isSaveRequest, body);
    try {
      const result = await saveLibraryWorkflow(home, path, workflow, label, base, Date.now(), source);
      // (as it was saved, and would be opened: titled with its name)
      live.published({ path, workflow: { ...workflow, title: splitLibraryPath(path).name }, revision: result.revision }, client);
      return result;
    } catch (err) {
      // what was in the way of this save is news to the others who have the workflow open as well
      if (err instanceof SaveConflictError && err.current) live.published(err.current);
      throw err;
    }
  });

  library("GET", "/api/workflows/history", async (home, { url }): Promise<SaveList> => ({
    saves: await workflowHistory(home, pathOf(url)),
  }));

  library("GET", "/api/workflows/version", (home, { url }): Promise<WorkflowVersion> => {
    const given = url.searchParams.get("version") ?? "";
    if (!/^\d{1,9}$/.test(given)) throw new HttpError(400, "which version? (no version number given)");
    return workflowVersion(home, pathOf(url), Number(given));
  });

  return live;
}
