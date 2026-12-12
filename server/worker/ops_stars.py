"""The app's own tools that go by the stars of an image (shared/src/tool/custom.ts): Reduce stars, Measure
PSF, and the frame with the most stars for Pick one frame.

The stars are found with sep (the detection of SExtractor); the starless image Reduce stars needs comes
from StarNet, through StarNet.py (StarNet's authors' script for Siril), which Siril runs. The arithmetic is done on the samples as they are stored (32 bits), in double
precision, and every image made on the way is held within black and white and stored in 32 bits again.
"""

import math
import os

import numpy as np

import fitsio
import ops_external
import pyscripts
import sirilcli
import staging
from context import JobError, operation, stem
from ops_tools import channel_mean, fixed, rounded, setting, stored, text

# ---- finding stars ----

DETECTION_SIGMA = 5.0  # a star stands this many times the noise of the sky above it
SMALLEST_STAR = 5  # pixels: what is smaller is a hot pixel


def detected(grey, segments=False):
    """The stars of one channel: sep's objects (x, y, a, b, theta, flux, xpeak, ypeak, flag …), found on the
    channel less its sky, which is measured in boxes of 64 pixels. With `segments`, also a map of the size of
    the channel that has at every pixel the number of the star it belongs to, counted from 1, or 0."""
    import sep

    grey = np.ascontiguousarray(grey, dtype=np.float32)
    # (room for a crowded field: sep gives up where a frame has more pixels above the threshold than it has room for)
    sep.set_extract_pixstack(max(300_000, grey.size // 4))
    sep.set_sub_object_limit(100_000)
    sky = sep.Background(grey, bw=64, bh=64, fw=3, fh=3)
    if not sky.globalrms > 0:
        empty = np.zeros(0, dtype=[("flux", "f8"), ("flag", "i4")])
        return (empty, np.zeros(grey.shape, dtype=np.int32)) if segments else empty
    return sep.extract(grey - sky.back(), DETECTION_SIGMA, err=sky.globalrms, minarea=SMALLEST_STAR, segmentation_map=segments)


# ---- Pick one frame: the one with the most stars ----


@operation("pickStars")
def pick_stars(context):
    """The frame with the most detected stars among the first options.sample of the set on in_files: the file
    itself is what the step gives."""
    sample = setting(context.options, "sample", 12) or 12
    files = context.files("in_files")[: max(1, int(sample))]
    best, most, counts = None, -1, []
    for entry in files:
        if not staging.is_fits(entry["path"]):
            raise JobError(f"Pick one frame takes FITS files; {os.path.basename(entry['path'])} is not one (convert it first)")
        values, _ = fitsio.read(entry["path"])
        stars = len(detected(channel_mean(values)))
        counts.append(f"{stem(entry['path'])}={stars}")
        if stars > most:
            best, most = entry, stars
    if best is None:
        raise JobError("there is no frame to pick")
    context.log("stars per frame: " + ", ".join(counts))
    context.emit("out_image", best["path"])
    context.message = f"{stem(best['path'])}, {most} stars"


# ---- Measure PSF ----
#
# Each star is fitted with an elliptical profile on a sky of its own: B + A·f(r²), where r² = u² + v² and u, v
# are the distances from the star's middle along and across the profile's first axis, in units of its widths
# sx and sy. f is exp(−r²/2) for a Gaussian (the widths are its sigmas) and (1 + r²)^−β for a Moffat (the
# widths are its alphas). The angle of the first axis is counted counter-clockwise from the x axis as the image
# is seen, rows going down.

BETA_RANGE = (1.0, 10.0)  # of a fitted Moffat: from a Lorentzian's wings to all but a Gaussian's


def beta_of(shape):
    """The β of a Moffat fit from the number the fit moves freely: always within BETA_RANGE."""
    low, high = BETA_RANGE
    return low + (high - low) / (1.0 + math.exp(-max(-50.0, min(50.0, shape))))


def profile_residuals(q, dx, dy, data, moffat):
    cos, sin = math.cos(q[6]), math.sin(q[6])
    x, y = dx - q[2], dy - q[3]
    u = (x * cos + y * sin) / max(abs(q[4]), 1e-3)
    v = (-x * sin + y * cos) / max(abs(q[5]), 1e-3)
    r2 = u * u + v * v
    shape = np.power(1.0 + r2, -beta_of(q[7])) if moffat else np.exp(-0.5 * r2)
    return q[0] + q[1] * shape - data


def fit_profile(dx, dy, data, start, moffat):
    """One profile fitted to the pixels of a star (their places from where it was found, `dy` up the image,
    and their values, the sky taken off and the peak made 1). `start`: sx, sy and the angle to begin from.
    Gives { fn, b, a, x, y, sx, sy, theta (degrees), beta, mad, rss, n } in those units, or None."""
    from scipy import optimize

    sx, sy, angle = start
    q = [0.0, 1.0, 0.0, 0.0, sx, sy, angle] + ([math.log(1.5 / 7.5)] if moffat else [])  # (β 2.5 to begin with)
    if data.size <= len(q) + 2:
        return None
    try:
        made = optimize.least_squares(profile_residuals, q, args=(dx, dy, data, moffat), method="lm", x_scale="jac", max_nfev=600)
    except (ValueError, FloatingPointError):
        return None
    if not made.success or not np.all(np.isfinite(made.x)):
        return None
    left = made.fun
    theta = math.degrees(made.x[6]) % 180.0
    return {
        "fn": "moffat" if moffat else "gaussian",
        "b": float(made.x[0]),
        "a": float(made.x[1]),
        "x": float(made.x[2]),
        "y": float(made.x[3]),
        "sx": abs(float(made.x[4])),
        "sy": abs(float(made.x[5])),
        "theta": theta - 180.0 if theta > 90.0 else theta,
        "beta": beta_of(made.x[7]) if moffat else 2.0,
        "mad": float(np.mean(np.abs(left))),
        "rss": float(np.sum(left * left)),
        "n": int(data.size),
    }


def better(fits):
    """The fit that says most with least: a profile with one more number to move (a Moffat's β) has to fit that
    much closer to be the better one (the Bayesian information criterion of each)."""

    def cost(fit):
        moved = 8 if fit["fn"] == "moffat" else 7
        return fit["n"] * math.log(max(fit["rss"], 1e-300) / fit["n"]) + moved * math.log(fit["n"])

    return min(fits, key=cost)


def fit_star(grey, segments, star, number, shape):
    """The fits of one star, by profile ("gaussian", "moffat": those the step's `shape` asks for), in the values
    and pixels of the image; none where the star could not be fitted well."""
    height, width = grey.shape
    reach = int(min(40, max(7, math.ceil(5.0 * float(star["a"])) + 2)))
    column, row = int(round(float(star["x"]))), int(round(float(star["y"])))
    if column < 3 or row < 3 or column >= width - 3 or row >= height - 3:
        return {}
    x0, x1, y0, y1 = max(0, column - reach), min(width, column + reach + 1), max(0, row - reach), min(height, row + reach + 1)
    box = grey[y0:y1, x0:x1].astype(np.float64)
    owner = segments[y0:y1, x0:x1]
    alone = (owner == 0) | (owner == number)  # (the pixels of other stars in the box are not this one's profile)
    edge = np.concatenate([box[0], box[-1], box[:, 0], box[:, -1]])
    sky = float(np.median(edge))
    peak = float(box[row - y0, column - x0]) - sky
    if not peak > 0:
        return {}
    rows, columns = np.mgrid[y0:y1, x0:x1]
    dx = (columns - float(star["x"]))[alone]
    dy = (float(star["y"]) - rows)[alone]
    data = ((box - sky) / peak)[alone]
    width_a, width_b = max(0.7, float(star["a"])), max(0.7, float(star["b"]))
    start = (width_a, width_b, -float(star["theta"]))  # (sep counts its angle with the rows going down)
    fits = {}
    gaussian = fit_profile(dx, dy, data, start, False)
    if gaussian is not None and shape != "moffat":
        fits["gaussian"] = gaussian
    if shape != "gaussian":
        if gaussian is not None:  # as wide at half its height as the Gaussian found, to begin with
            wider = math.sqrt(2.0 * math.log(2.0)) / math.sqrt(2.0 ** (1.0 / 2.5) - 1.0)
            start = (gaussian["sx"] * wider, gaussian["sy"] * wider, math.radians(gaussian["theta"]))
        moffat = fit_profile(dx, dy, data, start, True)
        if moffat is not None:
            fits["moffat"] = moffat
    well = {}
    for name, fit in fits.items():
        if not (fit["a"] > 0 and 0.3 < fit["sx"] < reach and 0.3 < fit["sy"] < reach and math.hypot(fit["x"], fit["y"]) < 2.0):
            continue
        well[name] = {**fit, "b": sky + fit["b"] * peak, "a": fit["a"] * peak, "mad": fit["mad"] * peak}
    return well


def median(values):
    ordered = sorted(values)
    half = len(ordered) >> 1
    return ordered[half] if len(ordered) % 2 == 1 else (ordered[half - 1] + ordered[half]) / 2


def psf_summary(fits, saturation, most):
    """What the fits of the stars of an image say together: the stars below `saturation` (their peak, sky and
    amplitude, is under it), the brightest `most` of them; the profile most of them have (Gaussian, or Moffat with
    their median beta); the median of each star's widths, the larger one as the major axis, and the angle of the
    major axis, averaged as an axis (doubled, so that -89° and 89° are one direction), each star counted by how
    elongated it is. A fit is { fn, b, a, sx, sy, theta, beta }."""
    saturation = saturation if math.isfinite(saturation) and saturation > 0 else 1.0
    usable = [fit for fit in fits if fit["sx"] > 0 and fit["sy"] > 0 and math.isfinite(fit["sx"]) and math.isfinite(fit["sy"])]
    usable = sorted((fit for fit in usable if fit["a"] + fit["b"] < saturation), key=lambda fit: -fit["a"])[: max(1, most or 100)]
    if not usable:
        raise JobError("no star could be fitted" if not fits else f"every star fitted is above the saturation level of {text(saturation)}")
    moffats = [fit for fit in usable if fit["fn"] != "gaussian"]
    gaussian = len(moffats) * 2 <= len(usable)
    beta = None if gaussian else median(fit["beta"] for fit in moffats)
    major = median(max(fit["sx"], fit["sy"]) for fit in usable)
    minor = median(min(fit["sx"], fit["sy"]) for fit in usable)
    x = y = 0.0
    for fit in usable:
        angle = math.radians(fit["theta"] if fit["sx"] >= fit["sy"] else fit["theta"] + 90)
        weight = abs(fit["sx"] - fit["sy"]) / max(fit["sx"], fit["sy"])
        x += weight * math.cos(2 * angle)
        y += weight * math.sin(2 * angle)
    theta = 0.0 if x == 0 and y == 0 else (math.atan2(y, x) * 90) / math.pi
    if theta <= -90:
        theta += 180

    def fwhm(width):  # the full width at half the peak of an axis
        return 2 * math.sqrt(2 * math.log(2)) * width if gaussian else 2 * width * math.sqrt(2 ** (1 / beta) - 1)

    along, across = fwhm(major), fwhm(minor)
    if along > across * 1.05:
        size = f"{fixed(along, 2)} × {fixed(across, 2)} px at {rounded(theta)}°"
    else:
        size = f"{fixed((along + across) / 2, 2)} px"
    profile = "Gaussian" if gaussian else f"Moffat β {fixed(beta, 2)}"
    return {
        "gaussian": gaussian,
        "beta": beta,
        "sx": major,
        "sy": minor,
        "theta": theta,
        "fwhm": math.sqrt(along * across),
        "along": along,
        "across": across,
        "stars": len(usable),
        "message": f"FWHM {size}, {profile}, from {len(usable)} {'star' if len(usable) == 1 else 'stars'}",
    }


def psf_results(summary):
    """What a summary says as the step's results (shared/src/execution/results.ts isPsfResults)."""
    return {
        "kind": "psf",
        "fwhm": summary["fwhm"],
        "along": summary["along"],
        "across": summary["across"],
        "theta": summary["theta"],
        "model": "gaussian" if summary["gaussian"] else "moffat",
        "beta": None if summary["gaussian"] else summary["beta"],
        "stars": summary["stars"],
    }


def psf_samples(summary, size):
    """The PSF a summary describes, as a square image of an odd side (`size`, or, at 0, as far out as the profile
    is above a thousandth of its peak along the major axis), peak 1 in the middle pixel. The major axis is at
    `theta` degrees counter-clockwise from the x axis as the image is seen (rows go down)."""
    if summary["gaussian"]:
        reach = summary["sx"] * math.sqrt(2 * math.log(1000))
    else:
        reach = summary["sx"] * math.sqrt(1000 ** (1 / summary["beta"]) - 1)
    side = rounded(size) if size > 0 else 2 * math.ceil(reach) + 1
    side = min(255, max(3, side + 1 if side % 2 == 0 else side))
    middle = (side - 1) / 2
    angle = math.radians(summary["theta"])
    row, column = np.mgrid[0:side, 0:side]
    dx, dy = column - middle, middle - row  # (dy up the image)
    u = (dx * math.cos(angle) + dy * math.sin(angle)) / summary["sx"]
    v = (-dx * math.sin(angle) + dy * math.cos(angle)) / summary["sy"]
    r2 = u * u + v * v
    return (np.exp(-r2 / 2) if summary["gaussian"] else np.power(1 + r2, -summary["beta"])).astype(np.float32)


@operation("measurepsf")
def measurepsf(context):
    """The PSF of the image on in_image, measured on its stars: they are found, the brightest that are alone and
    not saturated are fitted, the fits are summed up (psf_summary) and the PSF is drawn from that as a small image
    on out_psf (psf_samples). With `shape` "auto" every star is fitted with both profiles; the PSF has the one
    that is the better of most stars, and its numbers are of every star's fit with that profile."""
    values, header = fitsio.read(context.path("in_image"))
    grey = np.ascontiguousarray(channel_mean(values))  # a colour image is measured on the mean of its channels
    p = context.params
    most = max(1, rounded(setting(p, "maxStars", 100) or 100))
    saturation = setting(p, "saturation", 1.0)
    saturation = saturation if saturation > 0 else 1.0
    shape = str(p.get("shape") or "auto")
    found, segments = detected(grey, segments=True)
    # the brightest first; a structure with several peaks (a double star, a crowd) or one cut by the edge is not one star's profile
    alone = [index for index in np.argsort(-found["flux"], kind="stable") if found["flag"][index] == 0]
    if not alone:
        raise JobError(f"no stars were found in the image ({len(found)} structures)")
    candidates = [index for index in alone if grey[int(found["ypeak"][index]), int(found["xpeak"][index])] < saturation][: most * 2]
    if not candidates:
        raise JobError(f"every star found is above the saturation level of {text(saturation)}")
    stars = [fits for fits in (fit_star(grey, segments, found[index], index + 1, shape) for index in candidates) if fits]
    if shape in ("gaussian", "moffat"):
        model = shape
    else:
        first = psf_summary([better(list(fits.values())) for fits in stars], saturation, most)
        model = "gaussian" if first["gaussian"] else "moffat"
    summary = psf_summary([fits[model] for fits in stars if model in fits], saturation, most)
    context.log(f"stars: {len(found)} found, {len(candidates)} fitted, {len(stars)} fitted well, {summary['stars']} used")
    samples = psf_samples(summary, rounded(setting(p, "size", 0)))
    target = context.out(f"{context.name}_psf.fit")
    # stored the way up the image is: Siril, which goes by the rows as they are stored, then has the two turned alike
    stored_as = type(header)()
    if fitsio.bottom_up(header):
        stored_as["ROWORDER"] = header["ROWORDER"]
    fitsio.write(target, samples[np.newaxis], stored_as)
    context.emit("out_psf", target)
    context.message = f"{summary['message']}, {samples.shape[1]} × {samples.shape[0]} px"
    context.results = psf_results(summary)


# ---- Reduce stars ----
#
# StarNet, or StarXTerminator where the step says so, splits the image into a starless one and its stars; every star is then narrowed about its own peak (the
# brightest value within the star radius: a dilation of the star layer), which for a Gaussian profile multiplies
# the width by the factor and leaves the peak as it was, so faint stars get smaller and do not vanish; and the
# stars are screened back onto the starless image.


def starless_of(context, path, header):
    """The image at `path` without its stars. By StarXTerminator where the step is set to it (options.starx: the
    arguments the server made, ops_external.py). Else by StarNet through StarNet.py, run by Siril on a copy in a
    directory of its own, with the line the server made of the step's settings (options.starnet: sirilscript.ts,
    starnetScript; the script stretches a linear image for StarNet and undoes the stretch)."""
    starx = context.options.get("starx")
    if starx is not None:
        # (its file says of the order of its rows what the image said: read the same way up)
        starless, _ = fitsio.read(ops_external.starless_by_sxt(context, path, starx.get("arguments")))
        return np.ascontiguousarray(starless)
    script = context.options.get("starnet")
    if not script or not script.get("lines"):
        raise JobError("the worker was given no StarNet line for this step")
    work = context.scratch("starnet")
    staging.staged(path, work, "image")
    given = [pyscripts.with_program(line, script["pyscript"], context.env) for line in script["lines"]]
    lines = [f"cd {sirilcli.quoted(work)}", "load image", *given, "save starless"]
    try:
        said = sirilcli.run(context.env, lines, work, context.log_path)
    except sirilcli.SirilError as error:
        missing = pyscripts.not_found(error, [script])
        if missing:
            raise missing from error
        raise
    try:
        pyscripts.check(said, [(script, work)])
    except JobError as error:
        raise JobError(f"Reduce stars needs StarNet: {error}") from error
    made = os.path.join(work, "starless.fit")
    if not os.path.exists(made):
        raise JobError("Siril ended without the starless image")
    starless, said = fitsio.read(made)
    # (Siril gives the rows in the order it was given them, whatever either file says of that order)
    if fitsio.bottom_up(said) != fitsio.bottom_up(header):
        starless = starless[:, ::-1, :]
    return np.ascontiguousarray(starless)


def unscreened(image, starless):
    """What was screened onto `starless` to give `image`: the exact inverse of the screen, 1 − (1 − image) / (1 − starless).
    Where the starless image is white nothing can be told of a star, and there is none."""
    rest = 1.0 - starless.astype(np.float64)
    with np.errstate(divide="ignore", invalid="ignore"):
        stars = 1.0 - (1.0 - image.astype(np.float64)) / rest
    stars[rest < 2.2e-16] = 0.0
    return stored(stars)


def dilated(channel, radius):
    """The brightest value within `radius` pixels of each pixel: a dilation with a disc, row by row of the disc
    (each row of it is a running maximum along the rows of the image). Nothing counts from beyond the edges."""
    from scipy import ndimage

    out = None
    reaches = {}  # by the half-width of a row of the disc: how far above and below the middle such rows are
    for dy in range(radius + 1):
        reaches.setdefault(math.isqrt(radius * radius - dy * dy), []).append(dy)
    for half, offsets in reaches.items():
        along = channel if half == 0 else ndimage.maximum_filter1d(channel, size=2 * half + 1, axis=1, mode="constant", cval=0.0)
        if out is None:
            out = np.zeros_like(channel)
        for dy in offsets:
            if dy == 0:
                np.maximum(out, along, out=out)
            elif dy < channel.shape[0]:
                np.maximum(out[dy:], along[:-dy], out=out[dy:])
                np.maximum(out[:-dy], along[dy:], out=out[:-dy])
    return out


def narrowed(stars, peaks, exponent):
    """Each star drawn in about its peak: stars · ((stars + 1e-6) / (peaks + 1e-6)) ^ exponent."""
    out = np.zeros(stars.shape, dtype=np.float32)
    lit = stars > 0
    star = stars[lit].astype(np.float64)
    out[lit] = stored(star * np.power((star + 1e-6) / (peaks[lit].astype(np.float64) + 1e-6), exponent))
    return out


def whitened(layer, saturation):
    """A star layer with less colour: towards white at each pixel's own brightness, every channel pulled to the brightest one."""
    peak = np.maximum(np.maximum(layer[0], layer[1]), layer[2]).astype(np.float64)
    out = np.empty_like(layer)
    for index in range(layer.shape[0]):
        out[index] = stored(peak - saturation * (peak - layer[index].astype(np.float64)))
    return out


@operation("reducestars")
def reducestars(context):
    """Smaller stars, none removed: the image with its stars narrowed on out_image, the starless image on
    out_starless, the stars as they came out of the split (not narrowed, with the same colour saturation) on
    out_stars, and the narrowed stars, as they are screened onto the starless image to give the image, on
    out_stars_reduced."""
    p = context.params
    factor = min(1.0, max(0.05, setting(p, "factor", 0.5)))
    radius = max(1, rounded(setting(p, "starRadius", 9)))
    saturation = min(1.0, max(0.0, setting(p, "saturation", 1.0)))
    source = context.path("in_image")
    image, header = fitsio.read(source)
    channels = image.shape[0]
    fade = saturation < 1 and channels >= 3
    starless = starless_of(context, source, header)
    if starless.shape != image.shape:
        raise JobError(
            f"{'StarXTerminator' if context.options.get('starx') is not None else 'StarNet'} gave an image of {starless.shape[2]} × {starless.shape[1]} pixels and {starless.shape[0]} channels "
            f"for one of {image.shape[2]} × {image.shape[1]} and {channels}"
        )
    # (the numbers as the step has always been run with them: four and three decimals)
    exponent = float(fixed(1.0 / (factor * factor) - 1.0, 4))
    kept = float(fixed(saturation, 3))
    stars = np.empty_like(image)
    narrow = np.empty_like(image)
    for index in range(channels):
        stars[index] = unscreened(image[index], starless[index])
        narrow[index] = narrowed(stars[index], dilated(stars[index], radius), exponent)
    del image
    layer = whitened(narrow, kept) if fade else narrow
    result = np.empty_like(layer)
    for index in range(channels):
        rest = (1.0 - starless[index].astype(np.float64)) * (1.0 - layer[index].astype(np.float64))
        result[index] = stored(1.0 - rest)
    del narrow
    for port, name, made in (
        ("out_image", f"{context.name}.fit", result),
        ("out_starless", f"{context.name}_starless.fit", starless),
        ("out_stars", f"{context.name}_stars.fit", whitened(stars, kept) if fade else stars),
        ("out_stars_reduced", f"{context.name}_stars_reduced.fit", layer),
    ):
        target = context.out(name)
        fitsio.write(target, made, header)
        context.emit(port, target)
    context.message = f"stars × {text(factor)}" + (f", saturation {text(saturation)}" if fade else "")
