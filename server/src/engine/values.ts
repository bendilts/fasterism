// What is kept beside a picture for the editors that have arithmetic to do (shared/src/picture/values.ts): the
// real values of the reduced image, the histogram of the whole image and its statistics.
//
// A picture is 8 bits and, of a linear image, stretched: a sketch of a stretch or of a black point needs the
// values as they are, and a histogram needs far more than 256 levels where a linear image has all of its
// pixels. The worker's `preview` operation writes the three files in the same pass as the pictures, as it has
// the image in memory then (server/worker/ops_picture.py: the histogram and the statistics before anything is
// reduced, the values from the image reduced as the small picture is, before it is stretched). They are named
// by the content hash of the image like the picture, in the same directory:
//   <hash>.values.bin        the header and the 32-bit floats of shared/src/picture/values.ts (about 5 MB for
//                            a colour image: 800 × 533 pixels × 3 channels × 4 bytes)
//   <hash>.histogram.bin     65536 counts for each channel (262 kB each)
//   <hash>.statistics.json   PictureStatistics
// and served next to it (generationsapi.ts): /api/pictures/<hash>/values, /histogram and /statistics. The
// browser asks for them only when an editor needs them.
//
// They belong to the picture: previews.ts takes a picture without them for one from before they were kept, as
// it does one without its size, and makes all of it again the next time the step that gave the image is
// generated, cached or not. Until then the three addresses answer 404.
import { access, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { isPictureStatistics } from "@fasterism/shared/picture/values";
import { toPosix } from "./worker.ts";

/** What is kept beside a picture, by how its address ends: the file it is in, and what a browser is told it is. */
const PICTURE_DATA = {
  values: { file: "values.bin", type: "application/octet-stream" },
  histogram: { file: "histogram.bin", type: "application/octet-stream" },
  statistics: { file: "statistics.json", type: "application/json" },
} as const;
export type PictureDataKind = keyof typeof PICTURE_DATA;
const KINDS: readonly PictureDataKind[] = ["values", "histogram", "statistics"];

/** What a browser is told one of the three is. */
export function pictureDataType(kind: PictureDataKind): string {
  return PICTURE_DATA[kind].type;
}

/**
 * What the rest of an address under /api/pictures/ asks for, if it is one of the three ("<id>/values"): the
 * id of the picture, not checked for being one, and which.
 */
export function pictureDataRequest(name: string): { readonly id: string; readonly kind: PictureDataKind } | undefined {
  const slash = name.lastIndexOf("/");
  const kind = KINDS.find((candidate) => candidate === name.slice(slash + 1));
  return slash < 0 || kind === undefined ? undefined : { id: name.slice(0, slash), kind };
}

/** The file one of the three is kept in, for the image with this hash, in the directory of the pictures. */
export function pictureDataPath(directory: string, hash: string, kind: PictureDataKind): string {
  return join(directory, `${hash}.${PICTURE_DATA[kind].file}`);
}

/** Written under other names first, like the pictures: a file that is there is a whole one. */
function writingPath(directory: string, hash: string, kind: PictureDataKind): string {
  return join(directory, `${hash}.writing.${PICTURE_DATA[kind].file}`);
}

/** Whether all three are there for the image with this hash. */
export async function hasPictureData(directory: string, hash: string): Promise<boolean> {
  try {
    await Promise.all(KINDS.map((kind) => access(pictureDataPath(directory, hash, kind))));
    return true;
  } catch {
    return false;
  }
}

/** What the worker's `preview` is told (its `options.data`), to write the three for the image with this hash. */
export function pictureDataOptions(directory: string, hash: string): Readonly<Record<PictureDataKind, string>> {
  return {
    values: toPosix(writingPath(directory, hash, "values")),
    histogram: toPosix(writingPath(directory, hash, "histogram")),
    statistics: toPosix(writingPath(directory, hash, "statistics")),
  };
}

/**
 * Puts what the worker wrote where it is kept. Throws if the worker wrote none of it, or statistics that are
 * not ones (an image of no numbers): the picture is then not made, and is tried again the next time.
 */
export async function keepPictureData(directory: string, hash: string): Promise<void> {
  const statistics: unknown = JSON.parse(await readFile(writingPath(directory, hash, "statistics"), "utf8"));
  const errors = isPictureStatistics.getErrors(statistics, "statistics");
  if (errors.length > 0) throw new Error(`the worker gave statistics that cannot be used: ${errors.join("; ")}`);
  for (const kind of KINDS) await rename(writingPath(directory, hash, kind), pictureDataPath(directory, hash, kind));
}
