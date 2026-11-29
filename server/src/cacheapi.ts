// The cache routes: how big the cache of the engine is, how much of it is images not yet compressed
// (engine/compactor.ts), and cleaning it up on request (engine/cachegc.ts), for the Cache tab of the settings
// page. Both cleanups are refused while a generation runs: its steps read what the steps before them gave. And
// they wait for a batch of the compactor at work, if there is one (`lock`).
import type { CacheCleanup, CacheSummary } from "@fasterism/shared/api";
import { statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { HttpError, route } from "./api.ts";
import { cacheLimits, cacheSize, clearCache, collectGarbage, type CacheLock } from "./engine/cachegc.ts";
import { uncompressedImages } from "./engine/compactor.ts";
import { ENGINE_DIRECTORY } from "./engine/engine.ts";
import { isDirectory } from "./directories.ts";
import { loadSettings } from "./settingsfile.ts";

/**
 * Adds the cache routes. `busy` says whether a generation is running; `lock` is the compactor's turn on the cache;
 * `keep` gives the entries that applying the limits leaves alone (CollectOptions.keep). Clearing the cache clears it all.
 */
export function registerCacheRoutes(
  settingsPath: string,
  busy: () => boolean,
  lock?: CacheLock,
  keep?: () => Promise<ReadonlySet<string>>,
): void {
  const root = async (): Promise<string> => {
    const { homeDirectory } = await loadSettings(settingsPath);
    if (homeDirectory === null) throw new HttpError(503, "No home directory is set yet: the cache is kept in it");
    if (!(await isDirectory(homeDirectory)))
      throw new HttpError(503, `The home directory of the settings is not an existing folder: ${homeDirectory}`);
    return join(homeDirectory, ENGINE_DIRECTORY);
  };
  const idle = (): void => {
    if (busy()) throw new HttpError(409, "A generation is running: the cache can be cleaned up once it has ended");
  };

  route("GET", "/api/cache", async (): Promise<CacheSummary> => {
    const engine = await root();
    const size = await cacheSize(engine);
    const plain = await uncompressedImages(engine);
    // (of the disk of the home directory: the engine directory may not be there yet)
    const disk = await statfs(dirname(engine)).catch(() => undefined);
    return {
      ...size,
      uncompressedFiles: plain.files,
      uncompressedBytes: plain.bytes,
      freeBytes: disk ? disk.bavail * disk.bsize : null,
      diskBytes: disk ? disk.blocks * disk.bsize : null,
    };
  });

  route("POST", "/api/cache/clear", async (): Promise<CacheCleanup> => {
    const engine = await root();
    idle();
    const clear = (): Promise<CacheCleanup> => clearCache(engine, { stop: busy });
    return lock ? lock.exclusive(clear) : clear();
  });

  route("POST", "/api/cache/apply-limits", async (): Promise<CacheCleanup> => {
    const engine = await root();
    const limits = cacheLimits(await loadSettings(settingsPath));
    idle();
    const collect = async (): Promise<CacheCleanup> => {
      const kept = keep ? await keep() : undefined;
      return collectGarbage(engine, limits, { stop: busy, ...(kept === undefined ? {} : { keep: kept }) });
    };
    return lock ? lock.exclusive(collect) : collect();
  });
}
