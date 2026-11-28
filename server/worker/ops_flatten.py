"""Flatten large scales: a starless linear image less a share of its own large scales,

    out = image − share · (L − m),

so that a broad glow the subject sits on is lowered and the stretch gives the lanes and filaments inside it their
contrast instead of lifting the glow. The arithmetic is shared/src/tool/flatten.ts's, which the editor draws the
step's live picture with; the two are held to each other by server/test/pyworker.test.ts. L, each channel alike:

1. the image as block means of f × f pixels, f = max(1, ⌊sigma / BLOCKS_PER_SIGMA⌋), whole blocks only;
2. those blurred by a Gaussian of sigma / f blocks (weights out to ⌊4 · sd + 0.5⌋, the edges mirrored);
3. at each pixel, the blurred blocks read bilinearly at its place on them, held at the outermost blocks' values.

m is the median of the blurred blocks. Made for the starless image of a star removal: a blur of the image with its
stars would spread each bright star into a disc as wide as the blur, a dark hole round it once taken out (seen on
an SII master: two holes each about the width of the blur round its two brightest stars).
"""

import math

import numpy as np

import fitsio
from context import JobError, operation
from ops_tools import fixed, setting

BLOCKS_PER_SIGMA = 16


def gaussian_weights(sd):
    radius = int(4.0 * sd + 0.5)
    offsets = np.arange(-radius, radius + 1, dtype=np.float64)
    weights = np.exp(-0.5 * offsets * offsets / (sd * sd))
    return weights / weights.sum()


def large_scales(channel, sigma):
    """(the blurred blocks as float32, their factor, their median) of one channel, as flatten.ts makes them."""
    from scipy import ndimage

    height, width = channel.shape
    factor = min(max(1, int(math.floor(sigma / BLOCKS_PER_SIGMA))), width, height)
    rows, cols = max(1, height // factor), max(1, width // factor)
    blocks = channel[: rows * factor, : cols * factor].astype(np.float64).reshape(rows, factor, cols, factor).mean(axis=(1, 3))
    weights = gaussian_weights(sigma / factor)
    blurred = ndimage.correlate1d(blocks, weights, axis=1, mode="reflect")
    blurred = ndimage.correlate1d(blurred, weights, axis=0, mode="reflect").astype(np.float32)
    flat = np.sort(blurred, axis=None)
    middle = flat.size // 2
    median = float(flat[middle]) if flat.size % 2 else (float(flat[middle - 1]) + float(flat[middle])) / 2.0
    return blurred, factor, median


def at_pixels(blurred, factor, height, width):
    """The blurred blocks read bilinearly at every pixel of the image (float64)."""
    rows, cols = blurred.shape
    gy = np.clip((np.arange(height) + 0.5) / factor - 0.5, 0, rows - 1)
    gx = np.clip((np.arange(width) + 0.5) / factor - 0.5, 0, cols - 1)
    y0 = np.floor(gy).astype(int)
    x0 = np.floor(gx).astype(int)
    y1 = np.minimum(y0 + 1, rows - 1)
    x1 = np.minimum(x0 + 1, cols - 1)
    fy = (gy - y0)[:, None]
    fx = (gx - x0)[None, :]
    grid = blurred.astype(np.float64)
    top = grid[y0][:, x0] * (1 - fx) + grid[y0][:, x1] * fx
    bottom = grid[y1][:, x0] * (1 - fx) + grid[y1][:, x1] * fx
    return top * (1 - fy) + bottom * fy


@operation("flatten")
def flatten(context):
    """in_image less `share` of its large scales (a blur of `sigma` pixels) less their median."""
    values, header = fitsio.read(context.path("in_image"))
    sigma = setting(context.params, "sigma", 128.0)
    share = setting(context.params, "share", 0.3)
    if not (math.isfinite(sigma) and 4 <= sigma <= 2048):
        raise JobError("the blur is from 4 to 2048 pixels (sigma)")
    sigma = float(round(sigma))
    if not 0.0 <= share <= 1.0:
        raise JobError("the share taken out is from 0 to 1")
    channels, height, width = values.shape
    out = np.empty_like(values, dtype=np.float32)
    for c in range(channels):
        channel = np.nan_to_num(values[c].astype(np.float64))
        blurred, factor, median = large_scales(channel, sigma)
        out[c] = channel - share * (at_pixels(blurred, factor, height, width) - median)
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, out, header)
    context.emit("out_image", target)
    context.message = f"{fixed(100 * share, 0)} % of the large scales taken out (a blur of {fixed(sigma, 0)} px σ)"
