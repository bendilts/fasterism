// Measures how tall a step of every tool is on the canvas with everything it shows first in sight, and writes
// the table of those heights that a new step's span is taken from (shared/src/workflow/measured.ts, read by
// span.ts: docs/canvas.md, "Rows and spans").
//
//   npm run build -w web
//   node scripts/measure-steps.ts --settings <a settings file whose home directory may be written to>
//
// It puts a workflow with one step of every tool there is (shared/src/tool/registry.ts) into the home directory
// the settings file names, starts the app on a port of its own, opens that workflow in Chrome (Playwright, with
// the Chrome that is installed) and reads each step's height off the page; then takes the workflow away again.
// Run it after a change to how steps are drawn, or after a tool is added, and commit the table. A tool that is
// not in the table (added since) gets the estimate of span.ts.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { COMPOSITE, DISPLAY_IMAGE, DISPLAY_STATUS, INPUT, OUTPUT } from "../shared/src/tool/custom.ts";
import { allTools } from "../shared/src/tool/registry.ts";
import { addStep } from "../shared/src/workflow/edit.ts";
import { serializeWorkflow } from "../shared/src/workflow/file.ts";
import { MAX_SPAN } from "../shared/src/workflow/layout.ts";
import { emptyWorkflow, type ReadonlyWorkflow, type Workflow } from "../shared/src/workflow/workflow.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { settings: { type: "string" }, port: { type: "string", default: "7477" } } });
if (!values.settings) throw new Error("--settings <file> is needed: the workflow to measure is written into its home directory");
const settings: unknown = JSON.parse(readFileSync(values.settings, "utf8"));
const home = typeof settings === "object" && settings !== null && "homeDirectory" in settings ? String(settings.homeDirectory) : "";
if (home === "") throw new Error(`${values.settings} names no home directory`);

// One step of every tool that can stand in a workflow, each in a column of its own and as tall as a step may be.
const inside: readonly string[] = [COMPOSITE.id, INPUT.id, OUTPUT.id, DISPLAY_IMAGE.id, DISPLAY_STATUS.id];
const tools = allTools().filter((tool) => !inside.includes(tool.id));
let workflow: ReadonlyWorkflow = emptyWorkflow();
tools.forEach((tool, column) => (workflow = addStep(tool.id, { column, row: 0 }, MAX_SPAN)(workflow).workflow));
const toolOf = new Map(Object.entries(workflow.graph.nodes).map(([id, step]) => [id, step.tool]));
const name = "Measure steps (to be deleted)";
const file = join(home, "Workflows", `${name}.workflow`);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, serializeWorkflow(workflow as Workflow));

const server = spawn(
  process.execPath,
  [join(root, "server/src/main.ts"), "--port", values.port, "--settings", values.settings, "--no-open"],
  {
    stdio: "ignore",
  },
);
try {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  // (the web package has Playwright, for its tests)
  const { chromium } = await import(join(root, "node_modules/playwright/index.mjs"));
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(`http://localhost:${values.port}/workflow?path=${encodeURIComponent(name)}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(4000);
  // What a step takes with what it shows first in sight: the frame as it is, with the room for what is under its
  // ports replaced by what is in it, as far as the settings under headings (SettingGroups with a heading: the
  // ones a new step leaves to its button), and room for that button where there are such.
  const heights: [string, number][] = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("app-node")].map((node) => {
      const content = node.querySelector<HTMLElement>(":scope > .content");
      const inner = node.querySelector<HTMLElement>(":scope > .content > .inner");
      const button = node.querySelector<HTMLElement>(":scope > .more")?.offsetHeight ?? 0;
      const rest = inner?.querySelector<HTMLElement>("app-setting-groups .group");
      const shown = inner && rest ? rest.getBoundingClientRect().top - inner.getBoundingClientRect().top + 30 : (inner?.offsetHeight ?? 0);
      return [node.dataset["node"] ?? "", node.offsetHeight - button - (content?.clientHeight ?? 0) + shown];
    }),
  );
  await browser.close();
  const byTool = heights.flatMap(([id, height]): [string, number][] => {
    const tool = toolOf.get(id);
    return tool === undefined ? [] : [[tool, Math.ceil(height)]];
  });
  if (byTool.length !== tools.length) throw new Error(`measured ${byTool.length} steps of ${tools.length}`);
  byTool.sort(([a], [b]) => (a < b ? -1 : 1));
  const lines = byTool.map(([tool, height]) => `  ${tool}: ${height},`);
  writeFileSync(
    join(root, "shared/src/workflow/measured.ts"),
    [
      "// How tall a step of each tool is on the canvas, in pixels, with everything it shows first in sight and before",
      "// it is generated (no status line yet): read off the page by scripts/measure-steps.ts, which writes this file.",
      "// Not to be edited by hand. See span.ts, which takes a new step's span from it.",
      "export const MEASURED_HEIGHTS: Readonly<Record<string, number>> = {",
      ...lines,
      "};",
      "",
    ].join("\n"),
  );
  console.log(`measured ${byTool.length} tools`);
} finally {
  server.kill();
  rmSync(file, { force: true });
}
