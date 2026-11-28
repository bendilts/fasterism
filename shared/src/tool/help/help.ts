// Help for the tools and their settings: what a tool is for and when another serves better (ABOUT), and what a
// setting means, what it is for, what goes wrong with it (HELP). Shown in the editor when the pointer is on the
// tool's name in a step's title bar, or on a setting's label (a panel beside the step), and there for anyone
// else who wants to explain a tool or a setting. Hand-written, one file per tool in this directory
// (siril/<command>.ts for a step that is Siril commands, app/<tool id>.ts for a tool of the app), each with
// both, gathered in index.ts by scripts/help-index.mjs. What several tools say alike is in common/.
//
// It is keyed by the tool (`helpKey`) and the field id. shared/test/help.test.ts checks every key of it against
// the tools, that every setting of every tool has help, and every text against the markup below.
//
// The text is a list of blocks, one string each, in a small markup (parseHelp):
//   "A paragraph, with **bold**, *emphasis* and `code`."
//   "- A bullet. Bullets that follow each other are one list."
//   "! A warning: a gotcha that costs a result."
//   "> A tip: the thing that most often helps."
//   "![What the picture shows](roi.svg)" — a picture from web/public/help/, by its file name.
import type { FieldToolDefinition, ToolDefinition } from "../definition.ts";

/** What a setting is, for a person about to change it. */
export interface FieldHelp {
  /** The heading of the help, where the label alone would not say enough ("ROI left edge (X0)"); the label otherwise. */
  readonly title?: string;
  /** The help itself: blocks in the markup above. The first is what the setting is, in a sentence or two. */
  readonly text: readonly string[];
  /** For a choice: value → what choosing it does. Values left out are not explained. */
  readonly options?: Readonly<Record<string, string>>;
}

/**
 * What a tool is, for a person wondering whether it is the one to use: blocks in the markup above. The first
 * says what the tool does, in a sentence or two; the rest, briefly, what it is for and where in the processing
 * it belongs (on linear data, after the stretch), what to watch for, and what else does the same job.
 */
export interface ToolAbout {
  readonly text: readonly string[];
}

/** What every tool is, by `helpKey`. */
export type AboutIndex = Readonly<Record<string, ToolAbout>>;

/** The help for one tool's settings, by field id. */
export type ToolHelp = Readonly<Record<string, FieldHelp>>;

/** The help for every tool that has some, by `helpKey`. */
export type HelpIndex = Readonly<Record<string, ToolHelp>>;

/** What a tool's help is filed under: the command for a step that is Siril commands ("subsky"), the tool id for the app's own ("tool_app_curves"). */
export function helpKey(tool: Pick<ToolDefinition, "kind" | "id"> & { readonly command?: string }): string {
  return tool.kind === "siril" && tool.command !== undefined ? tool.command : tool.id;
}

/** What `tool` is, if that is written down. */
export function toolAbout(
  index: AboutIndex,
  tool: Pick<ToolDefinition, "kind" | "id"> & { readonly command?: string },
): ToolAbout | undefined {
  const key = helpKey(tool);
  return Object.hasOwn(index, key) ? index[key] : undefined;
}

/**
 * Whether `key` names something of `tool` that help can be for: one of its fields, or a column of one of its
 * tables as "<table>.<column>" (Histogram transformation's "H.c0", the shadows of its one table setting, which
 * its step shows as a setting of its own).
 */
export function isHelpKeyOf(tool: Pick<FieldToolDefinition, "fields">, key: string): boolean {
  if (Object.hasOwn(tool.fields, key)) return true;
  const [table, column, ...rest] = key.split(".");
  if (table === undefined || column === undefined || rest.length > 0 || !Object.hasOwn(tool.fields, table)) return false;
  const field = tool.fields[table];
  return field?.type === "table" && Object.hasOwn(field.columns, column);
}

/**
 * The help for setting `field` of `tool`, if it has some: its own, or else what `common` says of a field of
 * that id (common/shared.ts: "Invert mask" means the same in every tool).
 */
export function fieldHelp(index: HelpIndex, common: ToolHelp, tool: FieldToolDefinition, field: string): FieldHelp | undefined {
  if (!isHelpKeyOf(tool, field)) return undefined;
  const key = helpKey(tool);
  const help = Object.hasOwn(index, key) ? index[key] : undefined;
  if (help && Object.hasOwn(help, field)) return help[field];
  return Object.hasOwn(common, field) ? common[field] : undefined;
}

// ---- The markup ----

/** A run of text with one look. */
export type HelpSpan =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "bold"; readonly text: string }
  | { readonly kind: "emphasis"; readonly text: string }
  | { readonly kind: "code"; readonly text: string };

/** One block of help, ready to be drawn. */
export type HelpBlock =
  | { readonly kind: "paragraph"; readonly spans: readonly HelpSpan[] }
  | { readonly kind: "warning"; readonly spans: readonly HelpSpan[] }
  | { readonly kind: "tip"; readonly spans: readonly HelpSpan[] }
  | { readonly kind: "list"; readonly items: readonly (readonly HelpSpan[])[] }
  | { readonly kind: "image"; readonly file: string; readonly alt: string };

const IMAGE = /^!\[([^\]]*)\]\(([\w.-]+\.(?:svg|png|jpg|webp))\)$/;

const WORD = /[\p{L}\p{N}]/u;
/** Whether the character at `at` is a letter or a digit: a `*` next to one on its outer side is part of a word ("L*a*b*"), not a mark. */
const wordAt = (line: string, at: number): boolean => at >= 0 && at < line.length && WORD.test(line[at] ?? "");

/**
 * The spans of one line of text: `code`, **bold** and *emphasis*, not nested. An unclosed mark is plain text,
 * and so is a `*` inside a word ("L*a*b*"); a backslash makes the character after it plain text (`\*`, `` \` ``).
 */
export function parseSpans(line: string): HelpSpan[] {
  const spans: HelpSpan[] = [];
  let text = "";
  const flush = (): void => {
    if (text !== "") spans.push({ kind: "text", text });
    text = "";
  };
  const closing = (mark: string, from: number): number => {
    for (let end = line.indexOf(mark, from); end !== -1; end = line.indexOf(mark, end + 1)) {
      if (mark === "`" || !wordAt(line, end + mark.length)) return end;
    }
    return -1;
  };
  let at = 0;
  while (at < line.length) {
    if (line[at] === "\\" && at + 1 < line.length && "*`\\".includes(line[at + 1] ?? "")) {
      text += line[at + 1];
      at += 2;
      continue;
    }
    const candidate = line.startsWith("**", at) ? "**" : line[at] === "`" || line[at] === "*" ? line[at] : undefined;
    const mark = candidate !== undefined && candidate !== "`" && wordAt(line, at - 1) ? undefined : candidate;
    const end = mark === undefined ? -1 : closing(mark, at + mark.length);
    if (mark === undefined || end <= at + mark.length) {
      text += line[at];
      at += 1;
      continue;
    }
    flush();
    const inner = line.slice(at + mark.length, end);
    spans.push({ kind: mark === "`" ? "code" : mark === "**" ? "bold" : "emphasis", text: inner });
    at = end + mark.length;
  }
  flush();
  return spans;
}

/** The blocks of a help text. */
export function parseHelp(text: readonly string[]): HelpBlock[] {
  const blocks: HelpBlock[] = [];
  for (const raw of text) {
    const line = raw.trim();
    if (line === "") continue;
    const image = IMAGE.exec(line);
    if (image) {
      blocks.push({ kind: "image", alt: image[1] ?? "", file: image[2] ?? "" });
    } else if (line.startsWith("- ")) {
      const spans = parseSpans(line.slice(2).trim());
      const last = blocks.at(-1);
      if (last?.kind === "list") blocks[blocks.length - 1] = { kind: "list", items: [...last.items, spans] };
      else blocks.push({ kind: "list", items: [spans] });
    } else if (line.startsWith("! ")) {
      blocks.push({ kind: "warning", spans: parseSpans(line.slice(2).trim()) });
    } else if (line.startsWith("> ")) {
      blocks.push({ kind: "tip", spans: parseSpans(line.slice(2).trim()) });
    } else {
      blocks.push({ kind: "paragraph", spans: parseSpans(line) });
    }
  }
  return blocks;
}

/** The pictures a help text names, by file name (for checking that they are there). */
export function helpImages(help: Pick<FieldHelp, "text">): string[] {
  return parseHelp(help.text).flatMap((block) => (block.kind === "image" ? [block.file] : []));
}

/** What is wrong with a help text: nothing, for one that is fine. */
export function helpProblems(help: Pick<FieldHelp, "text" | "title">, path: string): string[] {
  const problems: string[] = [];
  if (help.text.length === 0 || help.text.every((line) => line.trim() === "")) problems.push(`${path} has no text`);
  if (help.title !== undefined && help.title.trim() === "") problems.push(`${path}.title is empty`);
  for (const [index, line] of help.text.entries()) {
    if (/^!\[/.test(line.trim()) && !IMAGE.test(line.trim()))
      problems.push(`${path}.text[${index}] is not a picture of web/public/help/: ${line}`);
  }
  return problems;
}
