"""Measuring the frames of a set, for "Select subframes" (server/src/engine/subframes.ts), and writing the
weights it decides on into their headers.

`measureSubframes` measures every frame on in_frames by itself, with nothing but the frame to go by (the engine
keeps each frame's measurement by the frame's content, whatever set it is in), and writes a table to
out_measurements, `measurements.json`: { columns: [...], rows: [[...], ...] }, one row for each frame that could
be read, the column `filePath` holding the path the frame arrived with and the others named as the measurements
below. A frame in which no star is found has zeros for all that is measured on stars.

How a frame is measured. The sky background is estimated on a mesh, each cell's level and scatter by clipping
(Bertin & Arnouts 1996, A&AS 117, 393, as the `sep` package does it: Barbary 2016, JOSS 1, 58) and taken off;
what stands `threshold` times the background's scatter above it in 5 pixels together is a source. A source is a
star when it is sound (not cut by the border), wider than a hot pixel and no wider than three times what the
bright sources are. The brightest stars that are not saturated and have no neighbour merged with them are
measured one by one: an elliptical Gaussian is fitted by its moments, the weights of the moments being the
Gaussian itself, repeated until both agree (adaptive moments: Bernstein & Jarvis 2002, AJ 123, 583; Hirata &
Seljak 2003, MNRAS 343, 459), which gives each star a width along its long and its short axis; its light is
summed in a circle of twice the frame's FWHM.

The measurements, by the names the engine and its expressions use (shared/src/execution/subframes.ts). Image
values are in [0, 1], lengths in pixels:

  FWHM                    The median over the measured stars of 2.3548 × √(σa × σb), σa and σb being the long
                          and the short axis of the star's Gaussian: the full width at half maximum of the round
                          Gaussian that covers the same area.
  FWHMMeanDev             The mean distance of the stars' FWHM from that median.
  Eccentricity            The median over the measured stars of √(1 − (σb / σa)²): 0 for a round star, 0.6 where
                          the short axis is 0.8 of the long one, 0.87 where it is half.
  EccentricityMeanDev     The mean distance of the stars' eccentricity from that median.
  Stars                   How many stars were found in the frame (all of them, not only the measured ones).
  Median                  The median of the frame's pixels.
  MedianMeanDev           The mean distance of the pixels from that median.
  Noise                   The scatter of the sky background: the middle one of the mesh cells' standard
                          deviations, each after clipping what stands out.
  NStar                   The same noise by another road: 1.4826 × the median distance between neighbouring
                          pixels of a row / √2, which neither gradients nor nebulosity touch (it reads low on
                          frames that were interpolated, whose neighbours are no longer independent).
  MStar                   The level of the sky background: the middle one of the mesh cells' levels.
  SNRWeight               (MedianMeanDev / Noise)²: how far the frame's content spreads its pixels, against its
                          noise.
  PSFCount                How many stars were measured.
  PSFFlux                 The summed light of the measured stars.
  PSFFluxPower            The sum of the squares of their light.
  PSFTotalMeanFlux        PSFFlux / PSFCount: the light of a measured star on average.
  PSFTotalMeanPowerFlux   PSFFluxPower / PSFCount.
  PSFSNR                  (S / Noise)², S being the star signal of the frame: the median light of its 50
                          brightest measured stars. In frames of one field and exposure those are the same
                          stars, so S follows the transparency of the sky (within a few percent: which stars
                          are measured differs a little from frame to frame); it also falls where the bright
                          stars are doubled or badly trailed, as those are not measured. The weight a frame
                          deserves for what is spread out: light against noise, squared.
  PSFSignalWeight         PSFSNR / (2.266 × FWHM²): the same for what is a point. 2.266 × FWHM² = 4π σa σb is
                          the number of pixels whose noise a star's light has to be told from when it is measured
                          with its own profile (King 1983, PASP 95, 163), so this is the square of the
                          signal-to-noise ratio of a star of light S: it falls with haze and cloud (S), with
                          sky brightness (Noise) and with poor seeing, focus and guiding (FWHM).
  StarResidual            The median over the measured stars of how far a star is from its Gaussian: the mean
                          absolute difference inside the ellipse of 2.5 σ, as a share of the star's mean there.
  StarResidualMeanDev     The mean distance of the stars' residual from that median.
  Azimuth, Altitude       Where the telescope pointed, in degrees, when the frame's header says (CENTAZ/CENTALT,
                          OBJCTAZ/OBJCTALT, AZIMUTH/ALTITUDE); absent otherwise.

Not measured, as nothing here corresponds to them: PSFScale and PSFScaleSNR (a frame's scale against a
reference frame: there is none, a frame is measured alone) and NoiseRatio (a figure of one particular noise
estimator). An expression that names one of them is told the name is unknown.

`subframeWeights` gives every frame on in_frames again under its own name with its weight (options.weights, in
the order of the frames) in the header keyword options.keyword; nothing else of the file changes. Siril's stack
can weigh frames by one number of their headers only, STACKCNT, the count of frames a frame is itself a stack of
(`stack … -weight=nbstack`), and reads it as a whole number: under that keyword (or with options.count) the
weight is written in thousandths, 1 becoming 1000, and never less than 1. Seen with Siril 1.4.4: the count stays
in a frame through registration, and the stack is the mean of the frames in proportion to it.
"""

import json
import math
import multiprocessing
import os
import re
import shutil
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np

import fitsio
import staging
from context import JobError, operation, unique_names

MAD_TO_SIGMA = 1.4826
FWHM_OF_SIGMA = 2.0 * math.sqrt(2.0 * math.log(2.0))
NOISE_AREA = 4.0 * math.pi / FWHM_OF_SIGMA**2  # 2.266: pixels of noise under a Gaussian star, in FWHM²
MOST_MEASURED = 2000  # the brightest stars of a frame: more change no median
SIGNAL_STARS = 50  # the star signal is the median light of this many of the brightest measured stars
THREAD_VARIABLES = ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS")
WEIGHT_COMMENT = "Subframe weight (Fasterism)"
COUNT_KEYWORD = "STACKCNT"  # the keyword Siril's stack weighs by (-weight=nbstack), a whole number
COUNT_UNIT = 1000  # a weight of 1 as such a count

# the columns of the table after filePath, in this order; a value that could not be had is null
MEASURED = (
    "FWHM", "Eccentricity", "Stars", "Median", "MedianMeanDev", "Noise", "SNRWeight", "PSFSignalWeight", "PSFSNR",
    "PSFCount", "PSFFlux", "PSFFluxPower", "PSFTotalMeanFlux", "PSFTotalMeanPowerFlux", "MStar", "NStar",
    "FWHMMeanDev", "EccentricityMeanDev", "StarResidual", "StarResidualMeanDev", "Azimuth", "Altitude",
)  # fmt: skip
POINTING = (("CENTAZ", "CENTALT"), ("OBJCTAZ", "OBJCTALT"), ("AZIMUTH", "ALTITUDE"), ("TELAZ", "TELALT"))


def _sep():
    try:
        import sep
    except ImportError as error:  # (asked for where it is used, so that the other operations work without it)
        raise JobError("the worker's Python has no “sep” package, which finds and measures the stars") from error
    return sep


# ---- settings ----


def settings_of(params):
    """How stars are looked for. `sensitivity` (0 to 1, 0.5): a source stands 10 / 4^sensitivity times the noise
    above the background, 10 sigma at 0, 5 at 0.5, 2.5 at 1. `structureLayers` (1 to 8, 5): the background is
    followed on a mesh of 2^(layers + 1) pixels, 64 at 5; what is wider than that is background, not a star."""

    def number(key, default, low, high):
        try:
            value = float(params.get(key))
        except (TypeError, ValueError):
            return default
        return min(high, max(low, value)) if math.isfinite(value) else default

    sensitivity = number("sensitivity", 0.5, 0.0, 1.0)
    layers = int(round(number("structureLayers", 5.0, 1.0, 8.0)))
    return {"threshold": 10.0 / 4.0**sensitivity, "mesh": int(min(512, max(16, 2 ** (layers + 1))))}


# ---- one star after another ----


def star_shapes(image, x, y, start, half):
    """The elliptical Gaussian of each star at (x, y) of `image` (background taken off), by adaptive moments.
    `start` is the sigma to begin with, `half` how far the stars are looked at from their middle. Returns
    (long axis, short axis, residual, found): the axes as sigmas, the residual as StarResidual has it."""
    count = len(x)
    span = np.arange(-half, half + 1)
    rows, cols = np.rint(y).astype(np.intp), np.rint(x).astype(np.intp)
    cut = image[rows[:, None, None] + span[None, :, None], cols[:, None, None] + span[None, None, :]].astype(np.float64)
    gy, gx = span[None, :, None].astype(np.float64), span[None, None, :].astype(np.float64)
    cy, cx = (y - rows)[:, None, None].astype(np.float64), (x - cols)[:, None, None].astype(np.float64)
    mxx = np.full((count, 1, 1), float(start) ** 2)
    myy, mxy = mxx.copy(), np.zeros((count, 1, 1))
    found = np.ones(count, dtype=bool)
    most = (half / 2.0) ** 2  # a Gaussian wider than this is not all in view
    for _ in range(40):
        det = mxx * myy - mxy * mxy
        dy, dx = gy - cy, gx - cx
        weight = np.exp(-0.5 * (myy * dx * dx - 2.0 * mxy * dx * dy + mxx * dy * dy) / det)
        seen = weight * cut
        total = seen.sum(axis=(1, 2), keepdims=True)
        found &= total[:, 0, 0] > 0
        total = np.where(total > 0, total, 1.0)
        # (a Gaussian seen through an equal Gaussian is half as wide and halfway between their middles)
        sy, sx = (seen * dy).sum(axis=(1, 2), keepdims=True) / total, (seen * dx).sum(axis=(1, 2), keepdims=True) / total
        nxx = 2.0 * ((seen * dx * dx).sum(axis=(1, 2), keepdims=True) / total - sx * sx)
        nyy = 2.0 * ((seen * dy * dy).sum(axis=(1, 2), keepdims=True) / total - sy * sy)
        nxy = 2.0 * ((seen * dx * dy).sum(axis=(1, 2), keepdims=True) / total - sx * sy)
        sane = (nxx > 0.04) & (nyy > 0.04) & (nxx * nyy - nxy * nxy > 0.0016) & (nxx < most) & (nyy < most)
        sane &= (np.abs(cx + 2.0 * sx) < 2.5) & (np.abs(cy + 2.0 * sy) < 2.5)
        found &= sane[:, 0, 0]
        change = np.max(np.abs(np.where(sane, nxx - mxx, 0.0)) + np.abs(np.where(sane, nyy - myy, 0.0)))
        cx, cy = np.where(sane, cx + 2.0 * sx, cx), np.where(sane, cy + 2.0 * sy, cy)
        mxx, myy, mxy = np.where(sane, nxx, mxx), np.where(sane, nyy, myy), np.where(sane, nxy, mxy)
        if change < 1e-4:
            break
    mean, apart = 0.5 * (mxx + myy), np.sqrt((0.5 * (mxx - myy)) ** 2 + mxy * mxy)
    major = np.sqrt(np.maximum(mean + apart, 1e-12))[:, 0, 0]
    minor = np.sqrt(np.maximum(mean - apart, 1e-12))[:, 0, 0]
    # how far the star is from that Gaussian, inside its ellipse of 2.5 sigma
    det = mxx * myy - mxy * mxy
    dy, dx = gy - cy, gx - cx
    distance = (myy * dx * dx - 2.0 * mxy * dx * dy + mxx * dy * dy) / det
    profile = np.exp(-0.5 * distance)
    height = (cut * profile).sum(axis=(1, 2), keepdims=True) / np.maximum((profile * profile).sum(axis=(1, 2), keepdims=True), 1e-30)
    inside = distance <= 6.25
    model = np.where(inside, height * profile, 0.0)
    residual = np.where(inside, np.abs(cut - height * profile), 0.0).sum(axis=(1, 2)) / np.maximum(model.sum(axis=(1, 2)), 1e-30)
    found &= (height[:, 0, 0] > 0) & np.isfinite(residual)
    return major, minor, residual, found


def middle_and_spread(values):
    """The median, and the mean distance from it."""
    middle = float(np.median(values))
    return middle, float(np.mean(np.abs(values - middle)))


def angle(value):
    """Degrees from a header's value: a number, or '45 30 00' / '45:30:00'."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(value) else None
    parts = re.split(r"[\s:]+", str(value).strip())
    try:
        numbers = [float(part) for part in parts if part != ""]
    except ValueError:
        return None
    if not numbers or len(numbers) > 3:
        return None
    sign = -1.0 if str(value).strip().startswith("-") else 1.0
    return sign * sum(abs(number) / 60.0**index for index, number in enumerate(numbers))


# ---- one frame ----


def measure(path, settings):
    """What is measured of the frame at `path`: { name: value } for the names of MEASURED, and a line for the log."""
    sep = _sep()
    began = time.time()
    values, header = fitsio.read(path)
    image = values[0] if values.shape[0] == 1 else np.ascontiguousarray(values.mean(axis=0, dtype=np.float32))
    del values
    height, width = image.shape
    result = {name: 0.0 for name in MEASURED if name not in ("Azimuth", "Altitude")}
    for azimuth, altitude in POINTING:
        if azimuth in header and altitude in header:
            result["Azimuth"], result["Altitude"] = angle(header[azimuth]), angle(header[altitude])
            break
    name = os.path.basename(path)

    # the frame as a whole (where it has data: a registered frame has none along its borders)
    nodata = image == 0
    mask = nodata if nodata.any() else None
    pixels = image[~nodata] if mask is not None else image.ravel()
    if pixels.size == 0:
        return result, f"{name}: empty"
    median = float(np.median(pixels))
    deviation = float(np.mean(np.abs(pixels - np.float32(median)), dtype=np.float64))
    del pixels
    result.update(Median=median, MedianMeanDev=deviation)
    if deviation == 0:
        return result, f"{name}: one value all over, nothing to measure"
    background = sep.Background(image, mask=mask, bw=settings["mesh"], bh=settings["mesh"], fw=3, fh=3)
    noise = float(background.globalrms)
    level = background.back()
    flat = image - level
    steps = np.diff(flat[::4], axis=1)
    if mask is not None:
        steps = steps[~(nodata[::4, 1:] | nodata[::4, :-1])]
    between = MAD_TO_SIGMA * float(np.median(np.abs(steps))) / math.sqrt(2.0) if steps.size else 0.0
    del steps
    if not (math.isfinite(noise) and noise > 0):
        return result, f"{name}: no noise to measure stars against"
    result.update(Noise=noise, MStar=float(background.globalback), NStar=between, SNRWeight=(deviation / noise) ** 2)

    # the sources
    sep.set_extract_pixstack(max(sep.get_extract_pixstack(), image.size // 4))
    sep.set_sub_object_limit(max(sep.get_sub_object_limit(), 8192))
    objects, tried = None, settings["threshold"]
    for _ in range(3):  # a field too crowded for the detector at one threshold is tried at twice that
        try:
            objects = sep.extract(flat, tried, err=noise, mask=mask, minarea=5)
            break
        except Exception:
            tried *= 2.0
    if objects is None or len(objects) == 0:
        return result, f"{name}: no stars found ({time.time() - began:.1f} s)"
    major, minor = objects["a"].astype(np.float64), objects["b"].astype(np.float64)
    wide = 2.0 * np.sqrt(math.log(2.0) * (major**2 + minor**2))  # the FWHM of a Gaussian of the source's moments
    sound = ((objects["flag"] & (sep.OBJ_TRUNC | sep.OBJ_SINGU)) == 0) & np.isfinite(wide) & (wide > 1.1) & (objects["flux"] > 0)
    if not sound.any():
        return result, f"{name}: no stars found ({time.time() - began:.1f} s)"
    bright = np.argsort(-objects["flux"] * sound)[: min(200, int(sound.sum()))]
    typical = float(np.median(wide[bright]))
    stars = sound & (wide <= 3.0 * typical)
    result["Stars"] = float(stars.sum())

    # the stars to measure: the brightest that are whole, alone and not saturated
    x, y = objects["x"].astype(np.float64), objects["y"].astype(np.float64)
    rows, cols = np.clip(np.rint(y).astype(np.intp), 0, height - 1), np.clip(np.rint(x).astype(np.intp), 0, width - 1)
    peak = objects["peak"] + level[rows, cols]
    half = int(min(48, max(5, math.ceil(5.0 * float(np.median(major[bright]))))))
    inside = (x > half + 2) & (x < width - half - 3) & (y > half + 2) & (y < height - half - 3)
    whole = stars & inside & (peak < 0.8 * float(peak.max()))
    for wanted in (whole & ((objects["flag"] & sep.OBJ_MERGED) == 0) & (objects["peak"] > 10.0 * noise), whole):
        if wanted.sum() >= 20:
            break
    most = int(min(MOST_MEASURED, max(50, 4_000_000 // (2 * half + 1) ** 2)))
    chosen = np.argsort(-objects["flux"] * wanted)[: min(most, int(wanted.sum()))]
    if len(chosen) == 0:
        return result, f"{name}: {int(stars.sum())} stars, none that can be measured ({time.time() - began:.1f} s)"
    start = float(np.median(np.sqrt(major[chosen] * minor[chosen])))
    long_axis, short_axis, residual, found = star_shapes(flat, x[chosen], y[chosen], start, half)
    width_each = FWHM_OF_SIGMA * np.sqrt(long_axis * short_axis)
    if found.any():  # what is far wider or narrower than the others is no star (a galaxy, two stars as one, a cosmic ray)
        usual = float(np.median(width_each[found]))
        found &= (width_each > usual / 2.5) & (width_each < usual * 2.5)
    if not found.any():
        return result, f"{name}: {int(stars.sum())} stars, none that could be fitted ({time.time() - began:.1f} s)"
    chosen, long_axis, short_axis, residual, width_each = (
        chosen[found], long_axis[found], short_axis[found], residual[found], width_each[found]
    )  # fmt: skip
    fwhm, fwhm_spread = middle_and_spread(width_each)
    eccentricity, eccentricity_spread = middle_and_spread(np.sqrt(np.clip(1.0 - (short_axis / long_axis) ** 2, 0.0, 1.0)))
    apart, apart_spread = middle_and_spread(residual)

    # their light, and with it the weights
    light, _, _ = sep.sum_circle(flat, x[chosen], y[chosen], float(min(60.0, max(3.0, 2.0 * fwhm))), subpix=5)
    light = np.sort(light[np.isfinite(light) & (light > 0)])[::-1]
    if len(light) == 0:
        return result, f"{name}: {int(stars.sum())} stars, none with light to measure ({time.time() - began:.1f} s)"
    signal = float(np.median(light[:SIGNAL_STARS]))
    result.update(
        FWHM=fwhm,
        FWHMMeanDev=fwhm_spread,
        Eccentricity=eccentricity,
        EccentricityMeanDev=eccentricity_spread,
        StarResidual=apart,
        StarResidualMeanDev=apart_spread,
        PSFCount=float(len(light)),
        PSFFlux=float(light.sum()),
        PSFFluxPower=float((light * light).sum()),
        PSFTotalMeanFlux=float(light.mean()),
        PSFTotalMeanPowerFlux=float((light * light).mean()),
        PSFSNR=(signal / noise) ** 2,
        PSFSignalWeight=(signal / noise) ** 2 / (NOISE_AREA * fwhm * fwhm),
    )
    line = (
        f"{name}: FWHM {fwhm:.2f} px, eccentricity {eccentricity:.2f}, {int(stars.sum())} stars ({len(light)} measured), "
        f"noise {noise:.3e}, star signal {signal:.3e} ({time.time() - began:.1f} s)"
    )
    return result, line


def measured_row(task):
    """One frame of a job: (its row of the table or None, a line for the log)."""
    path, settings = task
    try:
        result, line = measure(path, settings)
    except Exception as error:  # a frame that cannot be read or measured is no row: the others are still measured
        return None, f"{os.path.basename(path)} could not be measured: {error}"
    row = [path]
    for name in MEASURED:
        value = result.get(name)
        row.append(float(value) if value is not None and math.isfinite(value) else None)
    return row, line


def processes_for(frames, env):
    """How many frames are measured at once: as many as there are processors (finding the stars of a frame is
    the work of one), within about 16 GB for frames of 26 megapixels."""
    try:
        wanted = int(env.get("threads") or 0)
    except (TypeError, ValueError):
        wanted = 0
    return max(1, min(frames, wanted if wanted > 0 else (os.cpu_count() or 4), 20))


# ---- the operations ----


@operation("measureSubframes")
def measure_subframes(context):
    """The frames on in_frames measured (the module's description says what and how), the table on out_measurements.
    Settings: sensitivity (0 to 1, 0.5), structureLayers (1 to 8, 5)."""
    frames = context.files("in_frames")
    if not frames:
        raise JobError("nothing arrived on in_frames")
    _sep()
    settings = settings_of(context.params)
    context.log(
        f"Measuring {len(frames)} frame{'s' if len(frames) != 1 else ''}: sources {settings['threshold']:.3g} sigma above "
        f"a background followed on a mesh of {settings['mesh']} pixels."
    )
    tasks = [(entry["path"], settings) for entry in frames]
    count = processes_for(len(tasks), context.env)
    if count == 1:
        done = [measured_row(task) for task in tasks]
    else:
        # one thread of arithmetic in each process: they are side by side already
        before = {name: os.environ.get(name) for name in THREAD_VARIABLES}
        os.environ.update({name: "1" for name in THREAD_VARIABLES})
        try:
            with ProcessPoolExecutor(max_workers=count, mp_context=multiprocessing.get_context("spawn")) as pool:
                done = list(pool.map(measured_row, tasks))
        finally:
            for name, value in before.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value
    rows = []
    for row, line in done:
        context.log(line)
        if row is not None:
            rows.append(row)
    table = context.out("measurements.json")
    with open(table, "w", encoding="utf-8") as out:
        json.dump({"columns": ["filePath", *MEASURED], "rows": rows}, out)
    context.emit("out_measurements", table)
    context.message = f"{len(rows)} of {len(frames)} frames measured"


def weighted_copy(source, target, keyword, value):
    """`source` as `target`, with `value` in the header keyword `keyword` of its image; the data are not touched,
    and where the file system allows it not even copied (staging.clone). A compact file is changed as it is
    (fitsio.set_card), never written again through astropy, which would compress its samples a second time."""
    staging.clone(source, target)
    fitsio.set_card(target, keyword, value, WEIGHT_COMMENT)


@operation("subframeWeights")
def subframe_weights(context):
    """Every frame on in_frames again, under its own name, with its weight (options.weights, in the frames'
    order) in the header keyword options.keyword: as it is, to 8 decimals, or as a count in thousandths under
    STACKCNT or with options.count (the module's description says why). A frame's sidecar stays with it."""
    frames = context.files("in_frames")
    weights = context.options.get("weights") or []
    keyword = str(context.options.get("keyword") or "")
    if not re.fullmatch(r"[A-Z0-9_-]{1,8}", keyword):
        raise JobError(f"not a FITS keyword: {keyword}")
    counted = keyword == COUNT_KEYWORD or context.options.get("count") is True
    tasks = []
    for index, (entry, base) in enumerate(zip(frames, unique_names(frames))):
        name = os.path.basename(entry["path"])
        try:
            weight = float(weights[index])
        except (IndexError, TypeError, ValueError):
            weight = math.nan
        if not math.isfinite(weight):
            raise JobError(f"no weight for {name}")
        if not staging.is_fits(entry["path"]):
            raise JobError(f"a weight can be written into a FITS file only; {name} is not one")
        value = max(1, int(round(weight * COUNT_UNIT))) if counted else round(weight, 8)
        tasks.append((entry, context.out(f"{base}.fit"), value))
    with ThreadPoolExecutor(max_workers=min(8, max(1, len(tasks)))) as pool:
        list(pool.map(lambda task: weighted_copy(task[0]["path"], task[1], keyword, task[2]), tasks))
    for entry, target, value in tasks:
        context.log(f"{os.path.basename(target)}: {keyword} = {value}")
        context.emit("out_files", target, entry.get("sidecar"))
    context.message = f"{len(tasks)} frame{'s' if len(tasks) != 1 else ''} weighted"
