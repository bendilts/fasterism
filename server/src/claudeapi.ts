// The Claude panel's socket (CLAUDE_PATH in shared/src/claude.ts): every connection is passed on, line by line,
// to the process that holds the terminal (claudehost.ts), which is started the first time it is wanted and
// then left to itself, so that the session outlives the server's restarts. Served only to this machine: what
// is typed there runs as the user.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CLAUDE_PATH, isClaudeRequest, type ClaudeEvent } from "@fasterism/shared/claude";
import type { ClaudeCheck } from "@fasterism/shared/api";
import { route, socketRoute } from "./api.ts";
import { checkClaude, type ClaudeCheckOptions } from "./claudecheck.ts";
import { isHostHello, stateFiles } from "./claudehost.ts";

/** How long the host is given to listen, once it was started; and to be gone, once it was told to go. */
const HOST_START_MS = 5000;

/**
 * Where the host for the app in `root`, served at `url`, keeps what it keeps: one host for each, on this
 * machine. Its socket (a named pipe on Windows), what it says of itself (its failures), and the files of
 * stateFiles: what the user is looking at, Claude Code's conversation, its pid (claudehost.ts).
 */
export function hostFiles(root: string, url: string) {
  const name = `fasterism-claude-${createHash("sha256").update(`${userInfo().username}\0${root}\0${url}`).digest("hex").slice(0, 16)}`;
  const base = join(tmpdir(), name);
  return {
    socket: process.platform === "win32" ? `\\\\.\\pipe\\${name}` : `${base}.sock`,
    log: `${base}.log`,
    base,
    ...stateFiles(base),
  };
}

/**
 * The version of the host's code: what its files say, so that a host started before any of them changed is
 * known for one. (The server is restarted whenever they change, and reckons it again.)
 */
function hostVersion(here: string, ext: string): string {
  const hash = createHash("sha256");
  for (const file of ["claudehost", "claudehostmain", "claudepagehook"]) hash.update(readFileSync(resolve(here, "..", file + ext)));
  hash.update(readFileSync(fileURLToPath(import.meta.resolve("@fasterism/shared/claude"))));
  return hash.digest("hex").slice(0, 16);
}

function tryConnect(path: string): Promise<Socket | undefined> {
  return new Promise((done) => {
    const socket = connect(path);
    socket.once("connect", () => done(socket));
    socket.once("error", () => done(undefined));
  });
}

/** The process of the host that listens on `files.socket`, if one does: by its pid file, or (a host from before there were any) by its command line. */
function hostPid(files: ReturnType<typeof hostFiles>): number | undefined {
  try {
    const pid = Number(readFileSync(files.pid, "utf8"));
    if (Number.isInteger(pid) && pid > 0) return pid;
  } catch {
    // none written
  }
  if (process.platform === "win32") return undefined;
  try {
    const found = execFileSync("pgrep", ["-f", "--", `claudehostmain.* --socket ${files.socket}`], { encoding: "utf8" });
    const pid = Number(found.trim().split(/\s+/)[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
}

export interface ClaudeRoutesOptions {
  /** The app's own folder: where Claude Code runs. */
  readonly root: string;
  /** Where the server is served: told to the session, for the app's own command line (npm run workflow). */
  readonly url: () => string;
  /** Instead of Claude Code (the tests). */
  readonly command?: { readonly program: string; readonly args: readonly string[] };
  readonly idleMs?: number;
  /** Instead of the version of the host's code as its files say (the tests). */
  readonly version?: string;
  /** Whether the panel is turned on (Settings › Claude); default: it is. A panel that connects while it is off is told so. */
  readonly enabled?: () => Promise<boolean>;
}

/** Adds POST /api/claude/check (claudecheck.ts): there whether or not the panel is, to say why it is not. */
export function registerClaudeCheckRoute(options: ClaudeCheckOptions): void {
  route("POST", "/api/claude/check", (): Promise<ClaudeCheck> => checkClaude(options));
}

export function registerClaudeRoutes(options: ClaudeRoutesOptions): void {
  const here = fileURLToPath(import.meta.url);
  const ext = here.endsWith(".ts") ? ".ts" : ".js";
  const hostMain = resolve(here, "..", "claudehostmain" + ext);
  const version = options.version ?? hostVersion(here, ext);
  /** The host being started (or replaced), while it is: whoever wants it waits. */
  let starting: Promise<void> | undefined;

  /** Starts the host, and waits for it to listen (or to fail, or for HOST_START_MS). */
  const startHost = async (files: ReturnType<typeof hostFiles>, resume: string | undefined): Promise<void> => {
    const path = files.socket;
    const args = [
      ...process.execArgv.filter((arg) => arg.startsWith("--conditions")),
      hostMain,
      "--socket",
      path,
      "--cwd",
      options.root,
      "--files",
      files.base,
      "--version",
      version,
    ];
    if (resume !== undefined) args.push("--resume", resume);
    if (options.command) {
      args.push("--command", options.command.program);
      for (const arg of options.command.args) args.push(`--arg=${arg}`);
    }
    if (options.idleMs !== undefined) args.push("--idle-ms", String(options.idleMs));
    // what the host says of itself (its failures) goes to a file beside its socket, for whoever looks
    const log = openSync(files.log, "a");
    const child = spawn(process.execPath, args, {
      cwd: options.root,
      detached: true,
      stdio: ["ignore", log, log],
      env: { ...process.env, FASTERISM_URL: options.url() },
      windowsHide: true,
    });
    closeSync(log);
    child.unref();
    const until = Date.now() + HOST_START_MS;
    while (Date.now() < until) {
      const probe = await tryConnect(path);
      if (probe) return void probe.destroy();
      if (child.exitCode !== null) return;
      await new Promise((done) => setTimeout(done, 100));
    }
  };

  /**
   * Ends the host there is and starts another of this version, which carries on the conversation the old
   * one's session was in. Every panel loses its connection with the old host, and connects to the new one.
   */
  const replaceHost = async (files: ReturnType<typeof hostFiles>): Promise<void> => {
    let conversation: string | undefined;
    try {
      conversation = readFileSync(files.conversation, "utf8").trim() || undefined;
    } catch {
      conversation = undefined; // (a host from before they were kept: the next conversation is a new one)
    }
    const pid = hostPid(files);
    if (pid !== undefined) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // gone already
      }
    }
    const until = Date.now() + HOST_START_MS;
    for (;;) {
      const probe = await tryConnect(files.socket);
      if (!probe) break;
      probe.destroy();
      if (Date.now() > until) return; // (it will not go: it stays, outdated)
      await new Promise((done) => setTimeout(done, 100));
    }
    await startHost(files, conversation);
  };

  /** A connection to the host, which is started if it is not there. */
  const host = async (): Promise<Socket | undefined> => {
    if (starting) await starting;
    const files = hostFiles(options.root, options.url());
    const path = files.socket;
    const socket = await tryConnect(path);
    if (socket) return socket;
    // (panels that open together wait for the one start)
    starting ??= startHost(files, undefined).finally(() => (starting = undefined));
    await starting;
    return tryConnect(path);
  };

  socketRoute(CLAUDE_PATH, (connection) => {
    /** What the panel said before the host was there. */
    const early: string[] = [];
    let socket: Socket | undefined;
    let closed = false;
    const send = (event: ClaudeEvent): void => connection.send(JSON.stringify(event));
    const enabled = options.enabled ?? (() => Promise.resolve(true));
    const opening = async (): Promise<Socket | undefined | "off"> => {
      let on: boolean;
      try {
        on = await enabled();
      } catch {
        on = false; // (settings that cannot be read)
      }
      if (on) return host();
      send({ type: "problem", message: "The Claude panel is turned off. Turn it on in Settings › Claude." });
      connection.close();
      return "off";
    };
    void opening().then((opened) => {
      if (opened === "off") return;
      if (closed) return opened?.destroy();
      if (!opened) {
        send({ type: "problem", message: "The Claude panel’s terminal could not be started: see the server’s log." });
        return connection.close();
      }
      socket = opened;
      opened.setEncoding("utf8");
      let pending = "";
      /** Whether the host has said which version it is, or said something else first (a host from before they did). */
      let greeted = false;
      opened.on("data", (chunk: string) => {
        pending += chunk;
        let newline: number;
        while ((newline = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          if (!greeted) {
            greeted = true;
            let hello: unknown;
            try {
              hello = JSON.parse(line);
            } catch {
              hello = undefined;
            }
            if (isHostHello(hello)) {
              if (hello.version !== version) send({ type: "outdated" });
              continue;
            }
            send({ type: "outdated" });
          }
          connection.send(line);
        }
      });
      // the host gone (ended, or replaced): so is the connection, and the panel connects again
      opened.on("close", () => connection.close());
      opened.on("error", () => connection.close());
      for (const text of early.splice(0)) opened.write(text + "\n");
    });
    return {
      message: (text) => {
        // one message is one line: a panel's own line breaks are inside its JSON's strings, escaped
        if (text.includes("\n")) return;
        let request: unknown;
        try {
          request = JSON.parse(text);
        } catch {
          return;
        }
        if (!isClaudeRequest(request)) return;
        if (request.type === "update") {
          if (!starting) starting = replaceHost(hostFiles(options.root, options.url())).finally(() => (starting = undefined));
          return;
        }
        if (socket) socket.write(text + "\n");
        else early.push(text);
      },
      closed: () => {
        closed = true;
        socket?.destroy();
      },
    };
  });
}
