"""Compressing the images the cache keeps, behind the generations: the operation `compactFiles`, which the
server's compactor gives a batch of the plain images of cache entries that nothing is using
(server/src/engine/compactor.ts; docs/engine.md, "Compact image files").

    options: { paths: [<plain 32-bit float FITS image>, ...], stop: <path>, threads: <n> }

Each image is written again tile-compressed under its own name (fitsio.compact: into a file beside it, renamed
over it once it is whole, so whoever reads it reads the plain file or the compact one, never half of one). No
image is begun once the file `stop` is there (the server puts it there the moment a generation or a preview
wants the machine): those begun are finished, the rest are left for another time. `threads` images at a time.

What it measured is one row for each image it began: { path, compacted, before, after } (bytes), or
{ path, compacted: false, error } for one that could not be compressed, which is left as it was.
"""

import os
from concurrent.futures import ThreadPoolExecutor

import fitsio
from context import operation


@operation("compactFiles")
def compact_files(context):
    paths = [str(path) for path in context.options.get("paths") or []]
    stop = context.options.get("stop")
    threads = max(1, min(8, int(context.options.get("threads") or 1)))

    def one(path):
        if stop and os.path.exists(stop):
            return None
        try:
            before = os.path.getsize(path)
            made = fitsio.compact(path)
            return {"path": path, "compacted": bool(made), "before": before, "after": os.path.getsize(path)}
        except Exception as error:  # (kept as it is: another time, or never)
            context.log(f"{path} is kept uncompressed: {error}")
            return {"path": path, "compacted": False, "error": str(error) or type(error).__name__}

    with ThreadPoolExecutor(max_workers=max(1, min(threads, len(paths)))) as pool:
        rows = [row for row in pool.map(one, paths) if row is not None]
    context.results = {"files": rows}
    done = sum(1 for row in rows if row["compacted"])
    context.message = f"{done} of {len(paths)} images compressed"
