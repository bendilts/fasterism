// RC Astro's command line tool (BlurXTerminator, NoiseXTerminator, StarXTerminator): a program of another
// maker that the app runs when it is installed and licensed, and does without when it is not.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { onPath } from "./sirilpath.ts";

/** Where RC Astro's installer puts the tool, on each system. */
function installDirectories(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
  if (platform === "win32") return [join(env["ProgramFiles"] ?? "C:\\Program Files", "RC-Astro", "CLI")];
  if (platform === "darwin") return ["/Applications/RC-Astro/CLI"];
  return ["/opt/rc-astro"];
}

/** The tool, if it is installed: RC_ASTRO_BIN if it names one, on the PATH, or where its installer puts it. */
export function rcAstroExecutable(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env["RC_ASTRO_BIN"];
  if (named !== undefined && existsSync(named)) return named;
  const found = onPath("rc-astro", env, platform);
  if (found !== undefined) return found;
  const name = platform === "win32" ? "rc-astro.exe" : "rc-astro";
  return installDirectories(platform, env)
    .map((directory) => join(directory, name))
    .find((candidate) => existsSync(candidate));
}
