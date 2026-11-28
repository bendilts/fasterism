// GET /api/setup/filters: the names in the FILTER header of the frames in the home directory, so that the setup
// wizard can offer the user's own filters rather than ask them to know their headers. Darks and biases are left
// out (a filter wheel writes its position on those too), and a large archive is sampled evenly rather than read whole.
import { relative, sep } from "node:path";
import type { FilterScan } from "@fasterism/shared/api";
import { mapLimited, readKeywords, type Keywords } from "./engine/files.ts";
import { listImages } from "./engine/runners.ts";

/** How many files' headers are read at most: enough to meet every filter of a large archive. */
export const MAX_READ = 2000;
const READ_AT_ONCE = 16;

const text = (value: unknown): string | undefined =>
  value === undefined || String(value).trim() === "" ? undefined : String(value).trim();

/** At most `count` of `items`, spread evenly over the whole list. */
function spread<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  return Array.from({ length: count }, (_, index) => items[Math.floor((index * items.length) / count)]).filter(
    (item): item is T => item !== undefined,
  );
}

export async function scanFilters(home: string, limit = MAX_READ): Promise<FilterScan> {
  const files = (await listImages(home, true, /^/)) ?? [];
  const read = spread(files, limit);
  const found = new Map<string, { frames: number; folder: string }>();
  let colourFrames = 0;
  let unfilteredFrames = 0;
  await mapLimited(read, READ_AT_ONCE, async (file) => {
    const keywords = await readKeywords(file).catch((): Keywords => ({}));
    const type = (text(keywords["IMAGETYP"]) ?? "").toLowerCase();
    if (type.includes("dark") || type.includes("bias")) return;
    const filter = text(keywords["FILTER"]);
    if (filter === undefined) {
      if (text(keywords["BAYERPAT"]) !== undefined) colourFrames++;
      else unfilteredFrames++;
      return;
    }
    const known = found.get(filter);
    if (known) known.frames++;
    else found.set(filter, { frames: 1, folder: relative(home, file).split(sep).slice(0, -1).join("/") });
  });
  return {
    files: files.length,
    read: read.length,
    filters: [...found].map(([name, { frames, folder }]) => ({ name, frames, folder })).sort((a, b) => b.frames - a.frames),
    colourFrames,
    unfilteredFrames,
  };
}
