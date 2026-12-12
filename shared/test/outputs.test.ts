// What a step gives besides its image (tool/outputs.ts): which tools have such outputs, which of them are made
// on every run and which only for a line, and which are masks or maps.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutputPort } from "../src/tool/definition.ts";
import { EXTRA_OUTPUTS, extraOutputs, extrasMade, isMaskOrMap } from "../src/tool/outputs.ts";
import { REAL_PREVIEWS } from "../src/tool/realpreview.ts";
import { allTools, findTool } from "../src/tool/registry.ts";

test("every extra output is an output port of a tool there is, a file, and not the step's result", () => {
  for (const [id, extras] of Object.entries(EXTRA_OUTPUTS)) {
    const tool = findTool(id);
    assert.ok(tool && tool.kind !== "composite", `${id} is no tool there is`);
    const outputs: readonly OutputPort[] = tool.outputs;
    assert.ok(extras.length > 0, id);
    assert.equal(new Set(extras.map((extra) => extra.port)).size, extras.length, id);
    for (const extra of extras) {
      const port = outputs.find((candidate) => candidate.id === extra.port);
      assert.ok(port, `${id} has no port ${extra.port}`);
      assert.equal(port.kind, "file", `${id} ${extra.port}`);
      assert.notEqual(port.notImage, true, `${id} ${extra.port}`);
      assert.notEqual(extra.port, outputs[0]?.id, `${id}: ${extra.port} is its result`);
    }
    // what is left is the result alone
    assert.equal(outputs.length, extras.length + 1, id);
  }
});

test("the stars of a star remover are sky as the image is; a stack's rejection maps are maps", () => {
  assert.deepEqual(extraOutputs("tool_app_stack"), [
    { port: "out_rejection_low", kind: "unknown", made: "read" },
    { port: "out_rejection_high", kind: "unknown", made: "read" },
  ]);
  assert.deepEqual(extraOutputs("tool_app_starxterminator"), [{ port: "out_stars", kind: "image", made: "read" }]);
  assert.deepEqual(extraOutputs("tool_siril_starnet"), [
    { port: "out_stars", kind: "image", made: "read" },
    { port: "out_stars_screen", kind: "image", made: "read" },
  ]);
  assert.deepEqual(
    extraOutputs("tool_app_reducestars").map((extra) => [extra.port, extra.kind, extra.made]),
    [
      ["out_starless", "image", "always"],
      ["out_stars", "image", "always"],
      ["out_stars_reduced", "image", "always"],
    ],
  );
  assert.equal(isMaskOrMap("tool_app_stack", "out_rejection_low"), true);
  assert.equal(isMaskOrMap("tool_app_stack", "out_rejection_high"), true);
  assert.equal(isMaskOrMap("tool_app_stack", "out_image"), false);
  assert.equal(isMaskOrMap("tool_siril_starnet", "out_stars"), false);
  assert.equal(isMaskOrMap("tool_app_starxterminator", "out_stars"), false);
  assert.equal(isMaskOrMap("tool_app_lightnessmask", "out_image"), false); // (a result, not an extra: linearity.ts says what it is)
});

test("a tool with no extra outputs has none, whatever it is called", () => {
  assert.deepEqual(extraOutputs("tool_siril_ght"), []);
  assert.deepEqual(extraOutputs("tool_app_files"), []);
  assert.deepEqual(extraOutputs("tool_siril_nosuchcommand"), []);
  // (a name every object has is no tool)
  assert.deepEqual(extraOutputs("constructor"), []);
  assert.deepEqual(extraOutputs("toString"), []);
  assert.deepEqual(extrasMade("constructor", ["out_stars"]), []);
  assert.equal(isMaskOrMap("hasOwnProperty", "out_image"), false);
  // and most tools have none
  const withExtras = allTools()
    .map((tool) => tool.id)
    .filter((id) => extraOutputs(id).length > 0);
  assert.deepEqual(withExtras.sort(), Object.keys(EXTRA_OUTPUTS).sort());
});

test("an extra is made on every run, or only while a line leaves its port", () => {
  const ports = (made: readonly { port: string }[]) => made.map((extra) => extra.port);
  // nothing read: only what the tool makes anyway
  assert.deepEqual(ports(extrasMade("tool_app_stack", [])), []);
  assert.deepEqual(ports(extrasMade("tool_app_starxterminator", [])), []);
  assert.deepEqual(ports(extrasMade("tool_siril_starnet", [])), []);
  assert.deepEqual(ports(extrasMade("tool_app_reducestars", [])), ["out_starless", "out_stars", "out_stars_reduced"]);
  // a line from the result makes nothing more
  assert.deepEqual(ports(extrasMade("tool_app_stack", ["out_image"])), []);
  assert.deepEqual(ports(extrasMade("tool_app_starxterminator", ["out_image"])), []);
  // a line from the port: that one, in the order of the table whatever the order of the lines
  assert.deepEqual(ports(extrasMade("tool_app_stack", ["out_rejection_high", "out_image"])), ["out_rejection_high"]);
  assert.deepEqual(ports(extrasMade("tool_app_stack", ["out_rejection_high", "out_rejection_low"])), [
    "out_rejection_low",
    "out_rejection_high",
  ]);
  assert.deepEqual(ports(extrasMade("tool_app_starxterminator", ["out_stars"])), ["out_stars"]);
  assert.deepEqual(ports(extrasMade("tool_siril_starnet", ["out_stars_screen"])), ["out_stars_screen"]);
  // what is made always is made once, read or not
  assert.deepEqual(ports(extrasMade("tool_app_reducestars", ["out_stars", "out_image"])), [
    "out_starless",
    "out_stars",
    "out_stars_reduced",
  ]);
  // a port the tool has not got is nothing
  assert.deepEqual(ports(extrasMade("tool_app_stack", ["out_model"])), []);
});

test("a picture a real preview shows of a second image is of an extra output of its tool", () => {
  for (const [id, spec] of Object.entries(REAL_PREVIEWS)) {
    for (const picture of spec.pictures ?? []) {
      assert.ok(
        extraOutputs(id).some((extra) => extra.port === picture.port),
        `${id} previews ${picture.port}, which is no extra output of it`,
      );
    }
  }
});
