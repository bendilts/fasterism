import { randomUUID } from "node:crypto";
import { open, rename, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { isObject, isString } from "@fasterism/shared/validator";

export interface AtomicWriteOptions {
  /**
   * False for a file that is written often and can be made again (the engine's indexes and statuses): its
   * content is then not forced to the disk before it takes the place of the old one, which is what takes the
   * time. After a power cut such a file may be empty or cut short, and whoever reads it starts over. Everything
   * else (a workflow, the settings) is the user's and is synced: the default.
   */
  readonly durable?: boolean;
}

/**
 * Writes a text file, replacing any existing one. The new content is written beside the target and renamed
 * over it, so a failed write never leaves a half-written file behind; and it is on the disk before the rename
 * (unless `durable` is false), so a machine that loses power just after does not come back to a file that has
 * the new name and none of the content.
 */
export async function writeFileAtomic(path: string, text: string, { durable = true }: AtomicWriteOptions = {}): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temp, "wx");
    try {
      await file.writeFile(text, "utf8");
      if (durable) await file.sync();
    } finally {
      await file.close();
    }
    await renameOver(temp, path);
  } catch (err) {
    await rm(temp, { force: true });
    throw err;
  }
}

const isErrnoException = isObject({ code: isString });

/** What Windows answers a rename with while another program has the target open. */
const HELD = new Set(["EPERM", "EBUSY", "EACCES"]);

/** How long to wait before each further attempt at a rename on Windows: a second in all. */
const RETRY_DELAYS_MS: readonly number[] = [20, 60, 120, 300, 500];

export interface RenameSystem {
  readonly platform: NodeJS.Platform;
  rename(from: string, to: string): Promise<void>;
  readonly delaysMs: readonly number[];
}

/**
 * Renames a file over another. On Windows a file that some other program has open cannot be replaced, and
 * there is nearly always one that opens every file just written, for a moment: the virus scanner, the search
 * indexer, a backup. So a rename refused for that reason is tried again a few times there before it counts as
 * failed. Elsewhere a rename is not refused for that, and the same codes mean what they say.
 */
export async function renameOver(
  from: string,
  to: string,
  system: RenameSystem = { platform: process.platform, rename, delaysMs: RETRY_DELAYS_MS },
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await system.rename(from, to);
      return;
    } catch (err) {
      const wait = system.delaysMs[attempt];
      if (system.platform !== "win32" || wait === undefined || !isErrnoException(err) || !HELD.has(err.code)) throw err;
      await delay(wait);
    }
  }
}
