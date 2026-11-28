// Opening an address in the browser the user has chosen, the system's own way: `open` on macOS, `start` on
// Windows, `xdg-open` elsewhere. Resolves false when that program could not be started (a machine without a
// desktop), so that the caller can give the address instead.
import { spawn } from "node:child_process";

export function openInBrowser(address: string): Promise<boolean> {
  const [program, ...before] =
    process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
  return new Promise<boolean>((resolve) => {
    const child = spawn(program ?? "open", [...before, address], { stdio: "ignore", detached: true });
    child.once("error", () => resolve(false));
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}
