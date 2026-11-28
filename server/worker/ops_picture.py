"""Pictures of images for the editor, and the values behind them (server/src/engine/previews.ts, values.ts)."""

import json
import os

import numpy as np

import fitsio
import pictures
from context import JobError, operation

LINEAR_BELOW = 0.05  # a stretched sky sits at 0.1 and above


@operation("preview")
def preview(context):
    """A small picture of the image on in_image (options.path, options.size), optionally a larger one
    (options.large: { path, size }), and with options.data ({ values, histogram, statistics }: paths) the real
    values. A linear image is shown with the automatic screen stretch, worked out from the whole image. The
    message is the size of the image ("6248x4176"), after "linear " if it was stretched."""
    values, _ = fitsio.read(context.path("in_image"))
    channels, height, width = values.shape
    size = f"{width}x{height}"
    context.message = size
    stats = pictures.statistics(values)
    level = sum(channel["median"] for channel in stats) / len(stats)
    stretch = None
    if context.options.get("stretch") is not False and level < LINEAR_BELOW:
        stretch = pictures.auto_stretch(stats)
        context.message = "linear " + size
    data = context.options.get("data")
    if data:
        pictures.write_histogram(data["histogram"], values)
    wanted = [{"path": context.options["path"], "size": context.options.get("size")}]
    if context.options.get("large"):
        wanted.append(context.options["large"])
    wanted = sorted(({"path": p["path"], "size": max(16, int(p.get("size") or 640))} for p in wanted), key=lambda p: -p["size"])
    current = values
    for picture in wanted:  # the biggest first: each is made by reducing the one before
        current = pictures.reduced(current, pictures.fit_factor(current.shape[1], current.shape[2], picture["size"]))
        shown = pictures.apply_stretch(current, stretch) if stretch else current
        if os.path.exists(picture["path"]):
            os.remove(picture["path"])
        pictures.write_jpeg(picture["path"], shown, 85)
    if data:
        pictures.write_values(data["values"], current)  # reduced exactly as the small picture is, not stretched
        with open(data["statistics"], "w", encoding="utf-8") as out:
            json.dump({"channels": stats, "stretch": stretch}, out)


@operation("statistics")
def image_statistics(context):
    """The statistics of each channel of the image on in_image, as the job's results."""
    values, _ = fitsio.read(context.path("in_image"))
    context.results = {"channels": pictures.statistics(values), "width": values.shape[2], "height": values.shape[1]}
    context.message = f"{values.shape[2]}x{values.shape[1]}"


@operation("regionsamples")
def regionsamples(context):
    """The pixels of a rectangle of the image at its own size (options.box: left, top, right, bottom), every
    step-th each way where there are more than options.most; written to options.path as the values of a picture
    are. The message is the size of the image, the rectangle taken and the step: "6248x4176 100,200,900,700 1"."""
    values, _ = fitsio.read(context.path("in_image"))
    channels, height, width = values.shape
    box = context.options.get("box") or {}

    def clamp(value, high):
        try:
            return max(0, min(high, int(round(float(value or 0)))))
        except (TypeError, ValueError):
            return 0

    left, top = clamp(box.get("left"), width), clamp(box.get("top"), height)
    right, bottom = clamp(box.get("right"), width), clamp(box.get("bottom"), height)
    if right - left < 1 or bottom - top < 1:
        raise JobError(f"the rectangle is not on the image ({width} × {height})")
    most = max(1, int(context.options.get("most") or (1 << 20)))
    step = max(1, int(np.ceil(np.sqrt(((right - left) * (bottom - top)) / most))))
    pictures.write_values(context.options["path"], values[:, top:bottom:step, left:right:step])
    context.message = f"{width}x{height} {left},{top},{right},{bottom} {step}"
