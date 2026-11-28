// The Claude panel: Claude Code, running in a terminal of its own on this machine, shown at the left of the page.
// The browser talks to it over a WebSocket (CLAUDE_PATH); the server passes what is said both ways to the process
// that holds the terminal (server/src/claudehost.ts), which outlives the server's restarts. Text messages of
// JSON, both ways, one shape for each hop.
import { isArray, isEqual, isInteger, isNullable, isObject, isOption, isSome, isString, type ValidatedType } from "./validator.ts";

export const CLAUDE_PATH = "/api/claude";

/** The smallest and largest terminal there is a session for, in characters: what is asked for is held to it. */
export const MIN_COLUMNS = 20;
export const MAX_COLUMNS = 1000;
export const MIN_ROWS = 5;
export const MAX_ROWS = 500;

/** A step, as the page tells Claude of it: its id where it is, what it is called, and its tool's id. */
const isPageStep = isObject({ id: isString, name: isString, tool: isString });

/**
 * What the user is looking at in the app, which Claude is told with everything they ask it (describePage).
 *  - `url`: the page's address, from the app's root ("/", "/workflow?path=…", "/settings").
 *  - `workflow`: the workflow in the editor, if that is the page: its library path and title; the earlier save
 *    of it being looked at instead, if one is (`viewing`, its version); the composite steps the canvas is
 *    inside of, outermost first; and the steps selected there.
 */
export const isClaudePage = isObject({
  url: isString,
  workflow: isOption(
    isObject({
      path: isString,
      title: isString,
      viewing: isOption(isInteger),
      inside: isArray(isObject({ id: isString, name: isString })),
      selected: isArray(isPageStep),
    }),
  ),
});
export type ClaudePage = ValidatedType<typeof isClaudePage>;

/** What Claude is told of the page, before every prompt: in words, with the names `npm run workflow` takes. */
export function describePage(page: ClaudePage): string {
  const lines = ["What the user is looking at in Fasterism as they write this:"];
  const workflow = page.workflow;
  const where = page.url.split(/[?#]/)[0] ?? "";
  if (workflow) {
    const named = workflow.title.trim() !== "" && workflow.title !== workflow.path.split("/").at(-1) ? ` (titled "${workflow.title}")` : "";
    lines.push(`- The workflow editor, with the workflow "${workflow.path}"${named} open.`);
    if (workflow.viewing !== undefined) {
      lines.push(
        `- They are looking at an earlier save of it, version ${workflow.viewing}, which cannot be changed; the workflow itself is as its latest save is.`,
      );
    }
    if (workflow.inside.length > 0) {
      const names = workflow.inside.map((step) => `"${step.name}"`).join(" > ");
      lines.push(
        `- The canvas shows the inside of the composite step ${names} (--in ${workflow.inside.map((step) => step.id).join("/")}).`,
      );
    }
    if (workflow.selected.length === 0) {
      lines.push("- No step is selected.");
    } else {
      const steps = workflow.selected.map((step) => `${step.id} "${step.name}" (${step.tool})`).join(", ");
      lines.push(
        `- Selected step${workflow.selected.length === 1 ? "" : "s"}${workflow.inside.length > 0 ? ", inside that composite" : ""}: ${steps}.`,
      );
    }
    lines.push('- When they say "this workflow", "this step" or "these", they mean these.');
  } else if (where === "/") {
    lines.push("- The home page: the list of their workflows. No workflow is open.");
  } else if (where === "/settings") {
    lines.push("- The settings page. No workflow is open.");
  } else {
    lines.push(`- The page ${page.url}. No workflow is open.`);
  }
  return lines.join("\n");
}

/**
 * What the panel says.
 *  - `attach`: the first thing on every connection. The size of its terminal, and the session it already shows,
 *    if any (null for none). A session is started if there is none yet.
 *  - `input`: what was typed, or pasted, as the terminal gives it.
 *  - `resize`: the terminal is of another size now.
 *  - `start`: start a new session, the last one having ended.
 *  - `page`: what the user is looking at now. Said on every connection, whenever it changes, and when the
 *    window is brought to the front: what the window that spoke last says is what Claude is told.
 *  - `update`: the session is `outdated`: end it, and carry on with the conversation in a new one that is not.
 *    The server's to answer, not the session's.
 */
export const isClaudeRequest = isSome(
  isObject({ type: isEqual("attach"), cols: isInteger, rows: isInteger, session: isNullable(isString) }),
  isObject({ type: isEqual("input"), data: isString }),
  isObject({ type: isEqual("resize"), cols: isInteger, rows: isInteger }),
  isObject({ type: isEqual("start"), cols: isInteger, rows: isInteger }),
  isObject({ type: isEqual("page"), page: isClaudePage }),
  isObject({ type: isEqual("update") }),
);
export type ClaudeRequest = ValidatedType<typeof isClaudeRequest>;

/**
 * What the panel is told.
 *  - `session`: the session it is attached to. With `replay` (what the session has written so far, or the last
 *    of it) when the panel does not show this session yet: it starts over from that.
 *  - `output`: what the session writes to its terminal.
 *  - `exited`: the session is over (Claude Code was quit, or failed): its exit code, if it has one.
 *  - `problem`: there is no session, and why (Claude Code is not installed, say).
 *  - `outdated`: the session was started by an earlier version of the app than the server's (it was changed
 *    since): what is new about the panel since is not in it until it is updated (`update`).
 */
export const isClaudeEvent = isSome(
  isObject({ type: isEqual("session"), session: isString, replay: isOption(isString) }),
  isObject({ type: isEqual("output"), data: isString }),
  isObject({ type: isEqual("exited"), code: isNullable(isInteger) }),
  isObject({ type: isEqual("problem"), message: isString }),
  isObject({ type: isEqual("outdated") }),
);
export type ClaudeEvent = ValidatedType<typeof isClaudeEvent>;
