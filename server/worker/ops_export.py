"""An image as a file other programs take (shared/src/tool/custom.ts JPEG, TIFF): at full size and as it is,
nothing stretched or resampled, its values from black to white spread over the whole numbers of the format.

Both say what their numbers mean with a colour profile in the file: sRGB for a colour image (the one Pillow's
colour management makes), and for a grey one a grey profile with sRGB's tone curve, written here.
"""

import struct

import numpy as np

import fitsio
from context import JobError, operation


def levels(values, top, kind):
    """The samples as whole numbers from 0 to `top`, the nearest each: (height, width) or (height, width, 3)."""
    channels, height, width = values.shape
    out = np.empty((height, width) if channels == 1 else (height, width, 3), dtype=kind)
    for index in range(1 if channels == 1 else 3):
        level = np.floor(np.clip(values[index].astype(np.float64), 0.0, 1.0) * top + 0.5)
        if channels == 1:
            out[:, :] = level
        else:
            out[:, :, index] = level
    return out


# ---- colour profiles ----


def padded(data):
    return data + b"\0" * (-len(data) % 4)


def fixed16(value):
    """A number as the profiles hold it: sixteen bits before the point and sixteen after."""
    return struct.pack(">i", int(round(value * 65536)))


def grey_profile():
    """A profile for a grey image whose values are sRGB's: a display's, with its white (D50, as every profile
    counts) and the tone curve of sRGB as a table."""
    name = b"Grey with the sRGB tone curve\0"
    steps = 1024
    at = np.arange(steps) / (steps - 1.0)
    curve = np.where(at <= 0.04045, at / 12.92, ((at + 0.055) / 1.055) ** 2.4)
    white = fixed16(0.9642) + fixed16(1.0) + fixed16(0.8249)
    tags = [
        (b"desc", b"desc\0\0\0\0" + struct.pack(">I", len(name)) + name + b"\0" * (4 + 4 + 2 + 1 + 67)),
        (b"cprt", b"text\0\0\0\0" + b"No copyright, use freely\0"),
        (b"wtpt", b"XYZ \0\0\0\0" + white),
        (b"kTRC", b"curv\0\0\0\0" + struct.pack(">I", steps) + np.rint(curve * 65535).astype(">u2").tobytes()),
    ]
    start = 128 + 4 + 12 * len(tags)
    table, body = struct.pack(">I", len(tags)), b""
    for signature, data in tags:
        table += signature + struct.pack(">II", start + len(body), len(data))
        body += padded(data)
    header = (
        struct.pack(">I", start + len(body))
        + b"\0\0\0\0"  # no preferred colour management module
        + bytes((2, 0x10, 0, 0))  # version 2.1
        + b"mntrGRAYXYZ "
        + struct.pack(">6H", 2000, 1, 1, 0, 0, 0)
        + b"acsp"
        + b"\0" * 28  # platform, flags, device, attributes, rendering intent: none in particular
        + white  # the illuminant every profile is seen under
        + b"\0" * 48
    )
    return header + table + body


def profile(channels):
    """The colour profile to put into a file of an image of so many channels, as bytes; None if there is none to be had."""
    if channels == 1:
        return grey_profile()
    try:
        from PIL import ImageCms

        return ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    except Exception:  # (Pillow built without colour management)
        return None


# ---- JPEG ----


@operation("jpeg")
def jpeg(context):
    """The image as a JPEG at full size, as it is: `<name>.jpg`, with the step's quality and its colours not reduced."""
    from PIL import Image

    values, _ = fitsio.read(context.path("in_image"))
    channels, height, width = values.shape
    try:
        wanted = float(context.params.get("quality") or 90)
    except (TypeError, ValueError):
        wanted = 90.0
    quality = min(100, max(1, int(np.floor(wanted + 0.5)))) if np.isfinite(wanted) else 90
    if max(width, height) > 65535:
        raise JobError(f"a JPEG is at most 65535 pixels wide and high, and the image is {width} × {height}")
    pixels = levels(values, 255, np.uint8)
    del values
    image = Image.fromarray(pixels)  # (grey from two dimensions, colour from three)
    target = context.out(f"{context.name}.jpg")
    embedded = profile(channels)
    image.save(target, "JPEG", quality=quality, subsampling=0, **({"icc_profile": embedded} if embedded else {}))
    context.emit("out_image", target)
    context.message = f"{width} × {height}, quality {quality}"


# ---- TIFF ----

STRIP_BYTES = 1 << 22  # about as much of the image in each strip of the file


def write_tiff(path, pixels, embedded):
    """A TIFF as every program reads one: not compressed, the samples of a pixel side by side, whole numbers of
    8 or 16 bits as `pixels` has them ((height, width) or (height, width, 3)), and the profile in it if there is one."""
    height, width = pixels.shape[:2]
    samples = 1 if pixels.ndim == 2 else pixels.shape[2]
    depth = pixels.dtype.itemsize
    row_bytes = width * samples * depth
    rows_per_strip = max(1, min(height, STRIP_BYTES // max(1, row_bytes)))
    strips = -(-height // rows_per_strip)
    counts = [min(rows_per_strip, height - index * rows_per_strip) * row_bytes for index in range(strips)]

    SHORT, LONG, RATIONAL, UNDEFINED = 3, 4, 5, 7
    extras = []  # what does not fit in its entry, in the order written after the directory

    def entry(tag, kind, values, raw=None):
        count = len(raw) if raw is not None else len(values) // 2 if kind == RATIONAL else len(values)
        data = raw if raw is not None else struct.pack("<" + {SHORT: "H", LONG: "I", RATIONAL: "I"}[kind] * len(values), *values)
        return [tag, kind, count, data]

    entries = [
        entry(256, LONG, [width]),
        entry(257, LONG, [height]),
        entry(258, SHORT, [depth * 8] * samples),
        entry(259, SHORT, [1]),  # not compressed
        entry(262, SHORT, [1 if samples == 1 else 2]),  # black is 0; or red, green, blue
        entry(273, LONG, [0] * strips),  # where the strips are: filled in below
        entry(274, SHORT, [1]),  # the first row is the top
        entry(277, SHORT, [samples]),
        entry(278, LONG, [rows_per_strip]),
        entry(279, LONG, counts),
        entry(282, RATIONAL, [72, 1]),
        entry(283, RATIONAL, [72, 1]),
        entry(284, SHORT, [1]),  # the samples of a pixel together
        entry(296, SHORT, [2]),  # the resolution is to the inch
    ]
    if embedded:
        entries.append(entry(34675, UNDEFINED, None, raw=bytes(embedded)))
    after = 8 + 2 + 12 * len(entries) + 4
    for item in entries:
        if len(item[3]) > 4:
            extras.append(item)
            item.append(after)
            after += len(item[3]) + (len(item[3]) % 2)
    first = after + (after % 2)
    if first + sum(counts) > 0xFFFFFFFF:
        raise JobError(f"the image is too large for a TIFF file ({width} × {height} at {depth * 8} bits)")
    offsets, at = [], first
    for count in counts:
        offsets.append(at)
        at += count
    entries[5][3] = struct.pack(f"<{strips}I", *offsets)
    with open(path, "wb") as out:
        out.write(b"II" + struct.pack("<HI", 42, 8))
        out.write(struct.pack("<H", len(entries)))
        for item in entries:
            tag, kind, count, data = item[:4]
            value = struct.pack("<I", item[4]) if len(data) > 4 else data.ljust(4, b"\0")
            out.write(struct.pack("<HHI", tag, kind, count) + value)
        out.write(struct.pack("<I", 0))  # no further image in the file
        for item in extras:
            out.write(item[3] + b"\0" * (len(item[3]) % 2))
        out.write(b"\0" * (first - after))
        np.ascontiguousarray(pixels, dtype=pixels.dtype.newbyteorder("<")).tofile(out)


@operation("tiff")
def tiff(context):
    """The image as a TIFF at full size, as it is but for the sample format: 16-bit integers, or 8-bit; `<name>.tif`."""
    values, _ = fitsio.read(context.path("in_image"))
    channels, height, width = values.shape
    bits = 8 if str(context.params.get("bits")) == "8" else 16
    pixels = levels(values, 255, np.uint8) if bits == 8 else levels(values, 65535, np.uint16)
    del values
    target = context.out(f"{context.name}.tif")
    write_tiff(target, pixels, profile(channels))
    context.emit("out_image", target)
    context.message = f"{width} × {height}, {bits}-bit"
