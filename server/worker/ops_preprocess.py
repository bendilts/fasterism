"""Calibrating, registering and stacking sets of frames with Siril's sequence commands.

A set arrives as files in no order. Each operation makes a sequence of them in a directory of its own (links
named f_00001.fit …, which Siril finds by itself), runs the commands, and gives the frames under the names
they arrived with. What registration measured of a frame (its FWHM, roundness, stars, background) travels on
with the frame as a sidecar, `<frame>.reg.json`, so that a later stack can weight and filter by it: `stack`
writes Siril's sequence file itself, with those numbers.
"""

import json
import os
import re

import coverage
import sirilcli
import staging
from context import JobError, operation, unique_names

Q = sirilcli.quoted


def number(value, default):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def fmt(value):
    text = f"{float(value):.6f}".rstrip("0").rstrip(".")
    return text if text not in ("", "-0") else "0"


def need_fits(entries, what):
    for entry in entries:
        if not staging.is_fits(entry["path"]):
            raise JobError(f"{what} takes FITS files; {os.path.basename(entry['path'])} is not one (convert it first)")


def same(a, b):
    return (a.get("hash") is not None and a.get("hash") == b.get("hash")) or os.path.realpath(a["path"]) == os.path.realpath(b["path"])


# ---- sequence files ----

REG_FIELDS = ("fwhm", "wfwhm", "roundness", "quality", "background", "stars")


def read_registration(seq_path):
    """What a sequence file says of each of its images, in their order: a dict of REG_FIELDS and `H`, the nine
    numbers of the transformation; None for an image with no registration data. And the index of the reference."""
    rows, reference = [], -1
    with open(seq_path, encoding="utf-8", errors="replace") as source:
        for line in source:
            if line.startswith("S "):
                parts = line.split("'")[-1].split()
                reference = int(parts[4]) if len(parts) > 4 else -1
            elif re.match(r"^R[0-9*]? ", line) or line.startswith("R"):
                parts = line.split()
                if len(parts) >= 7 and parts[0].startswith("R"):
                    row = {name: float(parts[1 + at]) for at, name in enumerate(REG_FIELDS)}
                    row["stars"] = int(row["stars"])
                    if "H" in parts:
                        row["H"] = [float(v) for v in parts[parts.index("H") + 1 : parts.index("H") + 10]]
                    rows.append(row)
    return rows, reference


def included(seq_path):
    """Which images of a sequence are selected, by their number in the file names."""
    kept = set()
    with open(seq_path, encoding="utf-8", errors="replace") as source:
        for line in source:
            if line.startswith("I "):
                parts = line.split()
                if len(parts) >= 3 and parts[2] == "1":
                    kept.add(int(parts[1]))
    return kept


def write_sequence(directory, name, sidecars, reference):
    """A sequence file for `<name>00001.fit` …, with what registration measured of each image and no
    transformation: the frames are registered already."""
    count = len(sidecars)
    lines = [
        "#Siril sequence file. Contains list of images, selection, registration data and statistics",
        "#S 'sequence_name' start_index nb_images nb_selected fixed_len reference_image version variable_size fz_flag drizzle",
        f"S '{name}' 1 {count} {count} 5 {max(0, reference)} 6 0 0 0",
        "L 1",
    ]
    lines += [f"I {index} 1" for index in range(1, count + 1)]
    for data in sidecars:
        values = " ".join(fmt(data.get(field, 0)) if field != "stars" else str(int(data.get(field, 0))) for field in REG_FIELDS)
        lines.append(f"R0 {values} H 1 0 0 0 1 0 0 0 1")
    with open(os.path.join(directory, f"{name}.seq"), "w", encoding="utf-8") as out:
        out.write("\n".join(lines) + "\n")


def load_sidecar(entry):
    path = entry.get("sidecar")
    if not path or not os.path.exists(path):
        return None
    try:
        with open(path, encoding="utf-8") as source:
            data = json.load(source)
        return data if isinstance(data, dict) and "fwhm" in data else None
    except (OSError, ValueError):
        return None


# ---- calibrate ----


@operation("calibrate")
def calibrate(context):
    frames = context.files("in_frames")
    need_fits(frames, "Calibrate")
    p = context.params
    work = context.scratch("calibrate")
    seq_dir = os.path.join(work, "seq")
    name = staging.sequence(frames, seq_dir)
    arguments, used = [], []
    for port, flag, label in (("in_bias", "-bias=", "bias"), ("in_dark", "-dark=", "dark"), ("in_flat", "-flat=", "flat")):
        if context.has(port):
            staging.staged(context.path(port), work, port)
            arguments.append(flag + Q(os.path.join(work, port)))
            used.append(label)
    level = str(p.get("biasLevel") or "").strip()
    if level and not context.has("in_bias"):
        arguments.append('-bias="=' + level.lstrip("=").replace('"', "") + '"')
        used.append("a bias level")
    if p.get("cosmetic") == "dark":
        if context.has("in_dark"):
            arguments.append(f"-cc=dark {fmt(number(p.get('coldSigma'), 3))} {fmt(number(p.get('hotSigma'), 3))}")
        else:
            context.log("Cosmetic correction from the master dark was asked for, and no master dark arrives: none is done.")
    optimization = p.get("darkOptimization")
    if context.has("in_dark") and optimization == "auto":
        if not (context.has("in_bias") or level):
            raise JobError("Dark optimization needs a master bias (or a bias level) as well as the master dark")
        arguments.append("-opt")
    elif context.has("in_dark") and optimization == "exposure":
        arguments.append("-opt=exp")
    if p.get("cfa"):
        arguments.append("-cfa")
    if p.get("equalizeCfa"):
        arguments.append("-equalize_cfa")
    if p.get("debayer"):
        arguments.append("-debayer")
    if p.get("fixXtrans"):
        arguments.append("-fix_xtrans")
    if not used and not p.get("debayer"):
        # (a session without the masters of one kind, or of any: the frames go on as they are, as a master that
        # is not connected means "without it" everywhere else)
        for entry, base in zip(frames, unique_names(frames)):
            target = context.out(f"{base}.fit")
            staging.clone(entry["path"], target)
            context.emit("out_files", target)
        context.message = f"{len(frames)} frames passed on as they are: no master bias, dark or flat arrives"
        return
    lines = [f"cd {Q(seq_dir)}", f"calibrate {name} {' '.join(arguments)} -prefix=pp_"]
    sirilcli.run(context.env, lines, work, context.log_path)
    done = 0
    for index, (entry, base) in enumerate(zip(frames, unique_names(frames)), start=1):
        made = os.path.join(seq_dir, f"pp_{name}{index:05d}.fit")
        if not os.path.exists(made):
            continue
        target = context.out(f"{base}.fit")
        staging.move(made, target)
        context.emit("out_files", target)
        done += 1
    if done == 0:
        raise JobError("Siril calibrated no frame")
    how = f"calibrated with {', '.join(used)}" if used else "made colour images of (no master arrives)"
    context.message = f"{done} of {len(frames)} frames {how}"


# ---- register ----

INTERPOLATIONS = {"none": "none", "nearest": "nearest", "cubic": "cubic", "lanczos4": "lanczos4", "linear": "linear", "area": "area"}


def findstar_line(p):
    arguments = ["reset"]
    for key, flag in (("starSigma", "-sigma="), ("starRoundness", "-roundness="), ("starRadius", "-radius=")):
        if p.get(key) is not None:
            arguments.append(flag + fmt(number(p.get(key), 0)))
    if p.get("starRelax"):
        arguments.append("-relax=on")
    return "setfindstar " + " ".join(arguments)


def registration_results(frames, rows, registered, reference_name):
    """What registration measured, frame by frame, for the step's results."""
    listed = []
    for entry, row, ok in zip(frames, rows, registered):
        item = {"name": os.path.basename(entry["path"]), "registered": bool(ok), "fwhm": None, "roundness": None, "stars": None, "background": None}
        if row:
            item.update({"fwhm": row["fwhm"], "roundness": row["roundness"], "stars": row["stars"], "background": row["background"]})
        listed.append(item)
    return {"kind": "registration", "reference": reference_name, "frames": listed}


@operation("register")
def register(context):
    frames = context.files("in_frames")
    need_fits(frames, "Register")
    p = context.params
    entries = list(frames)
    reference_index = None
    if context.has("in_reference"):
        reference = context.file("in_reference")
        need_fits([reference], "Register")
        reference_index = next((at for at, entry in enumerate(entries) if same(entry, reference)), None)
        if reference_index is None:
            entries.append(reference)
            reference_index = len(entries) - 1
    work = context.scratch("register")
    seq_dir = os.path.join(work, "seq")
    name = staging.sequence(entries, seq_dir)
    transformation = p.get("transformation") or "homography"
    interpolation = INTERPOLATIONS.get(str(p.get("interpolation") or "lanczos4"), "lanczos4")
    detect = [f"-transf={transformation}", f"-minpairs={int(number(p.get('minPairs'), 10))}", f"-maxstars={int(number(p.get('maxStars'), 500))}"]
    apply = [f"-interp={interpolation}"]
    if p.get("clamping") is False:
        apply.append("-noclamp")
    if p.get("drizzle"):
        apply.append(f"-drizzle -pixfrac={fmt(number(p.get('pixelFraction'), 1))} -kernel={p.get('drizzleKernel') or 'square'}")
    scale = number(p.get("scale"), 1)
    if abs(scale - 1) > 1e-9:
        apply.append(f"-scale={fmt(scale)}")
    lines = [f"cd {Q(seq_dir)}", findstar_line(p)]
    framing = str(p.get("framing") or "current")
    if framing not in ("current", "min", "cog"):
        # (a bounding box leaves frames of different sizes with their shifts for the stack to apply, which this app's stack does not)
        raise JobError("Frames are registered to one size here: as the reference frame, to their common area, or about their centre of gravity")
    if reference_index is not None:
        # a reference that is given: Siril's two passes choose their own, so one pass, framed as the reference is
        lines.append(f"setref {name} {reference_index + 1}")
        lines.append(f"register {name} {' '.join(detect + apply)} -prefix=r_")
    else:
        lines.append(f"register {name} -2pass {' '.join(detect)}")
        lines.append(f"seqapplyreg {name} -framing={framing} {' '.join(apply)} -prefix=r_")
    said = sirilcli.run(context.env, lines, work, context.log_path)
    made_seq = os.path.join(seq_dir, f"r_{name}.seq")
    source_seq = os.path.join(seq_dir, f"{name}.seq")
    rows, chosen = read_registration(source_seq) if os.path.exists(source_seq) else ([], -1)
    if len(rows) != len(entries):
        rows = [None] * len(entries)
    if reference_index is None and 0 <= chosen < len(entries):
        reference_index = chosen
    names = unique_names(entries)
    done, registered = 0, []
    for index, (entry, base) in enumerate(zip(entries, names), start=1):
        made = os.path.join(seq_dir, f"r_{name}{index:05d}.fit")
        ok = os.path.exists(made)
        if index - 1 < len(frames):
            registered.append(ok)
        if not ok or index - 1 >= len(frames):
            continue  # (not registered; or the reference, which is no frame of the set)
        target = context.out(f"{base}.fit")
        staging.move(made, target)
        row = rows[index - 1]
        sidecar = None
        if row:
            sidecar = context.out(f"{base}.reg.json")
            with open(sidecar, "w", encoding="utf-8") as out:
                json.dump({**{field: row[field] for field in REG_FIELDS}, "reference": index - 1 == reference_index}, out)
        context.emit("out_files", target, sidecar)
        done += 1
    if done == 0:
        raise JobError(sirilcli.complaint(said, 0) if said else "Siril registered no frame")
    reference_name = os.path.basename(entries[reference_index]["path"]) if reference_index is not None else None
    context.results = registration_results(frames, rows, registered, reference_name)
    context.message = f"{done} of {len(frames)} frames registered"


# ---- stack ----

REJECTIONS = {"none": "n", "percentile": "p", "sigma": "s", "median": "m", "winsorized": "w", "linear": "l", "generalized": "g", "mad": "a"}
FILTERS = (
    ("filterFwhm", "-filter-fwhm="),
    ("filterWeightedFwhm", "-filter-wfwhm="),
    ("filterRoundness", "-filter-round="),
    ("filterBackground", "-filter-bkg="),
    ("filterStars", "-filter-nbstars="),
)
FILTER_VALUE = re.compile(r"^\d+(\.\d+)?[%k]?$")


@operation("stack")
def stack(context):
    frames = context.files("in_frames")
    need_fits(frames, "Stack")
    if len(frames) < 2 and (context.params.get("method") or "rej") in ("rej", "med"):
        if len(frames) == 0:
            raise JobError("No frames arrive to stack")
    p = context.params
    work = context.scratch("stack")
    seq_dir = os.path.join(work, "seq")
    name = staging.sequence(frames, seq_dir)
    sidecars = [load_sidecar(entry) for entry in frames]
    measured = all(data is not None for data in sidecars)
    if measured:
        reference = next((at for at, data in enumerate(sidecars) if data.get("reference")), None)
        if reference is None:
            reference = min(range(len(sidecars)), key=lambda at: sidecars[at].get("wfwhm") or sidecars[at].get("fwhm") or 1e9)
        write_sequence(seq_dir, name, sidecars, reference)
    method = str(p.get("method") or "rej")
    arguments = []
    chosen = None
    if method == "rej":
        asked = str(p.get("rejection") or "auto")
        low, high = number(p.get("sigmaLow"), 3), number(p.get("sigmaHigh"), 3)
        if asked == "auto":
            # By how many frames there are. A clipping by sigma cannot reject anything of fewer than about six
            # values (the farthest of n values is at most (n - 1) / sqrt(n) sigma from their mean: 1.5 of four),
            # so the few are clipped by percentile; and the test for outliers that wants many values has them from 50.
            if len(frames) < 6:
                rejection, low, high, chosen = "p", 0.2, 0.1, "percentile clipping, as there are fewer than 6"
            elif len(frames) >= 50:
                rejection, low, high, chosen = "g", 0.3, 0.05, "generalized ESD, as there are 50 or more"
            else:
                rejection, low, high, chosen = "w", 3.0, 3.0, "Winsorized sigma clipping"
        else:
            rejection = REJECTIONS.get(asked, "w")
        arguments.append(f"rej {rejection}")
        if rejection != "n":
            # (two of the rejections take other things than a number of sigma, which Siril refuses without saying why)
            if rejection == "p" and not (0 < low <= 1 and 0 < high <= 1):
                raise JobError(
                    f"Percentile clipping takes two fractions between 0 and 1 as its low and high limits (0.2 and 0.1 are usual); got {fmt(low)} and {fmt(high)}"
                )
            if rejection == "g" and not (0 < low < 1 and 0 < high < 1):
                raise JobError(
                    "The generalized ESD test takes the largest share of outliers expected as its low limit and a significance as its "
                    f"high limit, both between 0 and 1 (0.3 and 0.05 are usual); got {fmt(low)} and {fmt(high)}"
                )
            arguments.append(f"{fmt(low)} {fmt(high)}")
    else:
        arguments.append(method)
    wants_maps = [port for port in ("out_rejection_low", "out_rejection_high") if port in (context.options.get("read") or [])]
    if method == "rej" and wants_maps:
        arguments.append("-rejmaps")
    if method in ("rej", "med"):
        normalization = str(p.get("normalization") or "addscale")
        arguments.append("-nonorm" if normalization == "none" else f"-norm={normalization}")
        if p.get("fastNormalization") and normalization != "none":
            arguments.append("-fastnorm")
        if p.get("equalizeRgb"):
            arguments.append("-rgb_equal")
    weighting = str(p.get("weighting") or "none")
    needs_data = []
    if method == "rej" and weighting != "none":
        # (Siril weighs by noise only what it normalizes itself, and says nothing when it does not)
        if weighting == "noise" and str(p.get("normalization") or "addscale") == "none":
            raise JobError(
                "Weighting by noise needs a normalization: Siril measures the noise as it normalizes the frames. Choose a "
                "normalization, or another weighting (frames normalized already can be weighted by Select subframes)"
            )
        arguments.append(f"-weight={weighting}")
        if weighting in ("wfwhm", "nbstars"):
            needs_data.append("the weighting")
    for key, flag in FILTERS:
        value = str(p.get(key) or "").strip()
        if not value:
            continue
        if not FILTER_VALUE.match(value):
            raise JobError(f"A frame filter is a number, a percentage of the frames to keep (90%) or a number of sigma (2k); got “{value}”")
        arguments.append(flag + value)
        needs_data.append("a frame filter")
    if needs_data and not measured:
        raise JobError(
            f"{needs_data[0].capitalize()} goes by what registration measured of each frame, and these frames carry no such data: "
            "stack frames that come from a Register step, or choose another weighting and no filter"
        )
    if p.get("outputNormalization") and method in ("rej", "med"):
        arguments.append("-output_norm")
    feather = int(number(p.get("feather"), 0))
    if feather > 0 and method == "rej":
        arguments.append(f"-feather={feather}")
    out_name = "stacked"
    lines = [f"cd {Q(seq_dir)}", f"stack {name} {' '.join(arguments)} -out={out_name} -32b"]
    said = sirilcli.run(context.env, lines, work, context.log_path)
    made = os.path.join(seq_dir, f"{out_name}.fit")
    if not os.path.exists(made):
        raise JobError(sirilcli.complaint(said, 0))
    target = context.out(f"{context.name}.fit")
    staging.move(made, target)
    # (the area every frame covers, for Auto crop to crop to: where only some of them reach, the master is
    # darker or noisier but not 0; coverage.py)
    area = coverage.common_area([entry["path"] for entry in frames])
    sidecar = None
    if area is not None:
        sidecar = context.out(f"{context.name}{coverage.SIDECAR_ENDING}")
        coverage.write_sidecar(sidecar, area)
    context.emit("out_image", target, sidecar)
    for port, ending in (("out_rejection_low", "_low_rejmap.fit"), ("out_rejection_high", "_high_rejmap.fit")):
        source = os.path.join(seq_dir, out_name + ending)
        if port in wants_maps and os.path.exists(source):
            kept = context.out(f"{context.name}{ending}")
            staging.move(source, kept)
            context.emit(port, kept)
    stacked = next((re.search(r"(\d+) images have been stacked", line) for line in said if "images have been stacked" in line), None)
    count = int(stacked.group(1)) if stacked else len(frames)
    rejected, noise, algorithm = [], [], None
    for line in said:
        found = re.search(r"Pixel rejection in channel #\d+: ([\d.]+)% - ([\d.]+)%", line)
        if found:
            rejected.append({"low": float(found.group(1)) / 100.0, "high": float(found.group(2)) / 100.0})
        found = re.search(r"Background noise value \(channel: #\d+\): [\d.eE+-]+ \(([\d.eE+-]+)\)", line)
        if found:
            noise.append(float(found.group(1)))
        found = re.search(r"Pixel rejection \.+ (.+)$", line)
        if found and found.group(1).strip().lower() != "none":
            algorithm = found.group(1).strip()
    context.results = {
        "kind": "integration",
        "rejection": algorithm,
        "rejected": rejected,
        "stacked": count,
        "total": len(frames),
        "noise": noise or None,
    }
    said_rejected = f", rejected {rejected[0]['low'] * 100:.2f}% low and {rejected[0]['high'] * 100:.2f}% high" if rejected else ""
    hint = ""
    if method == "rej" and chosen is None and rejected and len(frames) < 6 and all(r["low"] == 0 and r["high"] == 0 for r in rejected):
        hint = f": a clipping by sigma cannot reject anything of {len(frames)} frames (percentile clipping can)"
    covers = ""
    if area is not None:
        covers = f"; all cover {area['right'] - area['left']} × {area['bottom'] - area['top']} px of {area['width']} × {area['height']}"
    context.message = f"{count} of {len(frames)} frames stacked" + (f" ({chosen})" if chosen else "") + said_rejected + hint + covers
