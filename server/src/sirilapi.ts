// The routes about the programs the app works with:
//   GET  /api/siril/executable?path=…   → ExecutableCheck (which program a value of the Siril setting stands for)
//   POST /api/siril/check { path }      → SirilCheck: whether the app can work on this machine, one finding for
//                                         each thing it needs (Siril, that it runs a script, the worker's Python
//                                         environment) or can use (StarNet, RC Astro's tool)
import { execFile, spawn } from "node:child_process";
import { dirname } from "node:path";
import { isSirilCheckRequest, type ExecutableCheck, type SirilCheck, type StarnetStatus } from "@fasterism/shared/api";
import { HttpError, route } from "./api.ts";
import { ensurePython, pythonDirectory, PythonError } from "./python.ts";
import { rcAstroExecutable } from "./rcastro.ts";
import { configuredStarnet, ensureSirilIni, sirilIniPath, starnetScript, STARNET_SCRIPT } from "./sirilconfig.ts";
import { executableExists, executableFor, MINIMUM_SIRIL, sirilVersion, versionAtLeast } from "./sirilpath.ts";

type Finding = SirilCheck["checks"][number];

/**
 * Whether the Siril at `binary` runs a script of commands: what every step asks of it. The script is given on
 * Siril's standard input, which is closed only once Siril's own Python has said it is there (or has had its
 * time) and the programs Siril starts after it are done: Siril starts one a moment after it starts, and another
 * after that has said it is there, and on macOS a Siril that is gone by then has the system
 * kill that Python and put a crash report on the screen (server/worker/sirilcli.py does the same for the steps).
 */
function runsScripts(binary: string, ini: string): Promise<{ readonly ok: boolean; readonly detail: string }> {
  return new Promise((resolve) => {
    const child = spawn(binary, ["-i", ini, "-s", "-"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let said = "";
    let closed = false;
    let settling = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      child.stdin.end();
    };
    // (once its Python has said it is there, Siril starts another a moment after: the input is closed once Siril
    // has had no program of its own running for 150 ms, or after five seconds)
    const settle = (): void => {
      if (settling) return;
      settling = true;
      clearTimeout(patience);
      const giveUpAt = Date.now() + 5000;
      let quietSince: number | undefined;
      const look = (): void => {
        if (closed) return;
        execFile("pgrep", ["-P", String(child.pid)], (error) => {
          const now = Date.now();
          const busy = error === null && process.platform !== "win32";
          quietSince = busy ? undefined : (quietSince ?? now);
          if ((quietSince !== undefined && now - quietSince > 150) || now > giveUpAt) close();
          else setTimeout(look, 20);
        });
      };
      look();
    };
    // (three seconds for Siril to begin starting its Python at all, and twenty more for that Python to answer)
    let patience = setTimeout(close, 3000);
    const heard = (chunk: string): void => {
      said += chunk;
      if (/Python module is up-to-date|Python module updated|Failed to|Python scripts will be unavailable/.test(said)) settle();
      else if (!closed && said.includes("Preparing python virtual environment")) {
        clearTimeout(patience);
        patience = setTimeout(close, 20_000);
      }
    };
    child.stdout.setEncoding("utf8").on("data", heard);
    child.stderr.setEncoding("utf8").on("data", heard);
    const giveUp = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("error", (error) => {
      clearTimeout(patience);
      clearTimeout(giveUp);
      resolve({ ok: false, detail: `Siril could not be started: ${error.message}` });
    });
    child.on("close", () => {
      clearTimeout(patience);
      clearTimeout(giveUp);
      const ok = said.includes("Script execution finished successfully");
      const last = said
        .split("\n")
        .map((line) => line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim())
        .filter((line) => line !== "")
        .at(-1);
      resolve({
        ok,
        detail: ok ? "A script of commands ran to its end" : `A script of commands did not run: ${last ?? "Siril said nothing"}`,
      });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.write(`requires ${MINIMUM_SIRIL}\nsetext fit\n`);
  });
}

/** What RC Astro's tool says of the licences on this computer, in a line; undefined if it could not be asked. */
function rcAstroLicences(binary: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(binary, ["--no-banner", "license", "--json"], { timeout: 60_000, windowsHide: true }, (_error, stdout) => {
      for (const line of stdout.split("\n")) {
        try {
          const event: unknown = JSON.parse(line);
          if (typeof event !== "object" || event === null || !("licenseStatus" in event) || !Array.isArray(event.licenseStatus)) continue;
          const products = event.licenseStatus.flatMap((entry: unknown) =>
            typeof entry === "object" && entry !== null && "name" in entry && "status" in entry && typeof entry.name === "string"
              ? [`${entry.name}: ${entry.status === "permanent" || entry.status === "trial" ? "licensed" : "not licensed"}`]
              : [],
          );
          if (products.length > 0) return resolve(products.join(", "));
        } catch {
          continue;
        }
      }
      resolve(undefined);
    });
  });
}

/** Which StarNet the program at `binary` is, as it says in its help ("StarNet2 v2.6.2"): "2.6.2"; undefined if it does not say. */
function starnetVersion(binary: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    // (run from its own folder, as StarNet.py runs it: it looks for its weights beside it)
    execFile(binary, ["--help"], { cwd: dirname(binary), timeout: 30_000, windowsHide: true }, (_error, stdout, stderr) => {
      resolve(/starnet2?[\s_]+v?(\d+\.\d+(?:\.\d+)?)/i.exec(`${stdout}\n${stderr}`)?.[1]);
    });
  });
}

/** Where StarNet's command line program is downloaded, as its authors' own script for Siril names it. */
export const STARNET_DOWNLOAD = "https://www.starnetastro.com/cli-tools/starnet/";

/**
 * What the check says of StarNet: the star removal and Separate stars run its command line program through
 * StarNet.py, the script its authors keep for Siril, so both have to be there.
 */
async function starnetFinding(ini: string, askVersion = true): Promise<Finding> {
  const [program, script] = await Promise.all([configuredStarnet(ini), starnetScript(ini)]);
  const version = program === undefined || !askVersion ? undefined : await starnetVersion(program);
  const named = program === undefined ? undefined : version === undefined ? program : `StarNet ${version} at ${program}`;
  const getScript =
    `Siril's script ${STARNET_SCRIPT}, which runs it, is not there: it comes with Siril's scripts repository (in Siril, ` +
    "Preferences › Scripts: use the online scripts repository, and update it)";
  const detail =
    named !== undefined && script !== undefined
      ? `${named}, run through Siril's script ${script} (which gets the Python packages it needs for Siril's own Python the first time it runs)`
      : named !== undefined
        ? `${named}, but ${getScript}`
        : `Not set up: star removal and Separate stars need StarNet's command line program (starnetastro.com), named in Siril's preferences or on the PATH` +
          (script === undefined ? `; and ${getScript}` : `, which Siril runs through its script ${script}`);
  const ok = named !== undefined && script !== undefined;
  return {
    label: "StarNet",
    ok,
    optional: true,
    // not needed to work, but the app counts on separating stars in many places (docs/settings.md, "The Siril tab")
    recommended: true,
    detail,
    ...(named === undefined ? { link: { label: "StarNet's command line program (free)", url: STARNET_DOWNLOAD } } : {}),
  };
}

export function registerSirilRoutes(settingsPath: string): void {
  route("GET", "/api/siril/executable", ({ url }): ExecutableCheck => {
    const path = url.searchParams.get("path");
    const executable = executableFor(path === null || path.trim() === "" ? null : path.trim());
    return { executable, exists: executableExists(executable) };
  });

  // what can be seen of StarNet without running it: quick enough to ask whenever a workflow that needs it is open
  route("GET", "/api/siril/starnet", async (): Promise<StarnetStatus> => {
    const finding = await starnetFinding(await ensureSirilIni(sirilIniPath(settingsPath)), false);
    return { ok: finding.ok, detail: finding.detail, link: finding.link ?? null };
  });

  let running = false;
  route("POST", "/api/siril/check", async ({ body }): Promise<SirilCheck> => {
    if (!isSirilCheckRequest(body)) throw new HttpError(400, isSirilCheckRequest.getErrors(body, "body").join("; "));
    if (running) throw new HttpError(409, "a check is already running");
    running = true;
    try {
      const executable = executableFor(body.path === null || body.path.trim() === "" ? null : body.path.trim());
      const checks: Finding[] = [];
      const found = executableExists(executable);
      const version = found ? ((await sirilVersion(executable)) ?? null) : null;
      checks.push({
        label: "Siril",
        ok: found && version !== null && versionAtLeast(version, MINIMUM_SIRIL),
        optional: false,
        detail: !found
          ? `Siril was not found at ${executable}: choose its program (siril-cli), the application or the folder it is installed in`
          : version === null
            ? `${executable} did not say which version of Siril it is`
            : versionAtLeast(version, MINIMUM_SIRIL)
              ? `Siril ${version}`
              : `Siril ${version} is older than ${MINIMUM_SIRIL}, which the app's commands are written for`,
      });
      const ini = await ensureSirilIni(sirilIniPath(settingsPath));
      if (found) checks.push({ label: "Scripts", optional: false, ...(await runsScripts(executable, ini)) });
      try {
        const python = await ensurePython(pythonDirectory(settingsPath));
        checks.push({ label: "The app's Python environment", ok: true, optional: false, detail: python });
      } catch (error) {
        if (!(error instanceof PythonError)) throw error;
        checks.push({ label: "The app's Python environment", ok: false, optional: false, detail: error.message });
      }
      checks.push(await starnetFinding(ini));
      const rcastro = rcAstroExecutable();
      checks.push({
        label: "RC Astro's tools",
        ok: rcastro !== undefined,
        optional: true,
        detail:
          rcastro === undefined
            ? "Not installed: BlurXTerminator, NoiseXTerminator and StarXTerminator need RC Astro's command line tool (rc-astro.com) and its licences"
            : ((await rcAstroLicences(rcastro)) ?? rcastro),
      });
      return { ok: checks.every((check) => check.ok || check.optional), executable, version, checks };
    } finally {
      running = false;
    }
  });
}
