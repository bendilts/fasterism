import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { finalCandidates } from "@fasterism/shared/execution/final";
import { addStep as addStepOfSpan, connect, type NewStep } from "@fasterism/shared/workflow/edit";
import { emptyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import { StepStatuses } from "../src/engine/statuses.ts";
import { createInLibrary, openWorkflow, saveLibraryWorkflow } from "../src/library.ts";
import { libraryOutputs, libraryPictures } from "../src/librarypictures.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const home = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-pictures-")));
const previews = join(home, ".fasterism", "previews");
const id = (digit: string): string => digit.repeat(64);

/** A picture as the engine leaves one: the JPEG, and what was decided of its image. */
function picture(digit: string): void {
  mkdirSync(previews, { recursive: true });
  writeFileSync(join(previews, `${id(digit)}.jpg`), "");
  writeFileSync(join(previews, `${id(digit)}.json`), JSON.stringify({ linear: false }));
}

// Pick → Plate solve → JPEG
function chain(): Workflow {
  let workflow: Workflow = emptyWorkflow();
  // sound: an edit gives a valid workflow, here not read-only
  for (const [column, tool] of (["tool_app_pick", "tool_siril_platesolve", "tool_app_jpeg"] as const).entries())
    workflow = addStep(tool, { column, row: 0 })(workflow).workflow as Workflow;
  workflow = connect({ node: "node_1", port: "out_image" }, { node: "node_2", port: "in_image" })(workflow).workflow as Workflow;
  return connect({ node: "node_2", port: "out_image" }, { node: "node_3", port: "in_image" })(workflow).workflow as Workflow;
}

test("a workflow is pictured by its JPEG, or else by the image furthest along that it has generated and that is still there", async () => {
  const statuses = new StepStatuses(() => Promise.resolve(home));
  for (const path of ["Done", "Nebulae/Half", "Never"]) {
    await createInLibrary(home, "workflow", path);
    await saveLibraryWorkflow(home, path, chain(), "Add", (await openWorkflow(home, path)).revision);
  }
  await createInLibrary(home, "workflow", "Empty");
  writeFileSync(join(home, "Workflows", "Broken.workflow"), "{ nope");

  // the three are the same steps, so told apart only by what is remembered of them: nothing yet
  assert.deepEqual(await libraryPictures(home, statuses), {});

  const [jpeg, solve, pick] = finalCandidates(chain());
  assert.ok(jpeg && solve && pick);
  const done = (fingerprint: string, digit: string) =>
    statuses.record(fingerprint, { status: "completed", message: null, at: 1, images: { out_image: id(digit) } });
  await done(pick.fingerprint, "1");
  await done(solve.fingerprint, "2");
  picture("1");
  picture("2");
  const half = await libraryPictures(home, statuses);
  assert.deepEqual(half, { Done: id("2"), "Nebulae/Half": id("2"), Never: id("2") });

  await done(jpeg.fingerprint, "3");
  // (named, but its picture is not there: the next best is shown)
  assert.equal((await libraryPictures(home, statuses))["Done"], id("2"));
  picture("3");
  assert.equal((await libraryPictures(home, statuses))["Done"], id("3"));
  rmSync(join(previews, `${id("3")}.jpg`));
  rmSync(join(previews, `${id("2")}.jpg`));
  assert.equal((await libraryPictures(home, statuses))["Done"], id("1"));
});

test("the cleanup keeps what the JPEG of a workflow gave, while that is what it gives as the workflow is now", async () => {
  const own = realpathSync(mkdtempSync(join(tmpdir(), "fasterism-outputs-")));
  const statuses = new StepStatuses(() => Promise.resolve(own));
  await createInLibrary(own, "workflow", "Kept");
  await saveLibraryWorkflow(own, "Kept", chain(), "Add", (await openWorkflow(own, "Kept")).revision);
  const [jpeg, solve] = finalCandidates(chain());
  assert.ok(jpeg && solve);
  assert.deepEqual(await libraryOutputs(own, statuses), new Set());
  // (only the JPEG's: what the plate solve gave goes as any entry does)
  await statuses.record(solve.fingerprint, { status: "completed", message: null, at: 1, outputs: `${id("4")}.abc` });
  await statuses.record(jpeg.fingerprint, { status: "cached", message: null, at: 2, outputs: `${id("5")}.abc` });
  assert.deepEqual(await libraryOutputs(own, statuses), new Set([id("5")]));
  // the last attempt failed: what it gave before is no longer what it gives
  await statuses.record(jpeg.fingerprint, { status: "error", message: "no", at: 3 });
  assert.deepEqual(await libraryOutputs(own, statuses), new Set());
  // nor does a workflow that is no longer in the library
  await statuses.record(jpeg.fingerprint, { status: "completed", message: null, at: 4, outputs: `${id("6")}.abc` });
  assert.deepEqual(await libraryOutputs(own, statuses), new Set([id("6")]));
  rmSync(join(own, "Workflows", "Kept.workflow"));
  assert.deepEqual(await libraryOutputs(own, statuses), new Set());
});
