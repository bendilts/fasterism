"""Background model (shared/src/tool/custom.ts): a smooth model of the sky, fitted to samples of it, taken out of
the image. The app's own, as Siril's `subsky` cannot be kept off the subject (it places its samples itself and
drops those brighter than the median of the whole image by more than its tolerance, which on a strong gradient
is the sky of the bright side) and fits only a polynomial of the whole frame or functions that follow the
nebulosity too.

The samples are boxes on a grid, `samples` to a row: the median of each box's pixels, of those the sky mask
(`in_sky`, where one arrives: it says where to sample, and is no mask the result is blended through) has as
sky, and only of a box that is at least `MIN_SKY` sky; pixels that are 0 (the empty borders of a registered
frame) are no sky. The model is fitted again and again, each time leaving out the samples that stand more than
`tolerance` times the scatter of the samples about it above it (the subject, a star, what a mask missed) or
`tolerance` × `SHADOWS_RELAXATION` below it, until the samples kept stay the same. (With a sky mask made from a
starless copy the subject is out already, and a higher tolerance keeps the samples of a corner the flats left
brighter, which the model is to follow: the Starless gradient removal block runs it at 6.) It is a thin-plate spline (`smoothing` from following the samples exactly to stiff) or a polynomial of
`degree`, in each channel by itself. What the step gives is the image less the model plus the median of the
model (so the sky keeps its level), within black and white, and 0 where the image is 0; and, while a line
leaves it, the model.

"Lowest degree that fits" (`model` auto) fits the polynomials of degree 1 to 4 in turn, each as above, and keeps
the lowest beyond which one more degree takes less than `AUTO_GAIN` off the scatter of the samples about it: what
a higher degree gains after that is the shape of faint nebulosity among the samples more than of the sky. (On the
sky of masters whose best model was known, it chose that one: a degree 2 where a plane left a bowl and the spline
took the faint emission between the lobes of the subject.) It is never a spline.

The step says how much of the faint subject the model takes beyond what a plane fitted to the same samples
takes (`faint_taken`): of the blocks of the image that stand above the plane, the fainter half, the median of
how far the model rises above the plane there, as a share of how far the image does. A spline or a high degree
that follows faint nebulosity takes a large share of it (a third or more); a gradient that is really curved
takes some too, so the number is for comparing the models of one image, not a verdict.
"""

import math

import numpy as np

import fitsio
from context import JobError, operation
from ops_tools import setting, stored

MIN_SKY = 0.75  # the share of a sample's box the mask must call sky (a mask value of at least a half)
SHADOWS_RELAXATION = 3.0  # how much further below the model than above it a sample may be (a dark lane is sky)
COARSE = 16  # pixels between the points the model is worked out at; between them it is bilinear
ROUNDS = 25
AUTO_GAIN = 0.25  # the share of the samples' scatter one more degree has to take off to be worth it (model auto)
FAINT_BLOCK = 64  # pixels to a side of the blocks the faint subject is measured in (faint_taken)


def samples_of(values, mask, per_row):
    """The grid's boxes that count: their centres (x, y) and medians."""
    height, width = values.shape
    step = width / per_row
    rows = max(1, int(round(height / step)))
    step_y = height / rows
    half = max(2, int(step * 0.4))
    xs, ys, medians = [], [], []
    for j in range(rows):
        cy = int((j + 0.5) * step_y)
        for i in range(per_row):
            cx = int((i + 0.5) * step)
            y0, y1, x0, x1 = max(0, cy - half), min(height, cy + half + 1), max(0, cx - half), min(width, cx + half + 1)
            box = values[y0:y1, x0:x1]
            sky = box > 0
            if mask is not None:
                sky &= mask[y0:y1, x0:x1] >= 0.5
            if sky.mean() < MIN_SKY:
                continue
            xs.append(cx)
            ys.append(cy)
            medians.append(float(np.median(box[sky])))
    return np.array(xs, dtype=np.float64), np.array(ys, dtype=np.float64), np.array(medians, dtype=np.float64)


def polynomial_terms(u, v, degree):
    return np.stack([u ** (d - k) * v**k for d in range(degree + 1) for k in range(d + 1)], axis=-1)


def scatter(residuals):
    """1.4826 × the MAD: the scatter of the samples about the model."""
    if residuals.size == 0:
        return 0.0
    return 1.4826 * float(np.median(np.abs(residuals - np.median(residuals))))


def fitted(spline, degree, smoothing, u, v, z, scale):
    """The model through the samples (u, v: -1 to 1 along the longer side), as a function of u, v. `scale`: the
    scatter of the samples, which the spline's smoothing is measured in."""
    if not spline:
        terms = polynomial_terms(u, v, degree)
        coefficients, *_ = np.linalg.lstsq(terms, z, rcond=None)
        return lambda uu, vv: polynomial_terms(uu, vv, degree) @ coefficients
    from scipy.interpolate import RBFInterpolator  # (here, not at the top: every job of the worker loads this module)

    scale = scale if scale > 0 else 1.0
    # (smoothing 0 follows the samples all but exactly, 1 is all but a plane: 10^-4 to 10^-1 of a sample's scatter²
    # for each sample)
    weight = 10.0 ** (-4.0 + 3.0 * smoothing) * len(z)
    spline_of = RBFInterpolator(np.c_[u, v], z / scale, kernel="thin_plate_spline", smoothing=weight, degree=1)
    return lambda uu, vv: spline_of(np.c_[uu, vv]) * scale


def needed(spline, degree):
    """How many samples a model needs."""
    return 3 if spline else (degree + 1) * (degree + 2) // 2


def robust_fit(u, v, z, spline, degree, smoothing, tolerance, scale):
    """The model fitted to the samples, those that stand off it (the subject, stars, what a sky mask missed) left
    out until none is: the model (a function of u, v), which samples it kept, and their scatter about it."""
    least = needed(spline, degree)
    use = np.ones(z.size, dtype=bool)
    for _ in range(ROUNDS):
        model = fitted(spline, degree, smoothing, u[use], v[use], z[use], scale)
        residuals = z - model(u, v)
        spread = scatter(residuals[use])
        still = (residuals <= tolerance * spread) & (residuals >= -SHADOWS_RELAXATION * tolerance * spread)
        if np.count_nonzero(still) < least or bool(np.all(still == use)):
            break
        use = still
    model = fitted(spline, degree, smoothing, u[use], v[use], z[use], scale)
    return model, use, scatter((z - model(u, v))[use])


def sky_model(values, mask, spline, degree, smoothing, per_row, tolerance, auto=False):
    """The model of one channel at full size, how many samples it was fitted to of how many there were, the
    degree of the polynomial (None for a spline; the one chosen, with `auto`), and the plane fitted to the same
    samples (for faint_taken; None where the model is a plane)."""
    height, width = values.shape
    xs, ys, z = samples_of(values, mask, per_row)
    least = needed(spline, 1 if auto else degree)
    if z.size < least:
        raise JobError(
            f"only {z.size} samples of the sky were found (the model needs {least}): the sky mask leaves too little sky, "
            "or the image is mostly empty; fewer samples to a row make bigger boxes"
        )
    longer = float(max(width, height))
    u, v = (2.0 * xs - width) / longer, (2.0 * ys - height) / longer
    # (what the spline's smoothing is measured in: the scatter of the samples about a plane, which stays the same
    # however many samples are left out)
    scale = scatter(z - fitted(False, 1, 0.0, u, v, z, 1.0)(u, v))
    plane, plane_use, plane_spread = robust_fit(u, v, z, False, 1, 0.0, tolerance, scale)
    if auto:
        # one degree more while it takes enough off the scatter (and there are the samples for it)
        model, use, spread, degree = plane, plane_use, plane_spread, 1
        while degree < 4 and z.size >= needed(False, degree + 1):
            higher, higher_use, higher_spread = robust_fit(u, v, z, False, degree + 1, 0.0, tolerance, scale)
            if not higher_spread < (1.0 - AUTO_GAIN) * spread:
                break
            model, use, spread, degree = higher, higher_use, higher_spread, degree + 1
    elif not spline and degree == 1:
        model, use = plane, plane_use
    else:
        model, use, _ = robust_fit(u, v, z, spline, degree, smoothing, tolerance, scale)
    full = drawn(model, width, height, longer)
    flat = None if (not spline and degree == 1) else drawn(plane, width, height, longer)
    return full, int(np.count_nonzero(use)), int(z.size), (None if spline else degree), flat


def block_medians(values, size):
    """The median of every whole block of size × size pixels."""
    h, w = values.shape[0] // size, values.shape[1] // size
    if h == 0 or w == 0:
        return np.zeros((0, 0), dtype=np.float32)
    blocks = values[: h * size, : w * size].reshape(h, size, w, size).transpose(0, 2, 1, 3).reshape(h, w, size * size)
    return np.median(blocks, axis=2)


def faint_taken(values, model, plane):
    """Of the blocks that stand above the plane by more than three times the blocks' scatter (the subject), the
    fainter half: the median of how far the model rises above the plane there, as a share of how far the image
    does. None where there is too little subject to say."""
    image = block_medians(values, FAINT_BLOCK)
    if image.size == 0:
        return None
    above = image - block_medians(plane, FAINT_BLOCK)
    lifted = block_medians(model, FAINT_BLOCK) - block_medians(plane, FAINT_BLOCK)
    valid = block_medians((values > 0).astype(np.float32), FAINT_BLOCK) >= 1.0
    if np.count_nonzero(valid) < 16:
        return None
    spread = scatter(above[valid])
    subject = valid & (above > 3.0 * spread)
    if np.count_nonzero(subject) < 8:
        return None
    faint = subject & (above <= np.median(above[subject]))
    level = float(np.median(above[faint]))
    return float(np.median(lifted[faint])) / level if level > 0 else None


def drawn(model, width, height, longer):
    """The model worked out every COARSE pixels and bilinearly between, at full size, in 32 bits."""
    gx = np.arange(0.0, width + COARSE, COARSE)
    gy = np.arange(0.0, height + COARSE, COARSE)
    grid_x, grid_y = np.meshgrid(gx, gy)
    coarse = np.asarray(model(((2.0 * grid_x - width) / longer).ravel(), ((2.0 * grid_y - height) / longer).ravel()))
    coarse = coarse.reshape(grid_y.shape)

    def between(length, count):
        at = np.clip(np.arange(length) / COARSE, 0.0, count - 1.0)
        first = np.minimum(np.floor(at).astype(np.int64), count - 2) if count > 1 else np.zeros(length, dtype=np.int64)
        return first, np.minimum(first + 1, count - 1), at - first

    x0, x1, tx = between(width, coarse.shape[1])
    y0, y1, ty = between(height, coarse.shape[0])
    across = coarse[:, x0] * (1.0 - tx) + coarse[:, x1] * tx
    full = np.empty((height, width), dtype=np.float32)
    for start in range(0, height, 256):
        rows = slice(start, min(height, start + 256))
        share = ty[rows, np.newaxis]
        full[rows] = across[y0[rows]] * (1.0 - share) + across[y1[rows]] * share
    return full


@operation("backgroundmodel")
def backgroundmodel(context):
    """The image less a model of its sky (see above); the model on out_model while a line leaves it."""
    values, header = fitsio.read(context.path("in_image"))
    p = context.params
    mask = None
    if context.has("in_sky"):
        mask_values, _ = fitsio.read(context.path("in_sky"))
        if mask_values.shape[1:] != values.shape[1:]:
            raise JobError(
                f"the sky mask is {mask_values.shape[2]} × {mask_values.shape[1]} pixels and the image "
                f"{values.shape[2]} × {values.shape[1]}: make the mask from this image, or one of its size"
            )
        mask = mask_values[0]
    chosen = p.get("model", "spline")
    auto = chosen == "auto"
    spline = chosen not in ("polynomial", "auto")
    degree = max(1, min(4, int(setting(p, "degree", 1.0))))
    smoothing = min(1.0, max(0.0, setting(p, "smoothing", 0.0)))
    per_row = max(4, int(setting(p, "samples", 24.0)))
    tolerance = setting(p, "tolerance", 3.0)
    if not (math.isfinite(tolerance) and tolerance > 0):
        raise JobError("the sample tolerance has to be above 0")
    result = np.empty_like(values)
    models = np.empty_like(values)
    kept, degrees, taken = [], [], []
    for channel in range(values.shape[0]):
        model, used, found, chosen_degree, plane = sky_model(values[channel], mask, spline, degree, smoothing, per_row, tolerance, auto)
        level = float(np.median(model))
        corrected = values[channel].astype(np.float64) - model + level
        result[channel] = np.where(values[channel] == 0, 0.0, stored(corrected))
        models[channel] = model
        kept.append(f"{used} of {found}")
        degrees.append(chosen_degree)
        if plane is not None:
            share = faint_taken(values[channel], model, plane)
            if share is not None:
                taken.append(share)
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, result, header)
    context.emit("out_image", target)
    if "out_model" in (context.options.get("read") or []):
        model_path = context.out(f"{context.name}_model.fit")
        fitsio.write(model_path, models.astype(np.float32), header)
        context.emit("out_model", model_path)
    if spline:
        what = "spline"
    else:
        said = str(degrees[0]) if len(set(degrees)) == 1 else ", ".join(str(one) for one in degrees)
        what = f"polynomial of degree {said}" + (" (the lowest that fits the sky)" if auto else "")
    samples = kept[0] if len(set(kept)) == 1 else ", ".join(kept)
    message = f"{what}, fitted to {samples} samples of the sky"
    if taken and max(taken) >= 0.05:
        message += f"; under the fainter half of the subject it takes {round(100 * max(taken))} % of its level more than a plane would"
    context.message = message
