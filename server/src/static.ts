// Serves the built Angular app: a real file when the path names one, index.html otherwise (client-side routes).
import { stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import nodePath, { extname, join } from "node:path";
import { sendFile } from "./api.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * Where in the web directory a (decoded) URL path points; undefined for one that points out of it. Whatever the
 * path is made into, it is the result that is checked: on Windows a path can leave a folder in more ways than
 * with "..": a backslash is a separator too, "C:" names a drive, and two separators in front name a network share.
 */
export function staticCandidate(
  webDir: string,
  decoded: string,
  path: Pick<typeof nodePath, "resolve" | "relative" | "isAbsolute"> = nodePath,
): string | undefined {
  if (decoded.includes("\0")) return undefined;
  const root = path.resolve(webDir);
  const candidate = path.resolve(root, decoded.replace(/^[\\/]+/, ""));
  const within = path.relative(root, candidate);
  if (within === ".." || /^\.\.[\\/]/.test(within) || path.isAbsolute(within)) return undefined;
  return candidate;
}

/** The file to send for a URL path, or undefined when the app has not been built yet. */
export async function resolveStatic(webDir: string, pathname: string): Promise<string | undefined> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = "/";
  }
  const candidate = staticCandidate(webDir, decoded);
  if (candidate !== undefined && (await isFile(candidate))) return candidate;
  const index = join(webDir, "index.html");
  // a missing asset is a 404, not the app shell; only extension-less paths are client-side routes
  if (extname(decoded) === "" && (await isFile(index))) return index;
  return undefined;
}

export async function serveStatic(webDir: string, pathname: string, res: ServerResponse): Promise<void> {
  const file = await resolveStatic(webDir, pathname);
  if (!file) {
    const building = !(await isFile(join(webDir, "index.html")));
    res.writeHead(building ? 503 : 404, { "content-type": "text/plain; charset=utf-8" });
    res.end(building ? `The web app has not been built yet (looked in ${webDir}). Reload in a few seconds.\n` : "Not found\n");
    return;
  }
  sendFile(res, file, {
    "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "cache-control": "no-cache",
    // cross-origin isolated: what a browser asks of a page before it lets the page share memory with its workers
    // (SharedArrayBuffer: the live pictures worked out at full size on several threads). The app loads nothing
    // from another origin, so nothing is refused by it.
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-embedder-policy": "require-corp",
  });
}
