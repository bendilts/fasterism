// What the service does with a request: /api/* is the JSON API (api.ts), every other path is the Angular app
// (static.ts). main.ts listens with this; it is apart from it so that it can be listened with elsewhere too (the
// tests, on a port of their own).
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { handleApi, handleFile, handleRaw, handleStream, refusal, socketHandler } from "./api.ts";
import { serveStatic } from "./static.ts";
import { acceptWebSocket } from "./websocket.ts";

export interface ServiceOptions {
  /** The built Angular app. */
  readonly webDir: string;
  /** Whether the service listens on this machine only (isLoopback in api.ts): it then answers to a name of this machine only. */
  readonly loopbackOnly: boolean;
}

async function answer(req: IncomingMessage, res: ServerResponse, { webDir, loopbackOnly }: ServiceOptions): Promise<void> {
  const refused = refusal(req, loopbackOnly);
  if (refused !== undefined) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" }).end(`fasterism: ${refused}\n`);
    return;
  }
  let url: URL;
  try {
    url = new URL(req.url ?? "/", "http://localhost");
  } catch {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("Bad request\n"); // "//" is no path
    return;
  }
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    if (handleStream(req, res, url) || (await handleFile(req, res, url)) || (await handleRaw(req, res, url))) return;
    const { status, payload } = await handleApi(req, url);
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(payload));
  } else if (req.method === "GET" || req.method === "HEAD") {
    await serveStatic(webDir, url.pathname, res);
  } else {
    res.writeHead(405).end();
  }
}

/** The listener of the service's HTTP server. */
export function service(options: ServiceOptions): RequestListener {
  return (req, res) => {
    // nothing a request does may take the service down with it
    answer(req, res, options).catch((err: unknown) => {
      console.error(err);
      if (res.headersSent) res.destroy();
      else res.writeHead(500, { "content-type": "text/plain; charset=utf-8" }).end("Internal error\n");
    });
  };
}

/**
 * The listener of the service's HTTP server for requests to upgrade: a WebSocket, if it is asked for at a
 * socket route (api.ts) and by this app's own page. Anything else is refused and the connection closed.
 */
export function upgrade({
  loopbackOnly,
}: Pick<ServiceOptions, "loopbackOnly">): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  return (req, socket, head) => {
    socket.on("error", () => undefined); // a client that went away mid-handshake is nobody's failure
    const refuse = (status: string): void => void socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (refusal(req, loopbackOnly, true) !== undefined) return refuse("403 Forbidden");
    let handler;
    try {
      handler = socketHandler(new URL(req.url ?? "/", "http://localhost").pathname);
    } catch {
      return refuse("400 Bad Request");
    }
    if (!handler) return refuse("404 Not Found");
    acceptWebSocket(req, socket, head, handler);
  };
}
