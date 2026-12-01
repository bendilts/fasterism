// The HTTP layer, from the request to the answer: the routing of api.ts, the service as main.ts listens with it
// (on a port of the system's choosing), and the routes of the library, the settings, the engine ("Open in
// Siril" among them) and Siril itself (sirilapi.ts, with stand-ins for every program) with what they answer when
// something is wrong.
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path, { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import {
  isApiError,
  isCacheCleanup,
  isCacheSummary,
  isDirectoryListing,
  isHealth,
  isSirilCheck,
  isStarnetStatus,
} from "@fasterism/shared/api";
import { isGenerationList, isPictureOpened, type Generation } from "@fasterism/shared/generation";
import { defaultSettings } from "@fasterism/shared/settings";
import { assertValid, isObject, isString } from "@fasterism/shared/validator";
import { addStep, connect, type WorkflowEdit } from "@fasterism/shared/workflow/edit";
import { isLibrary, isOpenedWorkflow, isSaveList, isSaveResult, isTrashResult } from "@fasterism/shared/workflow/library";
import { emptyWorkflow, isWorkflow, type ReadonlyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import { fileRoute, handleApi, HttpError, route, streamRoute, type ApiSource } from "../src/api.ts";
import type { FileSystem, FolderEntry } from "../src/directories.ts";
import { runnerFor } from "../src/engine/runners.ts";
import type { ImageWorker, WorkerJob } from "../src/engine/worker.ts";
import { realEnvironment, registerGenerationRoutes } from "../src/generationsapi.ts";
import { registerLibraryRoutes } from "../src/libraryapi.ts";
import { service } from "../src/service.ts";
import { registerSettingsRoutes } from "../src/settingsapi.ts";
import { environmentPython, PYTHON_PACKAGES, pythonDirectory } from "../src/python.ts";
import { saveSettings } from "../src/settingsfile.ts";
import { registerSirilRoutes, STARNET_DOWNLOAD } from "../src/sirilapi.ts";
import { sirilIniPath } from "../src/sirilconfig.ts";
import { writeFakePictureData } from "./fake-values.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-http-")));

/** A request as handleApi reads one: its method, and its body in the pieces it arrives in. */
function request(method: string, body: Iterable<Buffer> = []): ApiSource {
  return Object.assign(Readable.from(body), { method });
}

/** Asks the API, as the service does for a request. `body` is sent as JSON, a string as it is. */
function call(method: string, address: string, body?: unknown): Promise<{ status: number; payload: unknown }> {
  const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  return handleApi(request(method, text === undefined ? [] : [Buffer.from(text)]), new URL(address, "http://localhost"));
}

const errorOf = (payload: unknown): string => {
  assertValid(isApiError, payload, "error");
  return payload.error;
};

/** Keeps what the server logs off the test output, and gives how many times it did. */
function logged(t: TestContext): () => number {
  const error = t.mock.method(console, "error", () => undefined);
  return () => error.mock.callCount();
}

test("a request is answered by the route of its method and path; what a handler throws becomes the status", async (t) => {
  const errors = logged(t);
  route("GET", "/api/test/thing", ({ url }) => ({ asked: url.searchParams.get("q") }));
  route("POST", "/api/test/thing", ({ method, body }) => ({ method, body }));
  route("POST", "/api/test/nothing", () => undefined);
  route("GET", "/api/test/teapot", () => {
    throw new HttpError(418, "no coffee here");
  });
  route("GET", "/api/test/broken", () => Promise.reject(new TypeError("a bug")));

  const health = await call("GET", "/api/health");
  assert.equal(health.status, 200);
  assertValid(isHealth, health.payload, "health");
  assert.deepEqual(await call("GET", "/api/test/thing?q=1"), { status: 200, payload: { asked: "1" } });
  assert.deepEqual(await call("POST", "/api/test/thing", { n: 1 }), { status: 200, payload: { method: "POST", body: { n: 1 } } });
  // no body is no value; and a handler with nothing to say answers null, which is JSON
  assert.deepEqual(await call("POST", "/api/test/thing"), { status: 200, payload: { method: "POST", body: undefined } });
  assert.deepEqual(await call("POST", "/api/test/nothing"), { status: 200, payload: null });
  // (a GET's body is not read)
  assert.deepEqual(await call("GET", "/api/test/thing", "{ not JSON"), { status: 200, payload: { asked: null } });

  assert.deepEqual(await call("DELETE", "/api/test/thing"), {
    status: 404,
    payload: { error: "no such API route: DELETE /api/test/thing" },
  });
  assert.deepEqual(await call("GET", "/api/test/thing/"), { status: 404, payload: { error: "no such API route: GET /api/test/thing/" } });
  assert.deepEqual(await call("GET", "/api/test/teapot"), { status: 418, payload: { error: "no coffee here" } });
  assert.equal(errors(), 0);
  // what nobody foresaw is the server's failure, and is logged
  assert.deepEqual(await call("GET", "/api/test/broken"), { status: 500, payload: { error: "a bug" } });
  assert.equal(errors(), 1);
});

test("a body that is not JSON is refused, and so is one that is too large, before all of it is read", async () => {
  let handled = 0;
  route("POST", "/api/test/body", () => ++handled);
  assert.deepEqual(await call("POST", "/api/test/body", "{ not JSON"), {
    status: 400,
    payload: { error: "request body is not valid JSON" },
  });

  const megabyte = Buffer.alloc(1024 * 1024, "x");
  let sent = 0;
  function* megabytes(count: number): Generator<Buffer> {
    for (; sent < count; sent++) yield megabyte;
  }
  const large = await handleApi(request("POST", megabytes(100)), new URL("http://localhost/api/test/body"));
  assert.deepEqual(large, { status: 413, payload: { error: "request body too large" } });
  assert.ok(sent <= 34, `${sent} MB were read`);
  assert.equal(handled, 0);

  // in pieces, and as large as a workflow gets
  const pieces = [Buffer.from('{"text":"'), megabyte, megabyte, Buffer.from('"}')];
  assert.equal((await handleApi(request("POST", pieces), new URL("http://localhost/api/test/body"))).status, 200);
  assert.equal(handled, 1);
});

/** The service, listening on a port of its own for as long as the test runs. */
async function listening(t: TestContext, loopbackOnly = true): Promise<{ origin: string; host: string }> {
  const webDir = join(dir, "web");
  mkdirSync(webDir, { recursive: true });
  writeFileSync(join(webDir, "index.html"), "<html>the app</html>");
  const server = createServer(service({ webDir, loopbackOnly }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}` };
}

test("the service answers /api with JSON that is not kept, everything else with the app, and refuses what is not for it", async (t) => {
  const { origin } = await listening(t);
  route("POST", "/api/test/echo", ({ body }) => body);

  const health = await fetch(`${origin}/api/health`);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(health.headers.get("cache-control"), "no-store");
  assertValid(isHealth, await health.json(), "health");

  const echoed = await fetch(`${origin}/api/test/echo`, { method: "POST", body: JSON.stringify({ deep: [1, "two"] }) });
  assert.deepEqual(await echoed.json(), { deep: [1, "two"] });
  const invalid = await fetch(`${origin}/api/test/echo`, { method: "POST", body: "{" });
  assert.equal(invalid.status, 400);
  assert.equal(errorOf(await invalid.json()), "request body is not valid JSON");
  const missing = await fetch(`${origin}/api/nowhere`);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal((await fetch(`${origin}/api`)).status, 404);

  // every other path is the app, which is read and never written to
  const page = await fetch(`${origin}/workflow?path=M31`);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "<html>the app</html>");
  assert.equal((await fetch(`${origin}/apiary.js`)).status, 404);
  assert.equal((await fetch(`${origin}/workflow`, { method: "POST", body: "{}" })).status, 405);

  // a page elsewhere is not let in to change things, and the service is not asked for under another name
  const foreign = await fetch(`${origin}/api/test/echo`, { method: "POST", body: "{}", headers: { origin: "https://evil.example" } });
  assert.equal(foreign.status, 403);
  assert.match(await foreign.text(), /requests from https:\/\/evil\.example are not accepted/);
  const own = await fetch(`${origin}/api/test/echo`, { method: "POST", body: "{}", headers: { origin } });
  assert.equal(own.status, 200);
});

test("a file route answers with the file its handler names, to be kept for good, and 404 with whatever else happens", async (t) => {
  const { origin } = await listening(t);
  writeFileSync(join(dir, "picture.jpg"), "a picture");
  const asked: string[] = [];
  fileRoute("/api/test/files/", (name) => {
    asked.push(name);
    if (name === "throws") return Promise.reject(new Error("no home directory"));
    if (name === "gone") return Promise.resolve({ path: join(dir, "gone.jpg"), type: "image/jpeg" });
    return Promise.resolve(name === "a picture/large" ? { path: join(dir, "picture.jpg"), type: "image/jpeg" } : undefined);
  });

  const picture = await fetch(`${origin}/api/test/files/a%20picture/large`);
  assert.equal(picture.status, 200);
  assert.equal(picture.headers.get("content-type"), "image/jpeg");
  assert.equal(picture.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.equal(await picture.text(), "a picture");
  const head = await fetch(`${origin}/api/test/files/a%20picture/large`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "image/jpeg");
  assert.equal(await head.text(), "");

  for (const name of ["unknown", "throws", "gone", "%E0%A4%A"]) {
    const none = await fetch(`${origin}/api/test/files/${name}`);
    assert.equal(none.status, 404, name);
    assert.equal(none.headers.get("cache-control"), "no-store", name);
    await none.text();
  }
  // (a name that is no URL encoding is asked for as no name at all)
  assert.deepEqual(asked, ["a picture/large", "a picture/large", "unknown", "throws", "gone", ""]);
  // only reading is a file route: anything else is looked for among the others
  const posted = await fetch(`${origin}/api/test/files/a%20picture/large`, { method: "POST" });
  assert.equal(posted.status, 404);
  assert.match(errorOf(await posted.json()), /no such API route: POST/);
});

test("a stream route stays open and is told when the page goes away", async (t) => {
  const { origin } = await listening(t);
  let closed = (): void => {};
  const gone = new Promise<void>((resolve) => (closed = resolve));
  streamRoute("/api/test/events", (res, signal) => {
    res.write("data: 1\n\n");
    signal.addEventListener("abort", closed);
  });
  const leave = new AbortController();
  const events = await fetch(`${origin}/api/test/events`, { signal: leave.signal });
  assert.equal(events.headers.get("content-type"), "text/event-stream; charset=utf-8");
  const reader = events.body?.getReader();
  assert.equal(new TextDecoder().decode((await reader?.read())?.value), "data: 1\n\n");
  leave.abort();
  await gone;
  // (only a GET is a stream)
  assert.equal((await fetch(`${origin}/api/test/events`, { method: "POST" })).status, 404);
});

const settingsPath = join(dir, "config", "settings.json");
const home = join(dir, "home");
mkdirSync(home);

test("the library routes say what is wrong with the status that fits", async (t) => {
  const errors = logged(t);
  registerLibraryRoutes(settingsPath);

  // no home directory yet, or one that is gone: not a conflict, and not the server's failure
  const unset = await call("GET", "/api/workflows");
  assert.equal(unset.status, 503);
  assert.match(errorOf(unset.payload), /No home directory is set yet/);
  await saveSettings(settingsPath, { ...defaultSettings(), homeDirectory: join(dir, "nowhere") });
  assert.equal((await call("GET", "/api/workflows")).status, 503);
  // a settings file that cannot be used is said as that
  writeFileSync(settingsPath, "{ nope");
  const unusable = await call("GET", "/api/workflows");
  assert.equal(unusable.status, 422);
  assert.match(errorOf(unusable.payload), /settings\.json is not a valid settings file:\n {2}not JSON/);
  await saveSettings(settingsPath, { ...defaultSettings(), homeDirectory: home });

  const created = await call("POST", "/api/workflows/create", { kind: "workflow", path: "Nebulae/Wizard" });
  assert.equal(created.status, 200);
  assertValid(isLibrary, created.payload, "library");
  assert.equal(created.payload.root.folders[0]?.workflows[0]?.path, "Nebulae/Wizard");

  // what is sent is checked: 400 with what is wrong with it
  assert.equal((await call("POST", "/api/workflows/create", { kind: "sculpture", path: "X" })).status, 400);
  assert.equal((await call("POST", "/api/workflows/create")).status, 400);
  assert.match(errorOf((await call("POST", "/api/workflows/create", { kind: "workflow", path: "../outside" })).payload), /request\.path/);
  assert.equal((await call("POST", "/api/workflows/move", { kind: "folder", from: "Nebulae", to: "Nebulae/Inside" })).status, 400);
  assert.equal((await call("GET", "/api/workflows/file")).status, 400);
  assert.equal((await call("GET", "/api/workflows/file?path=")).status, 400);
  assert.equal((await call("GET", "/api/workflows/file?path=.history/x")).status, 400);
  assert.equal(
    (await call("PUT", "/api/workflows/file", { path: "Nebulae/Wizard", workflow: { not: "one" }, label: "x", base: 1 })).status,
    400,
  );
  // what is not there: 404; what is there already, or not empty: 409
  assert.equal((await call("GET", "/api/workflows/file?path=Nebulae/Gone")).status, 404);
  assert.equal((await call("POST", "/api/workflows/delete", { kind: "workflow", path: "Nebulae/Gone" })).status, 404);
  assert.equal((await call("POST", "/api/workflows/create", { kind: "workflow", path: "Nebulae/Wizard" })).status, 409);
  const full = await call("POST", "/api/workflows/delete", { kind: "folder", path: "Nebulae" });
  assert.equal(full.status, 409);
  assert.match(errorOf(full.payload), /is not empty: it has “Wizard\.workflow” in it/);
  // deleted, a workflow goes to the trash, and comes back from it
  assert.equal((await call("POST", "/api/workflows/delete", { kind: "workflow", path: "Nebulae/Wizard" })).status, 400);
  const trashed = await call("POST", "/api/workflows/trash", { path: "Nebulae/Wizard" });
  assert.equal(trashed.status, 200);
  assertValid(isTrashResult, trashed.payload, "trashed");
  assert.equal(trashed.payload.path, "Trash/Nebulae/Wizard");
  assert.equal(trashed.payload.library.trash.folders[0]?.workflows[0]?.path, "Trash/Nebulae/Wizard");
  const restored = await call("POST", "/api/workflows/restore", { path: "Trash/Nebulae/Wizard" });
  assert.equal(restored.status, 200);
  assertValid(isTrashResult, restored.payload, "restored");
  assert.equal(restored.payload.path, "Nebulae/Wizard");
  assert.equal((await call("POST", "/api/workflows/empty-trash", {})).status, 200);

  const opened = await call("GET", "/api/workflows/file?path=Nebulae%2FWizard");
  assert.equal(opened.status, 200);
  assertValid(isOpenedWorkflow, opened.payload, "opened");
  assert.equal(opened.payload.revision, 1);
  // a file that is no workflow, and a history that cannot be used: there, and not usable (422)
  writeFileSync(join(home, "Workflows", "Broken.workflow"), "{}");
  assert.equal((await call("GET", "/api/workflows/file?path=Broken")).status, 422);
  writeFileSync(join(home, "Workflows", ".history", "Nebulae", "Wizard.workflow.history"), "garbage\n");
  const damaged = await call("GET", "/api/workflows/history?path=Nebulae/Wizard");
  assert.equal(damaged.status, 422);
  assert.match(errorOf(damaged.payload), /is damaged/);
  assert.equal(errors(), 0, "none of this is logged as a failure of the server");
});

test("the version of a workflow is asked for by a number, and only by one", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  await call("POST", "/api/workflows/create", { kind: "workflow", path: "Versions" });
  for (const version of ["", "abc", "-1", "1.5", "1e3", " 1", "0x1", "1234567890"]) {
    const refused = await call("GET", `/api/workflows/version?path=Versions&version=${encodeURIComponent(version)}`);
    assert.deepEqual(refused, { status: 400, payload: { error: "which version? (no version number given)" } }, JSON.stringify(version));
  }
  assert.equal((await call("GET", "/api/workflows/version?path=Versions")).status, 400);
  assert.equal((await call("GET", "/api/workflows/version?version=0")).status, 400);
  const first = await call("GET", "/api/workflows/version?path=Versions&version=0");
  assert.equal(first.status, 200);
  assert.deepEqual(first.payload, { path: "Versions", workflow: { ...emptyWorkflow(), title: "Versions" } });
  // a save there is none of is not there (404); one that cannot be read is there and not usable (422)
  assert.equal((await call("GET", "/api/workflows/version?path=Versions&version=1")).status, 404);
  assert.equal((await call("GET", "/api/workflows/version?path=Versions&version=000000001")).status, 404);
  appendFileSync(join(home, "Workflows", ".history", "Versions.workflow.history"), "garbage\n");
  assert.equal((await call("GET", "/api/workflows/version?path=Versions&version=0")).status, 422);
});

/** A workflow of one JPEG step, of this quality. */
function withQuality(quality: number): Workflow {
  const workflow: Workflow = {
    ...emptyWorkflow(),
    graph: { nodes: { node_1: { tool: "tool_app_jpeg", params: { name: "", quality } } }, edges: {} },
    layout: { columns: ["col_1"], rows: ["row_1"], cells: { col_1: { row_1: "node_1" } } },
  };
  assertValid(isWorkflow, workflow, "workflow");
  return workflow;
}

test("what is asked of the library is done one thing at a time, in the order asked, and one that fails does not stop the next", async () => {
  await call("POST", "/api/workflows/create", { kind: "workflow", path: "Chain" });
  const save = (quality: number, base: number) =>
    call("PUT", "/api/workflows/file", { path: "Chain", workflow: withQuality(quality), label: "Change Quality", base });

  // Two windows save at once, each to the revision it opened. Were they done together, both would find the
  // history where they left it and both would be written; one after the other, the second is refused.
  const [first, second, moved, afterwards] = await Promise.all([
    save(10, 1),
    save(20, 1),
    call("POST", "/api/workflows/move", { kind: "workflow", from: "Chain", to: "Chained" }),
    save(30, 2),
  ]);
  assert.equal(first.status, 200);
  assertValid(isSaveResult, first.payload, "save");
  assert.equal(first.payload.revision, 2);
  assert.equal(second.status, 409);
  assert.match(errorOf(second.payload), /has been changed somewhere else/);
  assert.equal(moved.status, 200);
  // (asked after the move, so done after it: the workflow is no longer there)
  assert.equal(afterwards.status, 404);

  // each was answered, the refused ones too, and what is asked next is done as ever
  const history = await call("GET", "/api/workflows/history?path=Chained");
  assertValid(isSaveList, history.payload, "history");
  assert.deepEqual(
    history.payload.saves.map((saved) => saved.label),
    ["Create", "Change Quality"],
  );
  const opened = await call("GET", "/api/workflows/file?path=Chained");
  assertValid(isOpenedWorkflow, opened.payload, "opened");
  assert.deepEqual(opened.payload.workflow, { ...withQuality(10), title: "Chained" });
  assert.equal(opened.payload.revision, 2);
});

test("the settings are read and saved, and one that cannot be used is said as that", async (t) => {
  const errors = logged(t);
  const file = join(dir, "config", "other.json");
  registerSettingsRoutes(file);
  assert.deepEqual(await call("GET", "/api/settings"), { status: 200, payload: defaultSettings() });
  const chosen = { ...defaultSettings(), homeDirectory: home };
  assert.deepEqual(await call("PUT", "/api/settings", chosen), { status: 200, payload: chosen });
  assert.deepEqual(await call("GET", "/api/settings"), { status: 200, payload: chosen });
  assert.equal((await call("PUT", "/api/settings", { ...chosen, homeDirectory: "relative" })).status, 400);
  assert.equal((await call("PUT", "/api/settings", { ...chosen, homeDirectory: join(dir, "nowhere") })).status, 400);
  assert.equal((await call("PUT", "/api/settings", { nothing: "like settings" })).status, 400);
  assert.deepEqual(await call("GET", "/api/settings"), { status: 200, payload: chosen });

  writeFileSync(file, JSON.stringify({ ...chosen, version: 99 }));
  const newer = await call("GET", "/api/settings");
  assert.equal(newer.status, 422);
  assert.match(errorOf(newer.payload), /other\.json is not a valid settings file:\n {2}settings\.version is 99, newer than/);
  assert.equal(errors(), 0);
});

test("the folder chooser is told in words why a folder cannot be listed, whatever was typed", async (t) => {
  const errors = logged(t);
  const file = join(dir, "config", "chooser.json");
  registerSettingsRoutes(file);
  const list = (query: string) => call("GET", `/api/directories${query}`);
  const asked = (typed: string) => list(`?path=${encodeURIComponent(typed)}`);
  mkdirSync(join(home, "lights"), { recursive: true });
  writeFileSync(join(home, "notes.txt"), "");

  const listed = await asked(home);
  assert.equal(listed.status, 200);
  assertValid(isDirectoryListing, listed.payload, "listing");
  assert.equal(listed.payload.parent, dir);
  assert.ok(listed.payload.directories.some((folder) => folder.name === "lights"));
  assert.equal((await list("")).status, 200); // (the system's home directory)

  assert.deepEqual(await asked(join(home, "nowhere")), { status: 404, payload: { error: `no such folder: ${join(home, "nowhere")}` } });
  assert.deepEqual(await asked(join(home, "notes.txt")), { status: 400, payload: { error: `not a folder: ${join(home, "notes.txt")}` } });
  assert.deepEqual(await asked("lights"), { status: 400, payload: { error: "not an absolute path: lights" } });
  assert.deepEqual(await asked("~/lights"), { status: 400, payload: { error: "not an absolute path: ~/lights" } });
  const nul = await asked(`${home}${path.sep}a\0b`);
  assert.equal(nul.status, 400);
  assert.match(errorOf(nul.payload), /^not a path a folder can have: /);
  const long = await asked(join(home, "x".repeat(5000)));
  assert.ok(long.status >= 400 && long.status < 500, `${long.status}`);
  assert.equal((await list("?within=everywhere")).status, 400);

  // confined to the home directory of the settings, once there is one
  assert.equal((await list(`?within=home&path=${encodeURIComponent(dir)}`)).status, 200);
  await saveSettings(file, { ...defaultSettings(), homeDirectory: home });
  const outside = await list(`?within=home&path=${encodeURIComponent(dir)}`);
  assert.deepEqual(outside, { status: 403, payload: { error: `outside the home directory: ${dir}` } });
  assert.deepEqual(await list("?within=home&path="), {
    status: 403,
    payload: { error: "outside the home directory: the top of the file system" },
  });
  const inside = await list("?within=home");
  assertValid(isDirectoryListing, inside.payload, "listing");
  assert.deepEqual({ path: inside.payload.path, parent: inside.payload.parent }, { path: home, parent: null });
  assert.equal(errors(), 0);
});

/** A Windows machine's file system: its folders by path, each with what is in it (a name that ends in "\" is a folder). */
function windows(folders: Readonly<Record<string, readonly string[]>>): FileSystem {
  const entry = (name: string): FolderEntry => ({
    name: name.replace(/\\$/, ""),
    isDirectory: () => name.endsWith("\\"),
    isSymbolicLink: () => false,
  });
  // (names there are the same in either case)
  const byPath = new Map(Object.entries(folders).map(([folder, inside]) => [folder.toLowerCase(), inside]));
  return {
    platform: "win32",
    path: path.win32,
    isDirectory: (folder) => Promise.resolve(byPath.has(folder.toLowerCase())),
    readdir: (folder) => {
      const inside = byPath.get(folder.toLowerCase());
      return inside
        ? Promise.resolve(inside.map(entry))
        : Promise.reject(Object.assign(new Error(`ENOENT: no such file or directory, scandir '${folder}'`), { code: "ENOENT" }));
    },
  };
}

test("on Windows the folder chooser gets from a drive to the list of drives, and from there to another drive", async () => {
  const file = join(dir, "config", "windows.json");
  const machine = windows({
    "C:\\": ["Users\\", "pagefile.sys"],
    "C:\\Users": ["ben\\"],
    "D:\\": ["Astro\\", ".hidden\\"],
    "D:\\Astro": ["lights\\", "notes.txt"],
  });
  registerSettingsRoutes(file, machine);
  const asked = (typed: string, within = "") => call("GET", `/api/directories?path=${encodeURIComponent(typed)}${within}`);

  assert.deepEqual(await asked("C:\\Users"), {
    status: 200,
    payload: { path: "C:\\Users", parent: "C:\\", directories: [{ name: "ben", path: "C:\\Users\\ben" }], files: [] },
  });
  // the root of a drive has the drives above it, which is the path that is empty
  const root = await asked("c:/");
  assert.deepEqual(root, {
    status: 200,
    payload: { path: "c:\\", parent: "", directories: [{ name: "Users", path: "c:\\Users" }], files: ["pagefile.sys"] },
  });
  const drives = await asked("");
  assert.deepEqual(drives, {
    status: 200,
    payload: {
      path: "",
      parent: null,
      directories: [
        { name: "C:", path: "C:\\" },
        { name: "D:", path: "D:\\" },
      ],
      files: [],
    },
  });
  assertValid(isDirectoryListing, drives.payload, "listing");
  assert.deepEqual(await asked("D:\\"), {
    status: 200,
    payload: { path: "D:\\", parent: "", directories: [{ name: "Astro", path: "D:\\Astro" }], files: [] },
  });

  // what is typed and is not there is still said in words
  assert.deepEqual(await asked("E:\\"), { status: 404, payload: { error: "no such folder: E:\\" } });
  assert.deepEqual(await asked("D:Astro"), { status: 400, payload: { error: "not an absolute path: D:Astro" } });
  assert.deepEqual(await asked("Astro"), { status: 400, payload: { error: "not an absolute path: Astro" } });

  // confined to the home directory there is nothing above it: no drives either
  await saveSettings(file, { ...defaultSettings(), homeDirectory: "D:\\Astro" });
  assert.deepEqual(await asked("D:\\Astro", "&within=home"), {
    status: 200,
    payload: { path: "D:\\Astro", parent: null, directories: [{ name: "lights", path: "D:\\Astro\\lights" }], files: ["notes.txt"] },
  });
  assert.equal((await asked("", "&within=home")).status, 403);
  assert.equal((await asked("D:\\", "&within=home")).status, 403);
  assert.equal((await asked("C:\\Users", "&within=home")).status, 403);
});

test("the engine's routes say a settings file that cannot be used as that, too", async (t) => {
  const errors = logged(t);
  const file = join(dir, "config", "engine.json");
  mkdirSync(join(dir, "config"), { recursive: true });
  writeFileSync(file, "{ nope");
  // (the home directory as it really is found: from the settings; the worker is asked for nothing here)
  const worker: ImageWorker = { run: () => Promise.reject(new Error("not used")), stop: () => Promise.resolve() };
  registerGenerationRoutes(file, {
    env: realEnvironment(file, worker),
    opener: { open: () => Promise.resolve() },
  });

  const log = `/api/steps/log?id=${"0".repeat(64)}`;
  const unusable = await call("GET", log);
  assert.equal(unusable.status, 422);
  assert.match(errorOf(unusable.payload), /engine\.json is not a valid settings file/);
  // what a step's dot shows is simply not known then
  assert.deepEqual(await call("POST", "/api/steps/statuses", { fingerprints: ["a"] }), { status: 200, payload: { statuses: {} } });
  assert.equal(errors(), 0);

  await saveSettings(file, { ...defaultSettings(), homeDirectory: home });
  assert.deepEqual(await call("GET", log), { status: 404, payload: { error: "The output of this step is no longer kept" } });
  assert.equal((await call("POST", "/api/steps/statuses", { fingerprints: "a" })).status, 400);
  assert.equal((await call("POST", "/api/generations/cancel", {})).status, 400);

  // the cache of that home directory: its size, and cleaning it up
  assert.equal((await call("GET", "/api/cache")).status, 200);
  const entry = join(home, ".fasterism", "cache", "a".repeat(64));
  mkdirSync(entry, { recursive: true });
  writeFileSync(join(entry, "record.json"), "{}");
  const before = await call("GET", "/api/cache");
  assert.ok(isCacheSummary(before.payload) && before.payload.entries >= 1 && before.payload.bytes >= 2);
  assert.ok(before.payload.freeBytes !== null && before.payload.diskBytes !== null && before.payload.freeBytes <= before.payload.diskBytes);
  // (used just now: the limits leave it, clearing does not)
  const applied = await call("POST", "/api/cache/apply-limits");
  assert.ok(isCacheCleanup(applied.payload) && applied.payload.removed === 0);
  const cleared = await call("POST", "/api/cache/clear");
  assert.ok(isCacheCleanup(cleared.payload) && cleared.payload.entries === 0 && cleared.payload.removed >= 1);

  await saveSettings(file, defaultSettings());
  assert.equal((await call("GET", "/api/cache")).status, 503);
  assert.equal((await call("POST", "/api/cache/clear")).status, 503);
});

/** A minimal FITS file: a header of the given cards and no data. */
function fits(cards: Record<string, string>): Buffer {
  const lines = ["SIMPLE  =                    T", "BITPIX  =                   16", "NAXIS   =                    0"];
  for (const [key, value] of Object.entries(cards)) lines.push(`${key.padEnd(8)}= ${value}`);
  lines.push("END");
  const text = lines.map((line) => line.padEnd(80)).join("");
  return Buffer.from(text.padEnd(Math.ceil(text.length / 2880) * 2880), "latin1");
}

const isLarge = isObject({ path: isString });

/** A worker that makes the pictures of what the steps give, and is asked for nothing else. */
function pictureWorker(jobs: WorkerJob[]): ImageWorker {
  return {
    async run(job) {
      jobs.push(job);
      if (job.op !== "preview") throw new Error(`no job for this worker: ${job.op}`);
      writeFileSync(String(job.options?.["path"]), "small");
      const large: unknown = job.options?.["large"];
      if (isLarge(large)) writeFileSync(large.path, "large");
      await writeFakePictureData(job);
      return { ok: true, outputs: {}, message: "100x80" };
    },
    stop: () => Promise.resolve(),
  };
}

/** A workflow of these edits, as a request carries it. */
function built(...edits: WorkflowEdit[]): Workflow {
  const made: unknown = JSON.parse(
    JSON.stringify(edits.reduce<ReadonlyWorkflow>((workflow, edit) => edit(workflow).workflow, emptyWorkflow())),
  );
  assertValid(isWorkflow, made, "workflow");
  return made;
}

/** The generation routes over a home directory of its own with one frame in it, a worker that only makes pictures, and an opener that notes what it is to show. */
function opening(name: string): { frames: string; jobs: WorkerJob[]; shown: string[]; refuse(reason: string): void } {
  const frames = join(dir, name);
  mkdirSync(frames);
  writeFileSync(join(frames, "l1.fit"), fits({ IMAGETYP: "'Light'" }));
  const jobs: WorkerJob[] = [];
  const shown: string[] = [];
  let refusal: string | undefined;
  registerGenerationRoutes(join(dir, "config", `${name}.json`), {
    env: { home: () => Promise.resolve(frames), runner: runnerFor, worker: pictureWorker(jobs) },
    opener: {
      open(image) {
        if (refusal !== undefined) return Promise.reject(new Error(refusal));
        shown.push(image);
        return Promise.resolve();
      },
    },
  });
  return { frames, jobs, shown, refuse: (reason) => void (refusal = reason) };
}

/** Files (node_1) → Pick one frame (node_2). */
const picked = (...more: WorkflowEdit[]): Workflow =>
  built(
    addStep("tool_app_files", { column: 0, row: 0 }, 1),
    addStep("tool_app_pick", { column: 1, row: 0 }, 1),
    connect({ node: "node_1", port: "out_files" }, { node: "node_2", port: "in_files" }),
    ...more,
  );

/** Generates one step of the workflow, and gives the generation once it has ended. */
async function generated(workflow: Workflow, target: string[]): Promise<Generation | undefined> {
  const asked = await call("POST", "/api/generations", { workflow, targets: [target] });
  assertValid(isGenerationList, asked.payload, "generations");
  const id = asked.payload.generations[0]?.id;
  for (;;) {
    const { payload } = await call("GET", "/api/generations");
    assertValid(isGenerationList, payload, "generations");
    const found = payload.generations.find((generation) => generation.id === id);
    if (found === undefined || (found.status !== "queued" && found.status !== "running")) return found;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const open = (picture: unknown): Promise<{ status: number; payload: unknown }> => call("POST", "/api/pictures/open", { picture });

test("Open in Siril: the image a picture is of is shown in Siril where it is kept, and nothing is generated for it", async (t) => {
  const errors = logged(t);
  const { frames, jobs, shown, refuse } = opening("open-home");
  const done = await generated(picked(), ["node_2"]);
  assert.equal(done?.status, "completed");
  const picture = done?.steps.find((step) => step.id === "node_2")?.images?.["out_image"];
  assert.ok(picture !== undefined);
  const made = jobs.length;

  const opened = await open(picture);
  assert.deepEqual(opened, { status: 200, payload: { name: "l1.fit" } });
  assertValid(isPictureOpened, opened.payload, "answer");
  // the frame picked, as the user keeps it: nothing copied, and the worker not asked for anything more
  assert.deepEqual(shown, [join(frames, "l1.fit")]);
  assert.equal(jobs.length, made);

  // what cannot be opened is the request's fault, said in words: no request, a picture of nothing kept
  assert.equal((await call("POST", "/api/pictures/open", {})).status, 400);
  const gone = await open("f".repeat(64));
  assert.equal(gone.status, 404);
  assert.equal(errorOf(gone.payload), "The image of this picture is no longer kept: generate the step again");

  // a Siril that does not start is the reason, and not the server's failure
  const reason = "Siril could not be started (siril): spawn siril ENOENT";
  refuse(reason);
  assert.deepEqual(await open(picture), { status: 502, payload: { error: reason } });
  assert.equal(shown.length, 1);
  assert.equal(errors(), 0);
});

/** An executable shell script: what stands in for a program here. */
function program(file: string, lines: readonly string[]): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, ["#!/bin/sh", ...lines, ""].join("\n"), { mode: 0o755 });
  chmodSync(file, 0o755);
  return file;
}

/**
 * A stand-in for Siril's command line program: it says its version, and given a script on its standard input
 * (`-s -`) it says that its Python is there, keeps the arguments and the script beside itself, and ends as told.
 */
function sirilStandIn(file: string, version: string, ending: string): string {
  return program(file, [
    `if [ "$1" = "--version" ]; then echo "siril ${version}"; exit 0; fi`,
    'echo "$@" > "$0.args"',
    'echo "log: Python module is up-to-date"',
    'cat > "$0.script"',
    `echo "log: ${ending}"`,
  ]);
}

test(
  "the Siril routes: the program a setting stands for, and whether the app can work with what is on this machine",
  { skip: process.platform === "win32" && "the stand-ins for Siril and the other programs are shell scripts" },
  async (t) => {
    const errors = logged(t);
    const settings = join(dir, "config", "siril", "settings.json");
    mkdirSync(dirname(settings), { recursive: true });
    // a Siril that is there: a stand-in where an installation keeps the program, in a folder of its own
    const folder = join(dir, "Siril");
    const installed =
      process.platform === "darwin" ? join(folder, "Siril.app", "Contents", "MacOS", "siril-cli") : join(folder, "bin", "siril-cli");
    sirilStandIn(installed, "1.4.4", "Script execution finished successfully");
    // the rest of what the check looks for, so that nothing of this machine is asked: the app's Python environment
    // as it is once made, a Siril configuration that names a StarNet, and RC Astro's tool saying its licences
    const python = environmentPython(pythonDirectory(settings));
    mkdirSync(dirname(python), { recursive: true });
    writeFileSync(python, "");
    writeFileSync(join(pythonDirectory(settings), "fasterism-packages.txt"), `${PYTHON_PACKAGES.join(" ")}\n`);
    const starnet = join(dir, "starnet");
    writeFileSync(starnet, "");
    const ini = `[core]\nextension=.fit\nstarnet_exe=${starnet}\n`;
    writeFileSync(sirilIniPath(settings), ini);
    const licences = {
      licenseStatus: [
        { name: "BlurXTerminator", status: "permanent" },
        { name: "NoiseXTerminator", status: "expired" },
      ],
    };
    // (and a home folder with no Siril configuration of the user's in it: this machine's own is not read)
    const names = ["RC_ASTRO_BIN", "SIRIL_BIN", "HOME", "USERPROFILE", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "LOCALAPPDATA"] as const;
    const before = names.map((name) => [name, process.env[name]] as const);
    t.after(() => {
      for (const [name, value] of before) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    process.env["RC_ASTRO_BIN"] = program(join(dir, "rc-astro"), [`echo 'not JSON'`, `echo '${JSON.stringify(licences)}'`]);
    process.env["SIRIL_BIN"] = installed;
    process.env["HOME"] = join(dir, "nobody");
    process.env["USERPROFILE"] = join(dir, "nobody");
    delete process.env["XDG_CONFIG_HOME"];
    delete process.env["XDG_DATA_HOME"];
    delete process.env["LOCALAPPDATA"];
    // and StarNet's script for Siril, where Siril keeps its copy of its scripts repository
    const repository =
      process.platform === "darwin"
        ? join(dir, "nobody", "Library", "Application Support", "org.siril.Siril", "siril-scripts")
        : join(dir, "nobody", ".local", "share", "siril-scripts");
    const script = join(repository, "StarNetAstro", "StarNet.py");
    mkdirSync(dirname(script), { recursive: true });
    writeFileSync(script, "");
    registerSirilRoutes(settings);

    // the folder stands for the program inside it, and no setting for the default (here: what SIRIL_BIN names)
    const executable = (path?: string): Promise<{ status: number; payload: unknown }> =>
      call("GET", `/api/siril/executable${path === undefined ? "" : `?path=${encodeURIComponent(path)}`}`);
    assert.deepEqual(await executable(folder), { status: 200, payload: { executable: installed, exists: true } });
    assert.deepEqual(await executable(` ${installed} `), { status: 200, payload: { executable: installed, exists: true } });
    assert.deepEqual(await executable(), { status: 200, payload: { executable: installed, exists: true } });
    assert.deepEqual((await executable("")).payload, { executable: installed, exists: true });
    assert.deepEqual((await executable(join(dir, "nowhere"))).payload, { executable: join(dir, "nowhere"), exists: false });

    const check = (path: unknown): Promise<{ status: number; payload: unknown }> => call("POST", "/api/siril/check", { path });
    const good = await check(folder);
    assert.equal(good.status, 200);
    assertValid(isSirilCheck, good.payload, "check");
    assert.deepEqual(good.payload, {
      ok: true,
      executable: installed,
      version: "1.4.4",
      checks: [
        { label: "Siril", ok: true, optional: false, detail: "Siril 1.4.4" },
        { label: "Scripts", ok: true, optional: false, detail: "A script of commands ran to its end" },
        { label: "The app's Python environment", ok: true, optional: false, detail: python },
        {
          label: "StarNet",
          ok: true,
          optional: true,
          recommended: true,
          detail: `${starnet}, run through Siril's script ${script} (which gets the Python packages it needs for Siril's own Python the first time it runs)`,
        },
        { label: "RC Astro's tools", ok: true, optional: true, detail: "BlurXTerminator: licensed, NoiseXTerminator: not licensed" },
      ],
    });
    // Siril was run with the app's own configuration, and given a script on its standard input
    assert.equal(readFileSync(`${installed}.args`, "utf8").trim(), `-i ${sirilIniPath(settings)} -s -`);
    assert.match(readFileSync(`${installed}.script`, "utf8"), /^requires \d+\.\d+\.\d+\nsetext fit\n$/);
    // (the configuration that was there is the one used, as it is)
    assert.equal(readFileSync(sirilIniPath(settings), "utf8"), ini);
    // the editor's quick question about StarNet: set up, without running it (no version asked)
    const quick = await call("GET", "/api/siril/starnet");
    assertValid(isStarnetStatus, quick.payload, "starnet");
    assert.deepEqual(quick.payload, {
      ok: true,
      detail: `${starnet}, run through Siril's script ${script} (which gets the Python packages it needs for Siril's own Python the first time it runs)`,
      link: null,
    });

    // no setting: the default program; and only one check at a time
    const [first, second] = await Promise.all([check(null), check(null)]);
    assert.equal(first.status, 200);
    assert.deepEqual(first.payload, good.payload);
    assert.deepEqual(second, { status: 409, payload: { error: "a check is already running" } });
    assert.equal((await check(undefined)).status, 400);
    assert.equal((await call("POST", "/api/siril/check", { folder })).status, 400);

    // what the app needs and is not there makes the whole check fail; what it only can use does not
    const old = sirilStandIn(join(dir, "old", "siril-cli"), "1.2.6", "Script execution failed");
    writeFileSync(sirilIniPath(settings), "[core]\nextension=.fit\nstarnet_exe=/nowhere/starnet\n");
    process.env["RC_ASTRO_BIN"] = program(join(dir, "rc-astro-silent"), ["exit 1"]);
    const bad = await check(old);
    assertValid(isSirilCheck, bad.payload, "check");
    assert.equal(bad.payload.ok, false);
    assert.equal(bad.payload.version, "1.2.6");
    assert.deepEqual(
      bad.payload.checks.map((found) => [found.label, found.ok]),
      [
        ["Siril", false],
        ["Scripts", false],
        ["The app's Python environment", true],
        ["StarNet", false],
        ["RC Astro's tools", true],
      ],
    );
    assert.match(bad.payload.checks[0]?.detail ?? "", /^Siril 1\.2\.6 is older than \d+\.\d+\.\d+/);
    assert.equal(bad.payload.checks[1]?.detail, "A script of commands did not run: log: Script execution failed");
    assert.match(bad.payload.checks[3]?.detail ?? "", /^Not set up: .*, which Siril runs through its script .*StarNet\.py$/);
    // StarNet is recommended, and when none is named the finding says where to get it
    assert.equal(bad.payload.checks[3]?.recommended, true);
    assert.deepEqual(bad.payload.checks[3]?.link, { label: "StarNet's command line program (free)", url: STARNET_DOWNLOAD });
    const missing = await call("GET", "/api/siril/starnet");
    assertValid(isStarnetStatus, missing.payload, "starnet");
    assert.equal(missing.payload.ok, false);
    assert.deepEqual(missing.payload.link, { label: "StarNet's command line program (free)", url: STARNET_DOWNLOAD });
    // (a tool that says nothing of its licences is still a tool that is there)
    assert.equal(bad.payload.checks[4]?.detail, join(dir, "rc-astro-silent"));

    // a Siril that is not there is said so, and nothing is run
    const absent = await check(join(dir, "nowhere"));
    assertValid(isSirilCheck, absent.payload, "check");
    assert.deepEqual([absent.payload.ok, absent.payload.executable, absent.payload.version], [false, join(dir, "nowhere"), null]);
    assert.deepEqual(
      absent.payload.checks.map((found) => found.label),
      ["Siril", "The app's Python environment", "StarNet", "RC Astro's tools"],
    );
    assert.match(absent.payload.checks[0]?.detail ?? "", /^Siril was not found at .*nowhere: choose its program/);
    // one that is no Siril says no version
    const mute = await check(program(join(dir, "mute", "siril-cli"), ["exit 0"]));
    assertValid(isSirilCheck, mute.payload, "check");
    assert.equal(mute.payload.version, null);
    assert.match(mute.payload.checks[0]?.detail ?? "", /did not say which version of Siril it is$/);
    assert.equal(errors(), 0);
  },
);
