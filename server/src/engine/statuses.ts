// How the last attempt at each step ended, by the step's fingerprint (shared/src/execution/fingerprint.ts).
//
// This is what the dot on a step of the canvas shows. It is kept next to the cache, in
// <home directory>/.fasterism/statuses.json, and not with the generations (queue.ts), because it has to
// outlive them: the history is forgotten when it is cleared or the server restarts, while what was generated
// is still there, and a workflow opened the next day should say so.
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isStepRecord, type StepRecord } from "@fasterism/shared/generation";
import { isEqual, isObject, isRecord } from "@fasterism/shared/validator";
import { writeFileAtomic } from "../atomicwrite.ts";
import { ENGINE_DIRECTORY } from "./engine.ts";

const isStatusFile = isObject({ version: isEqual(1), statuses: isRecord(isStepRecord) });

/** How many are kept: the most recent ones. Every edit of a step makes new fingerprints downstream, so the old ones pile up. */
const LIMIT = 20_000;

/** Written after every step, and only a convenience: a file lost to a power cut means grey dots, not lost work. */
const REBUILDABLE = { durable: false };

export class StepStatuses {
  readonly #home: () => Promise<string>;
  /** What is in memory, and the home directory it belongs to (the settings can name another one at any time). */
  #loaded: { readonly directory: string; readonly statuses: Map<string, StepRecord> } | undefined;
  #reading: Promise<unknown> = Promise.resolve();
  #writing: Promise<void> = Promise.resolve();
  #dirty = false;

  /** `home` is the home directory of the settings; it throws when none is set, and then nothing is known or kept. */
  constructor(home: () => Promise<string>) {
    this.#home = home;
  }

  /** The records of these fingerprints, for those that have one. */
  async lookup(fingerprints: readonly string[]): Promise<Record<string, StepRecord>> {
    const statuses = await this.#statuses();
    const found: Record<string, StepRecord> = {};
    for (const fingerprint of fingerprints) {
      const record = statuses?.get(fingerprint);
      if (record) found[fingerprint] = record;
    }
    return found;
  }

  /** Remembers how an attempt ended. Never throws: a status that cannot be kept is no reason to fail a generation. */
  async record(fingerprint: string, record: StepRecord): Promise<void> {
    try {
      const statuses = await this.#statuses();
      if (!statuses) return;
      statuses.delete(fingerprint); // so that the map stays in the order of the attempts
      statuses.set(fingerprint, record);
      await this.#save();
    } catch (err) {
      console.error("fasterism: could not save the step statuses:", err);
    }
  }

  /** One read at a time: two that overlap would each make a map of their own. */
  #statuses(): Promise<Map<string, StepRecord> | undefined> {
    const next = this.#reading.then(() => this.#load());
    this.#reading = next;
    return next;
  }

  async #load(): Promise<Map<string, StepRecord> | undefined> {
    let home: string;
    try {
      home = await this.#home();
    } catch {
      return undefined;
    }
    const directory = join(home, ENGINE_DIRECTORY);
    if (this.#loaded?.directory === directory) return this.#loaded.statuses;
    const statuses = new Map<string, StepRecord>();
    try {
      const data: unknown = JSON.parse(await readFile(join(directory, "statuses.json"), "utf8"));
      if (isStatusFile(data)) for (const [fingerprint, record] of Object.entries(data.statuses)) statuses.set(fingerprint, record);
    } catch {
      // no file yet, or not one of ours: nothing is known
    }
    this.#loaded = { directory, statuses };
    return statuses;
  }

  /**
   * Writes what is in memory, after any write already under way. Done when a write that has this change in it
   * is: several changes that wait for the same write are written by the one that follows it.
   */
  #save(): Promise<void> {
    this.#dirty = true;
    const written = this.#writing.then(async () => {
      const loaded = this.#loaded;
      if (!this.#dirty || !loaded) return;
      this.#dirty = false;
      for (const fingerprint of [...loaded.statuses.keys()].slice(0, Math.max(0, loaded.statuses.size - LIMIT)))
        loaded.statuses.delete(fingerprint);
      await mkdir(loaded.directory, { recursive: true });
      await writeFileAtomic(
        join(loaded.directory, "statuses.json"),
        JSON.stringify({ version: 1, statuses: Object.fromEntries(loaded.statuses) }),
        REBUILDABLE,
      );
    });
    this.#writing = written.catch(() => undefined);
    return written;
  }
}
