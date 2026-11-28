"""Sky matching: every frame of a registered set given the same sky, so that the stack averages like with like.

Once frames are registered, what the sky holds (stars, nebulae, galaxies) lies on the same pixels in all of them.
What differs between two exposures of it is what the night did: a glow laid over the field that changes slowly
across it (twilight, the Moon, light pollution at another altitude), a share of the light lost to haze, and noise
and transients (satellites, aircraft, cosmic rays). So a frame is modelled as

    frame ≈ k · sky + s(x, y)

where `sky` is the common image, `k` one factor for the frame (its transparency against the common image) and
`s` a smooth surface (the glow it has and the common image has not). Each frame is then written as

    matched = (frame − s) / k

which has the sky of the common image: the same level, the same gradient, the same brightness of everything in
it. Where the set of frames covering a place changes (the footprints of frames rotated against each other), the
average no longer changes with it, and the stack has no seams.

**The common image** is the frames themselves, reduced to block means (`bin` × `bin` pixels, about half a million
values for the whole frame, the blocks with any pixel without data left out, and those next to them). It starts
as the reference frame. Every frame is fitted to it; the common image becomes the median of the frames so matched,
wherever any frame has data, which fills what the reference does not cover and leaves out what one frame alone
has (a satellite); and it is given the level and broad gradient of the reference by the fit of the reference to it
with one cubic over the frame. That is done `ROUNDS` times; the last fits are those the frames are written with.

**Whose sky.** Each surface is free at every scale it can follow, so the data say only how the frames' skies
differ, never which of them is right: the sky the master gets, as fine as `detail`, is the reference's, and a glow
of its own (a band of twilight, a patch of moonlight) is laid over every frame and survives a background
extraction of low degree afterwards. So the reference is the frame on in_reference, or else the frame whose sky is
the most like all of theirs (`consensus_reference`): every frame's sky measured against a first guess (the frame
whose cells' medians scatter least about a plane, `chosen_reference`) with the surface of the job, the median of
those taken, which is the sky most of them agree on, and the frame chosen whose own sky differs from that median
the least, beyond a plane. The first guess cancels out of that difference, so a guess with a glow of its own is
not chosen for it (in a set of 26 frames, one of them with a glow across the top, the flattest-looking frame was
that one, and measured against a median of the frames matched to it, as was done before, it was chosen and gave
its glow to the master). (The median itself is no sky to give: where the frames covering a place change,
so does what it keeps, which stays in the master as bands. Tried on a set of 54 frames: the median, or the mean,
of the frames' own skies gave the master broad bands; the darkest frame a diagonal band of twilight; the frame
most like the others a background as flat as a careful normalization against a hand-picked frame.) Only the
frames that cover as much of the image as any (`candidates_of`) are considered: past the edge of the reference,
every surface would be continued where no data constrains it, and that guess would stay in the common image and in
the master as dark and bright patches in the shape of what the reference does not cover.

**The fit** of a frame `f` to the common image `m`, on the blocks both have:

- `s` is a tensor-product cubic B-spline surface with knots `detail` pixels apart (a cubic polynomial over the
  frame when `detail` is the frame's size or more), fitted by weighted least squares with a small penalty on the
  second differences of its coefficients (Eilers & Marx 1996, Statistical Science 11, 89), which keeps it smooth
  where there is no data and continues it there as a plane. It is fitted once to `f` and once to `m`, with the
  same weights: `P f` and `P m`. Since the surface of `f − k m` is `P f − k P m` for every `k`, nothing in the
  fit trades the factor against the surface.
- The weights are 0 off the blocks both images have, and on the stars of the common image and around them
  (`STAR_REACH` widths of the widest stars of the set): a star of other seeing in the frame leaves a hole with a
  rim in the difference, which clipping alone would cut unevenly, the hole more than the rim, and the surface would
  rise under every star. They are 0 too where the residual `(f − P f) − k (m − P m)` is more than `clip` robust
  sigma (1.4826 × the median absolute deviation) from 0: a satellite trail, a cosmic ray, hot pixels. That is
  iterated until the weights settle.
- `k` is the ratio of the light of the stars in `f − P f` and in `m − P m`: each star's blocks summed (the whole
  of its light, however the seeing spread it), and the factor the bulk of the stars agree on, by weighted least
  squares through the origin, each star weighing as the noise of its sums and `MISMATCH` of its light, without the
  stars more than `clip` times that from the line. With fewer than `MIN_STARS` stars well above the noise it is the
  slope of the two images blurred by a Gaussian of `BLUR_WIDTHS` times the width of the widest stars (at least
  `BLUR_FLOOR` pixels), by least squares with the bias of the common image's noise taken out, clipped the same way.
  A field that shows nothing above its noise has no measurable factor: it is 1, and said so.

Nebulosity cannot be taken for sky: it is in `f` and `m` alike, and what the surface is fitted to is their
difference. Whatever the surface follows of the sky's structure (as fine as `detail`), the matched frame has that
structure as the common image has it.

Pixels without data (exactly 0, as registration leaves them where a frame does not cover the reference) stay 0,
since Siril's stack leaves exact zeros out of everything (its rejection, its normalization, its weights: tried
with Siril 1.4.4); a value that the arithmetic makes exactly 0 is moved off it. Nothing is clipped: a matched sky
may dip below 0.

The frames are read, reduced, fitted and written side by side, a process each: about 0.1 s a frame of
26 megapixels in all, on 8 processes.
"""

import math
import multiprocessing
import os
import time
import warnings
from concurrent.futures import ProcessPoolExecutor

import numpy as np

import fitsio
from context import JobError, operation, unique_names

MAD_TO_SIGMA = 1.4826
DEFAULT_DETAIL = 256.0
DEFAULT_CLIP = 3.0
SAMPLES = 500_000  # about how many block means a frame is reduced to
ROUNDS = 3  # fits to the reference, then twice to the common image
ITERATIONS = 8  # at most, of the weights of one fit
BLUR_WIDTHS = 3.0  # the blur the factor is measured through, in widths (FWHM) of the widest stars of the set
BLUR_FLOOR = 24.0  # and at least this, in pixels
DEFAULT_STAR_WIDTH = 8.0  # the width of the stars where no frame says
STAR_REACH = 1.5  # how far around a star the sky is not fitted, in widths (FWHM) of the widest stars of the set
PENALTY = 1e-3  # the weight of the smoothness of the surface, against that of the data under one coefficient
MIN_STARS = 20  # the stars the factor is taken from, at least; with fewer, from all that the blurred images show
STAR_SIGNAL = 10.0  # how many times the noise of its sum the light of such a star is, in the common image
MISMATCH = 0.1  # how far the light of a star (or a place) may be from the line through the others, as a share of it
FACTOR_LIMITS = (0.05, 20.0)  # a factor beyond these is of a frame that does not belong to the set
GRID = (12, 16)  # the cells of the sky measured to choose the reference
COVERAGE_SLACK = 0.02  # how much less of the image than the frame covering the most a reference may cover
THREAD_VARIABLES = ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS")


# ---- settings ----


def settings_of(params):
    def number(key, default):
        try:
            value = float(params.get(key))
        except (TypeError, ValueError):
            return default
        return value if math.isfinite(value) else default

    return {
        "detail": min(8192.0, max(64.0, number("detail", DEFAULT_DETAIL))),
        "transparency": params.get("transparency") is not False,
        "clip": min(10.0, max(1.5, number("clip", DEFAULT_CLIP))),
    }


def binning_for(height, width):
    """How many pixels each way make one block: about SAMPLES blocks for the frame."""
    return max(1, int(math.ceil(math.sqrt(height * width / SAMPLES))))


# ---- robust estimates ----


def robust_sigma(values, most=200_000):
    values = values[:: max(1, values.size // most)]
    if values.size == 0:
        return float("nan")
    return MAD_TO_SIGMA * float(np.median(np.abs(values - np.median(values))))


def block_noise(image, valid):
    """The noise of one block mean, from the differences of neighbouring blocks (which cancel all that is smooth)."""
    both = valid[:, 1:] & valid[:, :-1]
    if both.sum() < 100:
        return float("nan")
    return robust_sigma((image[:, 1:] - image[:, :-1])[both]) / math.sqrt(2.0)


# ---- reducing a frame ----


def reduced(channel, reduction):
    """`channel` as means of `reduction` × `reduction` blocks, and which blocks have data: every pixel of the block
    and of the blocks around it (registration interpolates the pixels along the edge of a footprint)."""
    from scipy import ndimage

    h, w = channel.shape[0] // reduction, channel.shape[1] // reduction
    blocks = channel[: h * reduction, : w * reduction].reshape(h, reduction, w, reduction)
    means = blocks.sum(axis=(1, 3), dtype=np.float32) / np.float32(reduction * reduction)
    valid = ~(blocks == 0).any(axis=(1, 3))
    if not valid.all():
        valid = ndimage.binary_erosion(valid, structure=np.ones((3, 3), dtype=bool), border_value=1)
    means[~valid] = 0.0
    return means, valid


def sky_cells(image, valid):
    """The median of each cell of a coarse grid, and the share of the cell that has data."""
    rows, cols = GRID
    h, w = image.shape
    medians = np.full(GRID, np.nan)
    shares = np.zeros(GRID)
    for i in range(rows):
        for j in range(cols):
            part = (slice(i * h // rows, (i + 1) * h // rows), slice(j * w // cols, (j + 1) * w // cols))
            known = valid[part]
            shares[i, j] = float(known.mean()) if known.size else 0.0
            if known.sum() >= 16:
                medians[i, j] = float(np.median(image[part][known]))
    return medians, shares


def read_reduced(task):
    """One frame read and reduced: { name, shape, reduction, channels: [{ image, valid, noise, cells, shares }] }
    or { name, error }."""
    path, name = task
    try:
        values, _ = fitsio.read(path)
    except Exception as error:
        return {"name": name, "error": f"it cannot be read ({error})"}
    channels, height, width = values.shape
    reduction = binning_for(height, width)
    out = []
    for c in range(channels):
        image, valid = reduced(values[c], reduction)
        if valid.sum() < 64:
            return {"name": name, "error": "it is empty"}
        cells, shares = sky_cells(image, valid)
        out.append({"image": image, "valid": valid, "noise": block_noise(image, valid), "cells": cells, "shares": shares})
    return {"name": name, "shape": values.shape, "reduction": reduction, "channels": out}


# ---- the surface ----


class Surface:
    """Tensor-product cubic B-splines over an image of `height` × `width` pixels, knots `detail` pixels apart, and
    their values at the centres of the blocks of `reduction` pixels (or at any rows and columns of pixels)."""

    def __init__(self, height, width, detail, reduction):
        self.height, self.width, self.reduction = height, width, reduction
        self.ty = self.knots(height, detail)
        self.tx = self.knots(width, detail)
        hb, wb = height // reduction, width // reduction
        self.by = self.design(self.ty, (np.arange(hb) + 0.5) * reduction - 0.5)
        self.bx = self.design(self.tx, (np.arange(wb) + 0.5) * reduction - 0.5)
        self.ny, self.nx = self.by.shape[1], self.bx.shape[1]
        from scipy import sparse

        self.pyy_sparse = sparse.csr_matrix((self.by[:, :, None] * self.by[:, None, :]).reshape(hb, self.ny * self.ny))
        self.pxx_sparse = sparse.csr_matrix((self.bx[:, :, None] * self.bx[:, None, :]).reshape(wb, self.nx * self.nx))
        second_y = np.diff(np.eye(self.ny), 2, axis=0)
        second_x = np.diff(np.eye(self.nx), 2, axis=0)
        self.roughness = np.kron(second_y.T @ second_y, np.eye(self.nx)) + np.kron(np.eye(self.ny), second_x.T @ second_x)

    @staticmethod
    def knots(size, detail):
        """Knots spanning the pixels from the edge of the first to the edge of the last, about `detail` apart."""
        segments = max(1, int(round(size / detail)))
        low, high = -0.5, size - 0.5
        step = (high - low) / segments
        return low + step * np.arange(-3, segments + 4, dtype=np.float64)

    @staticmethod
    def design(knots, places):
        from scipy.interpolate import BSpline

        return BSpline.design_matrix(np.clip(places, knots[3], knots[-4]), knots, 3).toarray()

    def fit(self, weights, images):
        """The coefficients of the surfaces that fit each of `images` best, each block weighing as `weights`."""
        from scipy.linalg import solveh_banded

        w = weights.astype(np.float64)
        # (each row of a design has four B-splines that are not 0: the products are taken sparse, and the system,
        # whose coefficients each touch only those within three of them each way, is solved as a band)
        across = (self.pxx_sparse.T @ w.T).T
        normal = np.asarray(self.pyy_sparse.T @ across).reshape(self.ny, self.ny, self.nx, self.nx)
        normal = normal.transpose(0, 2, 1, 3).reshape(self.ny * self.nx, self.ny * self.nx)
        under = max(float(np.trace(normal)) / normal.shape[0], 1e-12)  # the weight of the data under one coefficient
        normal = normal + PENALTY * under * self.roughness + 1e-9 * under * np.eye(normal.shape[0])
        band = 3 * self.nx + 3
        packed = np.zeros((band + 1, normal.shape[0]))
        for offset in range(band + 1):
            packed[band - offset, offset:] = np.diagonal(normal, offset)
        right = np.stack([(self.by.T @ (w * image) @ self.bx).ravel() for image in images], axis=1)
        solved = solveh_banded(packed, right, check_finite=False)
        return [solved[:, at].reshape(self.ny, self.nx) for at in range(len(images))]

    def at_blocks(self, coefficients):
        return (self.by @ coefficients @ self.bx.T).astype(np.float32)

    def at_pixels(self, coefficients):
        rows = self.design(self.ty, np.arange(self.height, dtype=np.float64)).astype(np.float32)
        cols = self.design(self.tx, np.arange(self.width, dtype=np.float64)).astype(np.float32)
        return (rows @ coefficients.astype(np.float32)) @ cols.T


# ---- the fit of one frame ----


def slope(x, y, x_noise, clip):
    """The factor k of y ≈ k · x, through the origin, by least squares with the bias of the noise of x taken out
    (`x_noise`: its variance), without the pairs farther from the line than `clip` times their spread: the noise of
    the difference, and `MISMATCH` of the light itself, which seeing leaves even through the blur."""
    sxx = float(np.dot(x, x))
    if not sxx > 0:
        return None
    k = float(np.dot(x, y)) / sxx
    keep = None
    for _ in range(10):
        apart = y - k * x
        sigma = robust_sigma(apart, 50_000)
        if not sigma > 0:
            break
        kept = np.abs(apart) <= clip * np.sqrt(sigma * sigma + (MISMATCH * k * x) ** 2)
        if kept.sum() < 100:
            return None
        sxx = float(np.dot(x[kept], x[kept])) - int(kept.sum()) * x_noise
        if not sxx > 0:
            return None
        updated = float(np.dot(x[kept], y[kept])) / sxx
        settled = keep is not None and (kept == keep).all() and abs(updated - k) <= 1e-7 * abs(k)
        k, keep = updated, kept
        if settled:
            break
    return k


def fit(frame, frame_valid, common, common_valid, surface, settings, noises, blur, stars=None):
    """The frame fitted to the common image: { k (None where it was not measured), coefficients, low, high,
    residual (the scatter left, in noises of the difference) } or { error }."""
    from scipy import ndimage

    valid = frame_valid & common_valid
    count = int(valid.sum())
    if count < 256:
        return {"error": "it has (almost) no data where the others have"}
    f = np.where(valid, frame, np.float32(0.0))
    m = np.where(valid, common, np.float32(0.0))
    # (the surface is fitted to the sky between the stars: the stars of a frame whose seeing differs leave a hole in
    # the difference with a rim around it, which clipping would cut out unevenly)
    starry = stars > 0 if stars is not None else None
    between = valid & ~starry if starry is not None and (valid & ~starry).sum() >= 256 else valid
    weights = between.copy()
    k, measured = 1.0, False
    noise_m = noises[1]
    if settings["transparency"]:
        cover = ndimage.gaussian_filter(valid.astype(np.float32), blur, mode="constant")
        # (the blurred images change little from one block to the next: every other block each way is enough)
        inside = (valid & (cover > 0.98))[::2, ::2]
        cover = np.maximum(cover, np.float32(1e-6))
        # (the noise of a block blurred so: a Gaussian of `blur` blocks keeps 1 / (4 π blur²) of its variance)
        floor = (noise_m**2 if noise_m > 0 else 0.0) / (4.0 * math.pi * blur * blur)
    previous = None
    for _ in range(ITERATIONS):
        cf, cm = surface.fit(weights, [f, m])
        high_f = f - surface.at_blocks(cf)
        high_m = m - surface.at_blocks(cm)
        found = star_factor(high_f, high_m, stars, valid, noises, settings["clip"]) if settings["transparency"] and stars is not None else None
        if found is not None:
            k, measured = found, True
        elif settings["transparency"] and inside.sum() >= 250:
            x = (ndimage.gaussian_filter(np.where(valid, high_m, np.float32(0.0)), blur, mode="constant") / cover)[::2, ::2][inside]
            y = (ndimage.gaussian_filter(np.where(valid, high_f, np.float32(0.0)), blur, mode="constant") / cover)[::2, ::2][inside]
            signal = float(np.dot(x, x)) / x.size
            found = slope(x.astype(np.float64), y.astype(np.float64), floor, settings["clip"]) if signal > 4.0 * floor else None
            k, measured = (found, True) if found is not None else (1.0, False)
        residual = high_f - np.float32(k) * high_m
        sigma = robust_sigma(residual[between])
        if not sigma > 0:
            break
        updated = between & (np.abs(residual) <= settings["clip"] * sigma)
        if previous is not None and abs(k - previous) <= 1e-6 * abs(k) and np.count_nonzero(updated != weights) <= 1e-4 * count:
            weights = updated
            break
        weights, previous = updated, k
    if not FACTOR_LIMITS[0] <= k <= FACTOR_LIMITS[1]:
        return {"error": f"its brightness is {k:.3g} times the others', which is no frame of the same set"}
    coefficients = cf - k * cm
    sky = surface.at_blocks(coefficients)[valid]
    # (what is left of the difference over what of it is noise from block to block: 1 when nothing but noise is left)
    noise = block_noise(residual, between)
    return {
        "k": k if measured else None,
        "factor": k,
        "coefficients": coefficients,
        "low": float(sky.min()),
        "high": float(sky.max()),
        "residual": sigma / noise if noise > 0 else None,
    }


def star_factor(high_f, high_m, labels, valid, noises, clip):
    """The factor from the light of the stars: the sum of the frame and of the common image over each star's blocks
    (its whole light, however its seeing spread it), and the ratio the bulk of the stars agree on, each weighing by
    the noise of its sums and `MISMATCH` of its light. None with fewer than `MIN_STARS` stars well above the noise."""
    from scipy import ndimage

    count = int(labels.max())
    if count < MIN_STARS:
        return None
    index = np.arange(1, count + 1)
    area = ndimage.sum_labels(np.ones(labels.shape, dtype=np.float32), labels, index)
    whole = ndimage.sum_labels(~valid, labels, index) == 0
    light_f = ndimage.sum_labels(high_f, labels, index)
    light_m = ndimage.sum_labels(high_m, labels, index)
    noise_f, noise_m = (value if value > 0 else 0.0 for value in noises)
    chosen = whole & (light_m > STAR_SIGNAL * max(noise_f, noise_m) * np.sqrt(area))
    if chosen.sum() < MIN_STARS:
        return None
    area, light_f, light_m = area[chosen], light_f[chosen], light_m[chosen]
    k = float(light_f.sum() / light_m.sum())
    for _ in range(10):
        variance = area * (noise_f**2 + (k * noise_m) ** 2) + (MISMATCH * k * light_m) ** 2
        keep = np.abs(light_f - k * light_m) <= clip * np.sqrt(variance)
        if keep.sum() < MIN_STARS:
            return None
        weight = 1.0 / variance[keep]
        updated = float(np.sum(weight * light_f[keep] * light_m[keep]) / np.sum(weight * light_m[keep] ** 2))
        settled = abs(updated - k) <= 1e-7 * abs(k)
        k = updated
        if settled:
            break
    return k if math.isfinite(k) and k > 0 else None


def star_blocks(image, valid, reach):
    """Where the common image has stars (what stands out from the median of the 5 × 5 blocks around it), and `reach`
    blocks around them; less far where that would cover more than half of the image."""
    from scipy import ndimage

    above = np.where(valid, image - ndimage.median_filter(image, size=5, mode="nearest"), np.float32(0.0))
    sigma = robust_sigma(above[valid])
    if not sigma > 0:
        return None
    found = valid & (above > 3.0 * sigma)
    for steps in range(reach, -1, -1):
        span = np.arange(-steps, steps + 1)
        wide = ndimage.binary_dilation(found, structure=(span[:, None] ** 2 + span[None, :] ** 2) <= steps * steps) if steps else found
        if wide[valid].mean() <= 0.5:
            return wide
    return None


def star_labels(image, valid, reach):
    """The stars of `star_blocks`, each numbered (0 where none is), or None."""
    from scipy import ndimage

    found = star_blocks(image, valid, reach)
    return None if found is None else ndimage.label(found)[0].astype(np.int32)


def matched(frame, valid, fitted):
    """The frame put onto the common sky, at the size of the blocks (for the next common image)."""
    out = (frame - fitted["sky"]) / np.float32(fitted["factor"])
    return np.where(valid, out, np.float32(np.nan))


def median_of(stack):
    """The median of each place over the frames that have it (NaN where none has), in slices that stay small."""
    out = np.full(stack[0].shape, np.nan, dtype=np.float32)
    rows = stack[0].shape[0]
    step = max(1, int(4_000_000 // max(1, len(stack) * stack[0].shape[1])))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        for start in range(0, rows, step):
            out[start : start + step] = np.nanmedian(np.stack([layer[start : start + step] for layer in stack]), axis=0)
    return out


# ---- the reference ----


def coverage_of(frame):
    """The share of the image a reduced frame has data on (in all of its channels)."""
    return float(np.mean(np.logical_and.reduce([channel["valid"] for channel in frame["channels"]])))


def candidates_of(reduced_frames):
    """Which frames may give their sky: those that cover (within `COVERAGE_SLACK` of the image) as much as the frame
    that covers the most. A frame turned against the others covers less, and its sky says nothing of the rest: every
    other frame's surface would be continued past its edge, and the common image made of those would keep what the
    continuation made up (tried on 26 frames at two rotator angles, 58° apart: the reference chosen was one of the
    turned frames, and the master had a dark corner and dark patches with a bright band between them where it had
    no data)."""
    coverages = [coverage_of(frame) for frame in reduced_frames]
    most = max(coverages)
    return [coverage >= most - COVERAGE_SLACK for coverage in coverages]


def chosen_reference(reduced_frames, candidates):
    """Of the `candidates`, the frame whose sky is flattest: the least scatter of its cells' medians about the plane
    through them, over the cells every frame covers (or, where too few are, over its own). Colour frames go by the
    sum of their channels. (The first guess of `consensus_reference`.)"""
    shares = np.min([[channel["shares"] for channel in frame["channels"]] for frame in reduced_frames], axis=(0, 1))
    common = shares >= 0.9
    rows, cols = np.mgrid[0 : GRID[0], 0 : GRID[1]]
    scores = []
    for frame, candidate in zip(reduced_frames, candidates):
        if not candidate:
            scores.append(math.inf)
            continue
        score = 0.0
        for channel in frame["channels"]:
            use = common if common.sum() >= 12 else channel["shares"] >= 0.9
            use = use & np.isfinite(channel["cells"])
            if use.sum() < 4:
                score = math.inf
                break
            design = np.stack([np.ones(int(use.sum())), cols[use], rows[use]], axis=1)
            values = channel["cells"][use]
            fitted, *_ = np.linalg.lstsq(design, values, rcond=None)
            score += float(np.std(values - design @ fitted))
        scores.append(score)
    return int(np.argmin(scores))


# ---- writing ----

STATE = {}


def start(geometry):
    height, width, _, reduction = geometry
    STATE["surface"] = Surface(*geometry)
    STATE["broad"] = broad_surface(height, width, reduction)


def write_matched(task):
    """One frame written matched: { name } or { name, error }."""
    path, target, name, factors, coefficients = task
    began = time.time()
    try:
        values, header = fitsio.read(path)
    except Exception as error:
        return {"name": name, "error": f"it cannot be read ({error})"}
    surface = STATE["surface"]
    for c in range(values.shape[0]):
        channel = values[c]
        empty = channel == 0
        channel -= surface.at_pixels(coefficients[c])
        channel /= np.float32(factors[c])
        # (exact zeros are what the stack leaves out: a value with data is never one)
        channel[(channel == 0) & ~empty] = np.float32(1e-12)
        channel[empty] = 0.0
    said = ", ".join(f"{factor:.4f}" for factor in factors)
    fitsio.write(target, values, header, history=f"Sky matching: transparency {said}")
    return {"name": name, "seconds": time.time() - began}


# ---- the operation ----


def processes_for(frames, shape, env):
    """How many frames are read or written at once: as many as there are processors, within about 12 GB, and no
    more than 8 (beyond a few at once the disk is what is waited for)."""
    try:
        wanted = int(env.get("threads") or 0)
    except (TypeError, ValueError):
        wanted = 0
    cores = wanted if wanted > 0 else (os.cpu_count() or 4)
    each = 3.0 * shape[0] * shape[1] * shape[2] * 4  # the frame, the surface, what is written
    return max(1, min(frames, cores, 8, int(12e9 // max(each, 1.0))))


class Workers:
    """Processes side by side, each with the surface of the job; or this process alone, for one."""

    def __init__(self, count, geometry):
        self.pool, self.before = None, {}
        if count <= 1:
            start(geometry)
            return
        # one thread of arithmetic in each process: they are side by side already
        self.before = {name: os.environ.get(name) for name in THREAD_VARIABLES}
        os.environ.update({name: "1" for name in THREAD_VARIABLES})
        self.pool = ProcessPoolExecutor(
            max_workers=count, mp_context=multiprocessing.get_context("spawn"), initializer=start, initargs=(geometry,)
        )

    def map(self, function, tasks):
        return [function(task) for task in tasks] if self.pool is None else list(self.pool.map(function, tasks))

    def __enter__(self):
        return self

    def __exit__(self, *_):
        if self.pool is not None:
            self.pool.shutdown()
        for name, value in self.before.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


def same_file(a, b):
    return (a.get("hash") is not None and a.get("hash") == b.get("hash")) or os.path.realpath(a["path"]) == os.path.realpath(b["path"])


def star_width(entries):
    """The width (FWHM, pixels) of the widest stars of the set, from what registration measured of each frame."""
    import json

    widths = []
    for entry in entries:
        try:
            with open(entry.get("sidecar") or "", encoding="utf-8") as source:
                width = float(json.load(source).get("fwhm"))
            if math.isfinite(width) and width > 0:
                widths.append(width)
        except (OSError, ValueError, TypeError, AttributeError):
            continue
    return max(widths) if widths else DEFAULT_STAR_WIDTH


def fit_task(task):
    """A fit in a process of the pool: with the surface of the job, or with one cubic over the frame (`coarse`)."""
    *arguments, coarse = task
    return fit(*arguments[:4], STATE["broad" if coarse else "surface"], *arguments[4:])


def fit_round(frames, commons, noise_of, settings, blur, workers, coarse):
    """Every frame (every channel) fitted to the common images, in the pool; with each fit its surface at the blocks."""
    channels = len(commons)
    tasks = [
        (channel["image"], channel["valid"], *commons[c][:2], settings, (channel["noise"], noise_of[c]), blur, commons[c][2], coarse)
        for frame in frames
        for c, channel in enumerate(frame["channels"])
    ]
    done = iter(workers.map(fit_task, tasks))
    return [[next(done) for _ in range(channels)] for _ in frames]


def consensus_reference(frames, initial, candidates, surface, settings, blur, reach, workers):
    """Of the `candidates`, the frame whose own sky is most like that of all of them. Every frame is fitted to `initial` with the
    surface of the job, which measures its sky against that one frame's: `s_i − s_initial` (in the common image's
    units, the surface over the factor). The median of those, place by place, is the sky most frames agree on, also
    against `initial`'s: `median(s) − s_initial`. Their difference, `s_i − median(s)`, no longer depends on which frame
    was the first guess; the frame chosen is the one whose difference is the nearest to a plane (the least scatter
    about the plane through it), so that a glow of its own, a streak of cloud or a band of twilight, is not laid over
    every frame. (Measured against a median of the frames matched to `initial`, as this once was, the first guess
    kept its own broad sky in that median and was chosen however much glow it had.)"""
    channels = len(frames[initial]["channels"])
    commons = [(frames[initial]["channels"][c]["image"], frames[initial]["channels"][c]["valid"]) for c in range(channels)]
    commons = [(image, valid, star_labels(image, valid, reach)) for image, valid in commons]
    noise_of = [frames[initial]["channels"][c]["noise"] for c in range(channels)]
    fits = fit_round(frames, commons, noise_of, settings, blur, workers, False)
    skies = []  # per frame, per channel: its sky against initial's at the blocks (NaN where it has no data), or None
    for frame, each in zip(frames, fits):
        if not frame.get("output", True) or any("error" in found for found in each):
            skies.append(None)
            continue
        skies.append(
            [
                np.where(frame["channels"][c]["valid"] & commons[c][1], surface.at_blocks(found["coefficients"]) / np.float32(found["factor"]), np.float32(np.nan))
                for c, found in enumerate(each)
            ]
        )
    if sum(sky is not None for sky in skies) < 3:
        return initial
    agreed = [median_of([sky[c] for sky in skies if sky is not None]) for c in range(channels)]
    h, w = agreed[0].shape
    rows, cols = np.mgrid[0:h, 0:w]
    scores = []
    for sky, candidate in zip(skies, candidates):
        if sky is None or not candidate:
            scores.append(math.inf)
            continue
        score = 0.0
        for c in range(channels):
            use = np.isfinite(sky[c]) & np.isfinite(agreed[c])
            if use.sum() < 16:
                score = math.inf
                break
            own = (sky[c] - agreed[c])[use]
            design = np.stack([np.ones(own.size), cols[use], rows[use]], axis=1)
            fitted, *_ = np.linalg.lstsq(design[::7], own[::7], rcond=None)
            score += float(np.std(own - design @ fitted))
        scores.append(score)
    return int(np.argmin(scores))


def broad_surface(height, width, reduction):
    """One cubic over the whole image."""
    return Surface(height, width, max(height, width), reduction)


def match_all(frames, base, surface, settings, blur, reach, workers, log):
    """Every frame fitted to the common image, `ROUNDS` times. Returns the last fits, one per frame (per channel)."""
    channels = len(frames[base]["channels"])
    commons = [(frames[base]["channels"][c]["image"], frames[base]["channels"][c]["valid"]) for c in range(channels)]
    commons = [(image, valid, star_labels(image, valid, reach)) for image, valid in commons]
    noise_of = [frames[base]["channels"][c]["noise"] for c in range(channels)]
    broad = broad_surface(surface.height, surface.width, surface.reduction)
    fits = None
    for round_ in range(ROUNDS):
        began = time.time()
        fits = fit_round(frames, commons, noise_of, settings, blur, workers, False)
        for each in fits:
            for found in each:
                if "error" not in found:
                    found["sky"] = surface.at_blocks(found["coefficients"])
        if round_ == ROUNDS - 1:
            log(f"Round {round_ + 1}: every frame fitted to the common image ({time.time() - began:.1f} s).")
            break
        # the common image: the median of the frames matched, put back on the reference's level and broad gradient
        updated = []
        for c in range(channels):
            layers = [
                matched(frame["channels"][c]["image"], frame["channels"][c]["valid"], each[c])
                for frame, each in zip(frames, fits)
                if not any("error" in one for one in each) and frame.get("output", True)
            ]
            if not layers:
                return fits
            common = median_of(layers)
            common_valid = np.isfinite(common)
            common = np.where(common_valid, common, np.float32(0.0))
            stars = star_labels(common, common_valid, reach)
            gauge = fit(frames[base]["channels"][c]["image"], frames[base]["channels"][c]["valid"], common, common_valid, broad, settings,
                        (frames[base]["channels"][c]["noise"], block_noise(common, common_valid)), blur, stars)  # fmt: skip
            if "error" in gauge:
                return fits
            common = np.where(common_valid, gauge["factor"] * common + broad.at_blocks(gauge["coefficients"]), np.float32(0.0))
            updated.append((common.astype(np.float32), common_valid, stars))
            noise_of[c] = block_noise(common, common_valid)
        commons = updated
        log(f"Round {round_ + 1}: fitted, and the common image made of the frames ({time.time() - began:.1f} s).")
    # the transparency is said against the reference's
    for c in range(channels):
        reference = fits[base][c]
        if "error" in reference or not reference["factor"] > 0:
            continue
        scale = reference["factor"]
        for each in fits:
            found = each[c]
            if "error" not in found:
                found["factor"] /= scale
                if found["k"] is not None:
                    found["k"] /= scale
    return fits


@operation("skymatch")
def skymatch(context):
    """Every frame on in_frames given the sky of the reference (in_reference, or the frame whose sky is the most like
    all of theirs): the module's description says how. Settings: detail (pixels, 256), transparency (true), clip
    (sigma, 3)."""
    began = time.time()
    entries = context.files("in_frames")
    if not entries:
        raise JobError("No frames arrive to match")
    settings = settings_of(context.params)
    log = context.log
    names = [os.path.basename(entry["path"]) for entry in entries]
    tasks = [(entry["path"], name) for entry, name in zip(entries, names)]
    given = context.file("in_reference") if context.has("in_reference") else None
    base = None
    if given is not None:
        base = next((at for at, entry in enumerate(entries) if same_file(entry, given)), None)
        if base is None:
            tasks.append((given["path"], os.path.basename(given["path"])))
    try:
        shape = fitsio.shape(entries[0]["path"])
    except Exception as error:
        raise JobError(f"{names[0]} cannot be read: {error}") from error
    channels, height, width = shape
    reduction = binning_for(height, width)
    surface = Surface(height, width, settings["detail"], reduction)
    with Workers(processes_for(len(tasks), shape, context.env), (height, width, settings["detail"], reduction)) as workers:
        read = workers.map(read_reduced, tasks)
        reference = None
        if given is not None and base is None:
            reference = read.pop()
            if "error" in reference:
                raise JobError(f"The reference cannot be used: {reference['error']}")
            if reference["shape"] != shape:
                raise JobError(f"The reference is {size_of(reference['shape'])} and the frames {size_of(shape)}")
            reference["output"] = False
        left_out, usable = [], []
        for at, frame in enumerate(read):
            if "error" not in frame and frame["shape"] != shape:
                frame = {"name": frame["name"], "error": f"it is {size_of(frame['shape'])} and {names[0]} {size_of(shape)}"}
            if "error" in frame:
                log(f"{frame['name']} is left out: {frame['error']}.")
                left_out.append({"name": frame["name"], "reason": frame["error"]})
                continue
            frame["index"] = at
            usable.append(frame)
        if not usable:
            raise JobError(f"No frame can be matched: {left_out[0]['name']}: {left_out[0]['reason']}")
        if reference is not None:
            usable.append(reference)
            base_at = len(usable) - 1
        elif base is not None:
            base_at = next((at for at, frame in enumerate(usable) if frame["index"] == base), None)
            if base_at is None:
                raise JobError(f"The reference, {names[base]}, cannot be used: it is left out")
        else:
            candidates = candidates_of(usable)
            base_at = chosen_reference(usable, candidates)
        widest = star_width(entries)
        blur = max(BLUR_FLOOR, BLUR_WIDTHS * widest) / reduction
        reach = int(math.ceil(STAR_REACH * widest / reduction))
        log(
            f"Sky matching of {len(usable) - (reference is not None)} frames ({width} × {height}, in blocks of {reduction} × {reduction}): "
            f"a surface with knots {settings['detail']:g} pixels apart ({surface.nx} × {surface.ny} coefficients), "
            + (f"transparency measured through a blur of {blur * reduction:.0f} pixels" if settings["transparency"] else "no transparency factor")
            + f", outliers beyond {settings['clip']:g} sigma left out. Read in {time.time() - began:.1f} s."
        )
        if given is None and len(usable) > 2:
            chose = time.time()
            base_at = consensus_reference(usable, base_at, candidates, surface, settings, blur, reach, workers)
            turned = len(candidates) - sum(candidates)
            log(
                f"The sky given to all: that of {usable[base_at]['name']}, the most like all of theirs ({time.time() - chose:.1f} s)"
                + (f"; {turned} frame{'s' if turned != 1 else ''} covering less of the image not considered for it." if turned else ".")
            )
        elif reference is not None or base is not None:
            given_cover = coverage_of(usable[base_at])
            most = max(coverage_of(frame) for frame in usable)
            if given_cover < most - COVERAGE_SLACK:
                log(
                    f"The reference covers {given_cover:.0%} of the image and other frames {most:.0%}: where it has no data their sky "
                    "is guessed by continuing it past its edge, which can leave dark or bright patches there."
                )
        reference_name = usable[base_at]["name"]
        fits = match_all(usable, base_at, surface, settings, blur, reach, workers, log)

        writes, kept, out_names = [], [], unique_names(entries)
        for at, (frame, each) in enumerate(zip(usable, fits)):
            if not frame.get("output", True):
                continue
            wrong = next((one["error"] for one in each if "error" in one), None)
            if wrong:
                log(f"{frame['name']} is left out: {wrong}.")
                left_out.append({"name": frame["name"], "reason": wrong})
                continue
            entry = entries[frame["index"]]
            target = context.out(f"{out_names[frame['index']]}.fit")
            writes.append((entry["path"], target, frame["name"], [one["factor"] for one in each], [one["coefficients"] for one in each]))
            kept.append((frame, each, entry, target, at == base_at))
            said = ", ".join(
                f"transparency {'–' if one['k'] is None else format(one['k'], '.4f')}, sky {one['low']:+.3e} to {one['high']:+.3e}, "
                + ("residual –" if one["residual"] is None else f"residual {one['residual']:.2f}")
                for one in each
            )
            log(f"{frame['name']}: {said}")
        written = time.time()
        done = workers.map(write_matched, writes)
    log(f"Written in {time.time() - written:.1f} s; {time.time() - began:.1f} s in all.")

    listed = []
    for (frame, each, entry, target, is_reference), result in zip(kept, done):
        if "error" in result:
            left_out.append({"name": frame["name"], "reason": result["error"]})
            continue
        context.emit("out_files", target, entry.get("sidecar"))
        listed.append(
            {
                "name": frame["name"],
                "reference": is_reference,
                "transparency": [one["k"] for one in each],
                "skyLow": [one["low"] for one in each],
                "skyHigh": [one["high"] for one in each],
                "residual": [one["residual"] for one in each],
            }
        )
    if not listed:
        raise JobError(f"No frame could be matched: {left_out[0]['name']}: {left_out[0]['reason']}")
    context.results = {"kind": "skymatch", "reference": reference_name, "chosen": given is None, "frames": listed, "leftOut": left_out}
    factors = [k for frame in listed for k in frame["transparency"] if k is not None]
    reach = max(max(abs(low), abs(high)) for frame in listed for low, high in zip(frame["skyLow"], frame["skyHigh"]))
    context.message = (
        f"{len(listed)} of {len(entries)} frames matched to the sky of {reference_name} ("
        + (f"transparency {min(factors):.3f} to {max(factors):.3f}, " if factors else "")
        + f"sky moved by up to {reach:.2e})"
    )


def size_of(shape):
    return f"{shape[2]} × {shape[1]} pixels, {shape[0]} channel{'s' if shape[0] > 1 else ''}"
