"""The stars of a star removal, given the curve a stretch gives the image they were taken out of
(shared/src/tool/stretchstars.ts says why, and has the same arithmetic for the editor's live pictures).

The stretch's lines are run again, in a run of Siril of their own after the step's, on the image as it arrived (I)
and on the image with the stars screened onto it (U = 1 − (1 − I)(1 − T)), each in a directory of its own staged as
the step's was, so that both are given the one curve; the mask, and the script's weight, are applied to each as to
the step's result. The stars leaving on out_stars are what screened onto f(I) gives f(U):
1 − (1 − f(U)) / (1 − f(I)), or with `luminance` the stars as they arrived brightened by what the curve does to the
mean of the channels, a pixel taken above white scaled down whole. For Siril's autostretch, which finds its curve in
the image it is given, the second run is given that curve as `mtf`, from what Siril said it applied the first time.
"""

import os
import re

import numpy as np

import fitsio
import sirilcli
import staging
from context import JobError
from masking import weights

STARS = "in_stars"
NEAR_WHITE = 1e-7

# (Siril 1.4.4's autostretch: "Applying MTF with values 0.004412, 0.016580, 1.000000", or for each channel of an
# unlinked one "Applying MTF to channel 0 with values …")
MTF_SAID = re.compile(r"Applying MTF(?: to channel (\d))? with values ([-+0-9.eE]+), ([-+0-9.eE]+), ([-+0-9.eE]+)")


def replayed_mtf(said):
    """The `mtf` lines that apply what Siril said its autostretch applied."""
    lines = []
    for line in said:
        match = MTF_SAID.search(line)
        if not match:
            continue
        channel, low, mid, high = match.groups()
        lines.append(" ".join(["mtf", low, mid, high] + ([] if channel is None else ["RGB"[int(channel)]])))
    if not lines:
        raise JobError("Siril did not say what curve its auto stretch applied, so the stars cannot be given it: take the line from Stars away")
    return lines


def unscreened(full, stretched):
    """The stars that screened onto `stretched` give `full`, between 0 and 1."""
    room = 1.0 - stretched
    out = np.where(room > NEAR_WHITE, 1.0 - (1.0 - full) / np.where(room > NEAR_WHITE, room, 1.0), 0.0)
    return np.clip(out, 0.0, 1.0)


def stretched_stars(full, stretched, stars, luminance):
    """The stars given the curve: `full` = f(U), `stretched` = f(I), `stars` = T as it arrived, each (channels, h, w)."""
    full = full.astype(np.float64)
    stretched = stretched.astype(np.float64)
    if not luminance or full.shape[0] == 1:
        return unscreened(full, stretched).astype(np.float32)
    stars = np.clip(stars.astype(np.float64), 0.0, 1.0)
    amount = unscreened(full.mean(axis=0), stretched.mean(axis=0))
    mean = stars.mean(axis=0)
    scale = np.where(mean > 0, amount / np.where(mean > 0, mean, 1.0), 0.0)
    out = stars * scale[np.newaxis]
    largest = out.max(axis=0)
    out = out / np.where(largest > 1.0, largest, 1.0)[np.newaxis]
    return out.astype(np.float32)


def _blended(result, arrived, mask, weight):
    """`result` through the mask (one channel of weights, or None) and by `weight`, `arrived` making up the rest."""
    if mask is None and weight is None:
        return result
    w = mask if mask is not None else np.float32(1.0)
    if weight is not None:
        w = w * np.float32(weight)
    return result * w + arrived * (np.float32(1.0) - w)


def stars_of(context, script, said, frame, name, port, staged_name, masked, work):
    """Gives the stars on in_stars the curve of the step's lines, and emits them on out_stars."""
    stars_entry = context.file(STARS)
    image, header = fitsio.read(frame["path"])
    stars, stars_header = fitsio.read(stars_entry["path"])
    if stars.shape[1:] != image.shape[1:]:
        raise JobError(
            f"the stars are {stars.shape[2]} × {stars.shape[1]} pixels and the image {image.shape[2]} × {image.shape[1]}: they must be of one size"
        )
    if stars.shape[0] != image.shape[0]:
        if stars.shape[0] != 1:
            raise JobError("the stars are in colour and the image is greyscale: they must be of one image")
        stars = np.repeat(stars, image.shape[0], axis=0)
    full = 1.0 - (1.0 - np.clip(image, 0.0, 1.0)) * (1.0 - np.clip(stars, 0.0, 1.0))

    told = script["stars"]
    lines = replayed_mtf(said) if told.get("replay") == "mtf" else list(script.get("lines") or [])
    names = {entry["port"]: entry["name"] for entry in script.get("staged") or []}
    runs = []
    for label, values in (("starless", None), ("full", full)):
        directory = os.path.join(work, f"stars_{label}")
        os.makedirs(directory)
        for other, files in context.inputs.items():
            if other in (port, "in_mask") or not files:
                continue
            staging.staged(files[0]["path"], directory, names.get(other, other))
        if values is None:
            staging.staged(frame["path"], directory, staged_name)
        else:
            fitsio.write(os.path.join(directory, f"{staged_name}.fit"), values, header)
        runs += [f"cd {sirilcli.quoted(directory)}", f"load {sirilcli.quoted(staged_name)}", *lines, "save result"]
    sirilcli.run(context.env, runs, work, context.log_path, name="stars")

    made = []
    for label in ("starless", "full"):
        path = os.path.join(work, f"stars_{label}", "result.fit")
        if not os.path.exists(path):
            raise JobError("Siril ended without the stars of this step")
        made.append(fitsio.read(path)[0])
    stretched, stretched_full = made
    mask = None
    if masked:
        mask_values, _ = fitsio.read(context.path("in_mask"))
        if mask_values.shape[1:] != image.shape[1:]:
            raise JobError("the mask must be of the image's size")
        mask = weights(mask_values, bool(context.job.get("maskInverted")))
    weight = script.get("weight")
    stretched = _blended(stretched, image, mask, weight)
    stretched_full = _blended(stretched_full, full.astype(np.float32), mask, weight)
    target = context.out(f"{name}_stars.fit")
    fitsio.write(target, stretched_stars(stretched_full, stretched, stars, bool(told.get("luminance"))), stars_header)
    context.emit("out_stars", target)
