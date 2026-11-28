import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { emptyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import { loadWorkflow, saveWorkflow, WorkflowFileError } from "../src/workflowfile.ts";

const dir = mkdtempSync(join(tmpdir(), "ib-workflow-"));

function sample(): Workflow {
  const workflow = emptyWorkflow();
  workflow.graph.nodes = {
    node_load: { tool: "tool_app_files", params: { path: "lights", glob: "*.fit", recursive: true, linearity: "unknown" } },
    node_stretch: { tool: "tool_app_pick", params: { by: "stars", frame: "", index: 0, sample: 8 } },
  };
  workflow.graph.edges = {
    edge_1: { from: { node: "node_load", port: "out_files" }, to: { node: "node_stretch", port: "in_files" } },
  };
  workflow.layout = {
    columns: ["col_1", "col_2"],
    rows: ["row_1"],
    cells: { col_1: { row_1: "node_load" }, col_2: { row_1: "node_stretch" } },
  };
  return workflow;
}

test("a saved workflow loads back identical, and saving replaces the file without leftovers", async () => {
  const path = join(dir, "roundtrip.workflow");
  await saveWorkflow(path, emptyWorkflow());
  await saveWorkflow(path, sample());
  assert.deepEqual(await loadWorkflow(path), sample());
  assert.deepEqual(readdirSync(dir), ["roundtrip.workflow"]);
});

test("refuses to save an inconsistent workflow, leaving the existing file alone", async () => {
  const path = join(dir, "keep.workflow");
  await saveWorkflow(path, sample());
  const before = readFileSync(path, "utf8");
  const broken = sample();
  broken.layout.cells = { col_1: { row_1: "node_load" } }; // node_stretch is no longer placed
  await assert.rejects(saveWorkflow(path, broken), (err) => {
    assert.ok(err instanceof WorkflowFileError);
    assert.deepEqual(err.errors, ["workflow.graph.nodes.node_stretch is not placed in any layout cell"]);
    return true;
  });
  assert.equal(readFileSync(path, "utf8"), before);
});

test("loading reports what is wrong with a file", async () => {
  const notJson = join(dir, "notjson.workflow");
  writeFileSync(notJson, "{ nope");
  await assert.rejects(loadWorkflow(notJson), /is not a valid workflow file:\n {2}not JSON: /);

  const wrongShape = join(dir, "wrongshape.workflow");
  writeFileSync(wrongShape, JSON.stringify({ ...emptyWorkflow(), version: 3, layout: { columns: ["c1"], rows: "none", cells: {} } }));
  await assert.rejects(loadWorkflow(wrongShape), (err) => {
    assert.ok(err instanceof WorkflowFileError);
    assert.deepEqual(err.errors, [
      "workflow.version is not 2 (got 3)",
      'workflow.layout.columns[0] does not start with "col_" (got "c1")',
      "workflow.layout.rows is not an array (got string)",
    ]);
    return true;
  });
});

test("only .workflow files, and a missing file is a plain file-system error", async () => {
  await assert.rejects(loadWorkflow(join(dir, "roundtrip.json")), WorkflowFileError);
  await assert.rejects(saveWorkflow(join(dir, "x.json"), emptyWorkflow()), WorkflowFileError);
  await assert.rejects(loadWorkflow(join(dir, "missing.workflow")), { code: "ENOENT" });
});
