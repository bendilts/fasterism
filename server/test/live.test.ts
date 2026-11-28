// Several editors of one workflow, from the server's side: the WebSocket itself (websocket.ts, as service.ts
// answers the upgrade), the refusal of a save that says what was missed, and the live socket on which those
// who have a workflow open hear of every change to it (live.ts), one made to the file by other means included.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { defaultSettings } from "@fasterism/shared/settings";
import { assertValid } from "@fasterism/shared/validator";
import {
  isLiveEvent,
  isSaveConflict,
  isSaveList,
  isSaveResult,
  LIVE_PATH,
  type LiveEvent,
  type LiveRequest,
} from "@fasterism/shared/workflow/library";
import { emptyWorkflow, isWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import { socketRoute } from "../src/api.ts";
import { registerLibraryRoutes } from "../src/libraryapi.ts";
import { service, upgrade } from "../src/service.ts";
import { saveSettings } from "../src/settingsfile.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-live-")));
const home = join(dir, "home");
mkdirSync(home);
const settingsPath = join(dir, "settings.json");
await saveSettings(settingsPath, { ...defaultSettings(), homeDirectory: home });
const live = registerLibraryRoutes(settingsPath);
socketRoute("/api/test/echo", (connection) => ({
  message: (text) => connection.send(text === "bye" ? "closing" : `${text.length}:${text}`),
  closed: () => undefined,
}));

const server = createServer(service({ webDir: dir, loopbackOnly: true }));
server.on("upgrade", upgrade({ loopbackOnly: true }));
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as AddressInfo;
const host = `127.0.0.1:${port}`;
const sockets: WebSocket[] = [];
after(() => {
  for (const socket of sockets) socket.close();
  live.close();
  server.close();
  server.closeAllConnections();
});

/** How long a test waits for a message before it fails: one that never comes is a failure, not a test run that never ends. */
const MESSAGE_TIMEOUT_MS = 5000;

/** An open WebSocket, and what arrives on it: `next` is the next message nobody has taken yet (rejected if none comes in time). */
async function connect(path: string): Promise<{ socket: WebSocket; next(): Promise<string>; waiting(): number }> {
  const socket = new WebSocket(`ws://${host}${path}`);
  sockets.push(socket);
  const arrived: string[] = [];
  const takers: ((text: string) => void)[] = [];
  socket.addEventListener("message", (event: MessageEvent) => {
    const text = String(event.data);
    const taker = takers.shift();
    if (taker) taker(text);
    else arrived.push(text);
  });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error(`no WebSocket at ${path}`)));
  });
  return {
    socket,
    next: () => {
      const text = arrived.shift();
      if (text !== undefined) return Promise.resolve(text);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const at = takers.indexOf(take);
          if (at >= 0) takers.splice(at, 1);
          reject(new Error(`no message on ${path} within ${MESSAGE_TIMEOUT_MS} ms`));
        }, MESSAGE_TIMEOUT_MS);
        const take = (message: string): void => {
          clearTimeout(timer);
          resolve(message);
        };
        takers.push(take);
      });
    },
    waiting: () => arrived.length,
  };
}

/** How a request to upgrade is answered when it is not with a WebSocket: the status. */
function refused(path: string, headers: Record<string, string>): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const asked = request({
      host: "127.0.0.1",
      port,
      path,
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        ...headers,
      },
    });
    asked.on("response", (response) => {
      resolve(response.statusCode);
      response.resume();
    });
    asked.on("upgrade", (_response, socket) => {
      socket.destroy();
      resolve(101);
    });
    asked.on("error", reject);
    asked.end();
  });
}

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; payload: unknown }> {
  const response = await fetch(`http://${host}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const payload: unknown = await response.json();
  return { status: response.status, payload };
}

/** A workflow of one JPEG step, of this quality. */
function withQuality(title: string, quality: number): Workflow {
  const workflow: Workflow = {
    ...emptyWorkflow(),
    title,
    graph: { nodes: { node_1: { tool: "tool_app_jpeg", params: { name: "", quality } } }, edges: {} },
    layout: { columns: ["col_1"], rows: ["row_1"], cells: { col_1: { row_1: "node_1" } } },
  };
  assertValid(isWorkflow, workflow, "workflow");
  return workflow;
}

/** An editor that watches a workflow on the live socket: what it is told, one event at a time. */
async function editor(
  client: string,
  path: string,
  revision: number,
): Promise<{ next(): Promise<LiveEvent>; told(): number; say(request: LiveRequest): void }> {
  const { socket, next, waiting } = await connect(LIVE_PATH);
  const say = (request: LiveRequest): void => socket.send(JSON.stringify(request));
  say({ type: "watch", path, revision, client });
  return {
    next: async () => {
      const event: unknown = JSON.parse(await next());
      assertValid(isLiveEvent, event, "event");
      return event;
    },
    told: waiting,
    say,
  };
}

/** Long enough for a message that was sent to have arrived, so that none having arrived means none was sent. */
const quiet = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150));

test("a WebSocket carries text both ways, short and long, in one frame or several", async () => {
  const { socket, next } = await connect("/api/test/echo");
  for (const length of [0, 5, 125, 126, 300, 65535, 65536, 200_000]) {
    const text = "é".repeat(Math.floor(length / 2)) + "x".repeat(length % 2);
    socket.send(text);
    assert.equal(await next(), `${text.length}:${text}`, `a message of ${length} bytes`);
  }
  const closed = new Promise((resolve) => socket.addEventListener("close", resolve));
  socket.close();
  await closed;
});

test("a WebSocket is opened for this app's own page only, and only where there is one", async () => {
  assert.equal(await refused("/api/test/echo", {}), 101);
  assert.equal(await refused("/api/test/echo", { origin: `http://${host}` }), 101);
  // a page from elsewhere could read everything that arrives
  assert.equal(await refused("/api/test/echo", { origin: "http://evil.example" }), 403);
  assert.equal(await refused("/api/test/echo", { host: "evil.example" }), 403);
  assert.equal(await refused("/api/test/nothing", {}), 404);
  assert.equal(await refused("/api/test/echo", { "sec-websocket-version": "8" }), 400);
});

test("a save refused as made to an old revision says what the workflow is now", async () => {
  await api("POST", "/api/workflows/create", { kind: "workflow", path: "Refused" });
  const save = (quality: number, base: number) =>
    api("PUT", "/api/workflows/file", { path: "Refused", workflow: withQuality("Refused", quality), label: "Change Quality", base });
  assert.equal((await save(10, 1)).status, 200);
  const late = await save(20, 1);
  assert.equal(late.status, 409);
  assertValid(isSaveConflict, late.payload, "conflict");
  assert.deepEqual(late.payload.current, { path: "Refused", workflow: withQuality("Refused", 10), revision: 2 });
  // and to that, the save can be made
  assert.equal((await save(20, late.payload.current?.revision ?? 0)).status, 200);

  // a save says who made it when it was not the user, and the history keeps that
  const source = { kind: "assistant", agent: "claude" };
  const byClaude = await api("PUT", "/api/workflows/file", {
    path: "Refused",
    workflow: withQuality("Refused", 25),
    label: "By Claude",
    base: 3,
    source,
  });
  assertValid(isSaveResult, byClaude.payload, "save");
  assert.deepEqual(byClaude.payload.saves, [{ version: 3, time: byClaude.payload.saves[0]?.time, label: "By Claude", source }]);
  const unnamed = { path: "Refused", workflow: withQuality("Refused", 20), label: "By some AI", base: 4, source: { kind: "assistant" } };
  assert.equal((await api("PUT", "/api/workflows/file", unnamed)).status, 200);
  const history = await api("GET", "/api/workflows/history?path=Refused");
  assertValid(isSaveList, history.payload, "history");
  assert.deepEqual(
    history.payload.saves.map((made) => made.source),
    [undefined, undefined, undefined, source, { kind: "assistant" }],
  );
  // (a name that is none is refused, not kept)
  const bad = { ...unnamed, base: 5, source: { kind: "assistant", agent: "<b>Claude</b>" } };
  assert.equal((await api("PUT", "/api/workflows/file", bad)).status, 400);

  // a file written by other means is in the way like a save, and is in the history by the time the refusal says so
  writeFileSync(join(home, "Workflows", "Refused.workflow"), JSON.stringify(withQuality("Refused", 55)));
  const outside = await save(30, 5);
  assertValid(isSaveConflict, outside.payload, "conflict");
  assert.deepEqual(outside.payload.current, { path: "Refused", workflow: withQuality("Refused", 55), revision: 6 });
  // one that is no workflow is in the way too, with nothing to go on from
  writeFileSync(join(home, "Workflows", "Refused.workflow"), "{ half");
  const broken = await save(30, 6);
  assert.equal(broken.status, 409);
  assertValid(isSaveConflict, broken.payload, "conflict");
  assert.equal(broken.payload.current, undefined);
});

test("who watches a workflow is sent every revision somebody else made, and not their own", async () => {
  await api("POST", "/api/workflows/create", { kind: "workflow", path: "Shared" });
  await api("POST", "/api/workflows/create", { kind: "workflow", path: "Other" });
  const one = await editor("one", "Shared", 1);
  const two = await editor("two", "Shared", 1);
  const elsewhere = await editor("three", "Other", 1);

  const saved = await api("PUT", "/api/workflows/file", {
    path: "Shared",
    workflow: withQuality("Shared", 10),
    label: "Add JPEG",
    base: 1,
    client: "one",
  });
  assertValid(isSaveResult, saved.payload, "save");
  assert.deepEqual(await two.next(), { type: "changed", current: { path: "Shared", workflow: withQuality("Shared", 10), revision: 2 } });

  // a save by nobody who listens (a script, an AI): everyone is told
  await api("PUT", "/api/workflows/file", { path: "Shared", workflow: withQuality("Shared", 20), label: "Change Quality", base: 2 });
  const expected = { type: "changed", current: { path: "Shared", workflow: withQuality("Shared", 20), revision: 3 } };
  assert.deepEqual(await one.next(), expected);
  assert.deepEqual(await two.next(), expected);

  // whoever starts watching behind is told at once where the workflow is
  const late = await editor("late", "Shared", 1);
  assert.deepEqual(await late.next(), expected);

  await quiet();
  assert.equal(one.told() + two.told() + late.told() + elsewhere.told(), 0);
});

test("a workflow file written by other means is a revision like any other for those who watch it", async () => {
  await api("POST", "/api/workflows/create", { kind: "workflow", path: "Nebulae/Outside" });
  const watching = await editor("one", "Nebulae/Outside", 1);
  await quiet(); // (the folder is watched by now)
  const file = join(home, "Workflows", "Nebulae", "Outside.workflow");
  // half a file first, as from something that does not write it in one go: nothing is said until it is a workflow
  writeFileSync(file, "{ half");
  await quiet();
  await quiet();
  assert.equal(watching.told(), 0);
  writeFileSync(file, JSON.stringify(withQuality("whatever", 70)));
  assert.deepEqual(await watching.next(), {
    type: "changed",
    current: { path: "Nebulae/Outside", workflow: withQuality("Outside", 70), revision: 2 },
  });
  const history = await api("GET", "/api/workflows/history?path=Nebulae%2FOutside");
  assertValid(isSaveList, history.payload, "history");
  assert.deepEqual(
    history.payload.saves.map((save) => save.label),
    ["Create", "Changed outside Fasterism"],
  );
  // the server's own writing of the file is no news
  await api("PUT", "/api/workflows/file", {
    path: "Nebulae/Outside",
    workflow: withQuality("Outside", 80),
    label: "Change Quality",
    base: 2,
    client: "one",
  });
  await quiet();
  await quiet();
  assert.equal(watching.told(), 0);
});

test("who watches a workflow is told where it went when it or its folder is moved, and that it is gone when trashed", async () => {
  await api("POST", "/api/workflows/create", { kind: "workflow", path: "Galaxies/M31" });
  const watching = await editor("one", "Galaxies/M31", 1);
  await api("POST", "/api/workflows/move", { kind: "workflow", from: "Galaxies/M31", to: "Galaxies/Andromeda" });
  assert.deepEqual(await watching.next(), { type: "moved", from: "Galaxies/M31", to: "Galaxies/Andromeda" });
  await api("POST", "/api/workflows/move", { kind: "folder", from: "Galaxies", to: "Deep sky/Galaxies" });
  assert.deepEqual(await watching.next(), { type: "moved", from: "Galaxies/Andromeda", to: "Deep sky/Galaxies/Andromeda" });

  // it is watched where it is now
  await api("PUT", "/api/workflows/file", {
    path: "Deep sky/Galaxies/Andromeda",
    workflow: withQuality("Andromeda", 10),
    label: "Add JPEG",
    base: 1,
  });
  assert.deepEqual(await watching.next(), {
    type: "changed",
    current: { path: "Deep sky/Galaxies/Andromeda", workflow: withQuality("Andromeda", 10), revision: 2 },
  });

  // (a workflow is deleted by going to the trash: deleted for good only from there, when nobody can have it open)
  const trashed = await api("POST", "/api/workflows/trash", { path: "Deep sky/Galaxies/Andromeda" });
  assert.equal(trashed.status, 200);
  assert.deepEqual(await watching.next(), { type: "gone", path: "Deep sky/Galaxies/Andromeda" });
});
