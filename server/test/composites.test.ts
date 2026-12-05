import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compositeFile, compositeFrom, compositesIn, serializeComposite } from "@fasterism/shared/workflow/composites";
import { addStep as addStepOfSpan, setParam, type NewStep } from "@fasterism/shared/workflow/edit";
import type { CompositeStep } from "@fasterism/shared/workflow/graph";
import { ValidationError } from "@fasterism/shared/validator";
import { emptyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import {
  compositeDownload,
  compositeSteps,
  createCompositeFolder,
  deleteComposite,
  listComposites,
  emptyCompositeTrash,
  moveComposite,
  restoreComposite,
  saveComposite,
  setCompositeGuidance,
  trashComposite,
} from "../src/composites.ts";
import { LibraryError } from "../src/library.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const pathsIn = (folder: Parameters<typeof compositesIn>[0]): string[] => compositesIn(folder).map(({ path }) => path);

const newHome = (): string => realpathSync(mkdtempSync(join(tmpdir(), "fasterism-composites-")));
const status = (expected: number) => (err: unknown) => err instanceof LibraryError && err.status === expected;

/** A composite step with one JPEG step inside. */
function composite(quality = 90, label?: string): CompositeStep {
  // sound: an edit gives a valid workflow, here not read-only
  let inside = addStep("tool_app_jpeg", { column: 0, row: 0 })(emptyWorkflow()).workflow as Workflow;
  inside = setParam("node_1", "quality", quality)(inside).workflow as Workflow;
  const step: CompositeStep = { tool: "tool_app_composite", params: { graph: inside.graph, layout: inside.layout, promoted: [] } };
  return label === undefined ? step : { ...step, label };
}

test("a composite file holds the step, named as the file is, and is checked when it is read", () => {
  const text = serializeComposite(composite(80, "Old name"), "Finish");
  const read = compositeFrom(JSON.parse(text), "Finish");
  assert.deepEqual(read, { ...composite(80), label: "Finish" });
  // whatever the file is called now is the composite's name
  assert.equal(compositeFrom(JSON.parse(text), "Renamed").label, "Renamed");

  assert.throws(() => compositeFrom({}, "X"), ValidationError);
  assert.throws(() => compositeFrom({ ...compositeFile(composite(), "X"), format: "fasterism/workflow" }, "X"), ValidationError);
  // a step of a tool there is not
  const foreign = JSON.parse(text.replaceAll("tool_app_jpeg", "tool_siril_nosuchcommand")) as unknown;
  assert.throws(() => compositeFrom(foreign, "X"), /is not a tool there is/);

  // a setting a tool gained since the file was written is at its default
  const file = compositeFile(composite(80), "Finish");
  const jpeg = file.step.params.graph.nodes["node_1"];
  assert.ok(jpeg);
  const { quality: _quality, ...older } = jpeg.params as Record<string, unknown>;
  const before = {
    ...file,
    step: { ...file.step, params: { ...file.step.params, graph: { nodes: { node_1: { ...jpeg, params: older } }, edges: {} } } },
  };
  assert.deepEqual(
    compositeFrom(before, "Finish").params.graph.nodes["node_1"]?.params,
    composite(90).params.graph.nodes["node_1"]?.params,
  );
});

test("composites are saved into the Composites folder, which is made when the first one is", async () => {
  const home = newHome();
  const empty = await listComposites(home);
  assert.equal(empty.directory, join(home, "Composites"));
  assert.deepEqual(empty.root, { name: "", path: "", folders: [], composites: [] });
  assert.equal(existsSync(join(home, "Composites")), false);

  await saveComposite(home, "Finish", compositeFile(composite(80, "something else"), "something else"), false);
  await saveComposite(home, "Stars/Shrink", compositeFile(composite(70), "Shrink"), false);
  const file = join(home, "Composites", "Finish.composite");
  assert.equal(readFileSync(file, "utf8"), serializeComposite(composite(80), "Finish"));

  const library = await listComposites(home);
  assert.deepEqual(
    compositesIn(library.root).map(({ path, problem }) => ({ path, problem })),
    [
      { path: "Finish", problem: undefined },
      { path: "Stars/Shrink", problem: undefined },
    ],
  );
  assert.deepEqual((await compositeSteps(home)).composites, [
    { name: "Finish", path: "Finish", step: { ...composite(80), label: "Finish" } },
    { name: "Shrink", path: "Stars/Shrink", step: { ...composite(70), label: "Shrink" } },
  ]);

  // one that is there is replaced only when that is asked for
  await assert.rejects(saveComposite(home, "Finish", compositeFile(composite(10), "Finish"), false), status(409));
  assert.equal(readFileSync(file, "utf8"), serializeComposite(composite(80), "Finish"));
  await saveComposite(home, "Finish", compositeFile(composite(10), "Finish"), true);
  assert.equal(readFileSync(file, "utf8"), serializeComposite(composite(10), "Finish"));

  // what is no composite is not written, and nothing outside the folder can be named
  await assert.rejects(saveComposite(home, "Nope", { format: "fasterism/workflow" }, false), status(422));
  assert.equal(existsSync(join(home, "Composites", "Nope.composite")), false);
  await assert.rejects(saveComposite(home, "../Outside", compositeFile(composite(), "x"), false), status(400));
  await assert.rejects(saveComposite(home, "", compositeFile(composite(), "x"), false), status(400));
});

test("a file put there by other means is a saved composite, and one that cannot be used is listed with why", async () => {
  const home = newHome();
  mkdirSync(join(home, "Composites", "From a friend"), { recursive: true });
  writeFileSync(join(home, "Composites", "From a friend", "Theirs.composite"), serializeComposite(composite(55), "As they called it"));
  writeFileSync(join(home, "Composites", "Broken.composite"), "{ nope");
  writeFileSync(join(home, "Composites", "Other.composite"), JSON.stringify({ format: "fasterism/composite", version: 1 }));
  writeFileSync(join(home, "Composites", "notes.txt"), "not listed");

  const library = await listComposites(home);
  assert.deepEqual(
    library.root.composites.map(({ name }) => name),
    ["Broken", "Other"],
  );
  assert.equal(library.root.composites[0]?.problem, "the file is not JSON");
  assert.match(library.root.composites[1]?.problem ?? "", /composite\.step/);
  assert.deepEqual((await compositeSteps(home)).composites, [
    { name: "Theirs", path: "From a friend/Theirs", step: { ...composite(55), label: "Theirs" } },
  ]);

  // a file is downloaded as it is, usable or not
  assert.deepEqual(await compositeDownload(home, "Broken"), { fileName: "Broken.composite", text: "{ nope" });
  await assert.rejects(compositeDownload(home, "Gone"), status(404));
});

test("a composite's file says when to use it: kept as it is saved, changed in place, and gone with nothing said", async () => {
  const home = newHome();
  const file = join(home, "Composites", "Finish.composite");
  // as a file from elsewhere has it, with the space around it gone
  await saveComposite(
    home,
    "Finish",
    { ...compositeFile(composite(80), "Finish"), guidance: "  After the stretch.\nNot on a linear image.  " },
    false,
  );
  assert.equal((JSON.parse(readFileSync(file, "utf8")) as { guidance: string }).guidance, "After the stretch.\nNot on a linear image.");
  assert.equal((await listComposites(home)).root.composites[0]?.guidance, "After the stretch.\nNot on a linear image.");
  assert.equal((await compositeSteps(home)).composites[0]?.guidance, "After the stretch.\nNot on a linear image.");

  await setCompositeGuidance(home, "Finish", "Only for colour images.");
  const changed = JSON.parse(readFileSync(file, "utf8")) as { guidance: string };
  assert.equal(changed.guidance, "Only for colour images.");
  // (the step is as it was)
  assert.deepEqual(compositeFrom(changed, "Finish"), compositeFrom(compositeFile(composite(80), "Finish"), "Finish"));

  await setCompositeGuidance(home, "Finish", "   ");
  assert.ok(!("guidance" in (JSON.parse(readFileSync(file, "utf8")) as object)));
  assert.equal((await listComposites(home)).root.composites[0]?.guidance, undefined);

  // a save over it says what the new file says: nothing, here
  await setCompositeGuidance(home, "Finish", "Words.");
  await saveComposite(home, "Finish", compositeFile(composite(70), "Finish"), true);
  assert.equal((await listComposites(home)).root.composites[0]?.guidance, undefined);

  await assert.rejects(setCompositeGuidance(home, "None", "x"), status(404));
  writeFileSync(join(home, "Composites", "Broken.composite"), "{");
  await assert.rejects(setCompositeGuidance(home, "Broken", "x"), status(422));
  assert.equal(readFileSync(join(home, "Composites", "Broken.composite"), "utf8"), "{");
});

test("composites and their folders are renamed, moved and deleted", async () => {
  const home = newHome();
  await saveComposite(home, "Finish", compositeFile(composite(), "Finish"), false);
  await saveComposite(home, "Other", compositeFile(composite(), "Other"), false);
  await createCompositeFolder(home, "Stars/Small");
  await assert.rejects(createCompositeFolder(home, "Stars"), status(409));

  await moveComposite(home, "composite", "Finish", "Stars/Small/Final touches");
  assert.equal(existsSync(join(home, "Composites", "Stars", "Small", "Final touches.composite")), true);
  assert.equal((await compositeSteps(home)).composites[1]?.step.label, "Final touches");
  await assert.rejects(moveComposite(home, "composite", "Finish", "Elsewhere"), status(404));
  await assert.rejects(moveComposite(home, "composite", "Other", "Stars/Small/Final touches"), status(409));
  await assert.rejects(moveComposite(home, "folder", "Stars", "Stars/Small/Stars"), status(400));
  // a folder is not moved or deleted as a composite, nor the other way round
  await assert.rejects(moveComposite(home, "composite", "Stars", "Elsewhere"), status(404));
  await assert.rejects(deleteComposite(home, "folder", "Other"), status(404));

  await moveComposite(home, "folder", "Stars/Small", "Small");
  const library = await listComposites(home);
  assert.deepEqual(
    compositesIn(library.root).map(({ path }) => path),
    ["Other", "Small/Final touches"],
  );

  // a folder is deleted only when it is empty
  await assert.rejects(deleteComposite(home, "folder", "Small"), status(409));
  await assert.rejects(deleteComposite(home, "composite", "Small/Final touches"), status(400)); // (not in the trash)
  await trashComposite(home, "Small/Final touches");
  await deleteComposite(home, "folder", "Small");
  await deleteComposite(home, "folder", "Stars");
  await assert.rejects(deleteComposite(home, "composite", "Small/Final touches"), status(404));
  assert.deepEqual(
    compositesIn((await listComposites(home)).root).map(({ path }) => path),
    ["Other"],
  );
});

test("a deleted composite goes to the trash under its path, is offered as a step no more, and can be restored", async () => {
  const home = newHome();
  await saveComposite(home, "Stars/Finish", compositeFile(composite(), "Finish"), false);
  await saveComposite(home, "Other", compositeFile(composite(), "Other"), false);
  assert.deepEqual((await listComposites(home)).trash, { name: "Trash", path: "Trash", folders: [], composites: [] });

  assert.equal(await trashComposite(home, "Stars/Finish"), "Trash/Stars/Finish");
  let library = await listComposites(home);
  assert.deepEqual(pathsIn(library.root), ["Other"]);
  assert.deepEqual(pathsIn(library.trash), ["Trash/Stars/Finish"]);
  assert.deepEqual(
    (await compositeSteps(home)).composites.map(({ path }) => path),
    ["Other"],
  );
  // another of that name deleted too: beside it, by another name
  await saveComposite(home, "Stars/Finish", compositeFile(composite(70), "Finish"), false);
  assert.equal(await trashComposite(home, "Stars/Finish"), "Trash/Stars/Finish (2)");

  // restored where it was, or beside what is there meanwhile; the folders of the trash it leaves empty go
  await saveComposite(home, "Stars/Finish", compositeFile(composite(60), "Finish"), false);
  assert.equal(await restoreComposite(home, "Trash/Stars/Finish (2)"), "Stars/Finish (2)");
  assert.equal(await restoreComposite(home, "Trash/Stars/Finish"), "Stars/Finish (3)");
  library = await listComposites(home);
  assert.deepEqual(library.trash.folders, []);
  assert.equal(existsSync(join(home, "Composites", "Trash")), true);
  assert.deepEqual(pathsIn(library.root), ["Other", "Stars/Finish", "Stars/Finish (2)", "Stars/Finish (3)"]);

  // nothing goes into the trash or out of it but by being deleted and restored, and the trash itself stays
  await assert.rejects(restoreComposite(home, "Other"), status(400));
  await assert.rejects(trashComposite(home, "Nothing"), status(404));
  await assert.rejects(moveComposite(home, "composite", "Other", "Trash/Other"), status(400));
  await assert.rejects(saveComposite(home, "Trash/New", compositeFile(composite(), "New"), false), status(400));
  await assert.rejects(createCompositeFolder(home, "Trash/Folder"), status(400));
  await assert.rejects(moveComposite(home, "folder", "Trash", "Bin"), status(400));
  await assert.rejects(deleteComposite(home, "folder", "Trash"), status(400));
  await trashComposite(home, "Other");
  await assert.rejects(moveComposite(home, "composite", "Trash/Other", "Other"), status(400));
  // within the trash, it can be renamed
  await moveComposite(home, "composite", "Trash/Other", "Trash/Another");
  assert.deepEqual(pathsIn((await listComposites(home)).trash), ["Trash/Another"]);
});

test("emptying the trash deletes every composite in it for good, and the folders that leaves empty, but nothing else", async () => {
  const home = newHome();
  await saveComposite(home, "A/B/One", compositeFile(composite(), "One"), false);
  await saveComposite(home, "C/Two", compositeFile(composite(), "Two"), false);
  await saveComposite(home, "Three", compositeFile(composite(), "Three"), false);
  await trashComposite(home, "A/B/One");
  await trashComposite(home, "C/Two");
  await trashComposite(home, "Three");
  writeFileSync(join(home, "Composites", "Trash", "C", "notes.txt"), "mine");

  await emptyCompositeTrash(home);
  const library = await listComposites(home);
  assert.deepEqual(pathsIn(library.trash), []);
  assert.deepEqual(
    library.trash.folders.map(({ path }) => path),
    ["Trash/C"],
  );
  assert.equal(readFileSync(join(home, "Composites", "Trash", "C", "notes.txt"), "utf8"), "mine");
  assert.equal(existsSync(join(home, "Composites", "Trash", "A")), false);
});
