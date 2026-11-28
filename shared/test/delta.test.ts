import assert from "node:assert/strict";
import { test } from "node:test";
import { applyPatch, canonicalJson, diff, PatchError } from "../src/delta.ts";
import { groupSaves, isLibraryPath, libraryNameError, splitLibraryPath, type SaveInfo } from "../src/workflow/library.ts";

test("a patch holds only what changed, and applying it gives the new document without touching the old", () => {
  const before = {
    title: "A",
    graph: { nodes: { node_1: { tool: "x", params: { list: [1, 2], q: 90 } }, node_2: { tool: "y" } } },
    rows: ["row_1"],
  };
  const after = {
    title: "A",
    graph: { nodes: { node_1: { tool: "x", params: { list: [1, 2, 3], q: 90 } }, node_3: { tool: "z" } } },
    rows: ["row_1"],
  };
  const frozen = JSON.stringify(before);
  const patch = diff(before, after);
  assert.deepEqual(patch, [
    { path: ["graph", "nodes", "node_2"], remove: true, value: undefined },
    { path: ["graph", "nodes", "node_1", "params", "list"], remove: undefined, value: [1, 2, 3] },
    { path: ["graph", "nodes", "node_3"], remove: undefined, value: { tool: "z" } },
  ]);
  // as it comes back from a file
  const stored: unknown = JSON.parse(JSON.stringify(patch));
  assert.deepEqual(applyPatch(before, stored as typeof patch), after);
  assert.equal(JSON.stringify(before), frozen);
  assert.deepEqual(diff(after, JSON.parse(JSON.stringify(after))), []);
});

test("a document that is not an object, or becomes something else, is replaced whole", () => {
  assert.deepEqual(applyPatch("text", diff("text", { a: 1 })), { a: 1 });
  assert.deepEqual(applyPatch({ a: { b: 1 } }, diff({ a: { b: 1 } }, { a: [1] })), { a: [1] });
});

test("a patch that does not fit is refused, and odd keys stay plain data", () => {
  assert.throws(() => applyPatch({ a: 1 }, [{ path: ["b"], remove: true, value: undefined }]), PatchError);
  assert.throws(() => applyPatch({ a: 1 }, [{ path: ["a", "b"], remove: undefined, value: 1 }]), PatchError);
  const patched = applyPatch({}, [{ path: ["__proto__"], remove: undefined, value: { polluted: true } }]);
  assert.equal(Object.getPrototypeOf(patched), Object.prototype);
  assert.equal(({} as Record<string, unknown>)["polluted"], undefined);
});

test("canonical JSON does not depend on the order of keys", () => {
  assert.equal(canonicalJson({ b: [{ d: 1, c: null }], a: "x" }), canonicalJson({ a: "x", b: [{ c: null, d: 1 }] }));
  assert.equal(canonicalJson({ b: 1, a: undefined }), '{"b":1}');
});

test("library names are file names, and paths are made of them", () => {
  assert.equal(libraryNameError("Wizard Nebula SHO (2026)"), undefined);
  for (const bad of ["", " ", ".hidden", "a/b", "a\\b", "..", "x.", " x", "what?"]) assert.notEqual(libraryNameError(bad), undefined, bad);
  assert.ok(isLibraryPath("Nebulae/Wizard SHO"));
  assert.ok(isLibraryPath(""));
  assert.ok(!isLibraryPath("Nebulae/../../etc"));
  assert.ok(!isLibraryPath("/Nebulae"));
  assert.deepEqual(splitLibraryPath("a/b/c"), { parent: "a/b", name: "c" });
  assert.deepEqual(splitLibraryPath("c"), { parent: "", name: "c" });
});

test("saves are grouped until a pause of two minutes or twenty of them", () => {
  const at = (...times: number[]): SaveInfo[] => times.map((time, version) => ({ version, time, label: "", source: undefined }));
  const sizes = (saves: SaveInfo[]) => groupSaves(saves).map((group) => group.length);
  assert.deepEqual(sizes(at(0, 1000, 60_000, 179_999, 300_000, 301_000)), [4, 2]);
  // a pause is measured from the save before, not from the start of the group
  assert.deepEqual(sizes(at(0, 100_000, 200_000, 300_000)), [4]);
  assert.deepEqual(sizes(at(...Array.from({ length: 45 }, (_, i) => i * 1000))), [20, 20, 5]);
  assert.deepEqual(groupSaves([]), []);
  // nor are the saves of different hands ever one entry: the user's, an assistant's, another assistant's
  const by = (...agents: (string | null | undefined)[]): SaveInfo[] =>
    agents.map((agent, version) => ({
      version,
      time: version * 1000,
      label: "",
      source: agent === undefined ? undefined : { kind: "assistant" as const, agent: agent ?? undefined },
    }));
  assert.deepEqual(sizes(by(undefined, undefined, "claude", "claude", undefined, "claude", "gpt", null, null)), [2, 2, 1, 1, 1, 2]);
});

test("a key that holds undefined is absent: it is neither removed nor does it make a difference", () => {
  const patch = diff({ a: { b: undefined, c: 1 } }, { a: { c: 1 } });
  assert.deepEqual(patch, []);
  assert.deepEqual(applyPatch({ a: { c: 1 } }, diff({ a: { b: undefined, c: 1 } }, { a: { c: 2 } })), { a: { c: 2 } });
});
