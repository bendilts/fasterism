// What Claude is told of the page the user is looking at (describePage), before every prompt.
import assert from "node:assert/strict";
import { test } from "node:test";
import { describePage, isClaudePage, isClaudeRequest } from "../src/claude.ts";

test("a workflow in the editor: its path, where on it the canvas is, and the steps selected, by the ids the command line takes", () => {
  const text = describePage({
    url: "/workflow?path=Nebulae%2FWizard%20SHO",
    workflow: {
      path: "Nebulae/Wizard SHO",
      title: "Wizard SHO",
      viewing: undefined,
      inside: [
        { id: "node_3", name: "Stretch" },
        { id: "node_1", name: "Curves" },
      ],
      selected: [
        { id: "node_5", name: "Saturation", tool: "tool_app_curves" },
        { id: "node_6", name: "Fix", tool: "tool_siril_pm" },
      ],
    },
  });
  assert.match(text, /workflow "Nebulae\/Wizard SHO" open\./);
  assert.doesNotMatch(text, /titled/); // (the title says no more than the path does)
  assert.match(text, /"Stretch" > "Curves" \(--in node_3\/node_1\)/);
  assert.match(text, /Selected steps, inside that composite: node_5 "Saturation" \(tool_app_curves\), node_6 "Fix" \(tool_siril_pm\)\./);
});

test("an earlier save, nothing selected, a title of its own", () => {
  const text = describePage({
    url: "/workflow?path=M31",
    workflow: { path: "M31", title: "Andromeda, take 2", viewing: 7, inside: [], selected: [] },
  });
  assert.match(text, /\(titled "Andromeda, take 2"\)/);
  assert.match(text, /earlier save of it, version 7/);
  assert.match(text, /No step is selected\./);
});

test("the pages with no workflow", () => {
  assert.match(describePage({ url: "/", workflow: undefined }), /home page/);
  assert.match(describePage({ url: "/settings", workflow: undefined }), /settings page/);
  assert.match(describePage({ url: "/elsewhere?x=1", workflow: undefined }), /The page \/elsewhere\?x=1\./);
});

test("a page message is one the host takes", () => {
  const page = { url: "/", workflow: undefined };
  assert.ok(isClaudePage(page));
  assert.ok(isClaudeRequest({ type: "page", page }));
  assert.ok(!isClaudeRequest({ type: "page", page: { url: 3 } }));
});
