"""The area that every frame of a stack covers, and how it travels with the master.

Registration leaves a frame exactly 0 where it does not cover the reference (and sky matching keeps it so), so
what a frame covers is where it is not 0. The stack (ops_preprocess.py) reads every frame it stacked, finds
the pixels that all of them cover, and the largest rectangle of those; it gives the master with a sidecar,
`<master>.coverage.json`, that says the rectangle and the size of the image it is of. Auto crop
(ops_tools.py) crops a master that has one to that rectangle, rather than to where the master itself is not 0:
where only some of the frames reach, a master holds data, but less of it, and darker or noisier.

The frames are judged in blocks of BLOCK × BLOCK pixels: a block is covered where at least BLOCK × BLOCK − 1
of its pixels are covered in every frame, and the rectangle is of whole blocks, so it lies at most BLOCK − 1
pixels inside the exact edge, never outside it. What a frame does not cover reaches the edge of the image, so
blocks found uncovered with covered ones all round (zeros a frame has inside, where calibration clipped a
pixel) count as covered: a hole would otherwise make the rectangle the larger half of the image beside it.
"""

import json
import os
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy import ndimage

import fitsio

BLOCK = 4
SIDECAR_ENDING = ".coverage.json"


def covered_blocks(path):
    """How many pixels of each block of the frame at `path` hold data (its first channel), and its size."""
    values, _ = fitsio.read(path)
    first = values[0]
    del values
    height, width = first.shape
    rows, columns = -(-height // BLOCK), -(-width // BLOCK)
    # (what is past the edge counts as covered: a block there is judged by its pixels in the frame)
    padded = np.ones((rows * BLOCK, columns * BLOCK), dtype=bool)
    padded[:height, :width] = first != 0
    counts = padded.reshape(rows, BLOCK, columns, BLOCK).sum(axis=(1, 3), dtype=np.uint8)
    return counts, (height, width)


def largest_rectangle(grid):
    """The rectangle of True cells of largest area in a 2-D boolean grid: (x0, y0, x1, y1), ends excluded; an
    empty one (0, 0, 0, 0) when no cell is True. Row by row, the heights of the runs of True ending in that row,
    and the largest rectangle under that skyline with a stack."""
    rows, columns = grid.shape
    heights = np.zeros(columns, dtype=np.int64)
    best, box = 0, (0, 0, 0, 0)
    for y in range(rows):
        heights = np.where(grid[y], heights + 1, 0)
        line = heights.tolist() + [0]
        stack = []  # starting column of each open bar, with its height
        for x, height in enumerate(line):
            start = x
            while stack and stack[-1][1] >= height:
                start, top = stack.pop()
                area = top * (x - start)
                if area > best:
                    best, box = area, (start, y + 1 - top, x, y + 1)
            if height and (not stack or stack[-1][1] < height):
                stack.append((start, height))
    return box


def common_area(paths, threads=4):
    """The largest rectangle that every frame of `paths` covers, in pixels of the frames:
    {"width", "height", "left", "top", "right", "bottom", "frames"} (right and bottom excluded, rows counted from
    the top as fitsio.read gives them), or None when the frames are not all of one size."""
    least, size = None, None
    with ThreadPoolExecutor(max_workers=max(1, min(threads, len(paths)))) as pool:
        for counts, shape in pool.map(covered_blocks, paths):
            if size is None:
                size, least = shape, counts
            elif shape != size:
                return None
            else:
                np.minimum(least, counts, out=least)
    if size is None:
        return None
    height, width = size
    x0, y0, x1, y1 = largest_rectangle(ndimage.binary_fill_holes(least >= BLOCK * BLOCK - 1))
    return {
        "width": width,
        "height": height,
        "left": x0 * BLOCK,
        "top": y0 * BLOCK,
        "right": min(x1 * BLOCK, width),
        "bottom": min(y1 * BLOCK, height),
        "frames": len(paths),
    }


def write_sidecar(path, area):
    with open(path, "w", encoding="utf-8") as out:
        json.dump({"coverage": area}, out)


def read_sidecar(entry, width, height):
    """The rectangle every frame of the stack covers, from the sidecar of `entry` (a file as a job gives it):
    (x0, y0, x1, y1), or None where it has none, or one of an image of another size (cropped or scaled since)."""
    path = entry.get("sidecar")
    if not path or not path.endswith(SIDECAR_ENDING) or not os.path.exists(path):
        return None
    try:
        with open(path, encoding="utf-8") as source:
            area = json.load(source).get("coverage")
        if area["width"] != width or area["height"] != height:
            return None
        return int(area["left"]), int(area["top"]), int(area["right"]), int(area["bottom"])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None
