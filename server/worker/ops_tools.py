"""The app's own tools that are arithmetic on images (shared/src/tool/custom.ts): Auto crop, Lightness mask,
Background mask and Blend images.

The editor draws some of these itself while a setting is dragged (the blend of shared/src/tool/blend.ts, the lightness of web/src/app/workflow/steps/lab.ts), and what is generated has to be
what it drew: so the arithmetic here is done as it is there, on the samples as they are stored (32 bits), in
double precision, and the result is stored in 32 bits again. The status lines are written as they always were,
numbers and all (`fixed`, `text`).
"""

import json
import math
from decimal import ROUND_HALF_UP, Decimal

import numpy as np

import coverage as stacked_coverage
import fitsio
from context import JobError, operation

# ---- numbers as the settings give them and as the status lines say them ----


def setting(params, key, default):
    """A setting as a number; `default` where it is missing or is no number."""
    value = params.get(key)
    if isinstance(value, bool):
        return float(value)
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(value) else default
    try:
        value = float(str(value).strip()) if value is not None and str(value).strip() else default
    except ValueError:
        return default
    return value if math.isfinite(value) else default


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def rounded(value):
    """The nearest whole number, a half going up."""
    return int(math.floor(value + 0.5))


def fixed(value, digits):
    """The number with `digits` decimals, a half rounded away from zero: "0.00172"."""
    value = float(value)
    if not math.isfinite(value):
        return "NaN" if math.isnan(value) else ("Infinity" if value > 0 else "-Infinity")
    return str(Decimal(value).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))


def text(value):
    """The number as the editor writes it: the shortest that reads back the same, and no ".0" on a whole one."""
    value = float(value)
    if math.isnan(value):
        return "NaN"
    if math.isinf(value):
        return "Infinity" if value > 0 else "-Infinity"
    if value == 0:
        return "0"
    shortest = repr(value)
    if 1e-6 <= abs(value) < 1e21:
        plain = format(Decimal(shortest), "f")
        return plain[:-2] if plain.endswith(".0") else plain
    mantissa, exponent = shortest.split("e")
    return f"{mantissa.removesuffix('.0')}e{'+' if int(exponent) > 0 else '-'}{abs(int(exponent))}"


def stored(values):
    """What a result is kept as: within black and white, in 32 bits."""
    return np.clip(values, 0.0, 1.0).astype(np.float32)


# ---- Auto crop ----


def span(levels, coverage):
    """The first of `levels` that is not below `coverage` and one past the last: both the length where none is."""
    enough = np.flatnonzero(~(levels < coverage))
    return (int(enough[0]), int(enough[-1]) + 1) if enough.size else (len(levels), len(levels))


def coverage_box(first, coverage, threshold, log):
    """The box of rows and columns of a channel that carry data over at least `coverage` of their length:
    (x0, y0, x1, y1). A pixel carries data when it is at least `threshold` (above 0, with a threshold of 0).
    Rows and columns are judged inside the box found so far, in turn, until it stops shrinking: judged over the
    whole frame, an empty band along one edge fails every line that crosses it and the box collapses to nothing."""
    height, width = first.shape
    covered = first >= np.float32(threshold if threshold > 0 else 1e-12)
    x0, y0, x1, y1 = 0, 0, width, height
    for _ in range(4):
        before = (x0, y0, x1, y1)
        y0, y1 = span(covered[:, x0:x1].mean(axis=1) if x1 > x0 else np.zeros(height), coverage)
        x0, x1 = span(covered[y0:y1, :].mean(axis=0) if y1 > y0 else np.zeros(width), coverage)
        if (x0, y0, x1, y1) == before:
            break
    log(f"data in x {x0}..{x1}, y {y0}..{y1} of {width} × {height}")
    return x0, y0, x1, y1


def cropped_header(header, x0, y0, y1, height):
    """The header for the image without `x0` columns at the left and the rows above `y0` and from `y1`: a plate
    solution in it counts its pixels from the first one stored, which is another one now."""
    out = header.copy()
    below = (height - y1) if fitsio.bottom_up(header) else y0  # the rows gone before the first one stored
    for keyword, gone in (("CRPIX1", x0), ("CRPIX2", below)):
        if is_number(out.get(keyword)):
            out[keyword] = out[keyword] - gone
    return out


def kept_box(entry, first, every_sub, coverage, threshold, log):
    """The box of an image to keep: of a master whose stack said what every one of its frames covers (its
    sidecar, coverage.py), that, unless `every_sub` is off; else where the image itself holds data
    (coverage_box), which of a master is where any of its frames reaches."""
    height, width = first.shape
    box = stacked_coverage.read_sidecar(entry, width, height) if every_sub else None
    if box is None:
        return coverage_box(first, coverage, threshold, log)
    x0, y0, x1, y1 = box
    log(f"every frame stacked covers x {x0}..{x1}, y {y0}..{y1} of {width} × {height}")
    return box


@operation("autocrop")
def autocrop(context):
    """Cuts away the border that not every frame covered: of a master whose stack said what all its frames
    cover, to that (unless everySub is off); else, where the image is not empty. With others connected
    (in_others) the box is what the image and all of them have in common, so that channels cropped by steps that list each other come out the
    same size. The results are the rectangle kept, in pixels of the image arriving, for the step to draw."""
    given = context.file("in_image")
    values, header = fitsio.read(given["path"])
    _, height, width = values.shape
    p = context.params
    coverage = setting(p, "coverage", 0.95)
    margin = max(0, rounded(setting(p, "margin", 8)))
    threshold = setting(p, "threshold", 0)
    every_sub = p.get("everySub", True) is not False
    x0, y0, x1, y1 = kept_box(given, values[0], every_sub, coverage, threshold, context.log)
    for other in context.files("in_others"):
        samples, _ = fitsio.read(other["path"])
        if samples.shape[1:] != (height, width):
            raise JobError(
                f"one of the others is {samples.shape[2]} × {samples.shape[1]} and the image {width} × {height}: "
                "they have to be registered to the same frame"
            )
        ox0, oy0, ox1, oy1 = kept_box(other, samples[0], every_sub, coverage, threshold, context.log)
        x0, y0, x1, y1 = max(x0, ox0), max(y0, oy0), min(x1, ox1), min(y1, oy1)
        del samples
    x0, y0 = min(x0 + margin, width), min(y0 + margin, height)
    x1, y1 = max(x1 - margin, x0), max(y1 - margin, y0)
    if x1 - x0 < 64 or y1 - y0 < 64:
        raise JobError(
            f"almost nothing is covered ({x1 - x0} × {y1 - y0} px of {width} × {height}); lower the coverage or the threshold"
        )
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, values[:, y0:y1, x0:x1], cropped_header(header, x0, y0, y1, height))
    context.emit("out_image", target)
    context.message = f"{x1 - x0} × {y1 - y0} px (trimmed {x0} / {y0} / {width - x1} / {height - y1})"
    context.results = {"kind": "autocrop", "width": width, "height": height, "left": x0, "top": y0, "right": x1, "bottom": y1}


# ---- Lightness mask ----

# The colour space an image is taken to be in: sRGB's primaries and transfer function with a D50 white, of
# which lightness needs the luminance of each primary. They are kept as 32-bit numbers, as the editor has them
# (web/src/app/workflow/steps/lab.ts).
LUMINANCE = tuple(float(np.float32(share)) for share in (0.222491, 0.716888, 0.060621))


def linearized(channel):
    """A channel with the sRGB transfer function undone."""
    sample = np.clip(channel.astype(np.float64), 0.0, 1.0)
    return np.where(sample <= 0.04045, sample / 12.92, ((sample + 0.055) / 1.055) ** 2.4)


def lightness(values):
    """CIE L* of an image, from 0 to 1, as one channel: of a grey image, the lightness of that grey."""
    if values.shape[0] >= 3:
        luminance = LUMINANCE[0] * linearized(values[0])
        luminance += LUMINANCE[1] * linearized(values[1])
        luminance += LUMINANCE[2] * linearized(values[2])
    else:
        luminance = linearized(values[0])
    np.minimum(luminance, 1.0, out=luminance)
    return 1.16 * np.where(luminance > 0.008856, np.cbrt(luminance), 7.787 * luminance + 16.0 / 116.0) - 0.16


@operation("lightnessmask")
def lightnessmask(context):
    """The lightness of the image as a mask: white where it is bright, or, inverted, where it is dark."""
    values, header = fitsio.read(context.path("in_image"))
    mask = lightness(values)
    if context.params.get("invert") is True:
        mask = 1.0 - mask
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, stored(mask)[np.newaxis], header)
    context.emit("out_image", target)


# ---- Background mask: white on sky, black on the subject, soft between ----
#
# The image is first reduced to medians of square blocks, the long side about BLOCKS of them: fast on a full
# frame, and the medians shrug off what a star removal left of stars. A cubic surface is fitted to the blocks,
# again and again without those that rise above it by more than the threshold, with σ the spread of the first
# fit's residuals (measured again on fewer blocks it shrinks, and the subject would grow without end). The
# subject is where the residuals, averaged over 5 × 5 blocks, rise above the threshold; patches smaller than
# `smallest` are dropped; the mask is a smoothstep of the distance from what is left, 0 up to the margin and 1 a
# feather beyond it, drawn back up to full size bilinearly. So every value is continuous.

BLOCKS = 400
TERMS = 10
FAR = 1e10  # the distance from a subject there is none of


def middle(samples):
    """The median along the last axis: the middle one, or the mean of the two in the middle."""
    count = samples.shape[-1]
    half = count >> 1
    if count % 2 == 1:
        return np.partition(samples, half, axis=-1)[..., half].astype(np.float64)
    parted = np.partition(samples, (half - 1, half), axis=-1)
    return (parted[..., half - 1].astype(np.float64) + parted[..., half].astype(np.float64)) / 2.0


def block_medians(values, size):
    """The medians of `size` × `size` blocks of a channel; the blocks at the right and bottom are what is left."""
    height, width = values.shape
    whole_h, whole_w = height // size, width // size
    h, w = -(-height // size), -(-width // size)
    out = np.empty((h, w), dtype=np.float64)
    if whole_h and whole_w:
        blocks = values[: whole_h * size, : whole_w * size].reshape(whole_h, size, whole_w, size).swapaxes(1, 2)
        out[:whole_h, :whole_w] = middle(blocks.reshape(whole_h, whole_w, size * size))
    for by in range(h):
        for bx in range(whole_w if by < whole_h else 0, w):
            out[by, bx] = middle(values[by * size : (by + 1) * size, bx * size : (bx + 1) * size].ravel())
    return out


def cubic_terms(h, w):
    """The ten terms of a cubic in u, v (both -1 to 1 across the blocks), for every block: (h, w, 10)."""
    v, u = np.meshgrid((2.0 * (np.arange(h) + 0.5)) / h - 1.0, (2.0 * (np.arange(w) + 0.5)) / w - 1.0, indexing="ij")
    return np.stack([np.ones_like(u), u, v, u * u, u * v, v * v, u * u * u, u * u * v, u * v * v, v * v * v], axis=-1)


def cubic_surface(blocks, terms, use):
    """The cubic surface fitted (least squares) to the blocks where `use` is set: its value at every block."""
    chosen = terms[use]
    normal = chosen.T @ chosen
    right = chosen.T @ blocks[use]
    # (Gauss-Jordan with partial pivoting; a term that cannot be fitted is left at 0)
    for column in range(TERMS):
        pivot = column + int(np.argmax(np.abs(normal[column:, column])))
        normal[[column, pivot]] = normal[[pivot, column]]
        right[[column, pivot]] = right[[pivot, column]]
        if abs(normal[column, column]) < 1e-300:
            continue
        for row in range(TERMS):
            if row == column:
                continue
            share = normal[row, column] / normal[column, column]
            normal[row, column:] -= share * normal[column, column:]
            right[row] -= share * right[column]
    diagonal = np.diagonal(normal)
    fitted = np.abs(diagonal) >= 1e-300
    coefficients = np.where(fitted, right / np.where(fitted, diagonal, 1.0), 0.0)
    return terms @ coefficients


def spread(values, use=None):
    """The robust spread of `values` where `use` is set (all of them without it): 1.4826 × MAD."""
    kept = values[use] if use is not None else values.ravel()
    if kept.size == 0:
        return 0.0
    median = float(middle(kept))
    return 1.4826 * float(middle(np.abs(kept - median)))


def box_mean(values, reach):
    """A mean over (2 reach + 1)² blocks, cut at the edges."""
    h, w = values.shape
    padded = np.zeros((h + 2 * reach, w + 2 * reach), dtype=np.float64)
    padded[reach : reach + h, reach : reach + w] = values
    total = np.zeros((h, w), dtype=np.float64)
    for j in range(2 * reach + 1):
        for i in range(2 * reach + 1):
            total += padded[j : j + h, i : i + w]
    rows = np.minimum(np.arange(h) + reach, h - 1) - np.maximum(np.arange(h) - reach, 0) + 1
    columns = np.minimum(np.arange(w) + reach, w - 1) - np.maximum(np.arange(w) - reach, 0) + 1
    return total / (rows[:, np.newaxis] * columns[np.newaxis, :])


def drawn_up(ramp, height, width, size):
    """The blocks back at full size, bilinearly between block centres."""
    h, w = ramp.shape

    def between(length, count):
        at = np.clip((np.arange(length) + 0.5) / size - 0.5, 0.0, count - 1.0)
        first = np.floor(at).astype(np.int64)
        return first, np.minimum(count - 1, first + 1), at - first

    x0, x1, tx = between(width, w)
    y0, y1, ty = between(height, h)
    across = ramp[:, x0] * (1.0 - tx) + ramp[:, x1] * tx
    mask = np.empty((height, width), dtype=np.float32)
    for start in range(0, height, 256):
        rows = slice(start, min(height, start + 256))
        share = ty[rows, np.newaxis]
        mask[rows] = across[y0[rows]] * (1.0 - share) + across[y1[rows]] * share
    return mask


def background_mask(values, threshold, margin, feather, smallest):
    """values: one channel. threshold: σ; margin and feather: pixels; smallest: a fraction of the image.
    Gives the mask and the fraction of the image that is subject."""
    from scipy import ndimage  # (here, not at the top: every job of the worker loads this module)

    height, width = values.shape
    size = max(1, math.ceil(max(width, height) / BLOCKS))
    blocks = block_medians(values, size)
    h, w = blocks.shape
    terms = cubic_terms(h, w)
    use = np.ones((h, w), dtype=bool)
    sigma, surface = 0.0, None
    for attempt in range(25):
        surface = cubic_surface(blocks, terms, use)
        residual = blocks - surface
        if attempt == 0:
            sigma = spread(residual)
        still = residual <= threshold * sigma
        changed = bool(np.any(still != use))
        use = still
        if not changed:
            break
    smoothed = box_mean(blocks - surface, 2)
    deviation = spread(smoothed, use)
    subject = (smoothed > threshold * deviation) if deviation > 0 else np.zeros((h, w), dtype=bool)
    # the patches (joined by their sides) of fewer blocks than the smallest subject are none
    patches, _ = ndimage.label(subject)
    sizes = np.bincount(patches.ravel())
    kept = sizes >= max(1, rounded(smallest * w * h))
    kept[0] = False
    subject = kept[patches]
    left = int(subject.sum())
    distance = ndimage.distance_transform_edt(~subject) if left > 0 else np.full((h, w), FAR)
    beyond = distance * size - margin
    if feather <= 0:
        ramp = (beyond >= 0).astype(np.float64)
    else:
        t = np.clip(beyond / feather, 0.0, 1.0)
        ramp = t * t * (3.0 - 2.0 * t)
    return drawn_up(ramp, height, width, size), left / (w * h)


def channel_mean(values):
    """The mean of the channels of an image, summed one after the other in 32 bits."""
    count = values.shape[0]
    if count == 1:
        return values[0]
    mean = np.zeros(values.shape[1:], dtype=np.float32)
    for index in range(count):
        mean = (mean.astype(np.float64) + values[index].astype(np.float64) / count).astype(np.float32)
    return mean


@operation("backgroundmask")
def backgroundmask(context):
    """Where the sky is, as a soft mask (see above); a colour image is measured on the mean of its channels."""
    values, header = fitsio.read(context.path("in_image"))
    p = context.params
    mask, subject = background_mask(
        channel_mean(values),
        setting(p, "threshold", 3.0),
        setting(p, "margin", 100.0),
        setting(p, "feather", 200.0),
        setting(p, "smallest", 0.5) / 100.0,
    )
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, mask[np.newaxis], header)
    context.emit("out_image", target)
    context.message = f"the subject covers {fixed(subject * 100, 1)} % of the image"


# ---- Blend images ----

SLOTS = ("a", "b", "c", "d", "e", "f", "g", "h")  # the input of each is in_<letter>, its weight the setting w<letter>


def weight(params, slot):
    """What the image of a slot is multiplied by: 1 where the setting is missing."""
    value = params.get(f"w{slot}")
    if isinstance(value, bool):
        return float(value)
    if isinstance(value, (int, float)) and math.isfinite(value):
        return float(value)
    if value is None:
        return 1.0
    try:
        number = float(str(value).strip() or 0)
    except ValueError:
        number = math.nan
    if not math.isfinite(number):
        raise JobError(f"the weight of {slot.upper()} is not a number: {json.dumps(value)}")
    return number


@operation("blend")
def blend(context):
    """wa·A + wb·B (+ wc·C …, each of the others that is connected), into a new image of the size and channels of
    A: a weighted sum, divided by the sum of the weights if that is asked for and is not 0; or, screened, 1 − the
    product of the weighted images' complements (shared/src/tool/blend.ts). An image of fewer channels than A gives
    its first to every channel, and a colour one blended into a grey A its first."""
    for needed in ("in_a", "in_b"):
        if not context.has(needed):
            raise JobError(f"nothing arrives on {needed}")
    p = context.params
    normalize = p.get("normalize") is not False
    screen = p.get("mode") == "screen"
    target_image, header = fitsio.read(context.path("in_a"))
    channels, height, width = target_image.shape
    images = [("A", weight(p, "a"), target_image)]
    for slot in SLOTS[1:]:
        if not context.has(f"in_{slot}"):
            continue
        image, _ = fitsio.read(context.path(f"in_{slot}"))
        if image.shape[1:] != (height, width):
            raise JobError(
                f"the image on “{slot.upper()}” is {image.shape[2]} × {image.shape[1]} pixels and the one on “A” "
                f"{width} × {height}: the images of a blend have to be of one size"
            )
        images.append((slot.upper(), weight(p, slot), image))
    total = 0.0
    for _, share, _ in images:
        total += share
    divide = normalize and total != 0 and not screen
    if screen:
        context.log("blend: 1 - " + "*".join(f"(1 - {text(share)}*{name})" for name, share, _ in images))
    else:
        said = " + ".join(f"{text(share)}*{name}" for name, share, _ in images)
        context.log("blend: " + (f"({said})/{text(total)}" if divide else said))
    result = np.empty(target_image.shape, dtype=np.float32)
    for channel in range(channels):
        made = None
        for _, share, image in images:
            term = share * image[channel if channel < image.shape[0] else 0].astype(np.float64)
            if screen:
                term = 1.0 - term
                made = term if made is None else made * term
            else:
                made = term if made is None else made + term
        if screen:
            made = 1.0 - made
        elif divide:
            made = made / total
        result[channel] = stored(made)
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, result, header)
    context.emit("out_image", target)
