#!/usr/bin/env node
// The Claude panel's terminal host (claudehost.ts), as the server starts it (claudeapi.ts):
//   node claudehostmain.ts --socket <path> --cwd <dir> --files <base> --version <v> [--resume <conversation>] [--command <program> --arg <a> --arg <b> …] [--idle-ms <ms>]
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { IDLE_MS, runHost, stateFiles } from "./claudehost.ts";

const { values } = parseArgs({
  options: {
    socket: { type: "string" },
    cwd: { type: "string" },
    files: { type: "string" },
    version: { type: "string", default: "" },
    resume: { type: "string" },
    command: { type: "string" },
    arg: { type: "string", multiple: true, default: [] },
    "idle-ms": { type: "string", default: String(IDLE_MS) },
  },
});
if (values.socket === undefined || values.cwd === undefined || values.files === undefined || !existsSync(values.cwd)) {
  console.error("claudehost: --socket, --cwd (a folder that is there) and --files are needed");
  process.exit(2);
}
runHost({
  socket: values.socket,
  cwd: values.cwd,
  files: stateFiles(values.files),
  version: values.version,
  resume: values.resume,
  command: values.command === undefined ? undefined : { program: values.command, args: values.arg },
  idleMs: Number(values["idle-ms"]),
}).catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
