#!/usr/bin/env node
// `npm run workflow`: reading and changing the workflows of a running Fasterism from the command line.
// Made for an AI assistant (see .claude/skills/fasterism-workflows), and usable by anyone.
//
// Everything goes through the server's API, like the editor's own saves: a change is a save made to the
// revision that was read (`--base`), so it is refused if the workflow has changed since, and it shows at once
// in every browser window that has the workflow open.
//
//   list                              the workflows of the library, and apart from them those in the trash
//   restore <path>                    takes a workflow out of the trash (Trash/…), back to where it was
//   delete <path>                     puts a workflow in the trash, with its history (never deletes one for good)
//   create <path>                     a new, empty workflow
//   move <path> <new path>            renames a workflow, moves it to another folder, or both
//   copy <path> <new path>            a new workflow that is a copy of one as it is now (its history not copied)
//   open <path>                       opens the workflow in the user's browser, for them to follow along
//   show <path> [--in <steps>]        the workflow and its revision, as an outline; --in: the inside of a
//        [--json]                     composite step (ids from the top, joined by "/"); --json: the document
//   tools [<text>]                    the user's saved composites, the standard workflows and the tools of
//                                     the app, or those of them that mention <text>
//   tool <id> [--filter <text>]       one tool: its ports and every setting (or those that mention <text>);
//                                     or one ready-made composite (standard_…, composite:<path>): what is inside
//   apply <path> --base <revision>    does a list of operations (operations.ts) and saves the result:
//        [--label <text>]             --label is what the save is called in the workflow's history;
//        [--ops <file>]               the operations are a JSON array, from the file or from standard input
//        [--dry-run]                  --dry-run: checks them and saves nothing
//        [--agent <name>]             --agent: which AI is asking (claude, gpt, gemini, …), kept with the save;
//                                     found out by itself where the AI's tool says so in the environment
//   save-composite <path> --step <steps> --as <composite path> [--replace] [--guidance <text>]
//                                     saves a composite step of a workflow to the user's library of composites;
//                                     --guidance: when and how it is to be used, kept in its file
//
//   frames [<folder>] [--all]         without a folder: the folders of the home directory that hold image files,
//                                     with how many and how new, the one written last first (the 40 written
//                                     last, or with --all every one); with a folder (as a Files step names it,
//                                     inside the home directory): what its frames are by their headers (type,
//                                     filter, exposure, gain, temperature, object), each kind once with its count,
//                                     and of the lights, by object and filter, where they were pointed, how far
//                                     that drifted and at what camera angle (a mount that was not tracking warned of)
//
//   generate <path> --steps <a,b>     generates steps of the workflow as it is saved (each a path of ids
//        [--wait <seconds>] [--brief] joined by "/"), and waits for them, for at most that long (default 100);
//                                     --brief: the steps that were not run are one line each, and no step says
//                                     what it measured (the long lines)
//   generation <id> [--wait <seconds>] [--brief]
//                                     how a generation is doing or how it ended; --wait: waits for it to end
//   generations                       the generations the server remembers, newest first
//   cancel <id>                       stops a generation
//   status <path> [--steps <a,b>]     how the last attempt at each step of the workflow, as it is now, ended,
//        [--brief]                    with the id of its log and the warnings the attempts give read together;
//                                     --steps: of these steps only, and of what is inside them; --brief: without
//                                     what the runs measured
//   log <id>                          what Siril and the other programs printed while a step was done (the id a
//                                     report gives as "log")
//   picture <id> [--large]            saves the picture of an image a step gave as a JPEG file, and says where
//   picture <path> --step <steps> [--port <port>] [--large]
//                                     the same of what a step of the workflow, as it is now, last gave (of a
//                                     composite: what its "Image to display" names, and which step that is)
//   measure <id>                      what the image a picture is of measures (measure.ts): its levels, how much
//   measure <path> --step <steps>     of it is black or blown, the sky and the subject and their colour, and a
//        [--port <port>]              map of the background's evenness
//   output <outputs id> <port>        saves the one file a step gave on an output, and says where
//
//   --server <url>    where Fasterism runs (default: FASTERISM_URL, else http://localhost:7400)
//
// Exit status: 0 done, 1 it could not be done as asked, 2 the workflow is at another revision (read it again),
// 3 the server could not be reached.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text as readAll } from "node:stream/consumers";
import { isAbsolute, join as joinPath } from "node:path";
import { parseArgs } from "node:util";
import type { UserFilter } from "@fasterism/shared/filters";
import { isSettings } from "@fasterism/shared/settings";
import { fingerprints } from "@fasterism/shared/execution/fingerprint";
import { flatten, PlanError, shownOn, type FlatStep, type Shown } from "@fasterism/shared/execution/plan";
import { attemptWarnings } from "@fasterism/shared/execution/warnings";
import {
  isFinished,
  isGenerationList,
  isOutcome,
  isStepLog,
  isStepStatusList,
  outputUrl,
  previewUrl,
  stepLogUrl,
  type Generation,
  type GenerateRequest,
  type StepRecord,
} from "@fasterism/shared/generation";
import {
  decodeHistogram,
  decodeValues,
  isPictureStatistics,
  pictureHistogramUrl,
  pictureStatisticsUrl,
  pictureValuesUrl,
} from "@fasterism/shared/picture/values";
import { COMPOSITE } from "@fasterism/shared/tool/custom";
import { findTool } from "@fasterism/shared/tool/registry";
import { compositeFile, isCompositeLibrary, isCompositeSteps } from "@fasterism/shared/workflow/composites";
import { interior } from "@fasterism/shared/workflow/edit";
import { isNodeId, type NodeId } from "@fasterism/shared/workflow/ids";
import { standardWorkflows } from "@fasterism/shared/workflow/standard";
import {
  isLibrary,
  isOpenedWorkflow,
  isSaveConflict,
  isInTrash,
  isSaveResult,
  isTrashResult,
  SAVE_CONFLICT_STATUS,
  splitLibraryPath,
  workflowsIn,
  type OpenedWorkflow,
  type SaveRequest,
} from "@fasterism/shared/workflow/library";
import { isApiError } from "@fasterism/shared/api";
import { type Validator } from "@fasterism/shared/validator";
import type { ReadonlyWorkflow } from "@fasterism/shared/workflow/workflow";
import {
  describeComposite,
  describeTool,
  generationReport,
  kindLines,
  kindReport,
  outline,
  statusReport,
  toolList,
  type SavedCompositeStep,
} from "./describe.ts";
import { openInBrowser } from "../browser.ts";
import { folderReport, framesReport } from "./frames.ts";
import { measureReport } from "./measure.ts";
import { applyOperations, OperationError, parseOperations, SAVED_COMPOSITE_PREFIX } from "./operations.ts";

/** How long `generate` waits for what it started when nothing says otherwise: less than a command is usually given to run. */
const WAIT_SECONDS = 100;
/** How often a generation that is waited for is looked at. */
const POLL_MS = 1000;
/** How many of the last lines of a failed step's log a report shows. (`log <id>` has all of it.) */
const LOG_TAIL = 30;

/** Something that could not be done, said to whoever asked, with the exit status that tells what kind it is. */
class Failure extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    server: {
      type: "string",
      default: process.env["FASTERISM_URL"] ?? `http://localhost:${process.env["FASTERISM_PORT"] ?? "7400"}`,
    },
    in: { type: "string" },
    json: { type: "boolean", default: false },
    filter: { type: "string" },
    base: { type: "string" },
    label: { type: "string" },
    ops: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    step: { type: "string" },
    steps: { type: "string" },
    port: { type: "string" },
    brief: { type: "boolean", default: false },
    all: { type: "boolean", default: false },
    as: { type: "string" },
    replace: { type: "boolean", default: false },
    guidance: { type: "string" },
    wait: { type: "string" },
    large: { type: "boolean", default: false },
    agent: { type: "string", default: process.env["FASTERISM_AGENT"] },
  },
});

async function api<T>(
  validator: Validator<T>,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: unknown; value: T | undefined }> {
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(new URL(path, values.server), {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    data = await response.json();
  } catch {
    throw new Failure(
      3,
      `Fasterism is not answering at ${values.server}. Is it running (npm run serve)? Another address is given with --server.`,
    );
  }
  if (response.ok && !validator(data))
    throw new Failure(1, `unexpected answer from the server: ${validator.getErrors(data, "answer").join("; ")}`);
  return { status: response.status, data, value: response.ok ? (data as T) : undefined }; // sound: just checked
}

/** The answer to a request that must go through; a refusal is a Failure with what the server said. */
async function asked<T>(validator: Validator<T>, method: string, path: string, body?: unknown): Promise<T> {
  const { status, data, value } = await api(validator, method, path, body);
  if (value === undefined) throw new Failure(1, isApiError(data) ? data.error : `the request failed (${status})`);
  return value;
}

const open = (path: string): Promise<OpenedWorkflow> =>
  asked(isOpenedWorkflow, "GET", `/api/workflows/file?path=${encodeURIComponent(path)}`);

function need(value: string | undefined, what: string): string {
  if (value === undefined || value === "")
    throw new Failure(1, `${what} is missing (see the top of server/src/assistant/main.ts for the commands)`);
  return value;
}

/** The inside of the composites named by `--in`, and what to call it. */
function levelOf(workflow: ReadonlyWorkflow, path: string | undefined): ReadonlyWorkflow {
  let level = workflow;
  for (const id of (path ?? "").split("/").filter((part) => part !== "")) {
    const inner = isNodeId(id) ? interior(level, id) : undefined;
    if (!inner) throw new Failure(1, `${id} is not a composite step there`);
    level = inner;
  }
  return level;
}

/**
 * Which AI is running this command, as far as it can be told: what `--agent` (or FASTERISM_AGENT) says,
 * or else what the environment gives away: the coding tools of the AI vendors each set variables of their own
 * in the shells they run commands in. Undefined when nothing says.
 */
function agent(): string | undefined {
  const given = values.agent?.trim().toLowerCase();
  if (given) return given;
  const env = process.env;
  if (env["CLAUDECODE"] !== undefined || env["CLAUDE_CODE_ENTRYPOINT"] !== undefined) return "claude";
  if (env["GEMINI_CLI"] !== undefined) return "gemini";
  if (Object.keys(env).some((name) => name.startsWith("CODEX_"))) return "gpt";
  return undefined;
}

/** A path of step ids joined by "/", as the outlines and reports write them. */
function stepPath(text: string): NodeId[] {
  return text.split("/").map((id) => {
    if (!isNodeId(id)) throw new Failure(1, `"${id}" is not a step id (in "${text}")`);
    return id;
  });
}

/** The user's saved composites that can be used here. None if they cannot be had (no home directory yet). */
async function savedComposites(): Promise<SavedCompositeStep[]> {
  const { value } = await api(isCompositeSteps, "GET", "/api/composites/steps");
  return value?.composites ?? [];
}

/** The user's filters, from the app's settings: what the filter choices of composites offer. */
async function userFilters(): Promise<UserFilter[]> {
  return (await asked(isSettings, "GET", "/api/settings")).filters;
}

/** A file the server hands out, as it answers; a Failure if it has none (any more). */
async function fetched(address: string, what: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(new URL(address, values.server));
  } catch {
    throw new Failure(3, `Fasterism is not answering at ${values.server}.`);
  }
  if (!response.ok) throw new Failure(1, `there is no such ${what} (any more): generating the step again makes it anew`);
  return response;
}

/** Fetches a file the server hands out and saves it where it can be read from; says where. */
async function download(address: string, name: string, what: string): Promise<string> {
  const response = await fetched(address, what);
  const type = response.headers.get("content-type") ?? "";
  const extension = type.includes("jpeg")
    ? ".jpg"
    : type.includes("json")
      ? ".json"
      : type.includes("png")
        ? ".png"
        : type.includes("tiff")
          ? ".tif"
          : ".fit";
  const directory = join(tmpdir(), "fasterism");
  await mkdir(directory, { recursive: true });
  const file = join(directory, `${name.replace(/[^A-Za-z0-9_-]/g, "_")}${extension}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(file, bytes);
  return `Saved the ${what} (${type || "a file"}, ${bytes.length} bytes) to ${file}`;
}

function waitSeconds(otherwise: number): number {
  if (values.wait === undefined) return otherwise;
  const wait = Number(values.wait);
  if (!Number.isFinite(wait) || wait < 0) throw new Failure(1, `--wait is a number of seconds (got "${values.wait}")`);
  return wait;
}

/**
 * Waits until the generations with these ids have ended, or the time is up, and reports each: with the end of
 * the log of a step that failed, which is where the reason is.
 */
async function follow(ids: readonly string[], wait: number, steps?: ReadonlyMap<string, FlatStep>): Promise<string> {
  const until = Date.now() + wait * 1000;
  const look = async (): Promise<{ now: number; found: Generation[] }> => {
    const list = await asked(isGenerationList, "GET", "/api/generations");
    return { now: list.now, found: ids.flatMap((id) => list.generations.find((generation) => generation.id === id) ?? []) };
  };
  let seen = await look();
  while (!seen.found.every(isFinished) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    seen = await look();
  }
  const { now, found } = seen;
  if (found.length === 0) throw new Failure(1, "the server no longer remembers that generation (it was restarted, or the history cleared)");
  const reports: string[] = [];
  for (const generation of found) {
    // (what the steps gave read together, where the workflow they are of is known: execution/warnings.ts)
    const attempts = new Map(
      generation.steps.flatMap((step) =>
        isOutcome(step.status)
          ? [[step.id, { status: step.status, ...(step.counts === undefined ? {} : { counts: step.counts }) }] as const]
          : [],
      ),
    );
    const warnings = steps === undefined ? [] : attemptWarnings(steps, (id) => attempts.get(id));
    reports.push(generationReport(generation, now, values.brief, warnings));
    const failed = generation.steps.find((step) => step.status === "error" && step.log !== undefined);
    if (failed?.log === undefined) continue;
    const log = await api(isStepLog, "GET", stepLogUrl(failed.log));
    if (log.value)
      reports.push(
        `  the end of the log of ${failed.id}:`,
        ...log.value.text
          .trimEnd()
          .split("\n")
          .slice(-LOG_TAIL)
          .map((line) => `    | ${line}`),
      );
  }
  const running = found.filter((generation) => !isFinished(generation));
  if (running.length > 0) {
    reports.push(
      "",
      `Still going after ${wait} s: ${running.map((generation) => generation.id).join(", ")}. Nothing is wrong with that: steps on many frames take minutes or more.`,
      `Look again with: generation <id> --wait <seconds>. Stop one with: cancel <id>.`,
    );
  }
  return reports.join("\n");
}

const stale = (path: string, base: number, revision: number): Failure =>
  new Failure(
    2,
    `"${path}" is at revision ${revision}, not ${base}: it was changed since you read it. Nothing was saved.\n` +
      `Read it again (show), see what is different, and do what is still to be done to that, with --base ${revision}.`,
  );

/** The last attempt at each step of a workflow as it is now, by the step's id (a step inside a composite: the ids joined by "/"). */
async function lastAttempts(path: string): Promise<{
  readonly workflow: ReadonlyWorkflow;
  readonly revision: number;
  readonly steps: readonly FlatStep[];
  readonly records: ReadonlyMap<string, StepRecord>;
}> {
  const { workflow, revision } = await open(path);
  const flat = flatten(workflow);
  const steps = [...flat.values()];
  const prints = fingerprints(flat);
  const { statuses } = await asked(isStepStatusList, "POST", "/api/steps/statuses", { fingerprints: [...prints.values()] });
  const records = new Map(
    steps.flatMap((step) => {
      const print = prints.get(step.id);
      const record = print !== undefined && Object.hasOwn(statuses, print) ? statuses[print] : undefined;
      return record ? [[step.id, record] as const] : [];
    }),
  );
  return { workflow, revision, steps, records };
}

const trashed = (path: string): Failure =>
  new Failure(
    1,
    `"${path}" is in the trash: it was deleted, and is not to be read or worked on. ` +
      `If the user asks for it back: restore "${path}", and then use the path that says.`,
  );

/**
 * The id of the picture `picture` and `measure` are asked for: the id itself, or with `--step` the picture of
 * what that step of the workflow named last gave, as the workflow is now (on `--port`, or on its one image output).
 * A composite step's picture is the one it shows: of what its "Image to display" step names (shownOn), which
 * `said` tells, as the step inside that gave it.
 */
async function pictureAsked(argument: string | undefined): Promise<{ readonly id: string; readonly said?: string }> {
  if (values.step === undefined) return { id: need(argument, "the id of the picture (or a workflow's path and --step)") };
  const path = need(argument, "the path of the workflow");
  if (isInTrash(path)) throw trashed(path);
  const asked = stepPath(values.step);
  const { workflow, steps, records } = await lastAttempts(path);
  let shown: Shown;
  try {
    shown = shownOn(workflow, asked);
  } catch (err) {
    if (err instanceof PlanError) throw new Failure(1, `"${path}" has no step ${asked.join("/")} (show lists them)`);
    throw err;
  }
  const named = asked.join("/");
  const own = steps.some((candidate) => candidate.id === named);
  // (a composite, or a step of a composite that only passes something on: what it shows is another step's)
  if (!own && shown.image === undefined)
    throw new Failure(1, `${named} shows no picture: it is a composite with no "Image to display", or it does nothing itself`);
  const step = own ? named : (shown.image?.step ?? named);
  const port = values.port ?? (own ? undefined : shown.image?.port);
  const inner = steps.find((candidate) => candidate.id === step);
  const said = own ? undefined : `${named} shows the picture of ${step} ${inner?.label ?? ""} (its "Image to display")`.replace("  ", " ");
  const images = Object.entries(records.get(step)?.images ?? {});
  if (images.length === 0)
    throw new Failure(
      1,
      `${said === undefined ? step : said}: it has no picture as it is now: it was not generated since it (or something before it) changed, or it gives no image`,
    );
  const found = port === undefined ? (images.length === 1 ? images[0] : undefined) : images.find(([candidate]) => candidate === port);
  if (!found) throw new Failure(1, `${step} has pictures of ${images.map(([candidate]) => candidate).join(", ")}: say which with --port`);
  return { id: found[1], ...(said === undefined ? {} : { said }) };
}

/** What `work` gives; a Failure of it with `said` (which step a composite's picture is of) before its message. */
async function saying<T>(said: string | undefined, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (said !== undefined && err instanceof Failure) throw new Failure(err.status, `${said}: ${err.message}`);
    throw err;
  }
}

/** The commands that name workflows to read or change: the paths they name (none of them may be in the trash). */
const WORKFLOW_ARGUMENTS: Readonly<Record<string, number>> = {
  create: 1,
  show: 1,
  move: 2,
  copy: 2,
  open: 1,
  apply: 1,
  "save-composite": 1,
  generate: 1,
  status: 1,
};

/** A workflow in the trash is not to be read or worked on: only restored, and that only when the user asks. */
function notInTrash(command: string | undefined): void {
  const count = command === undefined ? 0 : (WORKFLOW_ARGUMENTS[command] ?? 0);
  for (const path of positionals.slice(1, 1 + count)) {
    if (isInTrash(path)) throw trashed(path);
  }
}

async function run(): Promise<string> {
  const [command, argument] = positionals;
  notInTrash(command);
  switch (command) {
    case "list": {
      const library = await asked(isLibrary, "GET", "/api/workflows");
      const workflows = workflowsIn(library.root).map((workflow) => workflow.path);
      const trashed = workflowsIn(library.trash).map((workflow) => workflow.path);
      return [
        `${workflows.length} workflows in ${library.directory}:`,
        ...workflows.sort().map((path) => `  ${path}`),
        ...(trashed.length === 0
          ? []
          : [
              "",
              `${trashed.length} in the trash (deleted: not to be read or worked on; restore <path> brings one back, if the user asks):`,
              ...trashed.sort().map((path) => `  ${path}`),
            ]),
      ].join("\n");
    }
    case "restore": {
      const path = need(argument, "the path in the trash of the workflow (Trash/…)");
      const { path: to } = await asked(isTrashResult, "POST", "/api/workflows/restore", { path });
      return `"${path}" is out of the trash: it is "${to}" again, with its history.`;
    }
    case "delete": {
      const path = need(argument, "the path of the workflow to delete");
      if (isInTrash(path))
        throw new Failure(1, `"${path}" is in the trash already. Deleting a workflow for good is the user's to do, in the app.`);
      const { path: to } = await asked(isTrashResult, "POST", "/api/workflows/trash", { path });
      return `"${path}" is in the trash now, as "${to}", with its history: restore "${to}" brings it back.`;
    }
    case "create": {
      const path = need(argument, "the path of the new workflow");
      await asked(isLibrary, "POST", "/api/workflows/create", { kind: "workflow", path });
      return `Created "${path}", an empty workflow at revision ${(await open(path)).revision}.`;
    }
    case "show": {
      const path = need(argument, "the path of the workflow");
      const { workflow, revision } = await open(path);
      const level = levelOf(workflow, values.in);
      if (values.json) return JSON.stringify({ path, revision, workflow: level }, null, 2);
      const where = values.in ? `, inside ${values.in}` : "";
      // (of the whole workflow, also with --in: a line into a composite is judged by where it leads)
      const kinds = kindReport(kindLines(workflow));
      const text = `"${path}" at revision ${revision}${where}\n${outline(level, await userFilters())}`;
      return [text, ...(kinds.length > 0 ? ["", ...kinds] : [])].join("\n");
    }
    case "move": {
      const from = need(argument, "the path of the workflow");
      const to = need(positionals[2], "the new path");
      await asked(isLibrary, "POST", "/api/workflows/move", { kind: "workflow", from, to });
      return `"${from}" is "${to}" now, with its history. Windows that have it open follow.`;
    }
    case "copy": {
      const from = need(argument, "the path of the workflow to copy");
      const to = need(positionals[2], "the path of the copy");
      const source = await open(from);
      await asked(isLibrary, "POST", "/api/workflows/create", { kind: "workflow", path: to });
      const created = await open(to);
      const title = splitLibraryPath(to).name;
      const label = `Copy of "${from}" at revision ${source.revision}`;
      // sound: the source was read with the same checks, and only its title is changed
      const request = {
        path: to,
        workflow: { ...source.workflow, title },
        label,
        base: created.revision,
        client: undefined,
        source: { kind: "assistant", agent: agent() },
      } as SaveRequest;
      const saved = await api(isSaveResult, "PUT", "/api/workflows/file", request);
      if (!saved.value) throw new Failure(1, isApiError(saved.data) ? saved.data.error : `the save failed (${saved.status})`);
      return `Copied "${from}" (revision ${source.revision}) to "${to}", revision ${saved.value.revision}. The copy shares the cache: what is generated in one is reused by the other where the steps are the same.`;
    }
    case "open": {
      const path = need(argument, "the path of the workflow");
      await open(path); // (not a page that says there is no such workflow)
      const address = new URL(`/workflow?path=${encodeURIComponent(path)}`, values.server).href;
      const opened = await openInBrowser(address);
      return opened
        ? `Opened "${path}" in the browser: ${address}`
        : `The browser could not be opened from here. Give the user this address: ${address}`;
    }
    case "tools":
      return toolList(argument ?? "", await savedComposites());
    case "tool": {
      const id = need(argument, "the id of the tool");
      const standard = standardWorkflows().find((candidate) => candidate.id === id);
      if (standard) return describeComposite(id, standard.name, standard.description, standard.step, await userFilters());
      if (id.startsWith(SAVED_COMPOSITE_PREFIX)) {
        const saved = (await savedComposites()).find((candidate) => candidate.path === id.slice(SAVED_COMPOSITE_PREFIX.length));
        if (!saved)
          throw new Failure(
            1,
            `there is no saved composite "${id.slice(SAVED_COMPOSITE_PREFIX.length)}" that can be used here (tools lists them)`,
          );
        return describeComposite(id, saved.name, undefined, saved.step, await userFilters(), saved.guidance);
      }
      const tool = findTool(id);
      if (!tool) throw new Failure(1, `there is no tool "${argument}" (tools <text> finds them)`);
      return describeTool(tool, values.filter ?? "");
    }
    case "apply": {
      const path = need(argument, "the path of the workflow");
      const base = Number(need(values.base, "--base, the revision you read (show says it)"));
      if (!Number.isInteger(base)) throw new Failure(1, `--base is a revision number (got "${values.base}")`);
      if (values.ops === undefined && process.stdin.isTTY)
        throw new Failure(1, "the operations are missing: give them with --ops <file>, or on standard input");
      const text = values.ops !== undefined ? await readFile(values.ops, "utf8") : await readAll(process.stdin);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch (err) {
        throw new Failure(1, `the operations are not JSON: ${err instanceof Error ? err.message : String(err)}`);
      }
      const operations = parseOperations(json);
      const current = await open(path);
      if (current.revision !== base) throw stale(path, base, current.revision);
      const usesSaved = operations.some((operation) => operation.op === "add" && operation.tool.startsWith(SAVED_COMPOSITE_PREFIX));
      const composites = new Map(usesSaved ? (await savedComposites()).map((composite) => [composite.path, composite.step]) : []);
      const settings = await asked(isSettings, "GET", "/api/settings");
      const { workflow, labels, added, framed } = applyOperations(current.workflow, operations, {
        composites,
        filters: settings.filters,
        settings,
      });
      const named = ({ id, ref, inside }: { id: string; ref: string | undefined; inside: readonly string[] }): string =>
        `  ${ref === undefined ? "" : `$${ref} is `}${[...inside, id].join("/")}`;
      const steps = added.map(named);
      const frames = framed.map(named);
      // what the change brought that was not there before; a warning never stops it
      const before = new Set(kindLines(current.workflow).map((line) => line.key));
      const kinds = kindReport(
        kindLines(workflow).filter((line) => !before.has(line.key)),
        "Linear and stretched images, new with this change:",
      );
      const report = [
        ...(steps.length > 0 ? ["New steps:", ...steps] : []),
        ...(frames.length > 0 ? ["New frames:", ...frames] : []),
        "What was done:",
        ...labels.map((label) => `  ${label}`),
        ...kinds,
      ];
      if (values["dry-run"])
        return [`These operations can be done to revision ${base} of "${path}". Nothing was saved (--dry-run).`, ...report].join("\n");
      if (workflow === current.workflow) return `Nothing to save: "${path}" is like that already (revision ${base}).`;
      const label = values.label ?? (labels.length === 1 ? (labels[0] ?? "Change") : `${labels.length} changes`);
      // sound: applyOperations checked the workflow, here read-only
      const request = { path, workflow, label, base, client: undefined, source: { kind: "assistant", agent: agent() } } as SaveRequest;
      const saved = await api(isSaveResult, "PUT", "/api/workflows/file", request);
      if (saved.status === SAVE_CONFLICT_STATUS)
        throw stale(path, base, isSaveConflict(saved.data) ? (saved.data.current?.revision ?? NaN) : NaN);
      if (!saved.value) throw new Failure(1, isApiError(saved.data) ? saved.data.error : `the save failed (${saved.status})`);
      return [`Saved "${path}" as revision ${saved.value.revision}: ${label}`, ...report].join("\n");
    }
    case "save-composite": {
      const path = need(argument, "the path of the workflow");
      const steps = stepPath(need(values.step, "--step, the composite step to save"));
      const as = need(values.as, "--as, the path to save it under in the library of composites");
      const { workflow } = await open(path);
      const id = steps.at(-1);
      const step = id === undefined ? undefined : levelOf(workflow, steps.slice(0, -1).join("/")).graph.nodes[id];
      if (step?.tool !== COMPOSITE.id) throw new Failure(1, `${steps.join("/")} is not a composite step of "${path}"`);
      // (said anew, or else what the composite it replaces says: replacing its steps is not taking its words away)
      const guidance = values.guidance ?? (await savedComposites()).find((composite) => composite.path === as)?.guidance ?? "";
      const request = { path: as, composite: compositeFile(step, splitLibraryPath(as).name, guidance), replace: values.replace };
      const saved = await api(isCompositeLibrary, "POST", "/api/composites/save", request);
      if (saved.status === 409)
        throw new Failure(1, `There already is a saved composite "${as}". Ask the user before replacing it (--replace).`);
      if (!saved.value) throw new Failure(1, isApiError(saved.data) ? saved.data.error : `the save failed (${saved.status})`);
      return `Saved ${steps.join("/")} of "${path}" as the composite "${as}": { "op": "add", "tool": "${SAVED_COMPOSITE_PREFIX}${as}" } puts a copy into a workflow.`;
    }
    case "frames": {
      const { homeDirectory } = await asked(isSettings, "GET", "/api/settings");
      if (homeDirectory === null) throw new Failure(1, "No home directory is set yet: the user chooses one on the Settings page.");
      const directory = argument === undefined ? homeDirectory : isAbsolute(argument) ? argument : joinPath(homeDirectory, argument);
      const report =
        argument === undefined
          ? await folderReport(homeDirectory, directory, Date.now(), values.all)
          : await framesReport(homeDirectory, directory);
      if (report === undefined)
        throw new Failure(1, `There is no folder ${directory} (frames, without a folder, lists the ones there are).`);
      return report;
    }
    case "generate": {
      const path = need(argument, "the path of the workflow");
      const targets = need(values.steps, "--steps, the steps to generate")
        .split(",")
        .map((step) => stepPath(step.trim()));
      const { workflow, revision } = await open(path);
      // sound: what the server gave is a valid workflow
      const request = { workflow, file: path, targets } as GenerateRequest;
      const queued = await asked(isGenerationList, "POST", "/api/generations", request);
      const ids = queued.generations.map((generation) => generation.id);
      return [
        `Generating ${targets.length === 1 ? "1 step" : `${targets.length} steps`} of "${path}" as it is at revision ${revision}.`,
        await follow(ids, waitSeconds(WAIT_SECONDS), flatten(workflow)),
      ].join("\n");
    }
    case "generation":
      return follow([need(argument, "the id of the generation")], waitSeconds(0));
    case "generations": {
      const { generations } = await asked(isGenerationList, "GET", "/api/generations");
      if (generations.length === 0)
        return "No generations are remembered (the server forgets them when it restarts; `status <path>` has what the steps gave).";
      return generations
        .map((generation) => {
          const failed = generation.steps.find((step) => step.status === "error");
          const done = generation.steps.filter((step) => step.status !== "pending" && step.status !== "working").length;
          const why = failed ? `: ${failed.label} failed` : "";
          return `${generation.id}: "${generation.label}" of "${generation.workflow}" is ${generation.status} (${done} of ${generation.steps.length} steps)${why}`;
        })
        .join("\n");
    }
    case "cancel": {
      const id = need(argument, "the id of the generation");
      await asked(isGenerationList, "POST", "/api/generations/cancel", { id });
      return follow([id], 0);
    }
    case "status": {
      const path = need(argument, "the path of the workflow");
      const { revision, steps, records } = await lastAttempts(path);
      const warnings = attemptWarnings(new Map(steps.map((step) => [step.id, step])), (id) => records.get(id));
      // a step named is itself and, of a composite, everything inside it
      const named = values.steps?.split(",").map((step) => stepPath(step.trim()).join("/"));
      const within = (id: string, step: string): boolean => id === step || id.startsWith(`${step}/`);
      for (const step of named ?? [])
        if (!steps.some(({ id }) => within(id, step))) throw new Failure(1, `"${path}" has no step ${step} (show lists them)`);
      const wanted = named === undefined ? steps : steps.filter(({ id }) => named.some((step) => within(id, step)));
      return [
        `"${path}" at revision ${revision}: the last attempt at each step as it is now (composites taken apart)`,
        statusReport(wanted, records, values.brief, warnings),
      ].join("\n");
    }
    case "log": {
      const { text } = await asked(isStepLog, "GET", stepLogUrl(need(argument, "the id of the log")));
      return text;
    }
    case "picture": {
      const { id, said } = await pictureAsked(argument);
      const saved = await saying(said, download(previewUrl(id, values.large), `${id}${values.large ? "-large" : ""}`, "picture"));
      return said === undefined ? saved : `${said}.\n${saved}`;
    }
    case "measure": {
      const { id, said } = await pictureAsked(argument);
      const picture = previewUrl(id);
      const what = "measurement of that picture";
      const [statistics, histogram, reduced] = await saying(
        said,
        Promise.all([
          fetched(pictureStatisticsUrl(picture), what).then((response) => response.json() as Promise<unknown>),
          fetched(pictureHistogramUrl(picture), what).then((response) => response.arrayBuffer()),
          fetched(pictureValuesUrl(picture), what).then((response) => response.arrayBuffer()),
        ]),
      );
      if (!isPictureStatistics(statistics)) throw new Failure(1, "unexpected answer from the server: not the statistics of a picture");
      const report = measureReport({
        statistics: statistics.channels,
        histogram: decodeHistogram(histogram),
        values: decodeValues(reduced),
      });
      return said === undefined ? report : `${said}.\n${report}`;
    }
    case "output": {
      const id = need(argument, "the outputs id of the step");
      const port = need(positionals[2], "the output port");
      return download(outputUrl(id, port), `${id}-${port}`, "file");
    }
    default:
      throw new Failure(
        1,
        `${command === undefined ? "no command" : `no such command: ${command}`} (there are: list, create, move, copy, delete, restore, open, show, tools, tool, frames, apply, save-composite, generate, generation, generations, cancel, status, log, picture, measure, output)`,
      );
  }
}

try {
  console.log(await run());
} catch (err) {
  if (!(err instanceof Failure) && !(err instanceof OperationError)) throw err;
  console.error(err.message);
  process.exitCode = err instanceof Failure ? err.status : 1;
}
