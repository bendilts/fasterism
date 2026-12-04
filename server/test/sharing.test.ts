// Sharing a workflow as one file and importing it (docs/sharing.md): the archive, what goes into it, and that
// the imported workflow gives what the one it was made from gave without the frames.
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { flatten } from "@fasterism/shared/execution/plan";
import type { Workflow } from "@fasterism/shared/workflow/workflow";
import { ENGINE_DIRECTORY } from "../src/engine/engine.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { StepStatuses } from "../src/engine/statuses.ts";
import { deleteFromLibrary, openWorkflow, trashInLibrary } from "../src/library.ts";
import { importShare, pruneImports, ShareError, shareOf, shareStream } from "../src/sharing.ts";
import { TAR_END, tarEntries, tarHeader, TarNameError, tarPadding } from "../src/tar.ts";
import { fake, fits, home, statuses, workflow } from "./engine-helpers.ts";

async function bytes(source: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of source) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** An archive as it arrives over a connection: in pieces that end anywhere. */
async function* pieces(archive: Buffer, size: number): AsyncGenerator<Buffer> {
  for (let at = 0; at < archive.length; at += size) yield archive.subarray(at, at + size);
}

test("an archive is read back as it was written, however it arrives, and what is not read of a file is passed over", async () => {
  const long = `files/${"a".repeat(64)}/${"n".repeat(90)}.fit`;
  const contents: [string, Buffer][] = [
    ["workflow.json", Buffer.from("{}")],
    [long, Buffer.alloc(1300, 7)],
    ["empty", Buffer.alloc(0)],
    ["last", Buffer.from("the end")],
  ];
  const archive = Buffer.concat([
    ...contents.flatMap(([name, data]) => [tarHeader(name, data.length), data, tarPadding(data.length)]),
    TAR_END,
  ]);
  assert.equal(archive.length % 512, 0);
  for (const size of [1, 7, 512, 100_000]) {
    const read: [string, number, string][] = [];
    for await (const entry of tarEntries(pieces(archive, size))) {
      // (the second is not read at all)
      read.push([entry.name, entry.size, entry.name === long ? "" : (await bytes(entry.content)).toString()]);
    }
    assert.deepEqual(
      read,
      contents.map(([name, data]) => [name, data.length, name === long ? "" : data.toString()]),
    );
  }
  assert.throws(() => tarHeader("n".repeat(120), 1), TarNameError);
  await assert.rejects(async () => {
    for await (const entry of tarEntries(pieces(archive.subarray(0, 1000), 512))) await bytes(entry.content);
  }, /ends in the middle/);
});

/** The helper's workflow, its Files step reading the folder `frames` of the home directory. */
function framesWorkflow(directory: string): Workflow {
  const made = workflow();
  const files = made.graph.nodes["node_files"];
  assert.ok(files?.tool === "tool_app_files");
  files.params.path = join(directory, "frames");
  return made;
}

test("a shared workflow carries what the steps after the cut read, and gives the same without the frames where it is imported", async (t) => {
  const directory = await home(t);
  await mkdir(join(directory, "frames"));
  await writeFile(join(directory, "frames", "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  await writeFile(join(directory, "frames", "r1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'R'" }));
  const { env, jobs, settled } = fake(directory);
  const kept = new StepStatuses(() => Promise.resolve(directory));
  const queue = new GenerationQueue(env, Date.now, kept);
  const original = framesWorkflow(directory);

  queue.enqueue(original, [["node_jpeg"]]);
  const [first] = await settled(queue);
  assert.equal(first?.status, "completed");
  const jpegJob = jobs.at(-1);

  const share = await shareOf(original, env, kept);
  // the Files step is where this workflow is cut (it has no Stack): its two frames travel
  assert.equal(share.plan.kept, 1);
  assert.deepEqual(share.plan.files.map((file) => file.name).sort(), ["l1.fit", "r1.fit"]);
  const archive = await bytes(shareStream(share));
  assert.equal(archive.length, share.plan.bytes);

  // imported somewhere else, where the frames are not
  const other = await home(t);
  const path = await importShare(other, pieces(archive, 4096));
  assert.equal(path, "Test");
  assert.equal(await importShare(other, pieces(archive, 100_000)), "Test (2)");
  const { workflow: imported } = await openWorkflow(other, path);
  const files = flatten(imported).get("node_files")?.node.imported;
  assert.equal(files?.status, "done");
  assert.equal(files?.message, "2 files");
  assert.deepEqual(files?.counts, { out_files: 2 });
  assert.equal(files?.files["out_files"]?.length, 2);
  // (the steps after it came as steps like any other)
  assert.equal(flatten(imported).get("node_select")?.node.imported, undefined);
  // the keywords of what came are known there by hash, as if the engine had read them
  const index = JSON.parse(await readFile(join(other, ENGINE_DIRECTORY, "index", "keywords.json"), "utf8")) as Record<string, unknown>;
  assert.equal(Object.keys(index).length, 2);

  await rm(join(directory, "frames"), { recursive: true });
  const there = fake(other);
  const otherQueue = new GenerationQueue(there.env, Date.now, new StepStatuses(() => Promise.resolve(other)));
  otherQueue.enqueue(imported, [["node_jpeg"]]);
  const [second] = await there.settled(otherQueue);
  assert.equal(second?.status, "completed");
  // the Files step is not run (its folder is gone): it gives what came with it, and says what it said
  assert.deepEqual(statuses(second), ["node_files:cached", "node_select:completed", "node_pick:completed", "node_jpeg:completed"]);
  assert.equal(second?.steps[0]?.message, "2 files");
  assert.equal(second?.steps[1]?.message, "1 of 2 files");
  // (nothing is remembered of it by its fingerprint, which is that of the step it was made from: that one's files are in a cache)
  const print = second?.steps[0]?.fingerprint ?? "";
  assert.deepEqual(await new StepStatuses(() => Promise.resolve(other)).lookup([print]), {});
  // and the same image arrives at the end
  assert.deepEqual(
    there.jobs.at(-1)?.inputs["in_image"]?.map((file) => file.hash),
    jpegJob?.inputs["in_image"]?.map((file) => file.hash),
  );

  // where the frames were kept did not come along
  const cameFrom: Readonly<Record<string, unknown>> | undefined = flatten(imported).get("node_files")?.node.params;
  assert.equal(cameFrom?.["path"], "");

  // shared again from there, it goes on as it came
  const again = await shareOf(imported, there.env, new StepStatuses(() => Promise.resolve(other)));
  assert.deepEqual(again.plan.files.map((file) => file.name).sort(), ["l1.fit", "r1.fit"]);

  // what came with it stays while a workflow names it, in the trash too, and goes with the last that did
  const left = (): Promise<string[]> => readdir(join(other, ENGINE_DIRECTORY, "imports", "files"));
  const later = Date.now() + 60 * 60 * 1000;
  await deleteFromLibrary(other, "workflow", await trashInLibrary(other, "Test (2)"));
  const trashed = await trashInLibrary(other, "Test");
  await pruneImports(other, later);
  assert.equal((await left()).length, 2);
  await deleteFromLibrary(other, "workflow", trashed);
  // (not what was imported a moment ago: its workflow may not be in the library yet)
  await pruneImports(other);
  assert.equal((await left()).length, 2);
  await pruneImports(other, later);
  assert.deepEqual(await left(), []);
});

test("a file that is no shared workflow, or not what its workflow says, is refused and adds nothing to the library", async (t) => {
  const directory = await home(t);
  await mkdir(join(directory, "frames"));
  await writeFile(join(directory, "frames", "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, settled } = fake(directory);
  const kept = new StepStatuses(() => Promise.resolve(directory));
  const queue = new GenerationQueue(env, Date.now, kept);
  queue.enqueue(framesWorkflow(directory), [["node_jpeg"]]);
  await settled(queue);
  const archive = await bytes(shareStream(await shareOf(framesWorkflow(directory), env, kept)));

  const other = await home(t);
  const refused = (source: Buffer, why: RegExp): Promise<void> =>
    assert.rejects(
      importShare(other, pieces(source, 4096)),
      (err) => err instanceof ShareError && err.status === 422 && why.test(err.message),
    );
  await refused(Buffer.from("not an archive at all, but long enough to be looked at".repeat(20)), /not a shared workflow/);
  await refused(Buffer.concat([tarHeader("other.json", 2), Buffer.from("{}"), tarPadding(2), TAR_END]), /does not begin with a workflow/);
  await refused(Buffer.concat([tarHeader("workflow.json", 2), Buffer.from("{}"), tarPadding(2), TAR_END]), /not one this version/);
  // the frame's content changed on the way: it is no longer the file the workflow names
  const tampered = Buffer.from(archive);
  const at = tampered.indexOf("FILTER  = 'L'");
  tampered.write("X", at + 11);
  await refused(tampered, /not the file the workflow names/);
  // cut short before the frame
  await refused(
    Buffer.concat([archive.subarray(0, archive.indexOf("files/") - (archive.indexOf("files/") % 512)), TAR_END]),
    /is not in it/,
  );
  await assert.rejects(openWorkflow(other, "Test"));
});

test("a workflow that comes without its files says where they are kept, and each is fetched when a step first needs it", async (t) => {
  const directory = await home(t);
  await mkdir(join(directory, "frames"));
  await writeFile(join(directory, "frames", "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, jobs, settled } = fake(directory);
  const kept = new StepStatuses(() => Promise.resolve(directory));
  const queue = new GenerationQueue(env, Date.now, kept);
  queue.enqueue(framesWorkflow(directory), [["node_jpeg"]]);
  await settled(queue);
  const share = await shareOf(framesWorkflow(directory), env, kept);

  // a site that keeps the files, each under <hash>/<name>; `spoiled` has it hand out something else
  let spoiled = false;
  const asked: string[] = [];
  const site = createServer((req, res) => {
    asked.push(req.url ?? "");
    const entry = share.entries.find((one) => `/kept/${one.name.replace(/^files\//, "")}` === req.url);
    if (!entry?.path) return void res.writeHead(404).end();
    void readFile(entry.path).then((bytes) => res.end(spoiled ? Buffer.from(bytes.map((byte) => byte ^ 1)) : bytes));
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  t.after(() => site.close());
  const address = site.address();
  assert.ok(address !== null && typeof address === "object");
  const files = `http://127.0.0.1:${address.port}/kept/`;

  // what such a site hands out: the workflow, where its files are kept, and no file
  const small = share.entries.filter((entry) => !entry.name.startsWith("files/"));
  const light = (source: object): Buffer =>
    Buffer.concat([
      ...[
        ...small.map((entry) => [entry.name, entry.data ?? Buffer.alloc(0)] as const),
        ["source.json", Buffer.from(JSON.stringify(source))] as const,
      ].flatMap(([name, data]) => [tarHeader(name, data.length), data, tarPadding(data.length)]),
      TAR_END,
    ]);

  const other = await home(t);
  // nothing is fetched from an address that is neither https nor this machine
  await assert.rejects(importShare(other, pieces(light({ files: "http://example.com/kept/" }), 4096)), /no address to fetch from/);
  const path = await importShare(other, pieces(light({ files }), 4096));
  const { workflow: imported } = await openWorkflow(other, path);
  const file = flatten(imported).get("node_files")?.node.imported?.files["out_files"]?.[0];
  assert.equal(file?.from, `${files}${file?.hash}/`);
  assert.deepEqual(asked, [], "importing fetches nothing");

  const there = fake(other);
  const generate = async () => {
    const otherQueue = new GenerationQueue(there.env, Date.now, new StepStatuses(() => Promise.resolve(other)));
    otherQueue.enqueue(imported, [["node_jpeg"]]);
    return (await there.settled(otherQueue))[0];
  };
  // what is fetched must be the file the workflow names: anything else is refused, and not kept
  spoiled = true;
  const refused = await generate();
  assert.equal(refused?.status, "error");
  assert.match(refused?.steps[0]?.message ?? "", /is not the file this workflow names/);
  spoiled = false;
  asked.length = 0;
  const first = await generate();
  assert.equal(first?.status, "completed", first?.steps.map((step) => step.message).join("; "));
  assert.deepEqual(asked, [`/kept/${file?.hash}/l1.fit`]);
  assert.deepEqual(
    there.jobs.at(-1)?.inputs["in_image"]?.map((one) => one.hash),
    jobs.at(-1)?.inputs["in_image"]?.map((one) => one.hash),
  );
  // and once it is here it is not fetched again
  await generate();
  assert.equal(asked.length, 1);
});
