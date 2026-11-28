// The process that holds the Claude panel's terminal: Claude Code, run in a pseudo-terminal (node-pty) in the
// root of the app, and the record of what it has written. It is started by the server when the panel first
// asks for it (claudeapi.ts), apart from it, so that it outlives the server: `npm run serve` restarts the
// server on every change to its sources, and those changes are often Claude's own.
//
// It listens on a local socket (a Unix socket, a named pipe on Windows) for the server's connections, one for
// every panel that is open: lines of JSON, a ClaudeRequest in and a ClaudeEvent out (shared/src/claude.ts).
// With nobody connected for IDLE_MS it ends the session and itself.
//
// What the user is looking at in the app (the panel says, `page`) is kept in a file of its own, which a hook
// of the session (claudepagehook.ts) puts before every prompt: Claude knows what "this workflow" is. The hook
// also keeps the id of Claude Code's conversation, so that a host that replaces this one can carry it on.
//
// Every connection is first told the host's version (HostHello): the server's code may be newer than the
// host's, which it then tells the panel of (`outdated`).
//
// It is run as claudehostmain.ts. Without a command of its own it runs `claude`, as it is found on the PATH or
// where its installers put it.
import { chmodSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect, createServer, type Socket } from "node:net";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import type { IPty } from "node-pty";
import {
  describePage,
  isClaudeRequest,
  MAX_COLUMNS,
  MAX_ROWS,
  MIN_COLUMNS,
  MIN_ROWS,
  type ClaudeEvent,
  type ClaudeRequest,
} from "@fasterism/shared/claude";
import { isEqual, isObject, isString, type ValidatedType } from "@fasterism/shared/validator";

/** What a host says first on every connection: which version of its code it runs (the server's to compare). */
export const isHostHello = isObject({ type: isEqual("host"), version: isString });
export type HostHello = ValidatedType<typeof isHostHello>;

/** The files a host keeps beside its socket, from the start of their names (`base`). */
export function stateFiles(base: string): { readonly page: string; readonly conversation: string; readonly pid: string } {
  return { page: `${base}.page.txt`, conversation: `${base}.conversation.txt`, pid: `${base}.pid` };
}

/** How long the host waits, with nobody connected, before it ends the session and itself. */
export const IDLE_MS = 10 * 60 * 1000;
/** How much of what the session wrote is kept, to be shown again to a panel that opens later (characters). */
const REPLAY_CHARS = 2_000_000;

/** What Claude Code is told of where it is, besides what the repository tells it itself. */
const SYSTEM_PROMPT = [
  "You are running in a panel at the side of the Fasterism app, which the user has open in their browser next to you.",
  "For anything about their workflows (building, changing, running or checking one, its steps or their settings),",
  "use the fasterism-workflows skill: its changes show in the app as you make them.",
  "Each message from the user comes with a note of what they are looking at in the app as they write it: the page,",
  "the workflow that is open, the composite step the canvas is inside of, and the selected steps.",
  'Take "this", "here", "these steps" and the like from it, and use the ids it gives with npm run workflow.',
].join(" ");

/** The hook that puts the page before every prompt: this host's neighbour, of the same kind (.ts, or built .js). */
const PAGE_HOOK = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./claudepagehook.ts" : "./claudepagehook.js", import.meta.url));

/**
 * What Claude Code is started with: the note above, the hook, and its conversation: a new one by an id of the
 * host's choosing, or one that is carried on (`resume`).
 */
function claudeArgs(conversation: string, resume: boolean): string[] {
  const hook = { type: "command", command: `"${process.execPath}" "${PAGE_HOOK}"` };
  const settings = { hooks: { UserPromptSubmit: [{ hooks: [hook] }] } };
  return [
    "--append-system-prompt",
    SYSTEM_PROMPT,
    "--settings",
    JSON.stringify(settings),
    resume ? "--resume" : "--session-id",
    conversation,
  ];
}

const require = createRequire(import.meta.url);

/** The program, of those that could be Claude Code's, that is there and can be run; undefined if none is. */
export function findClaude(env: NodeJS.ProcessEnv): string | undefined {
  const windows = process.platform === "win32";
  const names = windows ? ["claude.exe", "claude.cmd"] : ["claude"];
  const dirs = (env["PATH"] ?? "").split(delimiter).filter((dir) => dir !== "");
  // (where the installers put it: a server started outside a login shell may not have these on its PATH)
  const home = homedir();
  dirs.push(join(home, ".local", "bin"), join(home, ".claude", "local"));
  if (!windows) dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  for (const dir of dirs) {
    for (const name of names) {
      const path = join(dir, name);
      try {
        if (statSync(path).isFile()) return path;
      } catch {
        // not here
      }
    }
  }
  return undefined;
}

/**
 * node-pty starts the program through a helper of its own, which its package has been published without
 * leave to run at times ("posix_spawnp failed"). It is given it, wherever it is.
 */
export function repairSpawnHelper(): void {
  if (process.platform === "win32") return;
  let root: string;
  try {
    root = dirname(require.resolve("node-pty/package.json"));
  } catch {
    return;
  }
  for (const path of [
    join(root, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"),
    join(root, "build", "Release", "spawn-helper"),
  ]) {
    try {
      if ((statSync(path).mode & 0o111) === 0) chmodSync(path, 0o755);
    } catch {
      // not this one
    }
  }
}

/**
 * The environment of the session: the host's, and where the page and the conversation's id are kept (`files`). A server that was
 * started from inside a Claude Code session (CLAUDECODE) has that session's own variables, which would make
 * this one take itself for a part of it (no transcript, its messaging, its id): they are left out then. The
 * user's own settings of Claude Code by variable are among them, but are theirs to give again where they
 * are started from; otherwise all is passed on as it is.
 */
export function sessionEnv(env: NodeJS.ProcessEnv, files: ReturnType<typeof stateFiles>): Record<string, string> {
  const out = ownEnv(env);
  out["TERM"] = "xterm-256color";
  out["COLORTERM"] = "truecolor";
  out["FASTERISM_PAGE_FILE"] = files.page;
  out["FASTERISM_CONVERSATION_FILE"] = files.conversation;
  return out;
}

/** The environment without the variables of a Claude Code session the server was started from (see sessionEnv). */
export function ownEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const inherited = env["CLAUDECODE"] !== undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (inherited && (key === "CLAUDECODE" || key === "AI_AGENT" || /^CLAUDE_(CODE_|AGENT_SDK_|PID$|EFFORT$)/.test(key))) continue;
    out[key] = value;
  }
  return out;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(value)));

interface Session {
  readonly id: string;
  readonly pty: IPty | undefined;
  /** What it has written, the oldest first: no more than REPLAY_CHARS of it. */
  readonly written: string[];
  writtenChars: number;
  /** Set once it is over. */
  exit: { readonly code: number | null } | undefined;
}

export interface HostOptions {
  readonly socket: string;
  readonly cwd: string;
  /** Where the host's files are kept (stateFiles): what the user is looking at, the conversation, its pid. */
  readonly files: ReturnType<typeof stateFiles>;
  /** The version of the host's code, as the server reckons it: told to every connection. */
  readonly version: string;
  /** The conversation the first session carries on (`claude --resume`), if not a new one. */
  readonly resume: string | undefined;
  /** The program to run, and its arguments; undefined: Claude Code. */
  readonly command: { readonly program: string; readonly args: readonly string[] } | undefined;
  readonly idleMs: number;
}

/** Runs the host until it is idle for long enough. Resolves once it listens. */
export async function runHost(options: HostOptions): Promise<void> {
  const clients = new Set<Socket>();
  let session: Session | undefined;
  let problem: string | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let ptyModule: typeof import("node-pty") | undefined;

  /** Writes one of the host's files; one that cannot be written only goes untold. */
  const keep = (file: string, text: string): void => {
    try {
      writeFileSync(file, text);
    } catch {
      // (nowhere to write it)
    }
  };
  keep(options.files.page, ""); // nothing known yet: nothing said, rather than what an earlier host was told
  /** The conversation the next session carries on, until it has been. */
  let resume = options.resume;

  const send = (client: Socket, event: ClaudeEvent): void => {
    if (!client.destroyed) client.write(JSON.stringify(event) + "\n");
  };
  const broadcast = (event: ClaudeEvent): void => {
    for (const client of clients) send(client, event);
  };

  const start = async (cols: number, rows: number): Promise<void> => {
    session?.pty?.kill();
    problem = undefined;
    const claude = options.command === undefined ? findClaude(process.env) : undefined;
    const conversation = resume ?? randomUUID();
    const command =
      options.command ?? (claude === undefined ? undefined : { program: claude, args: claudeArgs(conversation, resume !== undefined) });
    resume = undefined;
    keep(options.files.conversation, conversation);
    if (command === undefined) {
      session = undefined;
      problem =
        "Claude Code is not installed, or not where it can be found. Install it (https://claude.com/claude-code), then reopen this panel.";
      broadcast({ type: "problem", message: problem });
      return;
    }
    let pty: IPty;
    try {
      if (!ptyModule) {
        repairSpawnHelper();
        ptyModule = await import("node-pty");
      }
      pty = ptyModule.spawn(command.program, [...command.args], {
        name: "xterm-256color",
        cols: clamp(cols, MIN_COLUMNS, MAX_COLUMNS),
        rows: clamp(rows, MIN_ROWS, MAX_ROWS),
        cwd: options.cwd,
        env: sessionEnv(process.env, options.files),
      });
    } catch (err) {
      session = undefined;
      problem = `Claude Code could not be started: ${err instanceof Error ? err.message : String(err)}`;
      broadcast({ type: "problem", message: problem });
      return;
    }
    const current: Session = { id: randomUUID(), pty, written: [], writtenChars: 0, exit: undefined };
    session = current;
    pty.onData((data) => {
      current.written.push(data);
      current.writtenChars += data.length;
      while (current.writtenChars > REPLAY_CHARS && current.written.length > 1) {
        current.writtenChars -= current.written.shift()?.length ?? 0;
      }
      if (session === current) broadcast({ type: "output", data });
    });
    pty.onExit(({ exitCode }) => {
      current.exit = { code: exitCode };
      if (session === current) broadcast({ type: "exited", code: exitCode });
    });
    broadcast({ type: "session", session: current.id, replay: "" });
  };

  const heard = async (client: Socket, request: ClaudeRequest): Promise<void> => {
    if (request.type === "attach") {
      if (session === undefined) {
        // the first panel, or one after a problem: (try to) start one, which every panel is told of
        await start(request.cols, request.rows);
        return;
      }
      const shown = request.session === session.id;
      send(client, { type: "session", session: session.id, replay: shown ? undefined : session.written.join("") });
      if (session.exit) send(client, { type: "exited", code: session.exit.code });
      else session.pty?.resize(clamp(request.cols, MIN_COLUMNS, MAX_COLUMNS), clamp(request.rows, MIN_ROWS, MAX_ROWS));
    } else if (request.type === "input") {
      if (session && !session.exit) session.pty?.write(request.data);
    } else if (request.type === "page") {
      keep(options.files.page, describePage(request.page));
    } else if (request.type === "resize") {
      if (session && !session.exit)
        session.pty?.resize(clamp(request.cols, MIN_COLUMNS, MAX_COLUMNS), clamp(request.rows, MIN_ROWS, MAX_ROWS));
    } else if (request.type === "start" && (!session || session.exit)) {
      await start(request.cols, request.rows); // (a running session is not ended for it)
    }
  };

  const idle = (): void => {
    clearTimeout(idleTimer);
    if (clients.size > 0) return;
    idleTimer = setTimeout(() => {
      session?.pty?.kill();
      server.close();
      process.exit(0);
    }, options.idleMs);
  };

  const server = createServer((client) => {
    clients.add(client);
    idle();
    const hello: HostHello = { type: "host", version: options.version };
    client.write(JSON.stringify(hello) + "\n");
    client.setEncoding("utf8");
    let pending = "";
    client.on("data", (chunk: string) => {
      pending += chunk;
      let newline: number;
      while ((newline = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        let request: unknown;
        try {
          request = JSON.parse(line);
        } catch {
          continue;
        }
        if (isClaudeRequest(request)) void heard(client, request);
      }
    });
    const gone = (): void => {
      clients.delete(client);
      idle();
    };
    client.on("close", gone);
    client.on("error", gone);
    if (problem !== undefined && session === undefined) send(client, { type: "problem", message: problem });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", (err: NodeJS.ErrnoException) => {
      // a socket file left by a host that is gone: taken over; one that answers belongs to a host that is not
      if (err.code !== "EADDRINUSE" || process.platform === "win32") return reject(err);
      const probe = connect(options.socket);
      probe.once("connect", () => {
        probe.destroy();
        reject(new Error(`another host listens on ${options.socket}`));
      });
      probe.once("error", () => {
        try {
          unlinkSync(options.socket);
        } catch {
          // gone already
        }
        server.once("error", reject);
        server.listen(options.socket, resolve);
      });
    });
    server.listen(options.socket, resolve);
  });
  idle();
  keep(options.files.pid, String(process.pid));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      session?.pty?.kill();
      process.exit(0);
    });
  }
  // (the pid is only taken away by this host: by the time it is gone, the next may have written its own)
  process.on("exit", () => {
    try {
      if (readFileSync(options.files.pid, "utf8") === String(process.pid)) unlinkSync(options.files.pid);
    } catch {
      // gone already
    }
  });
}
