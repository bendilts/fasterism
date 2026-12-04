// The pictures of what the steps gave, for the editor to show on them.
//
// What travels along a line is FITS, mostly linear and many megapixels: nothing a browser can show. So for
// every output of a step that is one image, the worker makes a small JPEG of it (its `preview` operation,
// server/worker/ops_picture.py: reduced, and stretched for the screen if it is still linear, with the automatic
// screen stretch, worked out from the whole image). A picture is named by the content
// hash of the image it is of, <home directory>/.fasterism/previews/<hash>.jpg, so it is made once however
// many steps pass that image on (Pick one frame, Coalesce, the ports of a composite) and whatever is cached.
// Next to it is a bigger one of the same, <hash>.large.jpg, which the picture on a step opens in a tab of its own
// (and one at the image's own size, full/<hash>.jpg, made only when it is asked for: fullPictureFile),
// and the size of the image itself, <hash>.size.json, for the editor to say in pixels of the image what is
// pointed at on its picture (the crop step). And for the editors that have arithmetic to do, the real values of
// the reduced image, the histogram of the whole image and its statistics (values.ts), and from those, when it
// is first asked for, the health of the image in a few numbers (previewHealthFile).
//
// Whether an image is still linear is written nowhere in it. Where the workflow says that it has been stretched
// (shared/src/execution/linearity.ts) its picture is the image as it is, however dark: a combination with its
// luminance weighted to nothing is a dark image, and a picture of it stretched bright would be a picture of
// something else. Otherwise an image whose median is very low is taken to be linear, unless the workflow says
// nothing and the pictures of the images arriving at the step are known and none of those was linear. That is
// said per output port (linearity.ts `pictureKindOn`): a mask or a map that a step gives besides its image (a
// rejection map, a protection mask, a deringing map: tool/outputs.ts) is 0–1 data, and its picture is it as it
// is whatever the step's image is; the stars of a star remover and a gradient model follow the image. What was
// decided is kept beside the picture, <hash>.json, for the steps downstream; a picture from before that was
// kept counts as not there, and is made again, and so does one that was stretched where it may not be now (what
// the workflow says of its image, or of its port, has changed since).
//
// A picture is a courtesy: a step whose picture cannot be made is done all the same, and shows none.
import { access, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { FlatStep } from "@fasterism/shared/execution/plan";
import type { Linearity } from "@fasterism/shared/execution/linearity";
import type { PictureSize, StepImages } from "@fasterism/shared/generation";
import { measuredHealth } from "@fasterism/shared/picture/health";
import { decodeHistogram, decodeValues, isPictureStatistics } from "@fasterism/shared/picture/values";
import type { FileRef } from "./files.ts";
import { importedPictures } from "./imports.ts";
import { isBoolean, isObject, isString } from "@fasterism/shared/validator";
import { toPosix, type ImageWorker } from "./worker.ts";
import { hasPictureData, keepPictureData, pictureDataOptions, pictureDataPath, type PictureDataKind } from "./values.ts";

/** The longest side of a picture, in pixels: a step on the canvas is 400 CSS pixels wide, twice that on a dense screen. */
const PREVIEW_SIZE = 800;

/** The longest side of the bigger picture, in pixels: about a screenful. */
const LARGE_PREVIEW_SIZE = 2048;

/** How many pictures at the image's own size are kept (fullPictureFile): the ones asked for last. They are big. */
const KEPT_FULL_PICTURES = 8;

/** What the worker is told to reduce a picture at its own size to: more than any image has, so nothing. */
const FULL_SIZE = 1 << 30;

/**
 * The files a picture is asked of the worker for (a raw camera file is not among them, and a parameters file is
 * no image). The worker's `preview` reads FITS (server/worker/fitsio.py): from a file of another kind it makes
 * no picture, and the step shows none.
 */
export const PREVIEWABLE = new Set([".fit", ".fits", ".fts", ".tif", ".tiff", ".png", ".jpg", ".jpeg"]);

/** The id of a picture is the hash of its image: nothing else is ever looked up in the directory. */
const isPreviewId = (id: string): boolean => /^[0-9a-f]{64}$/.test(id);

function previewDirectory(root: string): string {
  return join(root, "previews");
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** What is kept beside a picture: whether its image was taken to be linear, and so shown stretched. */
const isJudgement = isObject({ linear: isBoolean });

/** What the worker's `preview` says in its message: "linear " first if it stretched the image, then the size of the image. */
const STRETCHED = /^linear\b/;
const SIZE = /(\d+)x(\d+)$/;

function sizeFile(root: string, id: string): string {
  return join(previewDirectory(root), `${id}.size.json`);
}

/** The size the worker gave in its message, if it gave one. */
function sizeIn(message: string | null): PictureSize | undefined {
  const [, width, height] = SIZE.exec(message ?? "") ?? [];
  return width === undefined || height === undefined ? undefined : { width: Number(width), height: Number(height) };
}

function judgementFile(root: string, id: string): string {
  return join(previewDirectory(root), `${id}.json`);
}

/** Whether the image with this hash was taken to be linear when its picture was made; undefined if it has no picture (as they are made now). */
async function judgedLinear(root: string, id: string): Promise<boolean | undefined> {
  // (or as the picture that came with a shared workflow says: imports.ts)
  for (const file of [judgementFile(root, id), join(importedPictures(root), `${id}.json`)]) {
    try {
      const data: unknown = JSON.parse(await readFile(file, "utf8"));
      if (isJudgement(data)) return data.linear;
    } catch {
      // not there
    }
  }
  return undefined;
}

/**
 * Of the pictures of what a step gave (by output port), the ports whose picture was stretched for the screen:
 * what the editor says on them ("Linear"). As the pictures are now, so a picture made again says what it is.
 */
export async function stretchedPictures(root: string, images: StepImages): Promise<string[]> {
  const ports = Object.keys(images);
  const judged = await Promise.all(ports.map((port) => judgedLinear(root, images[port] ?? "")));
  return ports.filter((_, at) => judged[at] === true);
}

/** The file of the picture with this id in the engine directory `root`, or of the bigger one of the same, if there is one. */
export async function previewFile(root: string, id: string, large = false): Promise<string | undefined> {
  if (!isPreviewId(id)) return undefined;
  // (the engine's own, or else the one that came with a shared workflow: imports.ts)
  for (const directory of [previewDirectory(root), importedPictures(root)]) {
    const path = join(directory, large ? `${id}.large.jpg` : `${id}.jpg`);
    if ((await exists(path)) && (await exists(join(directory, `${id}.json`)))) return path;
  }
  return undefined;
}

/** The file that says how large the image with this id is (PictureSize), if its picture is there and was made since that was kept. */
export async function previewSizeFile(root: string, id: string): Promise<string | undefined> {
  if ((await previewFile(root, id)) === undefined) return undefined;
  for (const path of [sizeFile(root, id), join(importedPictures(root), `${id}.size.json`)]) if (await exists(path)) return path;
  return undefined;
}

/** The file of the real values, the histogram or the statistics kept with the picture with this id (values.ts), if the picture is there and was made since they were kept. */
export async function previewDataFile(root: string, id: string, kind: PictureDataKind): Promise<string | undefined> {
  if ((await previewFile(root, id)) === undefined) return undefined;
  const path = pictureDataPath(previewDirectory(root), id, kind);
  return (await exists(path)) ? path : undefined;
}

/** A file as an ArrayBuffer of its own, for what looks at it in place as 32-bit numbers. */
async function bytesOf(path: string): Promise<ArrayBuffer> {
  const data = await readFile(path);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

/**
 * The file that says the health of the image with this id (shared/src/picture/health.ts: how much of it is
 * blown and crushed, where its sky and its subject sit), <hash>.health.json: worked out from the three kept
 * beside its picture the first time it is asked for, and kept with them (cachegc.ts removes it when they go).
 * Undefined where the picture or one of the three is not there.
 */
export async function previewHealthFile(root: string, id: string): Promise<string | undefined> {
  if ((await previewFile(root, id)) === undefined) return undefined;
  const directory = previewDirectory(root);
  const path = join(directory, `${id}.health.json`);
  if (await exists(path)) return path;
  const [statistics, histogram, values] = await Promise.all(
    (["statistics", "histogram", "values"] as const).map((kind) => previewDataFile(root, id, kind)),
  );
  if (statistics === undefined || histogram === undefined || values === undefined) return undefined;
  const read: unknown = JSON.parse(await readFile(statistics, "utf8"));
  if (!isPictureStatistics(read)) return undefined;
  const health = measuredHealth({
    statistics: read,
    histogram: decodeHistogram(await bytesOf(histogram)),
    values: decodeValues(await bytesOf(values)),
  });
  // (under another name first: a file that is there is a whole one)
  const writing = join(directory, `${id}.writing.health.json`);
  await writeFile(writing, JSON.stringify(health));
  await rename(writing, path);
  return path;
}

/** The pictures at full size being made just now, by id: one asked for twice is made once. */
const makingFull = new Map<string, Promise<string>>();

/**
 * The file of a picture of the image with this id at its own size (fullPictureUrl), made now if it is not
 * there: stretched as its small picture was (or not), from `image`, the image it is of. Undefined if the image
 * has no picture (as they are made now) to go by. Only the KEPT_FULL_PICTURES asked for last are kept.
 */
export async function fullPictureFile(
  root: string,
  id: string,
  image: { readonly path: string },
  worker: ImageWorker,
): Promise<string | undefined> {
  if ((await previewFile(root, id)) === undefined) return undefined;
  const linear = await judgedLinear(root, id);
  if (linear === undefined) return undefined;
  const directory = join(previewDirectory(root), "full");
  const path = join(directory, `${id}.jpg`);
  if (await exists(path)) {
    // (newest by when it was last asked for: what is pruned is what nobody has looked at for longest)
    const now = new Date();
    await utimes(path, now, now).catch(() => undefined);
    return path;
  }
  let making = makingFull.get(id);
  if (!making) {
    making = (async () => {
      await mkdir(directory, { recursive: true });
      const writing = join(directory, `${id}.writing.jpg`);
      try {
        await worker.run(
          {
            op: "preview",
            name: "preview",
            params: {},
            inputs: { in_image: [{ path: image.path }] },
            outDir: directory,
            log: join(directory, "console.log"),
            // (a picture the worker was not told to stretch is not stretched however dark: the same as the small one)
            options: { path: toPosix(writing), size: FULL_SIZE, stretch: linear },
          },
          new AbortController().signal,
        );
        await rename(writing, path);
      } finally {
        await rm(writing, { force: true });
      }
      await pruneFullPictures(directory);
      return path;
    })();
    makingFull.set(id, making);
    void making.finally(() => makingFull.delete(id)).catch(() => undefined);
  }
  return making;
}

/** Leaves the KEPT_FULL_PICTURES newest pictures at full size in `directory`. */
async function pruneFullPictures(directory: string): Promise<void> {
  const names = (await readdir(directory)).filter((name) => name.endsWith(".jpg") && !name.endsWith(".writing.jpg"));
  if (names.length <= KEPT_FULL_PICTURES) return;
  const dated = await Promise.all(
    names.map(async (name) => ({ name, time: (await stat(join(directory, name)).catch(() => undefined))?.mtimeMs ?? 0 })),
  );
  dated.sort((a, b) => b.time - a.time);
  await Promise.all(dated.slice(KEPT_FULL_PICTURES).map(({ name }) => rm(join(directory, name), { force: true })));
}

/**
 * Makes the picture of one image (the small one, the bigger one, the size, the real values and what was decided of it), unless
 * all of that is there already. `mayBeLinear` is asked only if a picture has to be made, or one that is there
 * was stretched: whether a dark image may be taken for linear and shown stretched. A picture that was stretched
 * and may not be now is made again (a stretch is never taken out of a picture that was made without one: there
 * it was the image's level that said so).
 */
/**
 * Where the image a picture is of is noted, <hash>.source.json: what the server opens to give a part of that
 * image at full size (regionstatistics.ts, the live pictures' crops). Written whenever the picture is wanted,
 * whether or not it is made again, so pictures from before this was kept get it too.
 */
const isNotedSource = isObject({ path: isString, name: isString });

function sourceFile(root: string, hash: string): string {
  return join(previewDirectory(root), `${hash}.source.json`);
}

async function noteSource(root: string, image: FileRef): Promise<void> {
  const file = sourceFile(root, image.hash);
  const text = JSON.stringify({ path: image.path, name: image.name });
  try {
    if ((await readFile(file, "utf8")) === text) return;
  } catch {
    // not noted yet
  }
  await mkdir(previewDirectory(root), { recursive: true });
  await writeFile(file, text);
}

/** The image a picture (by its id) is of, as last noted, if that file is still there. */
export async function pictureSource(root: string, id: string): Promise<{ readonly path: string; readonly name: string } | undefined> {
  if (!isPreviewId(id)) return undefined;
  try {
    const noted: unknown = JSON.parse(await readFile(sourceFile(root, id), "utf8"));
    if (!isNotedSource(noted) || !(await exists(noted.path))) return undefined;
    return noted;
  } catch {
    return undefined;
  }
}

/** The pictures being looked at or made just now, by their file: steps that end together and give the same image each ask, one after the other. */
const ensuring = new Map<string, Promise<unknown>>();

function ensurePicture(
  image: FileRef,
  mayBeLinear: () => Promise<boolean>,
  shared: { readonly root: string; readonly worker: ImageWorker; readonly signal: AbortSignal },
): Promise<void> {
  const path = join(previewDirectory(shared.root), `${image.hash}.jpg`);
  const made = (ensuring.get(path) ?? Promise.resolve()).catch(() => undefined).then(() => ensurePictureAlone(image, mayBeLinear, shared));
  ensuring.set(path, made);
  void made
    .catch(() => undefined)
    .finally(() => {
      if (ensuring.get(path) === made) ensuring.delete(path);
    });
  return made;
}

async function ensurePictureAlone(
  image: FileRef,
  mayBeLinear: () => Promise<boolean>,
  shared: { readonly root: string; readonly worker: ImageWorker; readonly signal: AbortSignal },
): Promise<void> {
  const directory = previewDirectory(shared.root);
  await noteSource(shared.root, image);
  const path = join(directory, `${image.hash}.jpg`);
  const large = join(directory, `${image.hash}.large.jpg`);
  // (all of it: a picture from before there were bigger ones, or from before the size or the values were kept, gets them now)
  const whole =
    (await exists(path)) &&
    (await exists(large)) &&
    (await exists(sizeFile(shared.root, image.hash))) &&
    (await hasPictureData(directory, image.hash));
  if (whole) {
    const stretched = await judgedLinear(shared.root, image.hash);
    if (stretched === false || (stretched === true && (await mayBeLinear()))) return;
  }
  await mkdir(directory, { recursive: true });
  // written under other names first: a picture that is there is a whole one
  const writing = join(directory, `${image.hash}.writing.jpg`);
  const writingLarge = join(directory, `${image.hash}.large.writing.jpg`);
  const made = await shared.worker.run(
    {
      op: "preview",
      name: "preview",
      params: {},
      inputs: { in_image: [{ path: image.path }] },
      outDir: directory,
      log: join(directory, "console.log"),
      options: {
        path: toPosix(writing),
        size: PREVIEW_SIZE,
        large: { path: toPosix(writingLarge), size: LARGE_PREVIEW_SIZE },
        stretch: await mayBeLinear(),
        data: pictureDataOptions(directory, image.hash),
      },
    },
    shared.signal,
  );
  await rename(writingLarge, large);
  await rename(writing, path);
  await keepPictureData(directory, image.hash);
  const size = sizeIn(made.message);
  if (size) await writeFile(sizeFile(shared.root, image.hash), JSON.stringify(size));
  // last: only with this is the picture there
  await writeFile(judgementFile(shared.root, image.hash), JSON.stringify({ linear: STRETCHED.test(made.message ?? "") }));
}

/** The pictures being made for `pictureOfFrame` just now, by the hash of the image: a frame asked for twice is made once. */
const making = new Map<string, Promise<void>>();

/**
 * The file of the small picture of one frame of a set, made now if it is not there yet: the engine makes
 * pictures only of single images as it goes (previewsOf), and the frames of a set get theirs when somebody
 * wants to look at them (choosing one of them). Nothing says whether a frame is linear, so a dark one is taken
 * to be; unless it is one of a set of masks or maps (`asItIs`: the port of a step run over a set that gives
 * one per frame, linearity.ts `pictureKindOn`), which is shown as it is. Undefined for a file that no picture
 * can be made of.
 */
export async function pictureOfFrame(
  image: FileRef,
  asItIs: boolean,
  shared: { readonly root: string; readonly worker: ImageWorker; readonly signal: AbortSignal },
): Promise<string | undefined> {
  if (!PREVIEWABLE.has(extname(image.path).toLowerCase()) || !isPreviewId(image.hash)) return undefined;
  let pending = making.get(image.hash);
  if (!pending) {
    pending = ensurePicture(image, () => Promise.resolve(!asItIs), shared).finally(() => making.delete(image.hash));
    making.set(image.hash, pending);
  }
  await pending;
  return previewFile(shared.root, image.hash);
}

/**
 * The pictures of what a step gave, by output port: one for every output of the kind `file` on which an image
 * left, made now if it is not there yet. Whether a dark one may be taken for linear and shown stretched is
 * what `known` is for: `kinds` is what the workflow says each output port gives, as its picture is to be made
 * (linearity.ts `pictureKindOn`: a mask or a map is "stretched", shown as it is; a port not there is unknown),
 * and `arriving` are the single images that arrived at the step, to go by where the workflow says nothing.
 * Throws only the signal's reason, when aborted.
 */
export async function previewsOf(
  step: FlatStep,
  outputs: Readonly<Record<string, readonly FileRef[]>>,
  known: { readonly arriving: readonly FileRef[]; readonly kinds: Readonly<Record<string, Linearity>> },
  shared: { readonly root: string; readonly worker: ImageWorker; readonly signal: AbortSignal },
): Promise<StepImages> {
  const images: StepImages = {};
  /** By what arrived, where the workflow says nothing of a port: found out once, and only if a picture has to be made. */
  let byArriving: boolean | undefined;
  const judge = async (kind: Linearity): Promise<boolean> => {
    if (kind !== "unknown") return kind === "linear";
    if (byArriving === undefined) {
      const judged = (await Promise.all(known.arriving.map((file) => judgedLinear(shared.root, file.hash)))).filter(
        (linear) => linear !== undefined,
      );
      byArriving = judged.length === 0 || judged.some((linear) => linear);
    }
    return byArriving;
  };
  for (const port of step.tool.outputs) {
    const [image, ...more] = outputs[port.id] ?? [];
    // (of a step run over a set, every output is one: its picture is of the first image, by the order of a set)
    if (port.kind !== "file" || !image || (more.length > 0 && step.mapped === undefined)) continue;
    if (!PREVIEWABLE.has(extname(image.path).toLowerCase()) || !isPreviewId(image.hash)) continue;
    // (the files of a step the cache let go of: its picture is shown as it was made, and none is made now)
    if (!(await exists(image.path))) {
      if ((await previewFile(shared.root, image.hash)) !== undefined) images[port.id] = image.hash;
      continue;
    }
    try {
      const kind = Object.hasOwn(known.kinds, port.id) ? (known.kinds[port.id] ?? "unknown") : "unknown";
      await ensurePicture(image, () => judge(kind), shared);
      images[port.id] = image.hash;
    } catch (err) {
      if (shared.signal.aborted) throw shared.signal.reason;
      console.error(`fasterism: no picture of “${port.label}” of ${step.label}:`, err instanceof Error ? err.message : err);
    }
  }
  return images;
}
