"""A step that is Siril commands on an image (shared/src/tool/siril.ts, sirilscript.ts).

The job's options: `script`, { lines, load?, result?, extras?, staged? } as sirilScript() gives it, or `scripts`, one for
each file of the input the job is run over, in their order; `oriented` when the commands go by which way up the
image is (sirilcli.py); `result: false` for a tool that gives no image of its own, only its extras (a channel
extraction). In a directory of its own the image on in_image is `image.fit`, every other image that
arrives `<port>.fit`, or each under the name the script's `staged` gives its port (Pixel math's I1.fit, I2.fit;
a file that is not FITS is loaded and saved under that name first, as Siril's `pm` reads only FITS); the
image is loaded, the commands are run, and unless they wrote a result themselves it is
saved as `result.fit`. A set is done in one run of Siril, one directory for each file. A script of Siril's own that
the lines run (`pyscript` of the script: StarNet.py) is given the program it runs where the app's Siril
configuration names one, and the step fails when the script did not do its work, as Siril goes on after it
(pyscripts.py). The result is then blended with the image that arrived through the mask on in_mask, and by
the script's `weight` where it has one (masking.py). A stretch given stars on in_stars, whose script says `stars`,
gives them the same curve, in a second run of Siril (stretchstars.py).
"""

import os
import re

import fitsio
import pyscripts
import sirilcli
import staging
import stretchstars
from context import JobError, operation, unique_names
from masking import through_mask

IMAGE = "in_image"

# (linear_match with limits that leave it fewer than two pixels of the reference to go by)
SILENT_FAILURES = ("Need at least 2 points",)


@operation("siril", batch=True)
def siril(context):
    mapped = context.job.get("map")
    port = mapped or IMAGE
    if mapped:
        frames = context.files(mapped)
        names = unique_names(frames)
    else:
        frames = [context.file(IMAGE)] if context.has(IMAGE) else [None]
        names = [context.name]
    scripts = context.options.get("scripts")
    single = context.options.get("script")
    if scripts is not None and len(scripts) != len(frames):
        raise JobError("the worker was given another number of scripts than there are images")
    work = context.scratch("siril")
    lines, plan, runs = [], [], []
    stars = None
    for index, (frame, name) in enumerate(zip(frames, names)):
        script = scripts[index] if scripts is not None else single
        if not script:
            raise JobError("the worker was given no script for this step")
        directory = os.path.join(work, f"i{index:05d}")
        os.makedirs(directory)
        names = {entry["port"]: entry["name"] for entry in script.get("staged") or []}
        converted = []

        def stage(path, name, own):
            if fitsio.is_picture(path):
                # (Siril keeps the 8 bits of a JPEG or PNG it loaded when it saves, whatever it was told to save
                # in, and cuts what it worked out between 0 and 1 down to whole numbers: black. So it is given
                # the picture as 32-bit floats)
                fitsio.write_picture_as_fits(path, os.path.join(directory, name + ".fit"))
                return
            if own and not staging.is_fits(path):
                # (under a name of its own and read as FITS: loaded and saved as one first)
                converted.append((staging.staged(path, directory, name + "_given"), name))
                return
            staging.staged(path, directory, name)

        for other, files in context.inputs.items():
            if other in (port, "in_mask") or not files:
                continue
            stage(files[0]["path"], names.get(other, other), other in names)
        loads = frame is not None and script.get("load") is not False
        flip = False
        if frame is not None:
            stage(frame["path"], names.get(port, "image"), port in names)
            if context.options.get("oriented") and staging.is_fits(frame["path"]):
                flip = not fitsio.bottom_up_file(frame["path"])
        lines.append(f"cd {sirilcli.quoted(directory)}")
        for given, name in converted:
            lines += [f"load {sirilcli.quoted(given)}", f"save {sirilcli.quoted(name)}"]
        if loads:
            lines.append(f"load {sirilcli.quoted(names.get(port, 'image'))}")
        given = script.get("lines") or []
        if script.get("pyscript"):
            # (the program the app's Siril configuration names, for a script that runs one: StarNet)
            given = [pyscripts.with_program(line, script["pyscript"], context.env) for line in given]
        lines += sirilcli.upright_lines(given, flip and loads)
        result = script.get("result")
        if not result and context.options.get("result") is not False:
            lines.append("save result")
            result = "result.fit"
        plan.append((frame, name, directory, result, script.get("extras") or [], script.get("weight")))
        if script.get("stars") and frame is not None and context.has(stretchstars.STARS):
            if mapped:
                raise JobError("stars are stretched with the one image they were taken out of, not over a set")
            stars = (script, frame, name, names.get(port, "image"))
        runs.append((script, directory))
    try:
        said = sirilcli.run(context.env, lines, work, context.log_path)
    except sirilcli.SirilError as error:
        missing = pyscripts.not_found(error, [script for script, _ in runs])
        if missing:
            raise missing from error
        raise
    # what Siril reports and then carries on after, leaving the image as it was: a failed step all the same
    for line in said:
        if any(marker in line for marker in SILENT_FAILURES):
            raise JobError(f"Siril: {line}")
    # and so does a script of Siril's own that failed (StarNet.py): told by what it said and the files it left
    pyscripts.check(said, runs)
    for frame, name, directory, result, extras, weight in plan:
        if result:
            made = os.path.join(directory, result)
            if not os.path.exists(made):
                raise JobError(f"Siril ended without the result of this step ({result})")
            target = context.out(f"{name}.fit")
            staging.move(made, target)
            masked = context.has("in_mask") and context.options.get("masked") is not False
            if frame is not None and (masked or weight is not None):
                # (through the mask, and by the share of the result the script keeps: masking.py)
                through_mask(context.frame(port, frame, name), target, weight, masked)
            context.emit("out_image", target, frame.get("sidecar") if frame else None)
        for extra in extras:
            source = os.path.join(directory, extra["file"])
            if not os.path.exists(source):
                continue  # (what the commands did not make this time: the port gives nothing)
            kept = context.out(f"{name}_{extra['port'].removeprefix('out_')}.fit")
            staging.move(source, kept)
            context.emit(extra["port"], kept)
    if stars is not None:
        # the stars given the curve the image was given (stretchstars.py)
        script, frame, name, staged_name = stars
        masked = context.has("in_mask") and context.options.get("masked") is not False
        stretchstars.stars_of(context, script, said, frame, name, port, staged_name, masked, work)
    told = context.options.get("message")
    context.message = told if told else None
    if len(plan) == 1:
        found = calibration_found(said)
        if found:
            context.results = found
            red, green, blue = found["whiteBalance"]
            stars = f"{found['stars']} stars: " if found["stars"] is not None else ""
            context.message = f"{stars}red × {red:.3f}, green × {green:.3f}, blue × {blue:.3f}"


def calibration_found(said):
    """What a colour calibration (Siril's `pcc`, `spcc`) said it found, as the step's results: the factors it
    multiplied red, green and blue by, and how many stars it had them from. None if nothing of the kind was said."""
    stars, at = None, None
    for index, line in enumerate(said):
        match = re.search(r"color calibration using (\d+) stars", line)
        if match:
            stars = int(match.group(1))
        if "White balance factors" in line:
            at = index
    if at is None:
        return None
    factors = []
    for line in said[at + 1 : at + 4]:
        match = re.match(r"\s*K\d:\s*([-+0-9.eE]+)\s*$", line)
        if not match:
            return None
        factors.append(float(match.group(1)))
    return {"kind": "colour-calibration", "whiteBalance": factors, "stars": stars} if len(factors) == 3 else None
