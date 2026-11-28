import { inject, Injectable, InjectionToken, signal } from '@angular/core';
import { isLiveEvent, LIVE_PATH, type LiveEvent, type LiveRequest } from '@fasterism/shared/workflow/library';

/** As much of a WebSocket as is used here. */
export type LiveConnection = Pick<WebSocket, 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose'>;

/**
 * How the connection to the server's live socket is opened: with a WebSocket, in the app (app.config.ts).
 * Where nothing says how (the tests), there is no connection, and nothing is heard of what others do.
 */
export const LIVE_CONNECTION = new InjectionToken<((url: string) => LiveConnection) | undefined>('LIVE_CONNECTION', {
  providedIn: 'root',
  factory: () => undefined,
});

/** How long after the connection was lost a new one is tried: this long at first, twice as long after each try that fails... */
export const RECONNECT_FIRST_MS = 500;
/** ...but never longer than this. */
export const RECONNECT_MAX_MS = 10_000;

function newClientId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * This window's end of the live socket (LIVE_PATH): the connection on which the server says at once what
 * others do to the workflow that is open here. `WorkflowFile` says which workflow that is (`watch`) and hears
 * the events (`listener`).
 *
 * The connection is opened when there is first something to watch, and opened again whenever it is lost, for
 * as long as there is. Each time it opens, the server is told the workflow and the revision this window has,
 * and answers with the workflow if it is at another by now: nothing that happened meanwhile is missed.
 */
@Injectable({ providedIn: 'root' })
export class LiveSocket {
  private readonly open = inject(LIVE_CONNECTION);

  /** Who this window is to the server: sent with every save, so that the window is not told of its own saves. */
  readonly client = newClientId();
  /** Whether the connection is open: what others do is heard of at once. */
  readonly connected = signal(false);
  /** Who hears what the server says. */
  listener: ((event: LiveEvent) => void) | undefined;

  #connection: LiveConnection | undefined;
  /** The workflow that is open here, and the revision of it this window has. */
  #watching: { readonly path: string; readonly revision: number } | undefined;
  /** The path the server was last told on this connection. */
  #told: string | undefined;
  #failures = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Says which workflow is open here, and at which revision this window has it. Called again whenever either
   * changes; the server is only told of another workflow (it keeps count of the revisions itself).
   */
  watch(path: string, revision: number): void {
    this.#watching = { path, revision };
    if (!this.#connection) this.connect();
    else if (this.connected() && this.#told !== path) this.tell();
  }

  /** No workflow is open here any more. */
  unwatch(): void {
    if (!this.#watching) return;
    this.#watching = undefined;
    if (this.connected() && this.#told !== undefined) this.say({ type: 'unwatch' });
    this.#told = undefined;
  }

  /** The server moved the workflow that is watched: it is watched where it is now, and the server knows. */
  movedTo(path: string): void {
    if (!this.#watching) return;
    this.#watching = { ...this.#watching, path };
    this.#told = path;
  }

  private say(request: LiveRequest): void {
    this.#connection?.send(JSON.stringify(request));
  }

  private tell(): void {
    const watching = this.#watching;
    if (!watching) return;
    this.#told = watching.path;
    this.say({ type: 'watch', path: watching.path, revision: watching.revision, client: this.client });
  }

  private connect(): void {
    clearTimeout(this.#timer);
    if (!this.open || this.#connection || typeof location === 'undefined') return;
    const connection = this.open(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${LIVE_PATH}`);
    this.#connection = connection;
    connection.onopen = () => {
      this.#failures = 0;
      this.connected.set(true);
      this.tell();
    };
    connection.onmessage = (message: MessageEvent<unknown>) => {
      let event: unknown;
      try {
        event = JSON.parse(String(message.data));
      } catch {
        return;
      }
      if (isLiveEvent(event)) this.listener?.(event);
    };
    connection.onclose = () => {
      if (this.#connection !== connection) return;
      this.#connection = undefined;
      this.#told = undefined;
      this.connected.set(false);
      if (!this.#watching) return;
      const wait = Math.min(RECONNECT_FIRST_MS * 2 ** this.#failures++, RECONNECT_MAX_MS);
      this.#timer = setTimeout(() => this.connect(), wait);
    };
  }
}
