// The routes of the composites kept for re-use: listing them, saving one (from the editor, or a file that was
// uploaded), handing one out to be downloaded, moving them and their folders, and the trash: deleting one
// puts it there, to be restored or deleted for good. composites.ts
// does the work; these routes check what they are sent and say what went wrong.
import {
  isCompositeDeleteRequest,
  isCompositeFolderRequest,
  isCompositeGuidanceRequest,
  isCompositeMoveRequest,
  isCompositeRestoreRequest,
  isCompositeSaveRequest,
  isCompositeTrashRequest,
  type CompositeDownload,
  type CompositeLibrary,
  type CompositeSteps,
  type CompositeTrashResult,
} from "@fasterism/shared/workflow/composites";
import { isLibraryPath } from "@fasterism/shared/workflow/library";
import { HttpError, route, type ApiRequest } from "./api.ts";
import {
  compositeDownload,
  compositeSteps,
  createCompositeFolder,
  deleteComposite,
  emptyCompositeTrash,
  listComposites,
  moveComposite,
  restoreComposite,
  saveComposite,
  setCompositeGuidance,
  trashComposite,
} from "./composites.ts";
import { LibraryError } from "./library.ts";
import { checked, homeDirectoryOf } from "./libraryapi.ts";

/** Adds the routes of the saved composites. `settingsPath` is the settings file, which says where the home directory is. */
export function registerCompositeRoutes(settingsPath: string): void {
  // One at a time: a save looks whether the file is there before it writes it, and no move may come in between.
  let last: Promise<unknown> = Promise.resolve();
  const composites = <T>(method: string, path: string, handler: (home: string, req: ApiRequest) => Promise<T>): void => {
    route(method, path, (req): Promise<T> => {
      const result = last.then(async () => {
        try {
          return await handler(await homeDirectoryOf(settingsPath), req);
        } catch (err) {
          if (err instanceof LibraryError) throw new HttpError(err.status, err.message);
          throw err;
        }
      });
      last = result.catch(() => undefined);
      return result;
    });
  };

  composites("GET", "/api/composites", (home): Promise<CompositeLibrary> => listComposites(home));

  composites("GET", "/api/composites/steps", (home): Promise<CompositeSteps> => compositeSteps(home));

  composites("GET", "/api/composites/file", (home, { url }): Promise<CompositeDownload> => {
    const path = url.searchParams.get("path");
    if (path === null || path === "") throw new HttpError(400, "which composite? (no path given)");
    return compositeDownload(home, checked(isLibraryPath, path));
  });

  composites("POST", "/api/composites/save", async (home, { body }): Promise<CompositeLibrary> => {
    const { path, composite, replace } = checked(isCompositeSaveRequest, body);
    await saveComposite(home, path, composite, replace);
    return listComposites(home);
  });

  composites("POST", "/api/composites/guidance", async (home, { body }): Promise<CompositeLibrary> => {
    const { path, guidance } = checked(isCompositeGuidanceRequest, body);
    await setCompositeGuidance(home, path, guidance);
    return listComposites(home);
  });

  composites("POST", "/api/composites/folder", async (home, { body }): Promise<CompositeLibrary> => {
    await createCompositeFolder(home, checked(isCompositeFolderRequest, body).path);
    return listComposites(home);
  });

  composites("POST", "/api/composites/move", async (home, { body }): Promise<CompositeLibrary> => {
    const { kind, from, to } = checked(isCompositeMoveRequest, body);
    await moveComposite(home, kind, from, to);
    return listComposites(home);
  });

  composites("POST", "/api/composites/delete", async (home, { body }): Promise<CompositeLibrary> => {
    const { kind, path } = checked(isCompositeDeleteRequest, body);
    await deleteComposite(home, kind, path);
    return listComposites(home);
  });

  composites("POST", "/api/composites/trash", async (home, { body }): Promise<CompositeTrashResult> => {
    const path = await trashComposite(home, checked(isCompositeTrashRequest, body).path);
    return { library: await listComposites(home), path };
  });

  composites("POST", "/api/composites/restore", async (home, { body }): Promise<CompositeTrashResult> => {
    const path = await restoreComposite(home, checked(isCompositeRestoreRequest, body).path);
    return { library: await listComposites(home), path };
  });

  composites("POST", "/api/composites/empty-trash", async (home): Promise<CompositeLibrary> => {
    await emptyCompositeTrash(home);
    return listComposites(home);
  });
}
