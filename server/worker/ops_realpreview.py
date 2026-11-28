"""A real preview (server/src/engine/realpreview.ts): a step's own operation run on a part of the image arriving
at it, and pictures of that part before and after, as JPEGs in the job's directory named after the pictures.

options.region is the part: { kind: "crop", left, top, right, bottom } in pixels of the image, or
{ kind: "reduced", size } for all of it, reduced by a whole factor until its longest side is at most that. Every
other image that arrives as one file of the image's size (a mask, a reference) is cut or reduced the same way;
one of another size, or named in options.whole (a PSF), is given as it is. options.inner is the job the step
itself would be: { op, params, options, tool?, maskInverted? }; it is done on the parts, in a directory of its
own. A linear image is shown with the screen stretch of the whole image arriving (options.stretch: "yes", "no",
or "auto" to go by its median), and so is every picture after it that is not to be shown as it is, so that
before and after can be compared. The message is JSON: the sizes, the factor, whether it was stretched, and the
pictures in order ({ name, label }), whose files are the outputs of those names.
"""

import json
import os

import numpy as np

import fitsio
import pictures
from context import Context, JobError, operation, run_job

LINEAR_BELOW = 0.05


def clamp(value, low, high):
    return max(low, min(high, int(round(float(value)))))


@operation("realpreview")
def realpreview(context):
    o = context.options
    port = o.get("source") or "in_image"
    values, header = fitsio.read(context.path(port))
    channels, height, width = values.shape
    stretch = None
    if o.get("stretch") != "no":
        stats = pictures.statistics(values)
        level = sum(channel["median"] for channel in stats) / len(stats)
        if o.get("stretch") == "yes" or level < LINEAR_BELOW:
            stretch = pictures.auto_stretch(stats)
    region = o.get("region") or {}
    factor, rect = 1, None
    if region.get("kind") == "crop":
        rect = (
            clamp(region.get("left", 0), 0, width),
            clamp(region.get("top", 0), 0, height),
            clamp(region.get("right", width), 0, width),
            clamp(region.get("bottom", height), 0, height),
        )
        if rect[2] <= rect[0] or rect[3] <= rect[1]:
            raise JobError(f"the rectangle to preview is outside the image, which is {width} × {height} pixels")
    else:
        factor = max(1, int(np.ceil(max(width, height) / max(16, float(region.get("size") or 1024)))))

    def part(image):
        if rect is not None:
            return image[:, rect[1] : rect[3], rect[0] : rect[2]]
        return pictures.reduced(image, factor)

    work = context.scratch("preview")
    parts_dir = os.path.join(work, "in")
    os.makedirs(parts_dir)
    before = np.ascontiguousarray(part(values))
    source_part = os.path.join(parts_dir, "image.fit")
    fitsio.write(source_part, before, header)
    inputs = {port: [{"path": source_part}]}
    whole = set(o.get("whole") or [])
    for other, files in context.inputs.items():
        if other == port or len(files) != 1:
            continue
        entry = files[0]
        cut = None
        if other not in whole and str(entry["path"]).lower().endswith((".fit", ".fits", ".fts")):
            try:
                shape = fitsio.shape(entry["path"])
            except Exception:
                shape = None
            if shape is not None and shape[1] == height and shape[2] == width:
                image, image_header = fitsio.read(entry["path"])
                cut = os.path.join(parts_dir, f"{other}.fit")
                fitsio.write(cut, part(image), image_header)
        inputs[other] = [{"path": cut}] if cut else [entry]

    shown = []
    values_size = int(o.get("valuesSize") or 1024)

    def emit(name, label, image, show=None):
        if o.get("values"):
            small = pictures.reduced(image, pictures.fit_factor(image.shape[1], image.shape[2], values_size))
            pictures.write_values(context.out(f"{name}.values"), small)
        picture = image
        if stretch and show != "as-is":
            picture = pictures.apply_stretch(image, {**stretch, "c0": 0.0} if show == "unclipped" else stretch)
        path = context.out(f"{name}.jpg")
        pictures.write_jpeg(path, picture, 90)
        context.outputs[name] = [{"path": path}]
        shown.append({"name": name, "label": label, "values": True} if o.get("values") else {"name": name, "label": label})

    emit("before", "Before", before)

    inner = o.get("inner") or {}
    if not inner.get("op"):
        raise JobError("the worker was not told what to preview")
    job = {
        "op": inner["op"],
        "name": "preview",
        "params": inner.get("params") or {},
        "options": inner.get("options") or {},
        "inputs": inputs,
        "outDir": os.path.join(work, "out"),
        "log": context.log_path,
    }
    if inner.get("tool"):
        job["tool"] = inner["tool"]
    if context.job.get("maskInverted"):
        job["maskInverted"] = True
    child = Context(job, context.env)
    child._scratch = context._scratch
    run_job(child)
    result_port = o.get("result") or "out_image"
    made = child.outputs.get(result_port) or []
    if not made:
        raise JobError("the step gave no image on the part previewed")
    after, _ = fitsio.read(made[0]["path"])
    emit("after", "After", after, o.get("after"))
    for picture in o.get("pictures") or []:
        files = child.outputs.get(picture.get("port") or "") or []
        if not files:
            continue  # (an image the step did not make this time: left out)
        image, _ = fitsio.read(files[0]["path"])
        emit(picture["name"], picture.get("label") or picture["name"], image, picture.get("show"))
    context.message = json.dumps(
        {
            "width": int(after.shape[2]),
            "height": int(after.shape[1]),
            "imageWidth": int(width),
            "imageHeight": int(height),
            "factor": int(factor),
            "linear": bool(stretch),
            "pictures": shown,
            "message": child.message,
        }
    )
