import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { defaultFilters } from "@fasterism/shared/filters";
import { RC_ASTRO_PRODUCTS } from "@fasterism/shared/tool/rcastro";
import { fieldTools, findTool } from "@fasterism/shared/tool/registry";
import { standardWorkflows, unavailableStandardWorkflows } from "@fasterism/shared/workflow/standard";
import { emptyWorkflow } from "@fasterism/shared/workflow/workflow";
import { applyOperations, operationErrors, parseOperations } from "../src/assistant/operations.ts";
import {
  cardName,
  checkGuide,
  checkToolCard,
  GUIDE_DIRECTORIES,
  idsNamed,
  loadGuides,
  loadToolCards,
  parseFrontMatter,
  sections,
  settingsNamed,
  type KnownTool,
  type ToolCard,
} from "../src/knowledge.ts";

const root = fileURLToPath(new URL("../../knowledge", import.meta.url));
const skillPath = fileURLToPath(new URL("../../.claude/skills/fasterism-workflows/SKILL.md", import.meta.url));

/**
 * The tools that are only the plumbing of a composite (its ports, what it shows, the composite itself): they have
 * no card, and knowledge/fasterism/app-steps.md says what there is to say of them.
 */
const NO_CARD: ReadonlySet<string> = new Set(["tool_app_input", "tool_app_output", "tool_app_displayimage", "tool_app_displaystatus"]);

const tools: KnownTool[] = fieldTools()
  .filter((tool) => !NO_CARD.has(tool.id))
  .map((tool) => ({ tool: tool.id, kind: tool.kind, card: cardName(tool), fields: Object.keys(tool.fields) }));

/** The tools whose work is done by a program of another maker, with what their cards are to say of it. */
const THIRD_PARTY: Readonly<Record<string, { vendor: string; license: "paid" | "free" }>> = {
  ...Object.fromEntries(Object.keys(RC_ASTRO_PRODUCTS).map((id) => [id, { vendor: "RC Astro", license: "paid" as const }])),
  tool_siril_starnet: { vendor: "StarNet", license: "free" },
};

function card(front: string, body: string, name = "sharpen"): ToolCard {
  const parsed = parseFrontMatter(`---\n${front}\n---\n${body}`);
  // Sound for these tests: every front matter below is written out in full.
  return { name, meta: parsed.meta as ToolCard["meta"], body: parsed.body };
}

const FRONT = [
  "tool: tool_siril_sharpen # the id",
  "title: Sharpen",
  "summary: Sharpens.",
  "tier: short",
  "stage: linear",
  "distribution: siril",
  "reviewed: false",
  "sources:",
  "  - https://example.com/a#b",
].join("\n");
const BODY = "## What it does\n\nx\n\n## Use it when\n\nx\n\n## Gotchas\n\nx\n\n## In Fasterism\n\nx\n";

/** Every Markdown file under a directory, by path. */
function markdownUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return markdownUnder(path);
    return name.endsWith(".md") ? [path] : [];
  });
}

test("front matter: scalars, comments, booleans and lists", () => {
  const { meta, body } = parseFrontMatter(`---\n${FRONT}\n---\n\n## A\n`);
  assert.deepEqual(meta, {
    tool: "tool_siril_sharpen",
    title: "Sharpen",
    summary: "Sharpens.",
    tier: "short",
    stage: "linear",
    distribution: "siril",
    reviewed: false,
    sources: ["https://example.com/a#b"],
  });
  assert.equal(body, "\n## A\n");
  assert.throws(() => parseFrontMatter("## A\n"), /no front matter/);
});

test("sections are split on ## headings, not on ones inside a code block", () => {
  const found = sections("intro\n\n## One\n\na\n\n```\n## not a heading\n```\n\n## Two\n\nb\n");
  assert.deepEqual([...found.keys()], ["One", "Two"]);
  assert.match(found.get("One") ?? "", /## not a heading/);
});

test("a card's file is named after the command of a Siril tool, and after the id of any other", () => {
  assert.equal(cardName({ id: "tool_siril_subsky", command: "subsky" }), "subsky");
  assert.equal(cardName({ id: "tool_siril_extract_Ha" }), "extract_Ha");
  assert.equal(cardName({ id: "tool_app_stack" }), "tool_app_stack");
});

test("a card is checked for its file, its sections, whose it is and its setting ids", () => {
  const known: KnownTool[] = [
    { tool: "tool_siril_sharpen", kind: "siril", card: "sharpen", fields: ["amount", "radius"] },
    { tool: "tool_app_sharpen", kind: "custom", card: "tool_app_sharpen", fields: [] },
  ];
  assert.deepEqual(checkToolCard(card(FRONT, BODY), known), []);
  assert.deepEqual(checkToolCard(card(FRONT, BODY, "other"), known), [
    "the card of tool_siril_sharpen is sharpen.md, but the file is other.md",
  ]);
  assert.deepEqual(checkToolCard(card(FRONT, BODY.replace("## Gotchas\n\nx\n\n", "")), known), ['no "Gotchas" section']);

  const settings = `${BODY}\n## Settings that matter\n\n- \`amount\`, \`radius\` (Amount, Radius): x\n- \`strength\` (Strength): x\n- Leave the rest.\n`;
  assert.deepEqual(settingsNamed(card(FRONT, settings)), ["amount", "radius", "strength", ""]);
  assert.deepEqual(checkToolCard(card(FRONT, settings), known), [
    "tool_siril_sharpen has no setting `strength`",
    'a "Settings that matter" bullet does not start with a setting id in backticks',
  ]);
  // a tool this build does not have: the ids cannot be checked, the file's name still is
  assert.deepEqual(checkToolCard(card(FRONT, settings.replace("- Leave the rest.\n", "")), []), []);
  assert.deepEqual(checkToolCard(card(FRONT, BODY, "other"), []), [
    "the card of tool_siril_sharpen is sharpen.md, but the file is other.md",
  ]);

  // whose it is: a Siril command is Siril's, a tool of the app the app's
  assert.deepEqual(checkToolCard(card(FRONT.replace("distribution: siril", "distribution: app"), BODY), known), [
    "distribution is app, and tool_siril_sharpen is a Siril command",
  ]);
  const app = FRONT.replace("tool_siril_sharpen", "tool_app_sharpen");
  assert.deepEqual(checkToolCard(card(app, BODY, "tool_app_sharpen"), known), [
    "distribution is siril, and tool_app_sharpen is a tool of the app",
  ]);
  assert.deepEqual(checkToolCard(card(app.replace("distribution: siril", "distribution: app"), BODY, "tool_app_sharpen"), known), []);

  const thirdParty = FRONT.replace("distribution: siril", "distribution: third-party");
  assert.deepEqual(checkToolCard(card(thirdParty, BODY), known), [
    "a third-party tool needs a vendor",
    "a third-party tool needs a license (paid or free)",
    'a third-party tool needs a "Getting it" section',
  ]);
  assert.deepEqual(checkToolCard(card(`${thirdParty}\nvendor: Someone\nlicense: paid`, `${BODY}\n## Getting it\n\nx\n`), known), []);
  assert.deepEqual(checkToolCard(card(FRONT, `${BODY}\n## Getting it\n\nx\n`), known), ['"Getting it" is for third-party tools only']);
});

test("the ids a text names are found, and what only looks like one is not", () => {
  const text = "`tool_siril_subsky` then tool_app_stack, a `standard_channel`; not tool_siril_<command>, tool_app_… or standard-workflows";
  assert.deepEqual(idsNamed(text), { tools: ["tool_siril_subsky", "tool_app_stack"], standard: ["standard_channel"] });
});

test("every tool card in knowledge/ is well formed and names only settings its tool has", async () => {
  const problems = (await loadToolCards(root)).flatMap((each) =>
    checkToolCard(each, tools).map((problem) => `tools/${each.name}.md: ${problem}`),
  );
  assert.deepEqual(problems, []);
});

test("every guide in knowledge/ is well formed: those that span tools, and those for a failed quality check", async () => {
  for (const directory of GUIDE_DIRECTORIES) {
    const guides = await loadGuides(root, directory);
    assert.ok(guides.length > 0, `no guides in ${directory}/`);
    const problems = guides.flatMap((each) => checkGuide(each).map((problem) => `${directory}/${each.name}.md: ${problem}`));
    assert.deepEqual(problems, []);
  }
});

test("the files of knowledge/ that the assistant's skill and the fix guides send a reader to are there", async () => {
  const skill = readFileSync(skillPath, "utf8");
  const named = [...skill.matchAll(/knowledge\/[\w-]+\/[\w-]+\.md/g)].map((match) => match[0].slice("knowledge/".length));
  assert.ok(named.some((path) => path.startsWith("fixes/")));
  // a fix guide names another guide by its name in backticks, as every guide does
  const guides = new Set(
    ["workflows", "fixes", "fasterism"].flatMap((directory) => readdirSync(join(root, directory)).map((file) => basename(file, ".md"))),
  );
  const fixes = await loadGuides(root, "fixes");
  const cards = new Set((await loadToolCards(root)).map((each) => each.name));
  const lost = [
    ...named.filter((path) => !existsSync(join(root, path))),
    ...fixes.flatMap((fix) =>
      [...fix.body.matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)]
        .map((match) => match[1] ?? "")
        .filter((name) => !guides.has(name) && !cards.has(name))
        .map((name) => `fixes/${fix.name}.md: \`${name}\``),
    ),
  ];
  assert.deepEqual(lost, []);
});

test("every tool of this build has a card, and every card is of a tool of this build", async () => {
  const cards = await loadToolCards(root);
  const files = new Set(cards.map((each) => each.name));
  assert.deepEqual(
    tools.filter((each) => !files.has(each.card)).map((each) => each.tool),
    [],
  );
  const ids = new Set(tools.map((each) => each.tool));
  assert.deepEqual(
    cards.filter((each) => !ids.has(each.meta.tool)).map((each) => `tools/${each.name}.md: ${each.meta.tool}`),
    [],
  );
});

test("the tools whose work is done by a program of another maker are the third-party cards, free or paid as their cards say", async () => {
  const cards = (await loadToolCards(root)).filter((one) => one.meta.distribution === "third-party");
  assert.deepEqual(cards.map((one) => one.meta.tool).sort(), Object.keys(THIRD_PARTY).sort());
  for (const one of cards) {
    const expected = THIRD_PARTY[one.meta.tool];
    assert.equal(one.meta.vendor, expected?.vendor, one.meta.tool);
    assert.equal(one.meta.license, expected?.license, one.meta.tool);
  }
});

test("every tool and standard workflow that knowledge/ or the assistant's skill names by its id is one there is", () => {
  const standard = new Set([...standardWorkflows(), ...unavailableStandardWorkflows()].map((each) => each.id));
  const wrong: string[] = [];
  for (const path of [...markdownUnder(root), skillPath]) {
    const found = idsNamed(readFileSync(path, "utf8"));
    const where = path.startsWith(root) ? path.slice(root.length + 1) : basename(path);
    for (const id of found.tools) if (!findTool(id)) wrong.push(`${where}: ${id}`);
    for (const id of found.standard) if (!standard.has(id)) wrong.push(`${where}: ${id}`);
  }
  assert.deepEqual(wrong, []);
});

test("the operations the assistant's skill shows are operations, and their tools and settings are ones there are", () => {
  const skill = readFileSync(skillPath, "utf8");
  const blocks = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1] ?? "");
  assert.ok(blocks.length > 0, "the skill shows no operations");
  const wrong: string[] = [];
  for (const block of blocks) {
    const operations: unknown = JSON.parse(block);
    wrong.push(...operationErrors(operations));
    if (!Array.isArray(operations)) continue;
    for (const operation of operations as readonly Record<string, unknown>[]) {
      if (operation["op"] !== "add" || typeof operation["tool"] !== "string") continue;
      const id = operation["tool"];
      if (id.startsWith("standard_") || id.startsWith("composite:")) continue;
      const tool = findTool(id);
      if (!tool) wrong.push(`add: there is no tool ${id}`);
      else if (tool.kind !== "composite" && typeof operation["params"] === "object" && operation["params"] !== null) {
        for (const field of Object.keys(operation["params"]))
          if (!Object.hasOwn(tool.fields, field)) wrong.push(`add ${id}: it has no setting "${field}"`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test("a list of operations the skill shows that builds a workflow from nothing can be applied to an empty one", () => {
  const skill = readFileSync(skillPath, "utf8");
  const blocks = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1] ?? "");
  // (a list that names steps or frames of a workflow there already is, by their ids, is an example of the operations only)
  const whole = blocks.filter((block) => !/"(?:node|frame|edge)_\d+/.test(block));
  assert.ok(whole.length > 0, "the skill shows no workflow built from nothing");
  for (const block of whole) {
    const operations: unknown = JSON.parse(block);
    // ports, settings and the filters a block's filter choice is set to are checked as `apply` checks them
    const applied = applyOperations(emptyWorkflow(), parseOperations(operations), { filters: defaultFilters() });
    assert.ok(applied.added.length > 0);
  }
});
