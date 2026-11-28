import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isLoopback, refusal, sendFile } from "../src/api.ts";

// only what refusal reads of a request
const request = (method: string, headers: Record<string, string>): Pick<IncomingMessage, "method" | "headers"> => ({ method, headers });

test("a request that changes something is taken from the app's own page only", () => {
  const host = "localhost:7400";
  assert.equal(refusal(request("POST", { host, origin: "http://localhost:7400" }), true), undefined);
  assert.equal(refusal(request("POST", { host }), true), undefined); // curl: no Origin
  assert.match(refusal(request("POST", { host, origin: "https://evil.example" }), true) ?? "", /evil\.example/);
  assert.match(refusal(request("DELETE", { host, origin: "null" }), true) ?? "", /not accepted/);
  // reading is not refused by where it comes from: a page elsewhere cannot see the answer
  assert.equal(refusal(request("GET", { host, origin: "https://evil.example" }), true), undefined);
});

test("listening on this machine only, the service answers to a name of this machine only", () => {
  for (const host of ["localhost:7400", "127.0.0.1:7400", "[::1]:7400", "LOCALHOST"])
    assert.equal(refusal(request("GET", { host }), true), undefined);
  assert.match(refusal(request("GET", { host: "evil.example:7400" }), true) ?? "", /evil\.example/);
  assert.match(refusal(request("GET", {}), true) ?? "", /not served/);
  // on a network it is asked for by whatever name it has there
  assert.equal(refusal(request("GET", { host: "astro-pc.local:7400" }), false), undefined);
  assert.equal(refusal(request("POST", { host: "astro-pc.local:7400", origin: "http://astro-pc.local:7400" }), false), undefined);
  assert.match(refusal(request("POST", { host: "astro-pc.local:7400", origin: "https://evil.example" }), false) ?? "", /not accepted/);

  assert.equal(isLoopback("127.0.0.1"), true);
  assert.equal(isLoopback("localhost"), true);
  assert.equal(isLoopback("::1"), true);
  assert.equal(isLoopback("0.0.0.0"), false);
  assert.equal(isLoopback("192.168.1.20"), false);
});

test("a file that is gone by the time it is sent is a 404, and the service lives on", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fasterism-api-"));
  writeFileSync(join(dir, "there.txt"), "content");
  const server = createServer((req, res) => sendFile(res, join(dir, (req.url ?? "/").slice(1)), { "content-type": "text/plain" }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const there = await fetch(`http://127.0.0.1:${port}/there.txt`);
    assert.equal(there.status, 200);
    assert.equal(await there.text(), "content");
    assert.equal((await fetch(`http://127.0.0.1:${port}/gone.txt`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/there.txt`)).status, 200);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
