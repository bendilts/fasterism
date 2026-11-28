"""Colourize: a greyscale image given one colour, its brightness kept.

The arithmetic is shared/src/tool/colorize.ts's, which the editor draws the step's live picture with (the two are
held to each other by server/test/pyworker.test.ts). Of a pixel of brightness m (its one channel; of a colour
image, its luminance): the tint t, (1 − s)·grey + s·the hue at full saturation, divided by its own luminance; the
pixel m·t, as bright as m; where a channel of it is above 1, moved towards the grey m·(1, 1, 1) of the same
luminance until its largest channel is 1, so that the brightest parts fade to white.
"""

import numpy as np

import fitsio
from context import JobError, operation
from ops_tools import fixed, setting

LUMINANCE = (0.2126, 0.7152, 0.0722)  # Rec. 709, as colorize.ts


def hue_colour(hue):
    """The colour of a hue at full saturation and value (HSV)."""
    h = (hue % 360.0) / 60.0
    x = 1.0 - abs(h % 2.0 - 1.0)
    return [(1, x, 0), (x, 1, 0), (0, 1, x), (0, x, 1), (x, 0, 1), (1, 0, x)][min(5, int(h))]


def tint_of(hue, saturation):
    mixed = [1.0 - saturation + saturation * c for c in hue_colour(hue)]
    luminance = sum(c * w for c, w in zip(mixed, LUMINANCE))
    return [c / luminance for c in mixed]


def colorized(values, hue, saturation):
    """Three channels of float32: `values` (one or three channels) coloured."""
    if values.shape[0] >= 3:
        m = LUMINANCE[0] * values[0].astype(np.float64) + LUMINANCE[1] * values[1] + LUMINANCE[2] * values[2]
    else:
        m = values[0].astype(np.float64)
    m = np.nan_to_num(m, nan=0.0)
    tint = tint_of(hue, saturation)
    out = np.stack([m * t for t in tint])
    most = out.max(axis=0)
    with np.errstate(divide="ignore", invalid="ignore"):
        k = np.where(most > 1.0, (1.0 - m) / (most - m), 1.0)
    out = m + k * (out - m)
    out = np.where(m >= 1.0, 1.0, out)
    out = np.where(m > 0.0, out, np.maximum(m, 0.0))
    return out.astype(np.float32)


@operation("colorize")
def colorize(context):
    """The image on in_image coloured: settings hue (degrees, 210) and saturation (0 to 1, 0.5)."""
    values, header = fitsio.read(context.path("in_image"))
    p = context.params
    hue = setting(p, "hue", 210.0) % 360.0
    saturation = setting(p, "saturation", 0.5)
    if not 0.0 <= saturation <= 1.0:
        raise JobError("the saturation is from 0 (grey) to 1")
    if values.shape[0] == 2:
        raise JobError("the image has two channels: Colourize takes a greyscale image or a colour one")
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, colorized(values, hue, saturation), header)
    context.emit("out_image", target)
    context.message = f"hue {fixed(hue, 0)}°, saturation {fixed(saturation, 2)}" + (" (of the image's luminance)" if values.shape[0] >= 3 else "")
