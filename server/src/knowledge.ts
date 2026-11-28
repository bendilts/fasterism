// The knowledge base (knowledge/ at the root of the repository): reading its Markdown files and checking them
// against the tools of this build. The format of a file is described in knowledge/README.md.
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  assertValid,
  isArray,
  isBoolean,
  isEqual,
  isNonEmptyString,
  isObject,
  isOption,
  isSome,
  type ValidatedType,
} from "@fasterism/shared/validator";

const isToolCardMeta = isObject({
  /** The id of the tool the card is about (`tool_siril_subsky`, `tool_app_stack`). */
  tool: isNonEmptyString,
  title: isNonEmptyString,
  summary: isNonEmptyString,
  tier: isSome(isEqual("full"), isEqual("short")),
  stage: isSome(isEqual("preprocessing"), isEqual("linear"), isEqual("nonlinear"), isEqual("either"), isEqual("utility")),
  /** Whose the tool is: a command of Siril, the app's own, or a program of another maker that has to be installed beside them. */
  distribution: isSome(isEqual("siril"), isEqual("app"), isEqual("third-party")),
  vendor: isOption(isNonEmptyString),
  license: isOption(isSome(isEqual("paid"), isEqual("free"))),
  reviewed: isBoolean,
  sources: isArray(isNonEmptyString),
});
export type ToolCardMeta = ValidatedType<typeof isToolCardMeta>;

const isGuideMeta = isObject({
  guide: isNonEmptyString,
  title: isNonEmptyString,
  summary: isNonEmptyString,
  reviewed: isBoolean,
  sources: isArray(isNonEmptyString),
});
export type GuideMeta = ValidatedType<typeof isGuideMeta>;

export interface KnowledgeFile<Meta> {
  /** The file name without `.md`. */
  name: string;
  meta: Meta;
  /** Everything after the front matter. */
  body: string;
}
export type ToolCard = KnowledgeFile<ToolCardMeta>;
export type Guide = KnowledgeFile<GuideMeta>;

/** The longest a summary may be: it is one line of the index an assistant always has in front of it. */
export const SUMMARY_LIMIT = 140;

const SECTIONS = {
  full: [
    "What it does",
    "Use it when",
    "Don't use it when",
    "Where it goes",
    "Settings that matter",
    "What to expect",
    "Gotchas",
    "Alternatives",
    "In Fasterism",
  ],
  short: ["What it does", "Use it when", "Gotchas", "In Fasterism"],
} as const satisfies Record<ToolCardMeta["tier"], readonly string[]>;

const SETTINGS_SECTION = "Settings that matter";
const GETTING_SECTION = "Getting it";

/**
 * The front matter of a file, as far as these files use YAML: `key: value` lines (a ` # comment` after a
 * value is dropped; true and false are booleans) and lists of `  - item` lines under a bare `key:`.
 */
export function parseFrontMatter(text: string): { meta: Record<string, unknown>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) throw new Error("no front matter (the file must start with a --- block)");
  const meta: Record<string, unknown> = {};
  let list: string[] | null = null;
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item) {
      if (!list) throw new Error(`a list item outside a list: ${line.trim()}`);
      list.push((item[1] ?? "").trim());
      continue;
    }
    const pair = /^([A-Za-z][\w-]*):(?:\s+(.*))?$/.exec(line);
    if (!pair) throw new Error(`not a "key: value" line: ${line.trim()}`);
    const key = pair[1] ?? "";
    const value = (pair[2] ?? "").replace(/\s+#\s.*$/, "").trim();
    if (value === "") {
      list = [];
      meta[key] = list;
    } else {
      list = null;
      meta[key] = value === "true" ? true : value === "false" ? false : value;
    }
  }
  return { meta, body: text.slice(match[0].length) };
}

/** The `## ` sections of a body, by heading, in order. */
export function sections(body: string): Map<string, string> {
  const found = new Map<string, string>();
  let heading: string | null = null;
  let lines: string[] = [];
  let fenced = false;
  const close = (): void => {
    if (heading !== null) found.set(heading, lines.join("\n").trim());
  };
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith("```")) fenced = !fenced;
    const start = fenced ? null : /^## +(.+?)\s*$/.exec(line);
    if (start) {
      close();
      heading = start[1] ?? "";
      lines = [];
    } else lines.push(line);
  }
  close();
  return found;
}

/** The setting ids a card's "Settings that matter" bullets start with. */
export function settingsNamed(card: ToolCard): string[] {
  const text = sections(card.body).get(SETTINGS_SECTION) ?? "";
  const ids: string[] = [];
  for (const line of text.split("\n")) {
    if (!/^[-*] /.test(line)) continue;
    // one bullet may cover a pair: - `sigmaLow`, `sigmaHigh` (Sigma low / high): …
    const lead = /^[-*] ((?:`[^`]+`(?:, | and | \/ )?)+)/.exec(line);
    for (const id of (lead?.[1] ?? "").matchAll(/`([^`]+)`/g)) ids.push(id[1] ?? "");
    if (!lead) ids.push("");
  }
  return ids;
}

async function markdownFiles(directory: string): Promise<string[]> {
  const names = await readdir(directory).catch(() => []);
  return names.filter((name) => name.endsWith(".md")).sort();
}

async function load<Meta>(
  directory: string,
  validate: (meta: unknown, path: string) => asserts meta is Meta,
): Promise<KnowledgeFile<Meta>[]> {
  const files: KnowledgeFile<Meta>[] = [];
  for (const file of await markdownFiles(directory)) {
    const path = join(directory, file);
    let parsed: { meta: Record<string, unknown>; body: string };
    try {
      parsed = parseFrontMatter(await readFile(path, "utf8"));
    } catch (error) {
      throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    const meta: unknown = parsed.meta;
    validate(meta, path);
    files.push({ name: basename(file, ".md"), meta, body: parsed.body });
  }
  return files;
}

/** Every tool card under `<root>/tools`, by file name. */
export function loadToolCards(root: string): Promise<ToolCard[]> {
  return load<ToolCardMeta>(join(root, "tools"), (meta, path) => assertValid(isToolCardMeta, meta, path));
}

/** The directories of guides: those that span tools, and those an assistant reads when a quality check of its skill fails. */
export const GUIDE_DIRECTORIES = ["workflows", "fixes"] as const;

/** Every guide under `<root>/<directory>` (the workflow guides unless told), by file name. */
export function loadGuides(root: string, directory: (typeof GUIDE_DIRECTORIES)[number] = "workflows"): Promise<Guide[]> {
  return load<GuideMeta>(join(root, directory), (meta, path) => assertValid(isGuideMeta, meta, path));
}

/** What a card can be checked against: a tool of this build, the file its card is in, and the ids of its settings. */
export interface KnownTool {
  /** The tool's id. */
  tool: string;
  kind: "siril" | "custom";
  /** The name of its card's file, without `.md` (`cardName`). */
  card: string;
  fields: readonly string[];
}

const SIRIL_PREFIX = "tool_siril_";

/**
 * The file a tool's card is in, without `.md`: a Siril tool's is named after its command (`subsky`), any other
 * tool's after its id (`tool_app_stack`). A Siril tool given by its id alone is taken to be for the command its
 * id ends in, which is how every one of them is named.
 */
export function cardName(tool: { readonly id: string; readonly command?: string }): string {
  if (tool.command !== undefined) return tool.command;
  return tool.id.startsWith(SIRIL_PREFIX) ? tool.id.slice(SIRIL_PREFIX.length) : tool.id;
}

/**
 * What is wrong with a tool card, one line each; empty when nothing is. A card for a tool this build does not
 * have is checked for its form only: its settings cannot be.
 */
export function checkToolCard(card: ToolCard, tools: readonly KnownTool[]): string[] {
  const problems: string[] = [];
  const { meta } = card;
  const known = tools.find((candidate) => candidate.tool === meta.tool);
  const file = known?.card ?? cardName({ id: meta.tool });
  if (file !== card.name) problems.push(`the card of ${meta.tool} is ${file}.md, but the file is ${card.name}.md`);
  if (meta.summary.length > SUMMARY_LIMIT) problems.push(`summary is ${meta.summary.length} characters (at most ${SUMMARY_LIMIT})`);
  if (meta.sources.length === 0) problems.push("no sources");

  const present = sections(card.body);
  for (const heading of SECTIONS[meta.tier]) {
    if (!present.get(heading)) problems.push(`no "${heading}" section`);
  }
  const thirdParty = meta.distribution === "third-party";
  if (thirdParty && !meta.vendor) problems.push("a third-party tool needs a vendor");
  if (thirdParty && !meta.license) problems.push("a third-party tool needs a license (paid or free)");
  if (thirdParty && !present.get(GETTING_SECTION)) problems.push(`a third-party tool needs a "${GETTING_SECTION}" section`);
  if (!thirdParty && present.has(GETTING_SECTION)) problems.push(`"${GETTING_SECTION}" is for third-party tools only`);
  if (!thirdParty && (meta.vendor !== undefined || meta.license !== undefined))
    problems.push("vendor and license are for third-party tools only");
  // whose a tool is follows from what it is: a command of Siril is Siril's, anything else the app's, unless
  // the work is done by a program of another maker
  if (known && !thirdParty && meta.distribution !== (known.kind === "siril" ? "siril" : "app"))
    problems.push(
      `distribution is ${meta.distribution}, and ${meta.tool} is ${known.kind === "siril" ? "a Siril command" : "a tool of the app"}`,
    );

  for (const id of settingsNamed(card)) {
    if (id === "") problems.push(`a "${SETTINGS_SECTION}" bullet does not start with a setting id in backticks`);
    else if (known && !known.fields.includes(id)) problems.push(`${meta.tool} has no setting \`${id}\``);
  }
  return problems;
}

/** The ids of tools and of standard workflows that a text names (`tool_siril_subsky`, `tool_app_stack`, `standard_channel`), each once. */
export function idsNamed(text: string): { tools: string[]; standard: string[] } {
  const all = (pattern: RegExp): string[] => [...new Set([...text.matchAll(pattern)].map((match) => match[0]))];
  return { tools: all(/\btool_(?:siril|app)_[A-Za-z0-9_]+\b/g), standard: all(/\bstandard_[a-z0-9_]+\b/g) };
}

/** What is wrong with a guide, one line each. */
export function checkGuide(guide: Guide): string[] {
  const problems: string[] = [];
  if (guide.meta.guide !== guide.name) problems.push(`guide is ${guide.meta.guide} but the file is ${guide.name}.md`);
  if (guide.meta.summary.length > SUMMARY_LIMIT)
    problems.push(`summary is ${guide.meta.summary.length} characters (at most ${SUMMARY_LIMIT})`);
  if (guide.meta.sources.length === 0) problems.push("no sources");
  return problems;
}
