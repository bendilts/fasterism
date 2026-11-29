// The routes of "Start from your frames" (docs/starting.md):
//   GET  /api/starter/folders               → LightFolders: the folders of lights, the newest first
//   GET  /api/starter/scan?folder=<folder>  → FrameScan: what is in a folder of lights, and around it (starter.ts)
//   POST /api/starter/build { plan }        → { workflow }: the workflow of a plan, for the editor to put on its
//                                              empty canvas as one edit (it is not saved here)
import { isStarterBuildRequest, type FrameScan, type LightFolders } from "@fasterism/shared/workflow/starter";
import type { ReadonlyWorkflow } from "@fasterism/shared/workflow/workflow";
import { HttpError, route } from "./api.ts";
import { OperationError } from "./assistant/operations.ts";
import { checked, homeDirectoryOf } from "./libraryapi.ts";
import { rcAstroExecutable } from "./rcastro.ts";
import { loadSettings } from "./settingsfile.ts";
import { configuredStarnet, ensureSirilIni, sirilIniPath } from "./sirilconfig.ts";
import { buildStarter, lightFolders, scanFrames, ScanError } from "./starter.ts";

export function registerStarterRoutes(settingsPath: string): void {
  route("GET", "/api/starter/folders", async (): Promise<LightFolders> => lightFolders(await homeDirectoryOf(settingsPath)));

  route("GET", "/api/starter/scan", async ({ url }): Promise<FrameScan> => {
    const folder = url.searchParams.get("folder");
    if (folder === null || folder.trim() === "") throw new HttpError(400, "which folder? (no folder given)");
    const home = await homeDirectoryOf(settingsPath);
    const starnet = (await configuredStarnet(await ensureSirilIni(sirilIniPath(settingsPath)))) !== undefined;
    try {
      return await scanFrames(home, folder, { starnet, rcAstro: rcAstroExecutable() !== undefined });
    } catch (err) {
      if (err instanceof ScanError) throw new HttpError(err.status, err.message);
      throw err;
    }
  });

  route("POST", "/api/starter/build", async ({ body }): Promise<{ workflow: ReadonlyWorkflow }> => {
    const { plan } = checked(isStarterBuildRequest, body);
    const settings = await loadSettings(settingsPath);
    try {
      return { workflow: buildStarter(plan, settings) };
    } catch (err) {
      // a plan the wizard made always builds: one that does not is a plan from elsewhere, or a mistake here
      if (err instanceof OperationError) throw new HttpError(422, err.message);
      throw err;
    }
  });
}
