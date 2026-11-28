// WebSockets (RFC 6455), as much of them as the service needs: text messages both ways, over a connection the
// browser opened. The handshake, the framing, ping and close; no extensions, no binary messages.
import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const ACCEPT_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/** The longest message taken from a client. What clients say here is a line or two. */
const MAX_MESSAGE_BYTES = 1024 * 1024;

const OPCODE = { continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa } as const;

/** One end of an open connection. */
export interface WebSocket {
  /** Sends a text message. Nothing happens once the connection is closed. */
  send(text: string): void;
  close(): void;
}

export interface WebSocketHandlers {
  message(text: string): void;
  /** The connection is over, whoever ended it. Called once. */
  closed(): void;
}

function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  let header: Buffer;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

/**
 * Answers a request to upgrade to a WebSocket, and returns the open connection. `handlers` is asked for once
 * the connection is open, with the connection, and hears what arrives on it. A request that is no proper
 * WebSocket handshake is refused (400), and undefined returned.
 */
export function acceptWebSocket(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  handlers: (connection: WebSocket) => WebSocketHandlers,
): WebSocket | undefined {
  const key = req.headers["sec-websocket-key"];
  if (
    req.method !== "GET" ||
    req.headers.upgrade?.toLowerCase() !== "websocket" ||
    typeof key !== "string" ||
    req.headers["sec-websocket-version"] !== "13"
  ) {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    return undefined;
  }
  const accept = createHash("sha1")
    .update(key + ACCEPT_GUID)
    .digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);

  let open = true;
  // (set once the connection can be handed over; it may be closed before that)
  let listener: WebSocketHandlers | undefined = undefined;
  const end = (): void => {
    if (!open) return;
    open = false;
    socket.destroy();
    listener?.closed();
  };
  /** Says why (a close frame with a status) and hangs up. */
  const fail = (status: number): void => {
    if (!open) return;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(status);
    socket.write(frame(OPCODE.close, payload));
    end();
  };
  const connection: WebSocket = {
    send(text) {
      if (open) socket.write(frame(OPCODE.text, Buffer.from(text, "utf8")));
    },
    close: () => fail(1000),
  };
  listener = handlers(connection);

  let pending: Buffer = head;
  /** The pieces of a message that is arriving in several frames. */
  let pieces: Buffer[] | undefined;
  let size = 0;
  const read = (): void => {
    while (open) {
      if (pending.length < 2) return;
      const first = pending.readUInt8(0);
      const second = pending.readUInt8(1);
      const opcode = first & 0x0f;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (pending.length < 4) return;
        length = pending.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (pending.length < 10) return;
        const long = pending.readBigUInt64BE(2);
        if (long > BigInt(MAX_MESSAGE_BYTES)) return fail(1009);
        length = Number(long);
        offset = 10;
      }
      // what a client sends is masked, always, and none of the bits kept for extensions is set
      if ((second & 0x80) === 0 || (first & 0x70) !== 0) return fail(1002);
      if (length > MAX_MESSAGE_BYTES) return fail(1009);
      if (pending.length < offset + 4 + length) return;
      const mask = pending.subarray(offset, offset + 4);
      const payload = Buffer.from(pending.subarray(offset + 4, offset + 4 + length));
      for (let index = 0; index < payload.length; index++) payload[index] = (payload[index] ?? 0) ^ (mask[index % 4] ?? 0);
      pending = pending.subarray(offset + 4 + length);
      const final = (first & 0x80) !== 0;

      if (opcode === OPCODE.close) return fail(1000);
      if (opcode === OPCODE.ping) {
        socket.write(frame(OPCODE.pong, payload));
      } else if (opcode === OPCODE.pong) {
        // (nothing was asked)
      } else if (opcode === OPCODE.text || opcode === OPCODE.continuation) {
        if ((opcode === OPCODE.text) === (pieces !== undefined)) return fail(1002); // a new message inside one, or more of none
        pieces ??= [];
        pieces.push(payload);
        size += payload.length;
        if (size > MAX_MESSAGE_BYTES) return fail(1009);
        if (final) {
          const text = Buffer.concat(pieces).toString("utf8");
          pieces = undefined;
          size = 0;
          listener?.message(text);
        }
      } else {
        return fail(opcode === OPCODE.binary ? 1003 : 1002);
      }
    }
  };
  socket.on("data", (chunk: Buffer) => {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    read();
  });
  socket.on("close", end);
  socket.on("error", end);
  read();
  return connection;
}
