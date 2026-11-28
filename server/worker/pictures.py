"""Arithmetic the pictures are made with: statistics, the automatic screen stretch, reducing, the files of values.

The screen stretch is the one of shared/src/picture/stretch.ts, number for number: the editor draws values with
the stretch it is told here and they must look like the picture.
"""

import struct

import numpy as np

MAD_TO_SIGMA = 1.4826
VALUES_MAGIC = 0x31564249  # "IBV1"
HISTOGRAM_MAGIC = 0x31484249  # "IBH1"
HISTOGRAM_BINS = 65536


def channel_statistics(channel):
    """The statistics of one channel. The median, the MAD and the mean leave out the samples at exactly 0 and at 1
    or above: what registration left empty at the borders and what is burnt out say nothing of the sky, and would
    pull a screen stretch off it. (All of them are counted where nothing else is left.) The least and the greatest
    are of every sample."""
    flat = np.asarray(channel, dtype=np.float32).ravel()
    if flat.size == 0:
        return {"median": 0.0, "mad": 0.0, "minimum": 0.0, "maximum": 0.0, "mean": 0.0}
    kept = flat[(flat > 0.0) & (flat < 1.0)]
    if kept.size == 0:
        kept = flat
    median = float(np.median(kept))
    mad = float(np.median(np.abs(kept.astype(np.float64) - median)))
    return {
        "median": median,
        "mad": mad,
        "minimum": float(flat.min()),
        "maximum": float(flat.max()),
        "mean": float(kept.mean(dtype=np.float64)),
    }


def statistics(values):
    return [channel_statistics(values[c]) for c in range(values.shape[0])]


def mtf(m, x):
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    return ((m - 1.0) * x) / ((2.0 * m - 1.0) * x - m)


def auto_shadows(channels, shadows_clip=-2.8):
    if not channels:
        return 0.0
    c0 = 0.0
    for channel in channels:
        deviation = channel["mad"] * MAD_TO_SIGMA
        c0 += channel["median"] + shadows_clip * deviation if 1.0 + deviation != 1.0 else channel["median"]
    return min(1.0, max(0.0, c0 / len(channels)))


def auto_stretch(channels, shadows_clip=-2.8, target_background=0.25):
    """{ c0, m, c1 } or None when there is nothing to stretch."""
    if not channels:
        return None
    c0 = auto_shadows(channels, shadows_clip)
    median = sum(channel["median"] for channel in channels) / len(channels)
    m = mtf(target_background, median - c0)
    return {"c0": c0, "m": m, "c1": 1.0} if 0.0 < m < 1.0 else None


def apply_stretch(values, stretch):
    c0, m, c1 = stretch["c0"], stretch["m"], stretch["c1"]
    x = np.clip((values - np.float32(c0)) / np.float32(max(c1 - c0, 1e-12)), 0.0, 1.0)
    denominator = (2.0 * m - 1.0) * x - m
    # (the ends are the ends whatever the midtones: no division where the curve passes through them)
    safe = np.where(denominator == 0.0, 1.0, denominator)
    return np.where(x <= 0.0, 0.0, np.where(x >= 1.0, 1.0, ((m - 1.0) * x) / safe)).astype(np.float32)


def reduced(values, factor):
    """The image with every `factor` × `factor` pixels made one, their mean; what does not fill a block at the right and bottom is left out."""
    if factor <= 1:
        return values
    channels, height, width = values.shape
    h, w = height // factor, width // factor
    if h < 1 or w < 1:
        return values
    cut = values[:, : h * factor, : w * factor]
    return cut.reshape(channels, h, factor, w, factor).mean(axis=(2, 4), dtype=np.float32)


def fit_factor(height, width, size):
    return max(1, int(np.ceil(max(width, height) / max(16, size))))


def histogram(values):
    counts = []
    for c in range(values.shape[0]):
        levels = np.rint(np.clip(values[c], 0.0, 1.0) * (HISTOGRAM_BINS - 1)).astype(np.int64).ravel()
        counts.append(np.bincount(levels, minlength=HISTOGRAM_BINS).astype("<u4"))
    return counts


def write_histogram(path, values):
    counts = histogram(values)
    with open(path, "wb") as out:
        out.write(struct.pack("<4I", HISTOGRAM_MAGIC, len(counts), HISTOGRAM_BINS, 0))
        for channel in counts:
            out.write(channel.tobytes())


def write_values(path, values):
    channels, height, width = values.shape
    with open(path, "wb") as out:
        out.write(struct.pack("<4I", VALUES_MAGIC, width, height, channels))
        out.write(np.ascontiguousarray(values, dtype="<f4").tobytes())


def write_jpeg(path, values, quality=85):
    """Values in [0, 1], (channels, height, width), as an 8-bit JPEG."""
    from PIL import Image

    levels = np.clip(np.rint(np.clip(values, 0.0, 1.0) * 255.0), 0, 255).astype(np.uint8)
    image = Image.fromarray(levels[0], "L") if levels.shape[0] == 1 else Image.fromarray(np.moveaxis(levels[:3], 0, 2), "RGB")
    image.save(path, "JPEG", quality=int(quality), subsampling=0)
