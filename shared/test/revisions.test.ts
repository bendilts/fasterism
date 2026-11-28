import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalJson } from "../src/delta.ts";
import { findTool } from "../src/tool/registry.ts";
import { revisionPart, TOOL_REVISIONS } from "../src/tool/revisions.ts";

test("a tool with no revision adds nothing to a key, so the keys from before revisions stay what they were", () => {
  assert.deepEqual(revisionPart("tool_app_writeup", {}), {});
  const key = { tool: "tool_siril_starnet", version: 1, ...revisionPart("tool_siril_starnet", {}), params: {} };
  assert.equal(canonicalJson(key), canonicalJson({ tool: "tool_siril_starnet", version: 1, params: {} }));
});

test("a tool with a revision has it in its keys, and raising it gives another key", () => {
  assert.deepEqual(revisionPart("tool_siril_starnet", { tool_siril_starnet: 1 }), { revision: 1 });
  assert.notEqual(
    canonicalJson({ tool: "tool_siril_starnet", ...revisionPart("tool_siril_starnet", { tool_siril_starnet: 1 }) }),
    canonicalJson({ tool: "tool_siril_starnet", ...revisionPart("tool_siril_starnet", { tool_siril_starnet: 2 }) }),
  );
});

test("revisions are whole numbers from 1, of tools by id", () => {
  for (const [id, revision] of Object.entries(TOOL_REVISIONS)) {
    assert.match(id, /^tool_(siril|app)_\w+$/);
    assert.ok(findTool(id), `${id} has a revision and is no tool there is`);
    assert.ok(Number.isInteger(revision) && revision >= 1, `${id}: ${revision}`);
  }
});
