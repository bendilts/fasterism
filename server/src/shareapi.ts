// The routes that share a workflow as one file and import one (sharing.ts; docs/sharing.md).
import { pipeline } from "node:stream/promises";
import { IMPORT_URL, isSharePlanRequest, type ImportResult, type SharePlan } from "@fasterism/shared/sharing";
import { isLibraryPath, libraryNameError } from "@fasterism/shared/workflow/library";
import { HttpError, rawRoute, route } from "./api.ts";
import type { Environment } from "./engine/engine.ts";
import type { StatusSource } from "./engine/realpreview.ts";
import { LibraryError, openWorkflow } from "./library.ts";
import { importShare, ShareError, shareOf, shareStream, type Share } from "./sharing.ts";

/** Adds the routes. `statuses` is what the generations keep of how each step ended: what a shared step says of its run. */
export function registerShareRoutes(env: Environment, statuses: StatusSource): void {
  const home = async (): Promise<string> => {
    try {
      return await env.home();
    } catch (err) {
      throw new HttpError(503, err instanceof Error ? err.message : String(err));
    }
  };
  const refused = (err: unknown): unknown =>
    err instanceof ShareError || err instanceof LibraryError ? new HttpError(err.status, err.message) : err;
  const share = async (path: string | null): Promise<Share> => {
    if (path === null || path === "" || !isLibraryPath(path)) throw new HttpError(400, "which workflow? (no path given)");
    try {
      const { workflow } = await openWorkflow(await home(), path);
      return await shareOf(workflow, env, statuses);
    } catch (err) {
      throw refused(err);
    }
  };

  route("POST", "/api/workflows/share/plan", async ({ body }): Promise<SharePlan> => {
    if (!isSharePlanRequest(body)) throw new HttpError(400, isSharePlanRequest.getErrors(body, "request").join("; "));
    return (await share(body.path)).plan;
  });

  // (shareUrl in shared/src/sharing.ts) The file itself, made as it is sent.
  rawRoute("GET", "/api/workflows/share", async (_req, res, url) => {
    const made = await share(url.searchParams.get("path"));
    res.writeHead(200, {
      "content-type": "application/x-tar",
      "content-length": made.plan.bytes,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(made.fileName)}`,
      "cache-control": "no-store",
    });
    await pipeline(shareStream(made), res);
  });

  // The body is the file. `name`: what to call the workflow, where that is not to be its own title.
  rawRoute("POST", IMPORT_URL, async (req, res, url) => {
    const name = url.searchParams.get("name") ?? undefined;
    if (name !== undefined && libraryNameError(name) !== undefined) throw new HttpError(400, libraryNameError(name) ?? "");
    let result: ImportResult;
    try {
      result = { path: await importShare(await home(), req, name) };
    } catch (err) {
      // (whatever is left of the file is not read: the answer says why)
      req.resume();
      throw refused(err);
    }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(result));
  });
}
