// The JSON API. Every route lives under /api; add one with `route("GET", "/api/thing", handler)`.
// A handler returns the value to send as JSON (or throws an HttpError). Three kinds of route answer otherwise: a
// `streamRoute` with server-sent events, a `fileRoute` with a file, and a `socketRoute` with a WebSocket.
import { createReadStream } from "node:fs";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { pipeline } from "node:stream";
import type { Health } from "@fasterism/shared/api";
import { SettingsFileError } from "./settingsfile.ts";
import type { WebSocket, WebSocketHandlers } from "./websocket.ts";
import { HistoryError } from "./workflowhistory.ts";

export class HttpError extends Error {
  readonly status: number;
  /** What the answer says besides `error`: more members of its JSON. */
  readonly details: Readonly<Record<string, unknown>> | undefined;
  constructor(status: number, message: string, details?: Readonly<Record<string, unknown>>) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export interface ApiRequest {
  method: string;
  url: URL;
  /** The parsed JSON body; undefined when the request had none. */
  body: unknown;
}

export type Handler = (req: ApiRequest) => unknown | Promise<unknown>;

const routes = new Map<string, Handler>();

export function route(method: string, path: string, handler: Handler): void {
  routes.set(`${method} ${path}`, handler);
}

/**
 * A route that keeps its response open and writes to it as things happen (server-sent events), instead of
 * answering once with JSON. The handler gets the response itself; `closed` aborts when the client goes away.
 */
export type StreamHandler = (res: ServerResponse, closed: AbortSignal) => void;

const streams = new Map<string, StreamHandler>();

export function streamRoute(path: string, handler: StreamHandler): void {
  streams.set(path, handler);
}

/** Serves a stream route. False if `url` is not one. */
export function handleStream(req: IncomingMessage, res: ServerResponse, url: URL): boolean {
  const handler = req.method === "GET" ? streams.get(url.pathname) : undefined;
  if (!handler) return false;
  const closed = new AbortController();
  res.on("close", () => closed.abort());
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  handler(res, closed.signal);
  return true;
}

/**
 * A route that is a WebSocket: a connection that stays open, on which both ends send text messages as they
 * please. The handler gets the connection once it is open and returns what hears the other end (websocket.ts).
 * service.ts answers the upgrade.
 */
export type SocketHandler = (connection: WebSocket) => WebSocketHandlers;

const sockets = new Map<string, SocketHandler>();

export function socketRoute(path: string, handler: SocketHandler): void {
  sockets.set(path, handler);
}

/** The socket route at a path, if there is one. */
export function socketHandler(path: string): SocketHandler | undefined {
  return sockets.get(path);
}

/**
 * A route that answers with a file: every GET of a path that starts with `prefix`. The handler gets the rest of
 * the path and says which file and of what type, or undefined for a 404. What such a route serves must never
 * change under its name (a name made of a content hash): the browser is told to keep it for good.
 */
export type FileHandler = (name: string) => Promise<{ readonly path: string; readonly type: string } | undefined>;

const fileRoutes = new Map<string, FileHandler>();

export function fileRoute(prefix: string, handler: FileHandler): void {
  fileRoutes.set(prefix, handler);
}

/**
 * Answers with a file. A file that cannot be opened after all (removed since it was looked for) is a 404, not
 * an error nobody listens for, and a response that ends early closes the file.
 */
export function sendFile(res: ServerResponse, path: string, headers: OutgoingHttpHeaders): void {
  const stream = createReadStream(path);
  stream.once("open", () => {
    res.writeHead(200, headers);
    pipeline(stream, res, () => {}); // a failure half way has nothing left to say it with: the response is destroyed
  });
  stream.once("error", () => {
    if (res.headersSent) return;
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end("Not found\n");
  });
}

/**
 * A route that reads its request and writes its answer itself: for what is too big to be held as JSON, a file
 * that is sent in or made as it is sent out (a shared workflow: shareapi.ts). What the handler throws before
 * it has begun its answer is answered as any route's is.
 */
export type RawHandler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

const rawRoutes = new Map<string, RawHandler>();

export function rawRoute(method: string, path: string, handler: RawHandler): void {
  rawRoutes.set(`${method} ${path}`, handler);
}

/** Serves a raw route. False if `url` is not one. */
export async function handleRaw(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const handler = rawRoutes.get(`${req.method ?? "GET"} ${url.pathname}`);
  if (!handler) return false;
  try {
    await handler(req, res, url);
  } catch (err) {
    if (res.headersSent) {
      res.destroy(); // half an answer cannot be taken back: whoever reads it sees that it broke off
      return true;
    }
    const known = err instanceof HttpError;
    if (!known) console.error(err);
    res.writeHead(known ? err.status : 500, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
  return true;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Why a request is not answered; undefined if it is. The service has no login: what keeps a web page the user
 * happens to have open from using it is that a browser says where a request comes from.
 *  - A request that changes something must come from this app's own page: its Origin, if it has one (a
 *    browser always sends it with such a request; curl does not), names the host it is sent to. So must one
 *    that opens a WebSocket (`ownPageOnly`): a page may open one to anywhere and read what arrives on it.
 *  - While the service listens on this machine only, it is asked for by a name of this machine. Another name
 *    in Host is a foreign page whose domain was pointed here to read the answers (DNS rebinding).
 */
export function refusal(
  req: Pick<IncomingMessage, "method" | "headers">,
  loopbackOnly: boolean,
  ownPageOnly = req.method !== "GET" && req.method !== "HEAD",
): string | undefined {
  const host = req.headers.host ?? "";
  if (loopbackOnly && !LOOPBACK.has(host.replace(/:\d+$/, "").toLowerCase())) return `not served under the name ${host}`;
  const origin = req.headers.origin;
  if (origin !== undefined && ownPageOnly) {
    let from: string | undefined;
    try {
      from = new URL(origin).host;
    } catch {
      from = undefined;
    }
    if (from !== host.toLowerCase()) return `requests from ${origin} are not accepted`;
  }
  return undefined;
}

/** Whether a host the service listens on is this machine alone. */
export function isLoopback(host: string): boolean {
  return host === "localhost" || host === "::1" || /^127\./.test(host);
}

/** Serves a file route. False if `url` is not one. */
export async function handleFile(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  for (const [prefix, handler] of fileRoutes) {
    if (!url.pathname.startsWith(prefix)) continue;
    let name: string;
    try {
      name = decodeURIComponent(url.pathname.slice(prefix.length));
    } catch {
      name = "";
    }
    const file = await handler(name).catch(() => undefined);
    if (!file) {
      res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify({ error: `no such file: ${url.pathname}` }));
    } else {
      const headers = { "content-type": file.type, "cache-control": "private, max-age=31536000, immutable" };
      if (req.method === "HEAD") res.writeHead(200, headers).end();
      else sendFile(res, file.path, headers);
    }
    return true;
  }
  return false;
}

const MAX_BODY_BYTES = 32 * 1024 * 1024;

/** As much of a request as a route is run from: its method, and its body as it arrives. (An IncomingMessage is one.) */
export type ApiSource = Pick<IncomingMessage, "method"> & AsyncIterable<Buffer>;

async function readJson(req: AsyncIterable<Buffer>): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "request body too large");
    chunks.push(chunk);
  }
  if (size === 0) return undefined;
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return body;
  } catch {
    throw new HttpError(400, "request body is not valid JSON");
  }
}

/** The status for a file of the user's that is there and cannot be used: theirs to put right, and no failure of the server. */
const UNUSABLE_FILE_STATUS = 422;

/**
 * Runs the matching route. Returns the HTTP status and the JSON payload to send: what the handler returned,
 * or `{ error }` with the status of the HttpError it threw. A settings file or a workflow history that cannot
 * be used is said as such (422) whichever route came across it; anything else thrown is a 500, and logged.
 */
export async function handleApi(req: ApiSource, url: URL): Promise<{ status: number; payload: unknown }> {
  try {
    const method = req.method ?? "GET";
    const handler = routes.get(`${method} ${url.pathname}`);
    if (!handler) throw new HttpError(404, `no such API route: ${method} ${url.pathname}`);
    const body = method === "GET" || method === "HEAD" ? undefined : await readJson(req);
    return { status: 200, payload: (await handler({ method, url, body })) ?? null };
  } catch (err) {
    if (err instanceof HttpError) return { status: err.status, payload: { ...err.details, error: err.message } };
    if (err instanceof SettingsFileError || err instanceof HistoryError)
      return { status: UNUSABLE_FILE_STATUS, payload: { error: err.message } };
    console.error(err);
    return { status: 500, payload: { error: err instanceof Error ? err.message : String(err) } };
  }
}

// ---- routes ----

const startedAt = Date.now();

route("GET", "/api/health", (): Health => ({
  ok: true,
  name: "fasterism",
  node: process.version,
  uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
}));
