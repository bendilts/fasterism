// Who has which workflow open, and telling them at once when it changes: the server's end of the live socket
// (LIVE_PATH in shared/src/workflow/library.ts).
//
// An editor says which workflow it watches and at which revision. From then on it is sent the workflow whenever
// it is at another revision than the editor has: after a save from another window or through the API
// (`published`, called by the routes), and after the file itself was written by other means, which is noticed
// by watching the folder the file is in for as long as somebody watches the workflow. A file found changed is
// read as opening it would read it, so the change is in the history, and has a revision, before anyone hears of it.
import { watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import {
  isInLibraryFolder,
  isLiveRequest,
  type LibraryKind,
  type LiveEvent,
  type OpenedWorkflow,
} from "@fasterism/shared/workflow/library";
import type { WebSocket, WebSocketHandlers } from "./websocket.ts";

/** How long a file is left alone after it was written before it is read: whatever writes it may not be done. */
export const SETTLE_MS = 100;

export interface LiveSource {
  /**
   * The workflow as it is now, as opening it gives it; undefined if it is not there or cannot be read as a
   * workflow (just now: a later change to the file asks again).
   */
  open(path: string): Promise<OpenedWorkflow | undefined>;
  /** The file of a workflow; undefined if there is nowhere it could be. */
  file(path: string): Promise<string | undefined>;
}

interface Watcher {
  readonly connection: WebSocket;
  /** Who this is, as their saves say (`client`). */
  client: string;
  path: string | undefined;
  /** The revision this one has, as far as known here. */
  revision: number;
}

/** A workflow somebody watches: its file, watched in turn. */
interface Watched {
  watcher: FSWatcher | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export class LiveWorkflows {
  readonly #source: LiveSource;
  readonly #watchers = new Set<Watcher>();
  readonly #watched = new Map<string, Watched>();

  constructor(source: LiveSource) {
    this.#source = source;
  }

  /** A new connection of the live socket: what hears it. */
  connect(connection: WebSocket): WebSocketHandlers {
    const watcher: Watcher = { connection, client: "", path: undefined, revision: 0 };
    this.#watchers.add(watcher);
    return {
      message: (text) => {
        let request: unknown;
        try {
          request = JSON.parse(text);
        } catch {
          return;
        }
        if (!isLiveRequest(request)) return;
        const before = watcher.path;
        if (request.type === "watch") {
          watcher.path = request.path;
          watcher.revision = request.revision;
          watcher.client = request.client;
          this.#look(request.path);
        } else {
          watcher.path = undefined;
        }
        if (before !== undefined && before !== watcher.path) this.#release(before);
      },
      closed: () => {
        this.#watchers.delete(watcher);
        if (watcher.path !== undefined) this.#release(watcher.path);
      },
    };
  }

  /**
   * A workflow as it is now: everyone who watches it and has another revision is sent it. `by` is the client
   * whose save made it so, who knows already.
   */
  published(current: OpenedWorkflow, by?: string): void {
    let text: string | undefined;
    for (const watcher of this.#watchers) {
      if (watcher.path !== current.path || watcher.revision === current.revision) continue;
      watcher.revision = current.revision;
      if (by !== undefined && watcher.client === by) continue;
      text ??= JSON.stringify({ type: "changed", current } satisfies LiveEvent);
      watcher.connection.send(text);
    }
  }

  /** A workflow or a folder was moved: who watches a workflow that has another path for it watches it there, and is told. */
  moved(kind: LibraryKind, from: string, to: string): void {
    for (const watcher of this.#watchers) {
      const path = watcher.path;
      if (path === undefined || (kind === "workflow" ? path !== from : !isInLibraryFolder(from, path))) continue;
      const now = to + path.slice(from.length);
      watcher.path = now;
      watcher.connection.send(JSON.stringify({ type: "moved", from: path, to: now } satisfies LiveEvent));
      this.#look(now);
      this.#release(path);
    }
  }

  /** A workflow or a folder was deleted: who watches a workflow that went with it is told, and watches nothing. */
  gone(kind: LibraryKind, path: string): void {
    for (const watcher of this.#watchers) {
      const watching = watcher.path;
      if (watching === undefined || (kind === "workflow" ? watching !== path : !isInLibraryFolder(path, watching))) continue;
      watcher.path = undefined;
      watcher.connection.send(JSON.stringify({ type: "gone", path: watching } satisfies LiveEvent));
      this.#release(watching);
    }
  }

  /** Stops watching every file. (Connections are closed with the server.) */
  close(): void {
    for (const path of [...this.#watched.keys()]) this.#forget(path);
  }

  /** Reads a watched workflow and tells who is behind; watches its file if nothing does yet. */
  #look(path: string): void {
    if (!this.#watched.has(path)) {
      const watched: Watched = { watcher: undefined, timer: undefined };
      this.#watched.set(path, watched);
      void this.#source
        .file(path)
        .catch(() => undefined)
        .then((file) => {
          if (file === undefined || this.#watched.get(path) !== watched) return;
          try {
            // the folder and not the file: a file replaced by renaming another over it is not the file that was watched
            watched.watcher = watch(dirname(file), (_event, name) => {
              if (name !== null && name !== basename(file)) return;
              clearTimeout(watched.timer);
              watched.timer = setTimeout(() => this.#read(path), SETTLE_MS);
            });
            watched.watcher.on("error", () => undefined); // (the folder went: nothing more is heard of it)
          } catch {
            // no folder to watch: changes made through the API are told all the same
          }
        });
    }
    this.#read(path);
  }

  #read(path: string): void {
    void this.#source
      .open(path)
      .catch(() => undefined)
      .then((current) => {
        if (current) this.published(current);
      });
  }

  /** Stops watching the file of a workflow nobody watches any more. */
  #release(path: string): void {
    for (const watcher of this.#watchers) if (watcher.path === path) return;
    this.#forget(path);
  }

  #forget(path: string): void {
    const watched = this.#watched.get(path);
    if (!watched) return;
    clearTimeout(watched.timer);
    watched.watcher?.close();
    this.#watched.delete(path);
  }
}
