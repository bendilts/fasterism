// The Claude panel's socket (claudeapi.ts) and the host that holds its terminal (claudehost.ts), with a small
// program of the tests' own in Claude Code's place: it says it is ready, writes back every line typed to it,
// and ends at "quit".
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CLAUDE_PATH, isClaudeEvent, type ClaudeEvent, type ClaudeRequest } from "@fasterism/shared/claude";
import { hostFiles, registerClaudeRoutes } from "../src/claudeapi.ts";
import { service, upgrade } from "../src/service.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-claude-")));
const FAKE = [
  "process.stdout.write('ready in ' + process.cwd() + '\\r\\n');",
  "process.stdin.setEncoding('utf8');",
  "let line = '';",
  "process.stdin.on('data', (c) => { for (const ch of c) { if (ch === '\\r' || ch === '\\n') {",
  "  if (line === 'quit') process.exit(3);",
  "  process.stdout.write('heard:' + line + '\\r\\n'); line = ''; } else line += ch; } });",
].join("\n");

// (a name of the tests' own, so that the host is theirs alone)
const url = `http://claude-test-${process.pid}-${Date.now()}`;
registerClaudeRoutes({
  root: dir,
  url: () => url,
  command: { program: process.execPath, args: ["-e", FAKE] },
  idleMs: 1000,
  version: "v1",
});

const servers: Server[] = [];
async function listen(): Promise<string> {
  const server = createServer(service({ webDir: dir, loopbackOnly: true }));
  server.on("upgrade", upgrade({ loopbackOnly: true }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const sockets: WebSocket[] = [];
after(() => {
  for (const socket of sockets) socket.close();
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
});

/** A panel: its socket, everything it has been told, and a wait for what it is told next that passes `check`. */
async function panel(host: string) {
  const socket = new WebSocket(`ws://${host}${CLAUDE_PATH}`);
  sockets.push(socket);
  const events: ClaudeEvent[] = [];
  let waiters: (() => void)[] = [];
  socket.addEventListener("message", (message) => {
    const event: unknown = JSON.parse(String(message.data));
    assert.ok(isClaudeEvent(event), String(message.data));
    events.push(event);
    for (const waiter of waiters) waiter();
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  const closed = new Promise<void>((resolve) => socket.addEventListener("close", () => resolve()));
  return {
    events,
    closed,
    say: (request: ClaudeRequest) => socket.send(JSON.stringify(request)),
    close: () => socket.close(),
    async until(check: (event: ClaudeEvent) => boolean): Promise<ClaudeEvent> {
      const deadline = Date.now() + 5000;
      for (;;) {
        const found = events.find(check);
        if (found) return found;
        if (Date.now() > deadline) throw new Error(`not told: ${JSON.stringify(events)}`);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 200);
          waiters.push(() => (clearTimeout(timer), resolve()));
        });
        waiters = [];
      }
    },
  };
}
const output = (events: readonly ClaudeEvent[]): string => events.map((e) => (e.type === "output" ? e.data : "")).join("");

test("a panel starts a session in the app's folder, and what is typed to it reaches it", async () => {
  const one = await panel(await listen());
  one.say({ type: "attach", cols: 80, rows: 24, session: null });
  const started = await one.until((e) => e.type === "session");
  assert.equal(started.type === "session" && started.replay, "");
  await one.until(() => output(one.events).includes(`ready in ${dir}`));
  one.say({ type: "input", data: "hello\r" });
  await one.until(() => output(one.events).includes("heard:hello"));
  one.close();
});

test("the session outlives the server: another one finds it, and a panel new to it is shown what it wrote", async () => {
  const host = await listen(); // (as the server is after a restart: the routes are its own, the host is not)
  const known = await panel(host);
  const fresh = await panel(host);
  const first = await panel(host);
  first.say({ type: "attach", cols: 80, rows: 24, session: null });
  const event = await first.until((e) => e.type === "session");
  assert.ok(event.type === "session");
  assert.match(event.replay ?? "", /heard:hello/);

  known.say({ type: "attach", cols: 100, rows: 30, session: event.session });
  const again = await known.until((e) => e.type === "session");
  assert.ok(again.type === "session");
  assert.equal(again.session, event.session);
  assert.equal(again.replay, undefined); // it shows the session already

  fresh.say({ type: "attach", cols: 80, rows: 24, session: "some other" });
  const replayed = await fresh.until((e) => e.type === "session");
  assert.ok(replayed.type === "session" && replayed.replay?.includes("ready in"));
  for (const p of [known, fresh, first]) p.close();
});

test("a session that ended is said to have, and another is started when asked", async () => {
  const one = await panel(await listen());
  one.say({ type: "attach", cols: 80, rows: 24, session: null });
  const event = await one.until((e) => e.type === "session");
  assert.ok(event.type === "session");
  one.say({ type: "input", data: "quit\r" });
  const exited = await one.until((e) => e.type === "exited");
  assert.deepEqual(exited, { type: "exited", code: 3 });

  one.say({ type: "start", cols: 80, rows: 24 });
  const next = await one.until((e) => e.type === "session" && e.session !== event.session);
  assert.ok(next.type === "session" && next.replay === "");
  one.close();
});

test("what the user looks at is kept where the session's hook reads it", async () => {
  const one = await panel(await listen());
  one.say({ type: "attach", cols: 80, rows: 24, session: null });
  await one.until((e) => e.type === "session");
  one.say({
    type: "page",
    page: {
      url: "/workflow?path=Nebulae%2FWizard",
      workflow: {
        path: "Nebulae/Wizard",
        title: "Wizard",
        viewing: undefined,
        inside: [],
        selected: [{ id: "node_2", name: "GHS", tool: "ghs" }],
      },
    },
  });
  const page = hostFiles(dir, url).page;
  const deadline = Date.now() + 5000;
  while (!readFileSync(page, "utf8").includes("node_2") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  const text = readFileSync(page, "utf8");
  assert.match(text, /"Nebulae\/Wizard"/);
  assert.match(text, /node_2 "GHS" \(ghs\)/);
  one.close();
});

test("a host of an earlier version is said to be, and is replaced on request by one of this", async () => {
  const before = await panel(await listen());
  before.say({ type: "attach", cols: 80, rows: 24, session: null });
  const old = await before.until((e) => e.type === "session");
  assert.ok(old.type === "session");
  assert.ok(!before.events.some((e) => e.type === "outdated"));
  before.close();

  // the server's code changed since the host was started (the routes, registered again, are the new server's)
  registerClaudeRoutes({
    root: dir,
    url: () => url,
    command: { program: process.execPath, args: ["-e", FAKE] },
    idleMs: 1000,
    version: "v2",
  });
  const one = await panel(await listen());
  one.say({ type: "attach", cols: 80, rows: 24, session: old.session });
  await one.until((e) => e.type === "outdated");
  one.say({ type: "update" });
  await one.closed; // (the old host is gone, and with it the connection)

  const after = await panel(await listen());
  after.say({ type: "attach", cols: 80, rows: 24, session: old.session });
  const next = await after.until((e) => e.type === "session");
  assert.ok(next.type === "session");
  assert.notEqual(next.session, old.session);
  await after.until(() => output(after.events).includes("ready in"));
  assert.ok(!after.events.some((e) => e.type === "outdated"));
  assert.ok(readFileSync(hostFiles(dir, url).conversation, "utf8").length > 0);
  after.close();
});
