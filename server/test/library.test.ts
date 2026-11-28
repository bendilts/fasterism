import assert from "node:assert/strict";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { addStep as addStepOfSpan, setParam, type NewStep } from "@fasterism/shared/workflow/edit";
import { workflowsIn } from "@fasterism/shared/workflow/library";
import { emptyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import {
  createInLibrary,
  deleteFromLibrary,
  LibraryError,
  listLibrary,
  moveInLibrary,
  openWorkflow,
  SaveConflictError,
  restoreFromLibrary,
  saveLibraryWorkflow,
  emptyTrash,
  trashInLibrary,
  workflowHistory,
  workflowVersion,
} from "../src/library.ts";
import {
  appendVersion,
  FOUND_LABELS,
  HistoryError,
  historyEnd,
  KEYFRAME_EVERY,
  listVersions,
  readVersion,
} from "../src/workflowhistory.ts";

// The steps here are one row tall, whatever their tools would be given (workflow/span.ts): this is about where steps go.
type OneRow = { column: number; row: number };
const addStep = (step: NewStep, at: OneRow) => addStepOfSpan(step, at, 1);

const newHome = (): string => realpathSync(mkdtempSync(join(tmpdir(), "fasterism-library-")));
const status = (expected: number) => (err: unknown) => err instanceof LibraryError && err.status === expected;

function withFiles(title: string, quality = 90): Workflow {
  let workflow: Workflow = { ...emptyWorkflow(), title };
  // sound: an edit gives a valid workflow, here not read-only
  workflow = addStep("tool_app_jpeg", { column: 0, row: 0 })(workflow).workflow as Workflow;
  return setParam("node_1", "quality", quality)(workflow).workflow as Workflow;
}

test("the library is the Workflows folder: created when listed, workflows named by their files", async () => {
  const home = newHome();
  const empty = await listLibrary(home);
  assert.equal(empty.directory, join(home, "Workflows"));
  assert.deepEqual(empty.root, { name: "", path: "", folders: [], workflows: [] });

  await createInLibrary(home, "workflow", "Nebulae/Emission/Wizard SHO");
  await createInLibrary(home, "workflow", "M31");
  await createInLibrary(home, "folder", "Empty");
  writeFileSync(join(home, "Workflows", "notes.txt"), "not a workflow");
  const { root } = await listLibrary(home);
  assert.deepEqual(
    root.folders.map((folder) => folder.path),
    ["Empty", "Nebulae"],
  );
  assert.deepEqual(
    workflowsIn(root).map((workflow) => workflow.path),
    ["M31", "Nebulae/Emission/Wizard SHO"],
  );
  assert.ok(existsSync(join(home, "Workflows", "Nebulae", "Emission", "Wizard SHO.workflow")));

  // the title is the name, whatever the file says
  assert.equal((await openWorkflow(home, "Nebulae/Emission/Wizard SHO")).workflow.title, "Wizard SHO");
  renameSync(join(home, "Workflows", "M31.workflow"), join(home, "Workflows", "Andromeda.workflow"));
  assert.equal((await openWorkflow(home, "Andromeda")).workflow.title, "Andromeda");

  await assert.rejects(createInLibrary(home, "workflow", "Andromeda"), status(409));
  await assert.rejects(openWorkflow(home, "Nowhere"), status(404));
  await assert.rejects(openWorkflow(home, "../outside"), status(400));
  await assert.rejects(createInLibrary(home, "workflow", ".history/x"), status(400));
});

test("every save replaces the file and is a version of the history that can be read back", async () => {
  const home = newHome();
  await createInLibrary(home, "workflow", "W", 1000);
  assert.equal((await openWorkflow(home, "W")).revision, 1);
  const versions = [emptyWorkflow(), withFiles("ignored", 10), withFiles("W", 20), withFiles("W", 30)];
  const [, second = emptyWorkflow(), third = emptyWorkflow(), fourth = emptyWorkflow()] = versions;
  assert.deepEqual(await saveLibraryWorkflow(home, "W", second, "Add JPEG", 1, 2000), {
    saves: [{ version: 1, time: 2000, label: "Add JPEG" }],
    revision: 2,
  });
  await saveLibraryWorkflow(home, "W", third, "Change Quality", 2, 3000);
  // the same content again adds nothing, and the revision stays
  assert.deepEqual(await saveLibraryWorkflow(home, "W", third, "Nothing", 3, 3500), { saves: [], revision: 3 });
  await saveLibraryWorkflow(home, "W", fourth, "Change Quality", 3, 4000);

  const opened = await openWorkflow(home, "W");
  assert.deepEqual(opened.workflow, fourth);
  assert.equal(opened.revision, 4);
  assert.deepEqual(await workflowHistory(home, "W"), [
    { version: 0, time: 1000, label: "Create" },
    { version: 1, time: 2000, label: "Add JPEG" },
    { version: 2, time: 3000, label: "Change Quality" },
    { version: 3, time: 4000, label: "Change Quality" },
  ]);
  for (const [version, workflow] of versions.entries()) {
    assert.deepEqual((await workflowVersion(home, "W", version)).workflow, { ...workflow, title: "W" });
  }
  await assert.rejects(workflowVersion(home, "W", 4), status(404));
  await assert.rejects(saveLibraryWorkflow(home, "Gone", emptyWorkflow(), "x", 0), status(404));

  // only the first is a whole copy: the others are patches
  const lines = readFileSync(join(home, "Workflows", ".history", "W.workflow.history"), "utf8")
    .trim()
    .split("\n");
  assert.equal(lines.length, 5);
  assert.deepEqual(
    lines.slice(1).map((line) => line.includes('"full"')),
    [true, false, false, false],
  );
  assert.ok((lines[3] ?? "").length < 200, "a changed setting is a small patch");
});

test("a save made to a revision that is no longer the latest is refused, and writes nothing", async () => {
  const home = newHome();
  await createInLibrary(home, "workflow", "W", 1000);
  // two windows open the workflow at revision 1; the first saves
  await saveLibraryWorkflow(home, "W", withFiles("W", 10), "Add JPEG", 1, 2000);
  await assert.rejects(saveLibraryWorkflow(home, "W", withFiles("W", 99), "Add JPEG", 1, 3000), status(409));
  assert.deepEqual((await openWorkflow(home, "W")).workflow, withFiles("W", 10));
  assert.equal((await workflowHistory(home, "W")).length, 2);
  // having read it again, the second can
  assert.equal((await saveLibraryWorkflow(home, "W", withFiles("W", 99), "Change Quality", 2, 4000)).revision, 3);
});

test("a file changed by other means is a conflict for who had it open, and a version of the history once opened again", async () => {
  const home = newHome();
  await createInLibrary(home, "workflow", "W", 1000);
  const file = join(home, "Workflows", "W.workflow");
  writeFileSync(file, JSON.stringify(withFiles("W", 55)));
  await assert.rejects(saveLibraryWorkflow(home, "W", withFiles("W", 60), "Change Quality", 1, 5000), status(409));
  const opened = await openWorkflow(home, "W");
  assert.deepEqual(opened.workflow, withFiles("W", 55));
  assert.equal(opened.revision, 2);
  await saveLibraryWorkflow(home, "W", withFiles("W", 60), "Change Quality", 2, 6000);
  assert.deepEqual(
    (await workflowHistory(home, "W")).map((save) => save.label),
    ["Create", "Changed outside Fasterism", "Change Quality"],
  );
  assert.deepEqual((await workflowVersion(home, "W", 1)).workflow, withFiles("W", 55));
  assert.deepEqual((await workflowVersion(home, "W", 2)).workflow, withFiles("W", 60));

  // a workflow file put there by hand has no history until it is opened
  writeFileSync(join(home, "Workflows", "Copied.workflow"), JSON.stringify(withFiles("x", 5)));
  assert.equal((await openWorkflow(home, "Copied")).revision, 1);
  assert.deepEqual(
    (await workflowHistory(home, "Copied")).map((save) => save.label),
    ["Before its history was kept"],
  );
});

test("a long history keeps whole copies at intervals, and survives a write that was cut short", async () => {
  const path = join(newHome(), "deep", "x.workflow.history");
  let previous: unknown;
  const count = KEYFRAME_EVERY * 2 + 5;
  for (let i = 0; i < count; i++) {
    const document = { n: i, big: { keep: "x".repeat(500) } };
    await appendVersion(path, {
      document,
      label: `save ${i}`,
      time: i,
      replaces: previous === undefined ? undefined : { document: previous, time: i },
    });
    previous = document;
  }
  const lines = readFileSync(path, "utf8").trim().split("\n").slice(1);
  assert.deepEqual(
    lines.flatMap((line, index) => (line.includes('"full"') ? [index] : [])),
    [0, KEYFRAME_EVERY, KEYFRAME_EVERY * 2],
  );
  assert.deepEqual(await readVersion(path, KEYFRAME_EVERY + 7), { n: KEYFRAME_EVERY + 7, big: { keep: "x".repeat(500) } });
  assert.equal((await listVersions(path)).length, count);

  appendFileSync(path, '{"time":1,"label":"torn","ha');
  assert.equal((await listVersions(path)).length, count);
  const added = await appendVersion(path, { document: { n: -1 }, label: "after", time: 9, replaces: { document: previous, time: 9 } });
  assert.deepEqual(added, [{ version: count, time: 9, label: "after" }]);
  assert.deepEqual(await readVersion(path, count), { n: -1 });
});

test("moving and renaming take the history along; deleting removes it", async () => {
  const home = newHome();
  await createInLibrary(home, "workflow", "A/One", 1000);
  await saveLibraryWorkflow(home, "A/One", withFiles("One"), "Add JPEG", 1, 2000);
  await createInLibrary(home, "workflow", "Two");

  await moveInLibrary(home, "workflow", "A/One", "B/C/Uno");
  assert.equal((await openWorkflow(home, "B/C/Uno")).workflow.title, "Uno");
  assert.equal((await workflowHistory(home, "B/C/Uno")).length, 2);
  await assert.rejects(openWorkflow(home, "A/One"), status(404));
  // and the chain goes on where it is now
  assert.equal((await saveLibraryWorkflow(home, "B/C/Uno", withFiles("Uno", 5), "Change Quality", 2, 3000)).saves.length, 1);

  await assert.rejects(moveInLibrary(home, "workflow", "B/C/Uno", "Two"), status(409));
  await assert.rejects(moveInLibrary(home, "workflow", "Nope", "Three"), status(404));
  await assert.rejects(moveInLibrary(home, "folder", "B", "B/C/B"), status(400));

  // a folder moves with everything in it
  await moveInLibrary(home, "folder", "B", "A/B");
  assert.equal((await workflowHistory(home, "A/B/C/Uno")).length, 3);
  assert.deepEqual((await workflowVersion(home, "A/B/C/Uno", 1)).workflow, withFiles("Uno"));

  await assert.rejects(deleteFromLibrary(home, "folder", "A"), status(409));
  await assert.rejects(deleteFromLibrary(home, "workflow", "A/B/C/Uno"), status(400)); // the trash first
  await trashInLibrary(home, "A/B/C/Uno");
  await deleteFromLibrary(home, "workflow", "Trash/A/B/C/Uno");
  assert.deepEqual(readdirSync(join(home, "Workflows", ".history", "A", "B", "C")), []);
  assert.deepEqual(readdirSync(join(home, "Workflows", ".history", "Trash", "A", "B", "C")), []);
  // what the library does not show is still in the folder, and is not deleted unseen
  mkdirSync(join(home, "Workflows", "A", "B", "C", ".cache"));
  await assert.rejects(deleteFromLibrary(home, "folder", "A/B/C"), (err) => status(409)(err) && /“\.cache”/.test(String(err)));
  assert.ok(existsSync(join(home, "Workflows", "A", "B", "C", ".cache")));
  rmSync(join(home, "Workflows", "A", "B", "C", ".cache"), { recursive: true });
  await deleteFromLibrary(home, "folder", "A/B/C");
  assert.ok(!existsSync(join(home, "Workflows", ".history", "A", "B", "C")), "the folder's histories go with it");
  await deleteFromLibrary(home, "folder", "A/B");
  await deleteFromLibrary(home, "folder", "A");
  assert.deepEqual(
    workflowsIn((await listLibrary(home)).root).map((workflow) => workflow.path),
    ["Two"],
  );
  assert.deepEqual((await listLibrary(home)).root.folders, []);
});

test("a deleted workflow goes to the trash under its path, with its history, and comes back from it", async () => {
  const home = newHome();
  await createInLibrary(home, "workflow", "Nebulae/Wizard");
  await createInLibrary(home, "workflow", "M31");
  await saveLibraryWorkflow(home, "Nebulae/Wizard", withFiles("Wizard"), "Add JPEG", 1, 2000);

  assert.equal(await trashInLibrary(home, "Nebulae/Wizard"), "Trash/Nebulae/Wizard");
  let library = await listLibrary(home);
  assert.deepEqual(
    workflowsIn(library.root).map((workflow) => workflow.path),
    ["M31"],
  );
  assert.deepEqual(
    library.root.folders.map((folder) => folder.name),
    ["Nebulae"],
    "the trash is listed apart",
  );
  assert.deepEqual(
    workflowsIn(library.trash).map((workflow) => workflow.path),
    ["Trash/Nebulae/Wizard"],
  );
  assert.equal((await workflowHistory(home, "Trash/Nebulae/Wizard")).length, 2);

  // nothing is changed in the trash, nor made there, nor moved in or out but by deleting and restoring
  await assert.rejects(saveLibraryWorkflow(home, "Trash/Nebulae/Wizard", withFiles("Wizard", 3), "Change", 2), status(400));
  await assert.rejects(createInLibrary(home, "workflow", "Trash/New"), status(400));
  await assert.rejects(createInLibrary(home, "folder", "Trash"), status(400));
  await assert.rejects(moveInLibrary(home, "workflow", "M31", "Trash/M31"), status(400));
  await assert.rejects(moveInLibrary(home, "workflow", "Trash/Nebulae/Wizard", "Wizard"), status(400));
  await assert.rejects(moveInLibrary(home, "folder", "Trash", "Bin"), status(400));
  await assert.rejects(deleteFromLibrary(home, "folder", "Trash"), status(400));
  await assert.rejects(trashInLibrary(home, "Trash/Nebulae/Wizard"), status(400));
  await assert.rejects(restoreFromLibrary(home, "M31"), status(400));

  // a name taken, in the trash or out of it, is another name
  await createInLibrary(home, "workflow", "Nebulae/Wizard");
  assert.equal(await trashInLibrary(home, "Nebulae/Wizard"), "Trash/Nebulae/Wizard (2)");
  await createInLibrary(home, "workflow", "Nebulae/Wizard");
  assert.equal(await restoreFromLibrary(home, "Trash/Nebulae/Wizard"), "Nebulae/Wizard (2)");
  assert.equal((await workflowHistory(home, "Nebulae/Wizard (2)")).length, 2, "its history came back with it");
  assert.equal(await restoreFromLibrary(home, "Trash/Nebulae/Wizard (2)"), "Nebulae/Wizard (2) (2)");
  // the folders of the trash it left empty are gone, the trash itself kept
  assert.deepEqual(readdirSync(join(home, "Workflows", "Trash")), []);
  assert.deepEqual((await listLibrary(home)).trash, { name: "Trash", path: "Trash", folders: [], workflows: [] });

  // emptied: every workflow in it, and the folders that leaves empty, but not what is not a workflow
  await trashInLibrary(home, "Nebulae/Wizard");
  await trashInLibrary(home, "M31");
  mkdirSync(join(home, "Workflows", "Trash", "Notes"));
  writeFileSync(join(home, "Workflows", "Trash", "Notes", "todo.txt"), "kept");
  assert.deepEqual((await emptyTrash(home)).sort(), ["Trash/M31", "Trash/Nebulae/Wizard"]);
  library = await listLibrary(home);
  assert.deepEqual(workflowsIn(library.trash), []);
  assert.deepEqual(readdirSync(join(home, "Workflows", "Trash")), ["Notes"]);
  assert.ok(!existsSync(join(home, "Workflows", ".history", "Trash", "M31.workflow.history")));
});

test("a folder is deleted only when nothing but what file managers leave behind is in it, and says what is", async () => {
  const home = newHome();
  const folder = join(home, "Workflows", "Old");
  await createInLibrary(home, "folder", "Old");
  for (const name of ["notes.txt", "m31.jpg", ".hidden", "zeta.txt", ".DS_Store"]) writeFileSync(join(folder, name), "kept");
  mkdirSync(join(folder, ".git"));
  // the library shows none of it: the folder looks empty there
  assert.deepEqual((await listLibrary(home)).root.folders, [{ name: "Old", path: "Old", folders: [], workflows: [] }]);

  await assert.rejects(deleteFromLibrary(home, "folder", "Old"), (err) => {
    assert.ok(err instanceof LibraryError);
    assert.equal(err.status, 409);
    // up to three by name, and how many more
    assert.equal(err.message, "The folder “Old” is not empty: it has “.git”, “.hidden”, “m31.jpg” and 2 more in it.");
    return true;
  });
  assert.deepEqual(readdirSync(folder).sort(), [".DS_Store", ".git", ".hidden", "m31.jpg", "notes.txt", "zeta.txt"], "nothing was touched");

  for (const name of ["notes.txt", "m31.jpg", ".hidden", "zeta.txt", ".git"]) rmSync(join(folder, name), { recursive: true });
  for (const name of ["Thumbs.db", "desktop.ini"]) writeFileSync(join(folder, name), "");
  mkdirSync(join(home, "Workflows", ".history", "Old"), { recursive: true });
  writeFileSync(join(home, "Workflows", ".history", "Old", "Gone.workflow.history"), "left by a workflow deleted by other means");
  await deleteFromLibrary(home, "folder", "Old");
  assert.ok(!existsSync(folder));
  assert.ok(!existsSync(join(home, "Workflows", ".history", "Old")));

  // a workflow in it is in the way like anything else
  await createInLibrary(home, "workflow", "Kept/W");
  await assert.rejects(deleteFromLibrary(home, "folder", "Kept"), /it has “W\.workflow” in it/);
});

/** The history file of a workflow at the top of the library, with its lines. */
function historyOf(home: string, name: string): { file: string; lines(): string[]; damaged(): string[] } {
  const directory = join(home, "Workflows", ".history");
  const file = join(directory, `${name}.workflow.history`);
  return {
    file,
    lines: () => readFileSync(file, "utf8").split("\n").slice(0, -1),
    damaged: () => readdirSync(directory).filter((entry) => entry.startsWith(`${name}.workflow.history.damaged-`)),
  };
}

/** Keeps the warnings off the test output, and gives what was warned. */
function warnings(t: TestContext): () => string[] {
  const warn = t.mock.method(console, "warn", () => undefined);
  return () => warn.mock.calls.map((call) => call.arguments.map(String).join(" "));
}

async function threeSaves(home: string, name: string): Promise<void> {
  await createInLibrary(home, "workflow", name, 1000);
  await saveLibraryWorkflow(home, name, withFiles(name, 10), "Add JPEG", 1, 2000);
  await saveLibraryWorkflow(home, name, withFiles(name, 20), "Change Quality", 2, 3000);
}

test("only a last line without its end is cut off a history; saves after a write that was cut short go on", async () => {
  const home = newHome();
  await threeSaves(home, "W");
  const history = historyOf(home, "W");
  const whole = readFileSync(history.file, "utf8");
  appendFileSync(history.file, '{"time":4000,"label":"torn","ha');

  const opened = await openWorkflow(home, "W");
  assert.equal(opened.revision, 3);
  assert.equal(readFileSync(history.file, "utf8"), whole, "the torn line is gone, and nothing else");
  assert.equal((await saveLibraryWorkflow(home, "W", withFiles("W", 30), "Change Quality", 3, 5000)).revision, 4);
  assert.deepEqual((await workflowVersion(home, "W", 3)).workflow, withFiles("W", 30));
  assert.deepEqual(history.damaged(), []);
});

test("a history with a line in the middle that cannot be read is moved aside whole, never cut back, and a new one says so", async (t) => {
  const warned = warnings(t);
  const home = newHome();
  await threeSaves(home, "W");
  const history = historyOf(home, "W");
  const lines = history.lines();
  assert.equal(lines.length, 4);
  // the second save is damaged; the third, after it, is as good as ever
  const damaged = [lines[0], lines[1], '{"time":2000,"label":"Add JP#########', lines[3]].map((line) => `${line}\n`).join("");
  writeFileSync(history.file, damaged);

  // reading it says that it is damaged, and leaves it alone
  await assert.rejects(workflowHistory(home, "W"), (err) => status(422)(err) && /is damaged: line 3 is not JSON/.test(String(err)));
  await assert.rejects(workflowVersion(home, "W", 0), status(422));
  assert.equal(readFileSync(history.file, "utf8"), damaged);

  // opening the workflow works, with a history that starts again from what the file holds
  const opened = await openWorkflow(home, "W");
  assert.deepEqual(opened.workflow, withFiles("W", 20));
  assert.equal(opened.revision, 1);
  const [aside, ...more] = history.damaged();
  assert.deepEqual(more, []);
  assert.match(aside ?? "", /^W\.workflow\.history\.damaged-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/);
  assert.equal(readFileSync(join(home, "Workflows", ".history", aside ?? ""), "utf8"), damaged, "every byte of the damaged one is kept");
  assert.equal(warned().length, 1);
  assert.match(warned()[0] ?? "", /W\.workflow\.history is damaged \(line 3 is not JSON\)\. It was moved to .*\.damaged-/);

  const saves = await workflowHistory(home, "W");
  assert.deepEqual(
    saves.map((save) => save.label),
    [FOUND_LABELS.restarted],
  );
  assert.match(FOUND_LABELS.restarted, /damaged/);
  // and it is saved to as before
  assert.equal((await saveLibraryWorkflow(home, "W", withFiles("W", 30), "Change Quality", 1, 5000)).revision, 2);
  assert.deepEqual((await workflowVersion(home, "W", 0)).workflow, withFiles("W", 20));
  assert.deepEqual((await openWorkflow(home, "W")).workflow, withFiles("W", 30));
  assert.equal(warned().length, 1, "said once");
});

test("a history that does not start as one, or has a line that is no save, is moved aside too; a save to it is refused, with the workflow as the new history has it", async (t) => {
  const warned = warnings(t);
  const home = newHome();
  for (const [name, damage] of [
    ["Header", (lines: string[]) => ['{"format":"something else","version":7}', ...lines.slice(1)]],
    ["Entry", (lines: string[]) => [...lines.slice(0, 2), '{"time":"then"}', ...lines.slice(3)]],
    ["Both", (lines: string[]) => [...lines.slice(0, 3), '{"time":3000,"label":"x","hash":"h","full":"a","patch":[]}']],
  ] as const) {
    await threeSaves(home, name);
    const history = historyOf(home, name);
    const text =
      damage(history.lines())
        .map((line) => `${line}\n`)
        .join("") + '{"torn';
    writeFileSync(history.file, text);

    // the window that had it open is at a revision that is no more: refused, and nothing is written to the file.
    // The refusal reads the workflow to say what it is now, which starts the new history.
    await assert.rejects(saveLibraryWorkflow(home, name, withFiles(name, 99), "Change Quality", 3, 5000), (err: unknown) => {
      assert.ok(err instanceof SaveConflictError);
      assert.deepEqual(err.current, { path: name, workflow: withFiles(name, 20), revision: 1 });
      return true;
    });
    assert.deepEqual(
      history.damaged().map((aside) => readFileSync(join(home, "Workflows", ".history", aside), "utf8")),
      [text],
    );
    const opened = await openWorkflow(home, name);
    assert.deepEqual(opened.workflow, withFiles(name, 20));
    assert.deepEqual(
      (await workflowHistory(home, name)).map((save) => save.label),
      [FOUND_LABELS.restarted],
    );
    assert.equal((await saveLibraryWorkflow(home, name, withFiles(name, 99), "Change Quality", opened.revision, 6000)).revision, 2);
  }
  assert.equal(warned().length, 3);
});

test("a second damaged history of one workflow is kept beside the first", async (t) => {
  warnings(t);
  const path = join(newHome(), "x.workflow.history");
  for (const round of [1, 2, 3]) {
    writeFileSync(path, `not a history ${round}\n`);
    assert.deepEqual(await historyEnd(path, Date.UTC(2026, 10, 10, 4, 40)), { count: 0, hash: undefined });
  }
  const directory = join(path, "..");
  assert.deepEqual(readdirSync(directory).sort(), [
    "x.workflow.history.damaged-2026-11-10T04-40-00-000Z",
    "x.workflow.history.damaged-2026-11-10T04-40-00-000Z-2",
    "x.workflow.history.damaged-2026-11-10T04-40-00-000Z-3",
  ]);
  assert.deepEqual(
    readdirSync(directory)
      .sort()
      .map((name) => readFileSync(join(directory, name), "utf8")),
    ["not a history 1\n", "not a history 2\n", "not a history 3\n"],
  );
  // the label is for the first save after it, whoever makes it
  assert.deepEqual(await appendVersion(path, { document: { n: 2 }, label: "Change", time: 2, replaces: { document: { n: 1 }, time: 1 } }), [
    { version: 0, time: 1, label: FOUND_LABELS.restarted },
    { version: 1, time: 2, label: "Change" },
  ]);
});

test(
  "a damaged history that cannot be moved aside is an error in words, and is left as it is",
  { skip: process.platform === "win32" || process.getuid?.() === 0 },
  async (t) => {
    warnings(t);
    const home = newHome();
    await threeSaves(home, "W");
    const history = historyOf(home, "W");
    writeFileSync(history.file, "garbage\n");
    const directory = join(home, "Workflows", ".history");
    chmodSync(directory, 0o500);
    t.after(() => chmodSync(directory, 0o700));
    await assert.rejects(
      openWorkflow(home, "W"),
      (err) => status(422)(err) && /is damaged .* and could not be moved out of the way/.test(String(err)),
    );
    await assert.rejects(historyEnd(history.file), HistoryError);
    assert.equal(readFileSync(history.file, "utf8"), "garbage\n");
  },
);

test("a workflow with a damaged history is moved and deleted like any other, and what was set aside goes with it", async (t) => {
  warnings(t);
  const home = newHome();
  await threeSaves(home, "W");
  await threeSaves(home, "Other");
  // (the history of another workflow, whose name only starts like something set aside)
  await createInLibrary(home, "workflow", "W.workflow.history.damaged-1");
  const directory = join(home, "Workflows", ".history");
  writeFileSync(historyOf(home, "W").file, "garbage\n");
  await openWorkflow(home, "W"); // sets one aside
  writeFileSync(historyOf(home, "W").file, "more garbage\n"); // and this one is still in place
  writeFileSync(historyOf(home, "Other").file, "garbage\n");

  await moveInLibrary(home, "workflow", "W", "Sub/V");
  assert.deepEqual(readdirSync(directory).sort(), ["Other.workflow.history", "Sub", "W.workflow.history.damaged-1.workflow.history"]);
  const moved = readdirSync(join(directory, "Sub")).sort();
  assert.equal(moved.length, 2);
  assert.equal(moved[0], "V.workflow.history");
  assert.match(moved[1] ?? "", /^V\.workflow\.history\.damaged-[0-9TZ-]+$/);
  assert.equal(readFileSync(join(directory, "Sub", moved[1] ?? ""), "utf8"), "garbage\n");
  assert.equal(readFileSync(join(directory, "Sub", "V.workflow.history"), "utf8"), "more garbage\n", "moved unread");

  await trashInLibrary(home, "Sub/V");
  assert.deepEqual(readdirSync(join(directory, "Sub")), []);
  assert.equal(readdirSync(join(directory, "Trash", "Sub")).length, 2, "the damaged history goes along too");
  await deleteFromLibrary(home, "workflow", "Trash/Sub/V");
  assert.deepEqual(readdirSync(join(directory, "Trash", "Sub")), []);
  await trashInLibrary(home, "Other");
  await deleteFromLibrary(home, "workflow", "Trash/Other");
  assert.deepEqual(readdirSync(directory).sort(), ["Sub", "Trash", "W.workflow.history.damaged-1.workflow.history"]);
  assert.deepEqual(
    workflowsIn((await listLibrary(home)).root).map((workflow) => workflow.path),
    ["W.workflow.history.damaged-1"],
  );
});
