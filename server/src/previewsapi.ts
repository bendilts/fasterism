// The routes of the real previews (engine/realpreview.ts): asking for one, saying that one is no longer
// wanted, and its pictures.
import { isAbandonPreviewRequest, isRealPreviewRequest, type RealPreview } from "@fasterism/shared/realpreview";
import { join } from "node:path";
import { fileRoute, HttpError, route } from "./api.ts";
import { ENGINE_DIRECTORY, type Environment } from "./engine/engine.ts";
import { PreviewError, realPreviewFile, RealPreviews, type StatusSource } from "./engine/realpreview.ts";

/** Adds the routes. `statuses` is what the generations keep of how each step ended: a preview reads what they gave. */
export function registerPreviewRoutes(env: Environment, statuses: StatusSource): RealPreviews {
  const previews = new RealPreviews(env, statuses);

  route("POST", "/api/previews", async ({ body }): Promise<RealPreview> => {
    if (!isRealPreviewRequest(body)) throw new HttpError(400, isRealPreviewRequest.getErrors(body, "request").join("; "));
    try {
      return await previews.request(body);
    } catch (err) {
      // (not the server's failure: the reason is for the user)
      if (err instanceof PreviewError) throw new HttpError(err.status, err.message);
      throw err;
    }
  });

  route("POST", "/api/previews/abandon", ({ body }) => {
    if (!isAbandonPreviewRequest(body)) throw new HttpError(400, isAbandonPreviewRequest.getErrors(body, "request").join("; "));
    previews.abandon(body.session, body.stop === true);
    return {};
  });

  // (realPreviewPictureUrl in shared/src/realpreview.ts) The id is made of everything the picture depends on.
  fileRoute("/api/previews/", async (name) => {
    const [id, file, ...more] = name.split("/");
    if (id === undefined || file === undefined || more.length > 0) return undefined;
    const path = await realPreviewFile(join(await env.home(), ENGINE_DIRECTORY), id, file);
    // (<name>.values: the real values of a picture, realPreviewValuesUrl)
    return path === undefined ? undefined : { path, type: path.endsWith(".values") ? "application/octet-stream" : "image/jpeg" };
  });

  return previews;
}
