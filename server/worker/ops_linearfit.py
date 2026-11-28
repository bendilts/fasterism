"""Linear match (robust), Background neutralization and Bring to a level (shared/src/tool/custom.ts): images
brought to levels.

Linear match (robust): the image brought to the levels of a reference by a straight line, reference = a + b × image,
fitted by least absolute deviation, which the bulk of the pixels decides and their noise does not flatten. Siril's
`linear_match` fits by least squares, which the noise of the image pulls towards a flatter line (regression
dilution): on a faint SII or OIII master whose pixels are mostly sky, its slope comes out a third or less of the
robust one, and the channel ends far weaker in a palette.

The pixels fitted are those of every `STRIDE`-th place where both the image and the reference are above `low`
and below `high` (what is black or blown says nothing of the line). The line is that of Numerical Recipes'
`medfit`: begun from the least-squares line, its slope bracketed and bisected until the sum of x × sign of the
residuals, with the intercept the median of y − b x, changes sign. Each channel by itself (a reference of one
channel serves every channel of the image); the result is a + b × image, within black and white.

The step says, besides, the slope of the same fit on the subject alone (the pixels that stand more than
`SUBJECT_SIGMA` times the sky's scatter above the sky in both images), and where the two are further apart than
`DECIDED_BY_SKY` that the line is decided by the sky: on a master whose pixels are mostly sky, the whole-frame
slope follows what the gradient step and the noise left in the sky's faint structure (measured on one SHO set,
OIII's slope went from 1.76 to 2.46 between two gradient corrections of the same masters, while the fit on the
subject alone stayed within 5 %), so the channel's share in a palette moves with every change made before it.

Bring to a level: the image times k, within white, k being `level` over the `percentile` level of the image (the
mean of its channels, every pixel, those at 0 among them). For a star layer: measured on the stars a star removal
separated from six SHO and LRGB masters, whose levels differed by up to five times, the brightest 0.1 % of each
times the factor that made its stars match a reference look came to 0.0018–0.0030; their raw levels spanned five
times that. So one setting (0.0024, the default) puts them on one level, and one stretch after it on one look.

Background neutralization: each channel of a colour image less the median of its sky, in a region of the image
(Siril's pm cannot take a statistic of one region, nor of an image of another size), plus the least of the three
medians, so that the sky is grey and nothing is pushed below black that was not there.
"""

import math

import numpy as np

import fitsio
from context import JobError, operation
from ops_tools import fixed, setting, stored, text

STRIDE = 3  # every third pixel of every row: a few million pairs on a master, which fix the line to 10⁻³
SUBJECT_SIGMA = 3.0  # how far above the sky, in its scatter, a pixel is subject (in both images) for the second fit
DECIDED_BY_SKY = 1.5  # a ratio of the two slopes beyond which (either way) the status line says so


def least_absolute_line(x, y):
    """(a, b) of the line y = a + b x of least absolute deviation (Numerical Recipes' medfit)."""
    n = x.size
    sx, sy = float(x.sum()), float(y.sum())
    sxy, sxx = float((x * y).sum()), float((x * x).sum())
    determinant = n * sxx - sx * sx
    if n < 2 or determinant <= 0:
        raise JobError("the image is the same everywhere it can be fitted: there is no line to fit")
    a = (sxx * sy - sx * sxy) / determinant
    b = (n * sxy - sx * sy) / determinant
    spread = math.sqrt(max(float(((y - (a + b * x)) ** 2).sum()), 0.0) / determinant)

    def balance(slope):
        intercept = float(np.median(y - slope * x))
        return float(np.sum(x * np.sign(y - (slope * x + intercept)))), intercept

    b1 = b
    f1, a = balance(b1)
    if spread <= 0 or f1 == 0:
        return a, b1
    b2 = b + math.copysign(3.0 * spread, f1)
    f2, _ = balance(b2)
    for _ in range(100):
        if f1 * f2 <= 0:
            break
        b1, f1, b2 = b2, f2, b2 + 1.6 * (b2 - b1)
        f2, _ = balance(b2)
    slope = b2
    tolerance = 0.01 * spread
    while abs(b2 - b1) > tolerance:
        slope = b1 + 0.5 * (b2 - b1)
        if slope in (b1, b2):
            break
        f, _ = balance(slope)
        if f * f1 >= 0:
            f1, b1 = f, slope
        else:
            f2, b2 = f, slope
    return balance(slope)[1], slope


def subject_slope(x, y):
    """The slope of the line of least absolute deviation through the pixels that stand more than SUBJECT_SIGMA
    times the sky's scatter above the sky in both images (the sky: the median, its scatter 1.4826 × the MAD); None
    where too few do."""
    above = np.ones(x.size, dtype=bool)
    for values in (x, y):
        sky = float(np.median(values))
        spread = 1.4826 * float(np.median(np.abs(values - sky)))
        above &= values > sky + SUBJECT_SIGMA * spread
    if np.count_nonzero(above) < 1000:
        return None
    try:
        return least_absolute_line(x[above], y[above])[1]
    except JobError:
        return None


@operation("linearfit")
def linearfit(context):
    """The image as a + b × image, the line fitted to the reference (see above), channel by channel."""
    values, header = fitsio.read(context.path("in_image"))
    reference, _ = fitsio.read(context.path("in_reference"))
    if reference.shape[1:] != values.shape[1:]:
        raise JobError(
            f"the reference is {reference.shape[2]} × {reference.shape[1]} pixels and the image "
            f"{values.shape[2]} × {values.shape[1]}: the two have to be registered and of one size"
        )
    p = context.params
    low, high = setting(p, "rejectLow", 0.0), setting(p, "rejectHigh", 0.92)
    if not low < high:
        raise JobError("the pixels fitted are those above the lower limit and below the upper one: the lower has to be below the upper")
    result = np.empty_like(values)
    lines = []
    for channel in range(values.shape[0]):
        x = values[channel, :, ::STRIDE].ravel().astype(np.float64)
        y = reference[min(channel, reference.shape[0] - 1), :, ::STRIDE].ravel().astype(np.float64)
        kept = (x > low) & (x < high) & (y > low) & (y < high)
        if np.count_nonzero(kept) < 2:
            raise JobError("no pixels are within the limits in both the image and the reference: there is nothing to fit")
        a, b = least_absolute_line(x[kept], y[kept])
        result[channel] = stored(a + b * values[channel].astype(np.float64))
        line = f"{fixed(b, 4)} × image {'+' if a >= 0 else '−'} {fixed(abs(a), 6)}"
        on_subject = subject_slope(x[kept], y[kept])
        if on_subject is not None:
            line += f" (on the subject alone {fixed(on_subject, 3)}"
            ratio = b / on_subject if on_subject > 0 else math.inf
            if not (1.0 / DECIDED_BY_SKY <= ratio <= DECIDED_BY_SKY):
                line += ": the line is decided by the sky, and the channel's share moves with what the gradient step left"
            line += ")"
        lines.append(line)
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, result, header)
    context.emit("out_image", target)
    context.message = "; ".join(lines)


# ---- Background neutralization ----


def region_of(params, height, width):
    """The rectangle (top, bottom, left, right) the settings name, in pixels as the image is shown (from the top);
    the whole image where they name none (a width or height of 0)."""
    left = int(max(0.0, setting(params, "left", 0.0)))
    top = int(max(0.0, setting(params, "top", 0.0)))
    across = int(max(0.0, setting(params, "width", 0.0)))
    down = int(max(0.0, setting(params, "height", 0.0)))
    if across == 0 or down == 0:
        return 0, height, 0, width
    if left >= width or top >= height:
        raise JobError(f"the region starts at {left}, {top}, outside the image of {width} × {height} pixels")
    return top, min(height, top + down), left, min(width, left + across)


@operation("neutralize")
def neutralize(context):
    """Each channel less the median of its background plus the least of those medians: the sky made grey. The
    background is the region the settings name (the whole image without one), of its pixels those above `low`
    and below `high` (stars and the subject above it say nothing of the sky)."""
    values, header = fitsio.read(context.path("in_image"))
    if values.shape[0] != 3:
        raise JobError("Background neutralization takes a colour image: a grey one has no colour to neutralize")
    p = context.params
    low, high = setting(p, "low", 0.0), setting(p, "high", 0.1)
    top, bottom, left, right = region_of(p, values.shape[1], values.shape[2])
    levels = []
    for channel in range(3):
        patch = values[channel, top:bottom, left:right]
        kept = patch[(patch > low) & (patch < high)]
        if kept.size == 0:
            raise JobError(f"no pixel of the region is between {text(low)} and {text(high)} in channel {channel + 1}: widen the limits")
        levels.append(float(np.median(kept)))
    least = min(levels)
    result = np.empty_like(values)
    for channel in range(3):
        result[channel] = stored(values[channel].astype(np.float64) - levels[channel] + least)
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, result, header)
    context.emit("out_image", target)
    context.message = "background " + ", ".join(fixed(level, 6) for level in levels) + f", each brought to {fixed(least, 6)}"


# ---- Bring to a level ----


@operation("levelled")
def levelled(context):
    """The image times level / its `percentile` level (of the mean of its channels), within white."""
    values, header = fitsio.read(context.path("in_image"))
    p = context.params
    percentile = min(99.999, max(50.0, setting(p, "percentile", 99.9)))
    level = setting(p, "level", 0.0024)
    if not (math.isfinite(level) and level > 0):
        raise JobError("the level the image is brought to has to be above 0")
    mean = values[0].astype(np.float64)
    for channel in range(1, values.shape[0]):
        mean = mean + values[channel]
    mean /= values.shape[0]
    found = float(np.percentile(mean[:, ::2], percentile))
    if not found > 0:
        raise JobError(
            f"{text(percentile)} % of the image is at 0 or below: there is nothing to bring to a level (is it empty, "
            "or a stars image with almost no stars?)"
        )
    factor = level / found
    result = np.empty_like(values)
    for channel in range(values.shape[0]):
        result[channel] = stored(values[channel].astype(np.float64) * factor)
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, result, header)
    context.emit("out_image", target)
    context.message = f"× {fixed(factor, 3)}: its {text(percentile)} % level {fixed(found, 6)} brought to {text(level)}"
