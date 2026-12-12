"""Tools of other makers that are programs of their own: RC Astro's command line tool.

`rcastro`: one of its products (options.product: bxt, nxt or sxt) on the image on in_image, with the arguments
the server made of the step's settings (options.arguments). The tool reads and writes FITS itself and keeps the
order of the rows; what it adds to the header about that order is taken out again, so that the image is stored
as it arrived (fitsio.py). It reads no compact file (an empty primary header is "0 axes" to it), so one is given
to it as a plain copy (docs/engine.md, "Compact image files"). A step that cannot be done for want of the tool or
of its licence fails, saying what does the same with Siril's own tools and can be swapped in for it (INSTEAD);
nothing is ever swapped in by itself.
"""

import json
import os
import subprocess

from astropy.io import fits

import fitsio
import staging
from context import JobError, operation

LICENSE_REFUSED = 77

# What does the same with tools that need nothing more than Siril, which the user may put in place of the step:
# never done for them (a step does what it is, or fails saying why)
INSTEAD = {
    "bxt": "the standard blocks Linear channel (Siril) and Linear colour (Siril) sharpen and denoise with Siril's own "
    "deconvolution and denoising instead: swap one in for the RC Astro block, or use a Deconvolution step here",
    "nxt": "the standard blocks Linear channel (Siril) and Linear colour (Siril) sharpen and denoise with Siril's own "
    "deconvolution and denoising instead: swap one in for the RC Astro block, or use a Denoise (NL-Bayes) step here",
    "sxt": "Star removal (StarNet), which is free, takes the stars out instead: swap it in for this step",
    # (Reduce stars set to StarXTerminator: ops_stars.py)
    "sxt in reducestars": "StarNet, which is free, separates the stars instead: set “Separate the stars with” to StarNet",
}


def instead(product):
    """What can be swapped in for a step of the product (or of what `product` names in INSTEAD), as the end of a
    sentence; empty for none."""
    said = INSTEAD.get(product)
    return f". Without RC Astro's tool, {said}" if said else ""


def restore_row_order(path, source_header):
    """The file says of its row order what the image it was made from said, and nothing if that said nothing."""
    said = source_header.get("ROWORDER")
    with fits.open(path, mode="update", output_verify="silentfix+ignore") as hdus:
        header = hdus[0].header
        if said is None:
            if "ROWORDER" in header:
                del header["ROWORDER"]
        else:
            header["ROWORDER"] = said


def run_tool(context, arguments, work, product=None):
    exe = context.env.get("rcastro")
    if not exe or not os.path.exists(exe):
        raise JobError(
            "RC Astro's command line tool was not found on this computer: install it from rc-astro.com (it comes with a licence "
            "for BlurXTerminator, NoiseXTerminator or StarXTerminator) and generate again" + instead(product)
        )
    command = [exe, "--no-banner", "--json", "--host", context.env.get("host") or "Fasterism-0.0.1"] + arguments
    context.log(" ".join(command))
    problems = []
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, cwd=work, text=True, errors="replace") as child:
        for raw in child.stdout:
            line = raw.strip()
            if not line:
                continue
            try:
                event = json.loads(line)
            except ValueError:
                context.log(line)
                continue
            kind = event.get("event")
            if kind == "progress":
                continue
            context.log(line)
            if kind in ("error", "warning") and event.get("message"):
                (problems if kind == "error" else []).append(str(event["message"]))
        code = child.wait()
    if code == LICENSE_REFUSED:
        raise JobError(
            "RC Astro's tool is not licensed for this on this computer"
            + (f" ({problems[-1]})" if problems else "")
            + ": activate it (rc-astro license --activate, with the code from your RC Astro account)"
            + instead(product)
        )
    if code != 0:
        raise JobError("RC Astro's tool failed" + (f": {problems[-1]}" if problems else f" (it ended with code {code})"))


def starless_by_sxt(context, source, arguments):
    """The image at `source` without its stars, as StarXTerminator leaves it: the path of a file in a scratch
    directory, which says of its row order what the image said."""
    if not staging.is_fits(source):
        raise JobError("RC Astro's tools are given FITS images here")
    source_header = fitsio.image_header(source)
    work = context.scratch("rcastro")
    if fitsio.is_compact(source):
        staged = "image.fit"
        fitsio.plain_copy(source, os.path.join(work, staged))
    else:
        staged = staging.staged(source, work, "image")
    made = os.path.join(work, "starless.fit")
    command = ["sxt", os.path.join(work, staged), "-o", made, "--overwrite", "--depth", "32F"]
    run_tool(context, command + [str(argument) for argument in arguments or []], work, "sxt in reducestars")
    if not os.path.exists(made):
        raise JobError("RC Astro's tool ended without writing its result")
    restore_row_order(made, source_header)
    return made


@operation("rcastro", masked=True)
def rcastro(context):
    product = str(context.options.get("product") or "")
    if product not in ("bxt", "nxt", "sxt"):
        raise JobError(f"the worker knows no RC Astro product “{product}”")
    source = context.path("in_image")
    if not staging.is_fits(source):
        raise JobError("RC Astro's tools are given FITS images here")
    source_header = fitsio.image_header(source)
    work = context.scratch("rcastro")
    if fitsio.is_compact(source):
        staged = "image.fit"
        fitsio.plain_copy(source, os.path.join(work, staged))
    else:
        staged = staging.staged(source, work, "image")
    made = os.path.join(work, "result.fit")
    arguments = [product, os.path.join(work, staged), "-o", made, "--overwrite", "--depth", "32F"]
    arguments += [str(argument) for argument in context.options.get("arguments") or []]
    before = set(os.listdir(work))
    run_tool(context, arguments, work, product)
    if not os.path.exists(made):
        raise JobError("RC Astro's tool ended without writing its result")
    restore_row_order(made, source_header)
    target = context.out(f"{context.name}.fit")
    staging.move(made, target)
    context.emit("out_image", target)
    # (what else it wrote: StarXTerminator's star image, beside its result)
    for name in sorted(set(os.listdir(work)) - before):
        path = os.path.join(work, name)
        if name == "result.fit" or not staging.is_fits(path):
            continue
        restore_row_order(path, source_header)
        kept = context.out(f"{context.name}_stars.fit")
        staging.move(path, kept)
        context.emit("out_stars", kept)
        break
