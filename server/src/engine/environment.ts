// Where the programs are that the worker does a job with (worker.ts, WorkerEnvironment): worked out for each
// job from the settings as they are then, so that a Siril named on the Settings page is the one the next step
// runs in.
import { cpus } from "node:os";
import { ensurePython, pythonDirectory } from "../python.ts";
import { rcAstroExecutable } from "../rcastro.ts";
import { loadSettings } from "../settingsfile.ts";
import { configuredStarnet, ensureSirilIni, sirilIniPath } from "../sirilconfig.ts";
import { executableFor } from "../sirilpath.ts";
import type { WorkerEnvironment } from "./worker.ts";

/** What the real worker is told beside each job. */
export function workerEnvironment(settingsPath: string): () => Promise<WorkerEnvironment> {
  return async () => {
    const settings = await loadSettings(settingsPath);
    const python = await ensurePython(pythonDirectory(settingsPath), (message) => console.log(`fasterism: ${message}`));
    const sirilIni = await ensureSirilIni(sirilIniPath(settingsPath));
    const rcastro = rcAstroExecutable();
    const starnet = await configuredStarnet(sirilIni);
    // (steps side by side share the cores: each Siril is told to take its part of them)
    const parallel = Math.max(1, settings.siril.parallel);
    const threads = parallel > 1 ? Math.max(2, Math.ceil(cpus().length / Math.min(parallel, 4))) : undefined;
    return {
      python,
      siril: executableFor(settings.siril.path),
      sirilIni,
      ...(rcastro === undefined ? {} : { rcastro }),
      ...(starnet === undefined ? {} : { starnet }),
      ...(threads === undefined ? {} : { threads }),
    };
  };
}
