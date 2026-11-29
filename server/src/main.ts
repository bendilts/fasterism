#!/usr/bin/env node
// fasterism: one local service. /api/* is the JSON API; every other path is the Angular app.
//   node server/src/main.ts [--port 7400] [--host 127.0.0.1] [--web-dir <built Angular app>] [--settings <settings file>] [--no-open]
// Once it listens it opens the app in the browser, unless --no-open (or FASTERISM_OPEN=0).
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isLoopback } from "./api.ts";
import { openInBrowser } from "./browser.ts";
import { registerClaudeCheckRoute, registerClaudeRoutes } from "./claudeapi.ts";
import { registerCompositeRoutes } from "./compositesapi.ts";
import { registerGenerationRoutes } from "./generationsapi.ts";
import { registerLibraryRoutes } from "./libraryapi.ts";
import { registerSettingsRoutes } from "./settingsapi.ts";
import { registerSetupRoutes } from "./setupapi.ts";
import { registerStarterRoutes } from "./starterapi.ts";
import { defaultSettingsPath, loadSettings } from "./settingsfile.ts";
import { registerSirilRoutes } from "./sirilapi.ts";
import { service, upgrade } from "./service.ts";

const here = dirname(fileURLToPath(import.meta.url)); // server/src or server/dist: same depth

const { values } = parseArgs({
  options: {
    port: { type: "string", default: process.env["FASTERISM_PORT"] ?? "7400" },
    host: { type: "string", default: process.env["FASTERISM_HOST"] ?? "127.0.0.1" },
    "web-dir": { type: "string", default: resolve(here, "../../web/dist/web/browser") },
    settings: { type: "string", default: process.env["FASTERISM_SETTINGS"] ?? defaultSettingsPath() },
    open: { type: "boolean", default: process.env["FASTERISM_OPEN"] !== "0" },
  },
  allowNegative: true,
});

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`fasterism: bad --port ${values.port}`);
  process.exit(2);
}
const webDir = resolve(values["web-dir"]);
const settingsPath = resolve(values.settings);
registerSettingsRoutes(settingsPath);
registerSetupRoutes(settingsPath);
registerSirilRoutes(settingsPath);
const live = registerLibraryRoutes(settingsPath);
registerCompositeRoutes(settingsPath);
registerStarterRoutes(settingsPath);
const generations = registerGenerationRoutes(settingsPath);

const server = createServer(service({ webDir, loopbackOnly: isLoopback(values.host) }));
// The Claude panel types into a terminal that runs as the user: for this machine only, never on a network.
registerClaudeCheckRoute({ loopback: isLoopback(values.host) });
if (isLoopback(values.host)) {
  registerClaudeRoutes({
    enabled: async () => (await loadSettings(settingsPath)).claude.enabled,
    root: resolve(here, "../.."),
    url: () => {
      const address = server.address();
      return `http://localhost:${address !== null && typeof address === "object" ? address.port : port}`;
    },
  });
}
server.on("upgrade", upgrade({ loopbackOnly: isLoopback(values.host) }));

server.on("error", (err: NodeJS.ErrnoException) => {
  console.error(err.code === "EADDRINUSE" ? `fasterism: port ${port} is in use (try --port)` : err);
  process.exit(1);
});

server.listen(port, values.host, () => {
  const address = server.address();
  const listening = address !== null && typeof address === "object" ? address.port : port;
  const host = values.host === "127.0.0.1" || values.host === "0.0.0.0" || values.host === "::" ? "localhost" : values.host;
  const url = `http://${host.includes(":") ? `[${host}]` : host}:${listening}`;
  console.log(`fasterism: ${url}`);
  if (values.open) void openInBrowser(url);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close();
    server.closeAllConnections();
    live.close();
    // not without ending what the engine's worker is doing
    void generations.stop().finally(() => process.exit(0));
  });
}
