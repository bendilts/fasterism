// A stand-in for the engine's worker (server/worker/main.py), for the tests of what starts one (worker.test.ts,
// parallel.test.ts). LocalWorker's `command` names it, so it is started as the real one is,
//
//   node fake-worker.mjs <request.json>
//
// reads { job, env } there and writes its answer beside it as result.json, or does not. What it does is said by
// the job's `op`:
//   echo       answers, with the job and the env it was given in its message (as JSON, with its own process id);
//   results    the same, and hands back `options.results` as what it measured;
//   fail       answers that it failed, in words;
//   garbage    answers with what is no JSON; shapeless: with JSON that is no answer;
//   silent     says `options.says` (lines) on its error stream and ends with no answer, with the exit code `options.code`;
//   hang       never answers, and with `options.child` starts a process of its own that never ends either;
//   wait       answers once the file `options.until` is there;
//   meet       answers once `options.count` workers are in the directory `options.room` at once;
//   count      is in the directory `options.room` for `options.ms` milliseconds, and answers with the most
//              workers it saw there at once.
// A job with `options.note` has the worker write there, as soon as it has started, who it is: its process id,
// the directory of its request, and the process id of the child it started.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const requestPath = process.argv[2];
if (requestPath === undefined) {
  console.error("usage: node fake-worker.mjs <request.json>");
  process.exit(2);
}
const directory = dirname(requestPath);
const { job, env } = JSON.parse(readFileSync(requestPath, "utf8"));
const options = job.options ?? {};

/** Written under another name first, as the worker does: never read half written. */
function answer(text) {
  const target = join(directory, "result.json");
  writeFileSync(`${target}.tmp`, typeof text === "string" ? text : JSON.stringify(text));
  renameSync(`${target}.tmp`, target);
}

const echo = (more = {}) => ({
  ok: true,
  outputs: { out_image: [{ path: `${job.outDir}/${job.name}.fit` }] },
  message: JSON.stringify({ pid: process.pid, name: job.name, params: job.params, env, directory, ...more }),
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `what` says so, a while at the most: a test that went wrong is not left with processes of its own. */
async function until(what, ms = 10_000) {
  for (let waited = 0; !what(); waited += 5) {
    if (waited >= ms) return false;
    await sleep(5);
  }
  return true;
}

let child;
if (job.op === "hang" && options.child === true) {
  // (in the worker's own process group: what kills the worker's group kills it too)
  child = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], { stdio: "ignore" });
}
if (typeof options.note === "string") {
  writeFileSync(`${options.note}.tmp`, JSON.stringify({ pid: process.pid, directory, ...(child ? { child: child.pid } : {}) }));
  renameSync(`${options.note}.tmp`, options.note);
}

/** The workers in the room now. */
const present = (room) => readdirSync(room).filter((name) => name.endsWith(".here")).length;

switch (job.op) {
  case "echo":
    answer(echo());
    break;
  case "results":
    answer({ ...echo(), results: options.results });
    break;
  case "fail":
    answer({ ok: false, error: `There is no operation ${job.name}` });
    break;
  case "garbage":
    answer("{ not JSON");
    break;
  case "shapeless":
    answer({ ok: true, outputs: "none" });
    break;
  case "silent":
    for (const line of options.says ?? []) console.error(line);
    process.exitCode = options.code ?? 0;
    break;
  case "hang":
    setInterval(() => undefined, 1000);
    break;
  case "wait":
    answer((await until(() => existsSync(options.until))) ? echo() : { ok: false, error: "nothing came to wait for" });
    break;
  case "meet": {
    mkdirSync(options.room, { recursive: true });
    writeFileSync(join(options.room, `${process.pid}.here`), "");
    const met = await until(() => present(options.room) >= options.count);
    answer(met ? echo() : { ok: false, error: `only ${present(options.room)} of ${options.count} came` });
    break;
  }
  case "count": {
    mkdirSync(options.room, { recursive: true });
    const own = join(options.room, `${process.pid}.here`);
    writeFileSync(own, "");
    let most = 0;
    for (const end = Date.now() + (options.ms ?? 100); Date.now() < end; await sleep(5)) most = Math.max(most, present(options.room));
    rmSync(own, { force: true });
    answer(echo({ most }));
    break;
  }
  default:
    answer({ ok: false, error: `the stand-in worker has no operation ${job.op}` });
}
