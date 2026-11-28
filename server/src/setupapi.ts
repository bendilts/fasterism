// The routes of the setup wizard that are its own (the rest are the settings', tools' and Claude's routes):
//   GET /api/setup/filters → FilterScan of the home directory of the settings (filterscan.ts)
import type { FilterScan } from "@fasterism/shared/api";
import { HttpError, route } from "./api.ts";
import { scanFilters } from "./filterscan.ts";
import { loadSettings } from "./settingsfile.ts";

export function registerSetupRoutes(settingsPath: string): void {
  route("GET", "/api/setup/filters", async (): Promise<FilterScan> => {
    const home = (await loadSettings(settingsPath)).homeDirectory;
    if (home === null) throw new HttpError(409, "no home directory is set yet");
    return scanFilters(home);
  });
}
