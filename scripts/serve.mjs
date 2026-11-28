#!/usr/bin/env node
// `npm run serve`: the dev loop on ONE port. Rebuilds the Angular app on every change (ng build --watch) and
// restarts the server whenever its sources change (node --watch). The Angular build itself is restarted when
// its configuration changes. Extra arguments go to the server (--port 7401). The app is opened in the browser
// once, when the first build is done and the server listens (not at every restart): --no-open, or
// FASTERISM_OPEN=0, does without.
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openInBrowser } from "../server/src/browser.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const procs = new Set();
let stopping = false;

// Starts a child and returns a function that restarts it. A child that exits by itself takes the dev loop down.
// Each line the child writes goes to onLine too.
function run(label, cmd, args, cwd, onLine = () => {}) {
  let p;
  const start = () => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const tag = (chunk) =>
      chunk
        .toString()
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .map((l) => {
          onLine(l);
          return `[${label}] ${l}`;
        })
        .join("\n");
    child.stdout.on("data", (c) => {
      const t = tag(c);
      if (t) console.log(t);
    });
    child.stderr.on("data", (c) => {
      const t = tag(c);
      if (t) console.error(t);
    });
    child.on("exit", (code) => {
      procs.delete(child);
      if (stopping) return;
      if (child !== p) return start(); // replaced by a restart: bring up the new one now that the old one is gone
      console.error(`[${label}] exited ${code}`);
      stop(1);
    });
    procs.add(child);
    p = child;
  };
  start();
  return () => {
    const old = p;
    p = undefined;
    old?.kill("SIGTERM");
  };
}

function stop(code = 0) {
  stopping = true;
  for (const p of procs) p.kill("SIGTERM");
  process.exit(code);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

// Both children are node itself, started without a shell: a shell (which ng.cmd would need on Windows) breaks on
// a path with a space in it ("C:\\Program Files\\nodejs") and leaves the real process running when it is killed.
const ng = join(root, "node_modules", "@angular", "cli", "bin", "ng.js");
const serverArgs = process.argv.slice(2);
let opening = !serverArgs.includes("--no-open") && process.env["FASTERISM_OPEN"] !== "0";
let built = false;
let url;
const openOnce = () => {
  if (!opening || !built || !url) return;
  opening = false;
  void openInBrowser(url);
};
const restartWeb = run("web", process.execPath, [ng, "build", "--watch", "--configuration", "development"], join(root, "web"), (line) => {
  // "Application bundle generation complete." (or "failed.", which the page is as good a place as any to see)
  if (!/bundle generation (complete|failed)/i.test(line)) return;
  built = true;
  openOnce();
});
run(
  "server",
  process.execPath,
  ["--watch", "--watch-preserve-output", join(root, "server/src/main.ts"), "--no-open", ...serverArgs],
  root,
  (line) => {
    const listening = /^fasterism: (http:\/\/\S+)$/.exec(line);
    if (!listening) return;
    url = listening[1];
    openOnce();
  },
);

// `ng build --watch` reads its configuration once, at startup: after an edit to one of these files it keeps
// building with the old settings (so an error the edit fixes never clears). Start it again instead.
const webConfig = new Set(["angular.json", "package.json", "tsconfig.json", "tsconfig.app.json"]);
let restartTimer;
watch(join(root, "web"), (_event, file) => {
  if (stopping || !file || !webConfig.has(file)) return;
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    console.log(`[web] ${file} changed: restarting the build`);
    restartWeb();
  }, 200);
});
