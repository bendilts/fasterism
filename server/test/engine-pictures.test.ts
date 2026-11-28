// The pictures of what the steps gave (previews.ts), with a stand-in for the worker's `preview` operation
// (engine-helpers.ts): when one is made, what is kept beside it, and when a dark image is shown stretched.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test } from "node:test";
import { linearities, pictureKindOn } from "@fasterism/shared/execution/linearity";
import { flatten, type FlatStep } from "@fasterism/shared/execution/plan";
import { newStep } from "@fasterism/shared/workflow/graph";
import { emptyWorkflow, type Workflow } from "@fasterism/shared/workflow/workflow";
import type { Environment } from "../src/engine/engine.ts";
import {
  fullPictureFile,
  pictureOfFrame,
  pictureSource,
  previewFile,
  previewSizeFile,
  previewsOf,
  stretchedPictures,
} from "../src/engine/previews.ts";
import { GenerationQueue } from "../src/engine/queue.ts";
import { StepStatuses } from "../src/engine/statuses.ts";
import { toPosix, type ImageWorker, type WorkerOutputs } from "../src/engine/worker.ts";
import { fake, fits, home, statuses, workflow, writeFakePicture } from "./engine-helpers.ts";

test("a step that gives one image has a picture of it, made once and found again", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, previews, settled } = fake(directory);
  const remembered = new StepStatuses(env.home);
  const queue = new GenerationQueue(env, Date.now, remembered);

  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [first] = await settled(queue);
  // a set is not one image, and what the stand-in gives for the JPEG is none: only what Pick gave has a picture
  const images = first?.steps.map((step) => step.images);
  const id = images?.[2]?.["out_image"] ?? "";
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.deepEqual(images, [undefined, undefined, { out_image: id }, undefined]);
  // and every step says how many files it gave on each output: what the lines on the canvas carry
  assert.deepEqual(
    first?.steps.map((step) => step.counts),
    [{ out_files: 1 }, { out_files: 1 }, { out_image: 1 }, { out_image: 1 }],
  );
  // the one job: the image, where the small picture and the bigger one go, and what is kept beside them
  assert.equal(previews.length, 1);
  assert.equal(previews[0]?.op, "preview");
  assert.equal(previews[0]?.tool, undefined);
  assert.equal(previews[0]?.inputs["in_image"]?.[0]?.path, join(directory, "l1.fit"));
  const root = join(directory, ".fasterism");
  const told = previews[0]?.options ?? {};
  const beside = (name: string): string => toPosix(join(root, "previews", `${id}.${name}`));
  assert.equal(told["path"], beside("writing.jpg"));
  assert.equal(told["size"], 800);
  assert.deepEqual(told["large"], { path: beside("large.writing.jpg"), size: 2048 });
  assert.equal(told["stretch"], true); // (nothing says what the image is: a dark one may be taken for linear)
  assert.deepEqual(told["data"], {
    values: beside("writing.values.bin"),
    histogram: beside("writing.histogram.bin"),
    statistics: beside("writing.statistics.json"),
  });
  const file = await previewFile(root, id);
  assert.equal(file, join(root, "previews", `${id}.jpg`));
  assert.equal(await readFile(file ?? "", "utf8"), `a picture of ${join(directory, "l1.fit")}`);
  // and a bigger one of the same
  assert.equal(await readFile((await previewFile(root, id, true)) ?? "", "utf8"), `a 2048 pixel picture of ${join(directory, "l1.fit")}`);
  // only a picture's id names a file
  assert.equal(await previewFile(root, "../statuses"), undefined);
  assert.equal(await previewFile(root, "0".repeat(64)), undefined);
  // the image it is of is noted, for whoever wants a part of it at full size; one that is gone is not named
  assert.deepEqual(await pictureSource(root, id), { path: join(directory, "l1.fit"), name: "l1.fit" });
  assert.equal(await pictureSource(root, "0".repeat(64)), undefined);
  assert.equal(await pictureSource(root, "../statuses"), undefined);
  // (the stand-in said nothing of a stretch: the picture is the image as it is, and the step does not say "Linear")
  assert.deepEqual(first?.steps[2]?.stretched, []);
  assert.deepEqual(await stretchedPictures(root, { out_image: id }), []);

  // cached: the same picture, not made again; and it is remembered with the step
  queue.enqueue(workflow(), [["node_pick"]]);
  const [second] = await settled(queue);
  assert.deepEqual(statuses(second), ["node_files:completed", "node_select:cached", "node_pick:cached"]);
  assert.deepEqual(second?.steps[2]?.images, { out_image: id });
  assert.equal(previews.length, 1);
  // a picture from before there were bigger ones gets its bigger one the next time
  await rm(join(root, "previews", `${id}.large.jpg`));
  queue.enqueue(workflow(), [["node_pick"]]);
  await settled(queue);
  assert.equal(previews.length, 2);
  assert.notEqual(await previewFile(root, id, true), undefined);
  // the size of the image itself is kept with its picture, and one from before it was is made again the same way
  const sizeFile = await previewSizeFile(root, id);
  assert.deepEqual(JSON.parse(await readFile(sizeFile ?? "", "utf8")), { width: 6248, height: 4176 });
  await rm(sizeFile ?? "");
  assert.equal(await previewSizeFile(root, id), undefined);
  queue.enqueue(workflow(), [["node_pick"]]);
  await settled(queue);
  assert.equal(previews.length, 3);
  assert.notEqual(await previewSizeFile(root, id), undefined);
  const print = second?.steps[2]?.fingerprint ?? "";
  const found = await remembered.lookup([print]);
  assert.deepEqual(found[print]?.images, { out_image: id });
  assert.deepEqual(found[print]?.counts, { out_image: 1 });

  // one at the image's own size is made only when it is asked for, as the small one was stretched, and once
  const made = previews.length;
  const image = { path: join(directory, "l1.fit") };
  const full = await fullPictureFile(root, id, image, env.worker);
  assert.equal(previews.length, made + 1);
  const job = previews.at(-1);
  assert.equal(job?.options?.["large"], undefined);
  assert.equal(job?.options?.["data"], undefined);
  assert.ok(Number(job?.options?.["size"]) > 100_000);
  assert.equal(job?.options?.["stretch"], false); // (the stand-in says nothing of a stretch: the small picture was not stretched)
  assert.equal(full, join(root, "previews", "full", `${id}.jpg`));
  assert.equal(await readFile(full ?? "", "utf8"), `a picture of ${join(directory, "l1.fit")}`);
  assert.equal(await fullPictureFile(root, id, image, env.worker), full);
  assert.equal(previews.length, made + 1);
  // an image without a picture has none at full size either
  assert.equal(await fullPictureFile(root, "0".repeat(64), image, env.worker), undefined);
});

/** A worker that makes pictures only, and stretches what it may when `dark` says the image is dark: it says so, as the real one does. */
function pictureWorker(asked: [string, unknown][], dark: (name: string) => boolean): ImageWorker {
  return {
    run(job): Promise<WorkerOutputs> {
      const name = basename(job.inputs["in_image"]?.[0]?.path ?? "");
      const stretch = job.options?.["stretch"] !== false && dark(name);
      asked.push([name, job.options?.["stretch"]]);
      return writeFakePicture(job, stretch ? "linear 6248x4176" : "6248x4176");
    },
    stop: () => Promise.resolve(),
  };
}

/** An image of a name and a hash of one letter: the file is there, as a picture is not made of one the cache let go of. */
function imageIn(directory: string) {
  return (name: string, hash: string) => {
    const path = join(directory, `${name}.fit`);
    writeFileSync(path, name);
    return { path, hash: hash.repeat(64), name: `${name}.fit` };
  };
}

test("a dark image is taken for a linear one, unless the images that arrived at its step are known not to be", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  const asked: [string, unknown][] = [];
  // every image whose name says it is dark is, here
  const worker = pictureWorker(asked, (name) => name.includes("dark"));
  const step = flatten(workflow()).get("node_pick");
  assert.ok(step);
  const file = imageIn(directory);
  type Image = ReturnType<typeof file>;
  const picture = (image: Image, arriving: Image[], kind: "linear" | "stretched" | "unknown" = "unknown") =>
    previewsOf(
      step,
      { out_image: [image] },
      { arriving, kinds: { out_image: kind } },
      { root, worker, signal: new AbortController().signal },
    );
  const judged = async (image: Image): Promise<unknown> => JSON.parse(await readFile(join(root, "previews", `${image.hash}.json`), "utf8"));
  const stretches = (): unknown[] => asked.splice(0).map(([, stretch]) => stretch);

  // nothing known of what arrived: dark means linear
  const master = file("dark-master", "a");
  assert.deepEqual(await picture(master, []), { out_image: master.hash });
  assert.deepEqual(await judged(master), { linear: true });
  assert.deepEqual(await stretchedPictures(root, { out_image: master.hash }), ["out_image"]);
  // made from a linear image: still by its level
  const stretched = file("stretched", "b");
  await picture(stretched, [master]);
  assert.deepEqual(await judged(stretched), { linear: false });
  // made from images that are not linear: not linear either, however dark
  const combined = file("dark-combination", "c");
  await picture(combined, [stretched, stretched]);
  assert.deepEqual(await judged(combined), { linear: false });
  // one linear image among them is enough to go by the level again
  const mixed = file("dark-mixed", "d");
  await picture(mixed, [stretched, master]);
  assert.deepEqual(await judged(mixed), { linear: true });
  assert.deepEqual(stretches(), [true, true, false, true]);

  // what the workflow says comes first: stretched is never taken for linear, whatever arrived
  const said = file("dark-said", "e");
  await picture(said, [master], "stretched");
  assert.deepEqual(await judged(said), { linear: false });
  const saidLinear = file("dark-linear", "f");
  await picture(saidLinear, [stretched], "linear");
  assert.deepEqual(await judged(saidLinear), { linear: true });
  assert.deepEqual(stretches(), [false, true]);

  // made once; and a picture from before this was kept is not served, and is made again
  await picture(combined, [stretched]);
  assert.deepEqual(stretches(), []);
  await rm(join(root, "previews", `${combined.hash}.json`));
  assert.equal(await previewFile(root, combined.hash), undefined);
  await picture(combined, [stretched]);
  assert.deepEqual(stretches(), [false]);
  assert.notEqual(await previewFile(root, combined.hash), undefined);

  // a picture that was stretched and may not be now (the workflow has since said the image is stretched) is made again
  await picture(master, [], "stretched");
  assert.deepEqual(stretches(), [false]);
  assert.deepEqual(await judged(master), { linear: false });
  // and never the other way round: where no stretch was made, it was the image's level that said so
  await picture(master, [], "linear");
  assert.deepEqual(stretches(), []);
});

test("the picture of a rejection map of a stack is not stretched, and one that was is made again", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  const asked: [string, unknown][] = [];
  // as above: the worker stretches what is dark, if it may, and says so (every image here is dark)
  const worker = pictureWorker(asked, () => true);
  const document: Workflow = {
    ...emptyWorkflow(),
    graph: {
      nodes: {
        node_files: { tool: "tool_app_files", params: { path: "", glob: "*", recursive: true, linearity: "linear" } },
        node_stack: newStep("tool_app_stack"),
      },
      edges: { edge_1: { from: { node: "node_files", port: "out_files" }, to: { node: "node_stack", port: "in_frames" } } },
    },
    layout: { columns: ["col_1", "col_2"], rows: ["row_1"], cells: { col_1: { row_1: "node_files" }, col_2: { row_1: "node_stack" } } },
  };
  const steps = flatten(document);
  const step = steps.get("node_stack");
  assert.ok(step);
  const kinds = linearities(steps);
  const byPort = Object.fromEntries(
    step.tool.outputs.map((port) => [port.id, pictureKindOn(steps, kinds, { step: step.id, port: port.id })]),
  );
  // (what the workflow says: the stack of linear frames is linear, and a map is shown as it is)
  assert.deepEqual(byPort, { out_image: "linear", out_rejection_low: "stretched", out_rejection_high: "stretched" });
  const file = imageIn(directory);
  const master = file("stack", "a");
  const low = file("rejection_low", "b");
  const judged = async (image: ReturnType<typeof file>): Promise<unknown> =>
    JSON.parse(await readFile(join(root, "previews", `${image.hash}.json`), "utf8"));
  const shared = { root, worker, signal: new AbortController().signal };

  // a picture of the map from before (a frame's, which takes a dark image for linear): stretched
  assert.equal(await pictureOfFrame(low, false, shared), join(root, "previews", `${low.hash}.jpg`));
  assert.deepEqual(await judged(low), { linear: true });
  const images = await previewsOf(step, { out_image: [master], out_rejection_low: [low] }, { arriving: [], kinds: byPort }, shared);
  assert.deepEqual(Object.keys(images).sort(), ["out_image", "out_rejection_low"]);
  // the image is stretched; the map is made again, as it is
  assert.deepEqual(asked.splice(0), [
    ["rejection_low.fit", true],
    ["stack.fit", true],
    ["rejection_low.fit", false],
  ]);
  assert.deepEqual(await judged(master), { linear: true });
  assert.deepEqual(await judged(low), { linear: false });
  assert.deepEqual(await stretchedPictures(root, images), ["out_image"]);
  // and then made once
  await previewsOf(step, { out_image: [master], out_rejection_low: [low] }, { arriving: [], kinds: byPort }, shared);
  await pictureOfFrame(low, false, shared);
  assert.deepEqual(asked, []);

  // a frame of a set of masks (a step run over a set) is shown as it is
  const mask = file("lightness_mask", "c");
  await pictureOfFrame(mask, true, shared);
  assert.deepEqual(asked.splice(0), [["lightness_mask.fit", false]]);
  assert.deepEqual(await judged(mask), { linear: false });
  // and what is no image has no picture: a parameters file, a raw camera file
  const parameters = { path: join(directory, "parameters.json"), hash: "d".repeat(64), name: "parameters.json" };
  writeFileSync(parameters.path, "{}");
  assert.equal(await pictureOfFrame(parameters, false, shared), undefined);
  assert.deepEqual(asked, []);
});

test("pictures are made of single images only, and of a set only where the step was run over one", async (t) => {
  const directory = await home(t);
  const root = join(directory, ".fasterism");
  const asked: [string, unknown][] = [];
  const worker = pictureWorker(asked, () => false);
  const shared = { root, worker, signal: new AbortController().signal };
  const flat = flatten(workflow());
  const pick = flat.get("node_pick");
  const select = flat.get("node_select");
  assert.ok(pick && select);
  const file = imageIn(directory);
  const [a, b] = [file("a", "a"), file("b", "b")];
  const nothing = { arriving: [], kinds: {} };
  // a port that gives a set has none
  assert.deepEqual(await previewsOf(select, { out_files: [a] }, nothing, shared), {});
  // two files on a port that gives one, of a step run once: no picture of either
  assert.deepEqual(await previewsOf(pick, { out_image: [a, b] }, nothing, shared), {});
  assert.deepEqual(asked, []);
  // of a step run over a set every output is one: its picture is of the first image
  const over: FlatStep = { ...pick, mapped: "in_files" };
  assert.deepEqual(await previewsOf(over, { out_image: [a, b] }, nothing, shared), { out_image: a.hash });
  assert.deepEqual(asked.splice(0), [["a.fit", true]]);
  // the files of a step the cache let go of: its picture is shown as it was made, and none is made now
  await rm(a.path);
  assert.deepEqual(await previewsOf(pick, { out_image: [a] }, nothing, shared), { out_image: a.hash });
  await rm(b.path);
  assert.deepEqual(await previewsOf(pick, { out_image: [b] }, nothing, shared), {});
  assert.deepEqual(asked, []);
});

test("a picture that cannot be made does not fail the step", async (t) => {
  const directory = await home(t);
  await writeFile(join(directory, "l1.fit"), fits({ IMAGETYP: "'Light'", FILTER: "'L'" }));
  const { env, settled } = fake(directory);
  const broken: Environment = {
    ...env,
    worker: {
      run: (job) => (job.op === "preview" ? Promise.reject(new Error("no worker")) : env.worker.run(job, new AbortController().signal)),
      stop: () => Promise.resolve(),
    },
  };
  const queue = new GenerationQueue(broken);
  const said = t.mock.method(console, "error", () => undefined);
  queue.enqueue(workflow(), [["node_jpeg"]]);
  const [generation] = await settled(queue);
  assert.deepEqual(statuses(generation), ["node_files:completed", "node_select:completed", "node_pick:completed", "node_jpeg:completed"]);
  assert.equal(generation?.steps[2]?.images, undefined);
  // it is said where the server is watched, with the step and why
  assert.deepEqual(said.mock.calls[0]?.arguments, ["fasterism: no picture of “Image” of Pick one frame:", "no worker"]);
});
