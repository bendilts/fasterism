import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-expect-error (a script of the repository, in plain JavaScript)
import { indexSource } from "../../scripts/help-index.mjs";
import { COMPOSITE } from "../src/tool/custom.ts";
import type { FieldToolDefinition, ToolDefinition } from "../src/tool/definition.ts";
import { fieldTools } from "../src/tool/registry.ts";
import {
  fieldHelp,
  helpImages,
  isHelpKeyOf,
  helpKey,
  helpProblems,
  parseHelp,
  parseSpans,
  toolAbout,
  type ToolHelp,
} from "../src/tool/help/help.ts";
import { ABOUT_INDEX, COMMON_HELP, HELP_INDEX } from "../src/tool/help/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const TOOLS: readonly FieldToolDefinition[] = fieldTools();
const byKey = new Map(TOOLS.map((tool) => [helpKey(tool), tool]));
const ALL_TOOLS: readonly ToolDefinition[] = [...TOOLS, COMPOSITE];

test("the index lists every help file", () => {
  const written = readFileSync(join(here, "..", "src", "tool", "help", "index.ts"), "utf8");
  assert.equal(written, indexSource(), "shared/src/tool/help/index.ts is out of date: run `node scripts/help-index.mjs`");
});

test("every help is for a setting the tool has, in the markup, with its options and pictures there", () => {
  const problems: string[] = [];
  const check = (key: string, help: ToolHelp, tool: FieldToolDefinition | undefined): void => {
    for (const [id, entry] of Object.entries(help)) {
      const path = `${key}.${id}`;
      problems.push(...helpProblems(entry, path));
      for (const file of helpImages(entry)) {
        if (!existsSync(join(here, "..", "..", "web", "public", "help", file)))
          problems.push(`${path} shows ${file}, which is not in web/public/help/`);
      }
      if (!tool) continue;
      if (!isHelpKeyOf(tool, id)) {
        problems.push(`${path}: ${tool.name} has no setting "${id}"`);
        continue;
      }
      const [table = "", column = ""] = id.split(".");
      const owner = Object.hasOwn(tool.fields, id) ? tool.fields[id] : tool.fields[table];
      const field = owner?.type === "table" && !Object.hasOwn(tool.fields, id) ? owner.columns[column] : owner;
      if (field === undefined) continue;
      if (entry.options !== undefined) {
        if (field.type !== "enum") problems.push(`${path} explains options of a setting that is no choice`);
        else {
          const values = new Set(field.options.map((option) => option.value));
          for (const value of Object.keys(entry.options))
            if (!values.has(value)) problems.push(`${path}.options.${value} is no value of it`);
        }
      }
    }
  };
  for (const [key, help] of Object.entries(HELP_INDEX)) {
    const tool = byKey.get(key);
    // (every tool is compiled in: a help file that is for none of them is one left behind)
    if (!tool && key !== COMPOSITE.id) problems.push(`${key} is no tool there is: its help file is left over`);
    check(key, help, tool);
  }
  check("common", COMMON_HELP, undefined);
  assert.deepEqual(problems, []);
});

test("every setting of every tool has help: its own, a column's, or what every tool with the field gets", () => {
  const problems: string[] = [];
  for (const tool of TOOLS) {
    for (const [id, field] of Object.entries(tool.fields)) {
      if (fieldHelp(HELP_INDEX, COMMON_HELP, tool, id)) continue;
      // a table whose step shows its columns as settings is explained column by column
      const columns = field.type === "table" ? Object.keys(field.columns) : [];
      if (columns.length > 0 && columns.every((column) => fieldHelp(HELP_INDEX, COMMON_HELP, tool, `${id}.${column}`))) continue;
      problems.push(`${tool.name} (${helpKey(tool)}): the setting "${id}" (${field.label}) has no help`);
    }
  }
  assert.deepEqual(problems, []);
});

test("every tool says what it is, briefly and in the markup, with its pictures there", () => {
  const problems: string[] = [];
  for (const tool of ALL_TOOLS) {
    if (!toolAbout(ABOUT_INDEX, tool))
      problems.push(`${tool.name} (${helpKey(tool)}) does not say what it is: its help file needs an ABOUT`);
  }
  for (const [key, about] of Object.entries(ABOUT_INDEX)) {
    const path = `${key}.ABOUT`;
    problems.push(...helpProblems(about, path));
    for (const file of helpImages(about)) {
      if (!existsSync(join(here, "..", "..", "web", "public", "help", file)))
        problems.push(`${path} shows ${file}, which is not in web/public/help/`);
    }
    // it is read in a small panel beside the step: what a setting does belongs to the setting
    const words = about.text.join(" ").split(/\s+/).length;
    if (words > 170) problems.push(`${path} is ${words} words long: more than fits the panel`);
    if (!ALL_TOOLS.some((tool) => helpKey(tool) === key)) problems.push(`${key} is no tool there is: its help file is left over`);
  }
  assert.deepEqual(problems, []);
});

test("a tool's own help comes before what every tool with the field gets", () => {
  const tool: FieldToolDefinition = {
    id: "tool_siril_Sample",
    kind: "siril",
    command: "Sample",
    version: 1,
    name: "Sample",
    categories: [],
    inputs: [],
    outputs: [],
    fields: {
      invertMask: { type: "boolean", label: "Invert mask", default: false },
      amount: { type: "number", label: "Amount", integer: false, default: 1 },
    },
  };
  const index = { Sample: { amount: { text: ["How much."] } } };
  const common = { invertMask: { text: ["Turns the mask round."] }, gone: { text: ["Not a field of it."] } };
  assert.deepEqual(fieldHelp(index, common, tool, "amount")?.text, ["How much."]);
  assert.deepEqual(fieldHelp(index, common, tool, "invertMask")?.text, ["Turns the mask round."]);
  assert.equal(fieldHelp(index, common, tool, "gone"), undefined);
  assert.equal(fieldHelp({}, {}, tool, "amount"), undefined);
  // a column of a table, by "<table>.<column>"
  const table: FieldToolDefinition = {
    ...tool,
    fields: {
      H: {
        type: "table",
        label: "Histogram",
        columns: { c0: { type: "number", label: "Shadows", integer: false, default: 0 } },
        default: [],
      },
    },
  };
  assert.deepEqual(fieldHelp({ Sample: { "H.c0": { text: ["Black point."] } } }, {}, table, "H.c0")?.text, ["Black point."]);
  assert.equal(isHelpKeyOf(table, "H.c9"), false);
  assert.equal(isHelpKeyOf(table, "H.c0.x"), false);
});

test("spans: code, bold and emphasis, and an unclosed mark is text", () => {
  assert.deepEqual(parseSpans("Set `amount` to **0.5** or *less*."), [
    { kind: "text", text: "Set " },
    { kind: "code", text: "amount" },
    { kind: "text", text: " to " },
    { kind: "bold", text: "0.5" },
    { kind: "text", text: " or " },
    { kind: "emphasis", text: "less" },
    { kind: "text", text: "." },
  ]);
  assert.deepEqual(parseSpans("2 * 3 and a lone `"), [{ kind: "text", text: "2 * 3 and a lone `" }]);
  // a * inside a word is a character of it, and a backslash makes a mark plain
  assert.deepEqual(parseSpans("CIE L*a*b* and *this*"), [
    { kind: "text", text: "CIE L*a*b* and " },
    { kind: "emphasis", text: "this" },
  ]);
  assert.deepEqual(parseSpans("\\*not\\* and \\`x\\`"), [{ kind: "text", text: "*not* and `x`" }]);
});

test("blocks: paragraphs, one list for bullets in a row, warnings, tips and pictures", () => {
  const blocks = parseHelp(["What it is.", "- one", "- two", "! careful", "> try this", "![a picture](roi.svg)", "- again"]);
  assert.deepEqual(
    blocks.map((block) => block.kind),
    ["paragraph", "list", "warning", "tip", "image", "list"],
  );
  assert.equal(blocks[1]?.kind === "list" ? blocks[1].items.length : 0, 2);
  assert.deepEqual(blocks[4], { kind: "image", alt: "a picture", file: "roi.svg" });
  assert.deepEqual(helpProblems({ text: ["![no](../escape.svg)"] }, "x"), [
    "x.text[0] is not a picture of web/public/help/: ![no](../escape.svg)",
  ]);
  assert.deepEqual(helpProblems({ text: [] }, "x"), ["x has no text"]);
});
