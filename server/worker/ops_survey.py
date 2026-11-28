"""Survey gradient (shared/src/tool/custom.ts): the background gradient of a linear image found against an image of
the same field from a sky survey, which has none, and taken out. The app's own, not derived from any other
program's code.

A gradient model fitted to samples of the sky (Background model) knows only what it is told is sky: where
nebulosity fills the frame, the samples either keep off it, and the model then guesses what the gradient does
under it, or fall on it, and the nebulosity goes with the gradient. A survey of the same field (a photographic
plate scanned, which shows the nebulosity but whose sky was flat across the few degrees of one plate, or a
narrowband survey of one line with its continuum taken out) says what
the field looks like at large scales without a gradient. So the image is taken to be what the survey shows,
answered by the image's own response to it, plus a smooth surface: image ≈ f(survey) + G, f a polynomial of the
survey (of degree 2: the plates' density is not quite linear in light), G a cubic B-spline surface with a knot
every `scale` pixels (smoother still for a penalty on its second differences), both fitted together over the
whole image, the subject included, robustly (Tukey's biweight, re-fitted until it settles), so that what the
survey does not show (a star, a satellite, a fault of the plate) does not pull it. The image less G (plus the
median of G, so the sky keeps its level) is the result; G is the model. The flux scale of the image never has to
match the survey's: f is fitted.

With `flatten` (a share, 0 unless set), that share of the subject's light as the survey shows it goes with the
gradient: the surface is fitted again to the image less the rest of f(survey). The bright core's large scales are
lowered against the faint outskirts, as a correction against a survey whose scale is fixed by photometry rather than
fitted takes out what the image has beyond the scaled survey (measured on one Hα field: a photometrically scaled
correction had the large-scale contrast of this one at 20 %, and was matched more closely by it, corr 0.978 against 0.974).

It is fitted on the image binned to about `BINNED` pixels along its longer side (each bin the median of its
pixels), with the stars taken out of both (a median, then an opening: an erosion and a dilation, then a median),
and G is drawn at full size from the same coefficients. The survey is a cutout of the field in the image's own
projection, from CDS's hips2fits service (sky coordinates and the size of the field are all that is sent), made
for the binned grid from the image's plate solution (its WCS, distortion included, fitted by a plain tangent
projection, which on the binned grid is within a fraction of a pixel), and kept in the engine's directory
(`surveys/`, by a hash of the survey and the projection), so a field is downloaded once; with `download` off a
cutout that is not kept already is an error.

With an image on `in_reference` (of the same field, registered to this one: another channel of the same set, its
own gradient taken out already), that image stands for the survey: nothing is fetched and no plate solution is
needed. For a channel no survey shows (OIII), the gradient-corrected Hα of the same frames says where the
nebulosity is at large scales, and the OIII's own response to it is fitted, so that its glow where Hα glows is
kept and what is smooth and not in Hα goes with the gradient (measured on the Tadpole: a sky-sample model on the
whole master took the OIII of the upper half with the gradient, a third of a reference-survey correction's OIII
against Hα after the linear fit; against the Hα at 768 px, 20 % flattened, 0.85 of it, region by region within
a third). The reference's first channel serves every channel of the image.

An image without a plate solution whose header says where the telescope pointed (RA and DEC, or OBJCTRA and
OBJCTDEC) and its pixel scale (FOCALLEN and XPIXSZ) is solved against the red plates first: binned to about the
plates' 1.7 arcseconds a pixel, its brightest stars are laid on those of a wider cutout of the plates around that
point, north up, at every rotation (half a degree apart) and both parities, each pair of stars voting for a shift;
the rotation whose best shift has the most votes is refined to an affine fit over the stars that then match, and a
tangent projection with distortion (SIP, degree 2) is fitted to it. The solution goes into the result's header. (On
a master with a solution of its own, this one is within 1 to 4 arcseconds of it, a fiftieth of a pixel of the fit.)
"""

import hashlib
import json
import math
import os
import urllib.error
import urllib.parse
import urllib.request
import warnings

import numpy as np

import fitsio
from context import JobError, operation
from ops_tools import setting, stored

# what a failure that no setting of this step can mend says besides (no step is ever swapped for another by itself)
ALTERNATIVE = "; or, without a survey, the Background model on a sky mask (the Linear channel block) instead of this step"

SERVICE = "https://alasky.cds.unistra.fr/hips-image-services/hips2fits"
# the HiPS of each choice, and what it is called
SURVEYS = {
    "dss2red": (("CDS/P/DSS2/red", "DSS2 red"),),
    "dss2blue": (("CDS/P/DSS2/blue", "DSS2 blue"),),
    "dss2": (("CDS/P/DSS2/red", "DSS2 red"), ("CDS/P/DSS2/blue", "DSS2 blue")),
    "iphas": (("CDS/P/IPHAS/DR2/halpha", "IPHAS Hα"),),
    # the Northern Sky Narrowband Survey's lines, continuum taken out, in Rayleighs, north of −16°: Hα levelled at
    # large scales against WHAM, OIII and SII levelled within each of its fields (what is broader than about 3°
    # is not in them)
    "nsns_halpha": (("simg.de/P/NSNS/DR0_2/halpha", "NSNS Hα"),),
    "nsns_oiii": (("simg.de/P/NSNS/DR0_2/oiii", "NSNS OIII"),),
    "nsns_sii": (("simg.de/P/NSNS/DR0_2/sii", "NSNS SII"),),
}
BINNED = 800  # pixels along the longer side of the image the fit is made on
DEGREE = 2  # of the image's response to each survey
SMOOTH = 1e-3  # the penalty on the surface's second differences, against the data's own weight
ROUNDS = 8
TUKEY = 4.685  # the biweight's cut, in units of the residuals' scatter
LEAST_COVERED = 0.5  # the share of the field the survey has to cover
TIMEOUT = 120  # seconds for one cutout
SOLVE_SCALE = 1.7  # arcseconds a binned pixel when solving: about the plates' own
SOLVE_STARS = 60  # the brightest stars of the image (three times as many of the wider cutout) searched with
SOLVE_MORE = 250  # the stars the solution is refined with
SOLVE_STEP = 0.5  # degrees between the rotations searched
SOLVE_LEAST = 20  # stars that have to match for a solution
SOLVE_WORST = 1.5  # binned pixels of scatter about the solution at most


# ---- the fit (pure arithmetic: what the tests of the worker's module and the step share) ----


def block_median(values, factor):
    height, width = values.shape[0] // factor, values.shape[1] // factor
    blocks = values[: height * factor, : width * factor].reshape(height, factor, width, factor)
    return np.median(blocks.transpose(0, 2, 1, 3).reshape(height, width, factor * factor), axis=-1).astype(np.float32)


def starless(values):
    """The stars out of a binned image: a median, an opening (erosion, then dilation) and a median."""
    import cv2

    kernel = np.ones((5, 5), np.uint8)
    smoothed = cv2.medianBlur(np.ascontiguousarray(values, dtype=np.float32), 5)
    return cv2.medianBlur(cv2.dilate(cv2.erode(smoothed, kernel), kernel), 5)


def basis(positions, intervals):
    """The uniform cubic B-splines of `intervals` intervals over [0, 1] at `positions` (clipped to it): a sparse
    matrix of len(positions) × (intervals + 3)."""
    import scipy.sparse as sparse

    u = np.clip(np.asarray(positions, dtype=np.float64), 0.0, 1.0) * intervals
    first = np.minimum(np.floor(u).astype(np.int64), intervals - 1)
    t = u - first
    weights = np.stack([(1 - t) ** 3, 3 * t**3 - 6 * t**2 + 4, -3 * t**3 + 3 * t**2 + 3 * t + 1, t**3], axis=1) / 6.0
    rows = np.repeat(np.arange(u.size), 4)
    columns = (first[:, None] + np.arange(4)[None, :]).ravel()
    return sparse.csr_matrix((weights.ravel(), (rows, columns)), shape=(u.size, intervals + 3))


def second_differences(count):
    import scipy.sparse as sparse

    if count < 3:
        return sparse.csr_matrix((0, count))
    ones = np.ones(count - 2)
    return sparse.diags([ones, -2 * ones, ones], [0, 1, 2], shape=(count - 2, count))


def fitted_surface(image, references, valid, spacing):
    """image ≈ f(references) + G on a binned image: G's coefficients (rows × columns of splines) and its numbers of
    intervals, the share of the valid pixels the fit kept at the end, and f(references) itself (binned)."""
    import scipy.sparse as sparse
    import scipy.sparse.linalg as linalg

    height, width = image.shape
    intervals = (max(1, int(round(height / spacing))), max(1, int(round(width / spacing))))
    down = basis((np.arange(height) + 0.5) / height, intervals[0])
    across = basis((np.arange(width) + 0.5) / width, intervals[1])
    rows, columns = down.shape[1], across.shape[1]
    splines = sparse.kron(down, across, format="csr")
    terms = []
    for reference in references:
        inside = reference[valid]
        low, high = np.percentile(inside, [10, 90])
        scaled = (reference - np.median(inside)) / max(float(high - low), 1e-12)
        terms.extend(scaled.ravel().astype(np.float64) ** power for power in range(1, DEGREE + 1))
    response = np.stack(terms, axis=1) if terms else np.zeros((height * width, 0))
    wanted = image.ravel().astype(np.float64)
    inside = valid.ravel()
    penalty = sparse.kron(second_differences(rows), sparse.identity(columns))
    penalty2 = sparse.kron(sparse.identity(rows), second_differences(columns))
    roughness = (penalty.T @ penalty + penalty2.T @ penalty2).tocsr()
    weights = inside.astype(np.float64)
    coefficients = np.zeros(rows * columns + response.shape[1])
    for _ in range(ROUNDS):
        spline_spline = (splines.T @ sparse.diags(weights) @ splines).tocsr()
        scale = float(spline_spline.diagonal().mean()) or 1.0
        spline_response = splines.T @ (response * weights[:, None])
        response_response = response.T @ (response * weights[:, None])
        system = sparse.bmat(
            [
                [spline_spline + SMOOTH * scale * roughness, sparse.csr_matrix(spline_response)],
                [sparse.csr_matrix(spline_response.T), sparse.csr_matrix(response_response)],
            ],
            format="csc",
        )
        system = system + sparse.identity(system.shape[0]) * (1e-10 * scale)
        coefficients = linalg.spsolve(system, np.r_[splines.T @ (weights * wanted), response.T @ (weights * wanted)])
        residuals = wanted - splines @ coefficients[: rows * columns] - response @ coefficients[rows * columns :]
        spread = 1.4826 * float(np.median(np.abs(residuals[inside])))
        u = residuals / (TUKEY * max(spread, 1e-30))
        weights = np.where(np.abs(u) < 1, (1 - u**2) ** 2, 0.0) * inside
    kept = float(np.count_nonzero(weights > 0)) / max(1, int(np.count_nonzero(inside)))
    responses = (response @ coefficients[rows * columns :]).reshape(height, width)
    return coefficients[: rows * columns].reshape(rows, columns), intervals, kept, responses


def drawn(coefficients, intervals, height, width, covered):
    """The surface at full size, `covered` (rows, columns) being the part of the image the binned one is of."""
    down = basis((np.arange(height) + 0.5) / covered[0], intervals[0])
    across = basis((np.arange(width) + 0.5) / covered[1], intervals[1])
    partial = np.asarray(down @ coefficients, dtype=np.float32)
    return partial @ across.T.toarray().astype(np.float32)


# ---- the survey ----


def plate_solution(header):
    """The image's own plate solution (astropy's WCS), or None."""
    from astropy.wcs import WCS

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            solution = WCS(header, naxis=2)
        except Exception:
            return None
    if not solution.has_celestial or not str(solution.wcs.ctype[0]).startswith("RA"):
        return None
    return solution


def binned_projection(solution, height, width, factor, bottom):
    """A plain tangent projection of the binned grid (row 0 at the top of the picture), fitted to the image's
    plate solution: a FITS header, as a dict."""
    from astropy.coordinates import SkyCoord
    from astropy.wcs.utils import fit_wcs_from_points

    rows, columns = height // factor, width // factor
    grid_y, grid_x = np.mgrid[0 : rows : max(1, rows // 24), 0 : columns : max(1, columns // 24)]
    grid_y, grid_x = np.r_[grid_y.ravel(), rows - 1], np.r_[grid_x.ravel(), columns - 1]
    full_x = (grid_x + 0.5) * factor - 0.5
    full_y = (grid_y + 0.5) * factor - 0.5
    stored_y = (height - 1 - full_y) if bottom else full_y
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        ra, dec = solution.all_pix2world(full_x, stored_y, 0)
        fitted = fit_wcs_from_points((grid_x.astype(float), grid_y.astype(float)), SkyCoord(ra, dec, unit="deg"), projection="TAN")
    projection = {key: value for key, value in fitted.to_header().items() if key not in ("DATE-OBS", "MJD-OBS", "MJDREF", "DATEREF")}
    projection.update({"NAXIS": 2, "NAXIS1": int(columns), "NAXIS2": int(rows)})
    return projection


def cutout(hips, name, projection, directory, download):
    """The survey's image of the binned grid, NaN where it has none: from the engine's directory, or from CDS."""
    from astropy.io import fits

    wcs_text = json.dumps(projection, sort_keys=True, default=float)
    path = fetched({"hips": hips, "wcs": wcs_text, "format": "fits"}, name, directory, download)
    with fits.open(path, memmap=False) as hdus:
        values = np.asarray(hdus[0].data, dtype=np.float32)
    if values.shape != (projection["NAXIS2"], projection["NAXIS1"]):
        raise JobError(f"the {name} cutout is {values.shape[1]} × {values.shape[0]}, not the field's size (remove {path})")
    return values


def fetched(query, name, directory, download):
    """The path of the cutout CDS's hips2fits makes for `query`, kept in `directory` (by a hash of the query)."""
    text = json.dumps(query, sort_keys=True, default=float)
    key = hashlib.sha256(text.encode()).hexdigest()[:32]
    path = os.path.join(directory, f"{key}.fits")
    if not os.path.exists(path):
        if not download:
            raise JobError(
                f"the {name} survey's image of this field is not kept yet, and downloading it is off: turn on "
                "'Download the survey' (it is fetched once from CDS, then kept)"
            )
        request = urllib.request.Request(f"{SERVICE}?{urllib.parse.urlencode(query)}", headers={"User-Agent": "Fasterism"})
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as answer:
                data = answer.read()
        except urllib.error.HTTPError as error:
            said = error.read().decode("utf8", "replace").strip()[:300]
            raise JobError(f"CDS's hips2fits refused the {name} cutout ({error.code}: {said or error.reason})")
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            reason = getattr(error, "reason", error)
            raise JobError(
                f"the {name} survey could not be fetched from CDS ({reason}): this step needs the network the first "
                "time it meets a field (the cutout is kept after that)" + ALTERNATIVE
            )
        if not data.startswith(b"SIMPLE"):
            raise JobError(f"CDS's hips2fits gave no image for the {name} cutout: {data[:200].decode('utf8', 'replace')}")
        os.makedirs(directory, exist_ok=True)
        partial = f"{path}.{os.getpid()}.part"
        with open(partial, "wb") as file:
            file.write(data)
        os.replace(partial, path)
    return path


# ---- a plate solution against the plates, for an image that has none ----


def pointing(header):
    """Where the header says the image points and its scale: (ra, dec in degrees, arcseconds a pixel), or None."""

    def number(*keys):
        for key in keys:
            try:
                value = float(header.get(key))
            except (TypeError, ValueError):
                continue
            if math.isfinite(value):
                return value
        return None

    def sexagesimal(key, hours):
        text = header.get(key)
        parts = str(text).replace(":", " ").split() if isinstance(text, str) else []
        try:
            values = [abs(float(part)) for part in parts[:3]]
        except ValueError:
            return None
        if not values:
            return None
        values += [0.0] * (3 - len(values))
        degrees = (-1.0 if parts[0].startswith("-") else 1.0) * (values[0] + values[1] / 60 + values[2] / 3600)
        return degrees * 15 if hours else degrees

    ra = number("RA", "OBJCTRA_DEG")
    dec = number("DEC", "OBJCTDEC_DEG")
    ra = ra if ra is not None else sexagesimal("OBJCTRA", True)
    dec = dec if dec is not None else sexagesimal("OBJCTDEC", False)
    focal, pixel = number("FOCALLEN"), number("XPIXSZ", "PIXSIZE1")
    binning = number("XBINNING") or 1.0
    if None in (ra, dec, focal, pixel) or focal <= 0 or pixel <= 0:
        return None
    return ra, dec, 206.264806 * pixel * binning / focal


def block_mean(values, factor):
    height, width = values.shape[0] // factor, values.shape[1] // factor
    return values[: height * factor, : width * factor].reshape(height, factor, width, factor).mean(axis=(1, 3))


def bright_stars(image, count):
    """(x, y) of the brightest `count` stars of an image, brightest first."""
    import sep

    data = np.ascontiguousarray(np.nan_to_num(image), dtype=np.float64)
    sep.set_extract_pixstack(max(300_000, data.size // 4))
    sky = sep.Background(data, bw=32, bh=32, fw=3, fh=3)
    found = sep.extract(data - sky.back(), 5.0, err=sky.globalrms, minarea=3)
    if len(found) == 0:
        return np.zeros((0, 2))
    order = np.argsort(-found["flux"])[:count]
    return np.c_[found["x"][order], found["y"][order]]


def laid_on(image_stars, survey_stars, centre, cell=2.5):
    """The rotation (degrees), parity and shift that lay the image's stars on the survey's, of one scale: for each
    rotation every pair's difference votes for a shift, and the rotation whose best shift has the most votes
    wins."""
    best = (0.0, 1.0, np.zeros(2), 0)
    relative = image_stars - centre
    for parity in (1.0, -1.0):
        flipped = relative * np.array([1.0, parity])
        for angle in np.arange(0.0, 360.0, SOLVE_STEP):
            a = math.radians(angle)
            turned = flipped @ np.array([[math.cos(a), math.sin(a)], [-math.sin(a), math.cos(a)]])
            shifts = (survey_stars[None, :, :] - turned[:, None, :]).reshape(-1, 2)
            cells = np.floor(shifts / cell).astype(np.int64)
            keys = cells[:, 0] * 1_000_003 + cells[:, 1]
            unique, counts = np.unique(keys, return_counts=True)
            if int(counts.max()) > best[3]:
                best = (float(angle), parity, shifts[keys == unique[np.argmax(counts)]].mean(axis=0), int(counts.max()))
    return best


def solved_against_survey(values, header, directory, download):
    """A plate solution of the image (astropy's WCS of the file's own rows), found against the red plates."""
    from astropy.coordinates import SkyCoord
    from astropy.io import fits
    from astropy.wcs import WCS
    from astropy.wcs.utils import fit_wcs_from_points
    from scipy.spatial import cKDTree

    aimed = pointing(header)
    if aimed is None:
        raise JobError(
            "the image has no plate solution (no WCS in its header), and its header does not say where it points "
            "(RA, DEC) and its pixel scale (FOCALLEN, XPIXSZ) for one to be found: put a Plate solve step before this one"
            + ALTERNATIVE
        )
    ra, dec, scale = aimed
    grey = values.mean(axis=0)
    height, width = grey.shape
    factor = max(1, int(round(SOLVE_SCALE / scale)))
    binned = block_mean(grey, factor)
    rows, columns = binned.shape
    side = int(math.hypot(rows, columns) * 1.35)
    query = {"hips": "CDS/P/DSS2/red", "ra": round(ra, 6), "dec": round(dec, 6), "fov": side * scale * factor / 3600,
             "width": side, "height": side, "projection": "TAN", "format": "fits"}  # fmt: skip
    path = fetched(query, "DSS2 red", directory, download)
    with fits.open(path, memmap=False) as hdus, warnings.catch_warnings():
        warnings.simplefilter("ignore")
        plates, plates_wcs = np.asarray(hdus[0].data, dtype=np.float64), WCS(hdus[0].header)
    centre = np.array([columns / 2.0, rows / 2.0])
    angle, parity, shift, _ = laid_on(bright_stars(binned, SOLVE_STARS), bright_stars(plates, SOLVE_STARS * 3), centre)
    a = math.radians(angle)
    turn = np.array([[math.cos(a), math.sin(a)], [-math.sin(a), math.cos(a)]])
    mine, theirs = bright_stars(binned, SOLVE_MORE), bright_stars(plates, SOLVE_MORE * 3)
    guess = ((mine - centre) * np.array([1.0, parity])) @ turn + shift
    tree = cKDTree(theirs)
    affine, pairs = None, np.zeros((0, 2), dtype=np.int64)
    for radius in (4.0, 2.5, 1.5):
        distances, nearest = tree.query(guess, distance_upper_bound=radius)
        close = np.isfinite(distances)
        pairs = np.c_[np.nonzero(close)[0], nearest[close]]
        if len(pairs) < SOLVE_LEAST:
            break
        affine, *_ = np.linalg.lstsq(np.c_[mine[pairs[:, 0]], np.ones(len(pairs))], theirs[pairs[:, 1]], rcond=None)
        guess = np.c_[mine, np.ones(len(mine))] @ affine
    scatter = (
        float(np.sqrt(np.mean(np.sum((np.c_[mine[pairs[:, 0]], np.ones(len(pairs))] @ affine - theirs[pairs[:, 1]]) ** 2, axis=1))))
        if affine is not None and len(pairs) >= SOLVE_LEAST
        else math.inf
    )
    if not scatter <= SOLVE_WORST:
        raise JobError(
            f"the image has no plate solution and could not be solved against the plates ({len(pairs)} stars matched): "
            "put a Plate solve step before this one, or check the header's RA, DEC, FOCALLEN and XPIXSZ" + ALTERNATIVE
        )
    grid_y, grid_x = np.mgrid[0 : height : max(1, height // 20), 0 : width : max(1, width // 20)]
    full_x, full_y = grid_x.ravel().astype(float), grid_y.ravel().astype(float)
    on_plates = np.c_[(full_x + 0.5) / factor - 0.5, (full_y + 0.5) / factor - 0.5, np.ones(full_x.size)] @ affine
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        sky_ra, sky_dec = plates_wcs.all_pix2world(on_plates[:, 0], on_plates[:, 1], 0)
        stored_y = (height - 1 - full_y) if fitsio.bottom_up(header) else full_y
        return fit_wcs_from_points((full_x, stored_y), SkyCoord(sky_ra, sky_dec, unit="deg"), projection="TAN", sip_degree=2), len(pairs)


# ---- the step ----


@operation("surveygradient")
def surveygradient(context):
    values, header = fitsio.read(context.path("in_image"))
    p = context.params
    choice = str(p.get("survey", "dss2red"))
    if choice not in SURVEYS:
        raise JobError(f"no such survey: {choice}")
    scale = setting(p, "scale", 512.0)
    if not (math.isfinite(scale) and scale >= 16):
        raise JobError("the gradient scale has to be at least 16 pixels")
    download = p.get("download", True) is not False
    flatten = min(0.9, max(0.0, setting(p, "flatten", 0.0) / 100.0))
    directory = context.options.get("surveys")
    if not directory:
        raise JobError("the worker was not told where surveys are kept")
    channels, height, width = values.shape
    factor = max(1, int(math.ceil(max(height, width) / BINNED)))
    if context.has("in_reference"):
        return against_reference(context, values, header, scale, flatten, factor)
    solution, solved = plate_solution(header), None
    if solution is None:
        solution, matched = solved_against_survey(values, header, directory, download)
        solved = f"; plate-solved against DSS2 red ({matched} stars)"
        # (the solution goes on with the image: what reads it after this step has it too)
        header = header.copy()
        for card in solution.to_header(relax=True).cards:
            if card.keyword not in ("DATE-OBS", "MJD-OBS", "MJDREF", "DATEREF", "WCSAXES"):
                header[card.keyword] = (card.value, card.comment)
    projection = binned_projection(solution, height, width, factor, fitsio.bottom_up(header))
    rows, columns = projection["NAXIS2"], projection["NAXIS1"]
    references, covered = [], np.ones((rows, columns), dtype=bool)
    for hips, name in SURVEYS[choice]:
        survey = cutout(hips, name, projection, directory, download)
        present = np.isfinite(survey)
        covered &= present
        references.append(starless(np.where(present, survey, float(np.nanmedian(survey)) if present.any() else 0.0)))
    if covered.mean() < LEAST_COVERED:
        names = " and ".join(name for _, name in SURVEYS[choice])
        raise JobError(f"{names} covers only {covered.mean():.0%} of this field: choose another survey" + ALTERNATIVE)
    said = corrected(context, values, header, references, covered, scale, flatten, factor, rows, columns)
    names = " and ".join(name for _, name in SURVEYS[choice])
    context.message = described(names, scale, flatten, said) + (solved or "")


def corrected(context, values, header, references, covered, scale, flatten, factor, rows, columns):
    """Each channel fitted against the references (binned, starless) and less the surface found; the result and,
    while a line leaves it, the model emitted. (span of the model from least to most, share of the field kept) of
    each channel."""
    channels, height, width = values.shape
    spacing = max(2.0, scale / factor)
    result = np.empty_like(values)
    models = np.empty_like(values)
    said = []
    for channel in range(channels):
        binned = block_median(values[channel], factor)
        valid = covered & (binned > 0)
        clean = starless(binned)
        coefficients, intervals, kept, responses = fitted_surface(clean, references, valid, spacing)
        if flatten > 0:
            # (a share of the subject's light as the survey shows it goes with the gradient: the surface fitted again
            # to the image less the rest of it)
            coefficients, intervals, _, _ = fitted_surface(clean - (1.0 - flatten) * responses, [], valid, spacing)
        model = drawn(coefficients, intervals, height, width, (rows * factor, columns * factor))
        level = float(np.median(model))
        corrected_values = values[channel].astype(np.float32) - model + np.float32(level)
        result[channel] = np.where(values[channel] == 0, 0.0, stored(corrected_values))
        models[channel] = model
        low, high = np.percentile(model[:: max(1, height // 400), :: max(1, width // 400)], [1, 99])
        said.append((float(high - low), kept))
    target = context.out(f"{context.name}.fit")
    fitsio.write(target, result, header)
    context.emit("out_image", target)
    if "out_model" in (context.options.get("read") or []):
        model_path = context.out(f"{context.name}_model.fit")
        fitsio.write(model_path, models.astype(np.float32), header)
        context.emit("out_model", model_path)
    return said


def described(against, scale, flatten, said):
    spans = ", ".join(f"{span:.3g}" for span, _ in said)
    kept = min(kept for _, kept in said)
    return (
        f"against {against}, over {int(scale)} px{f', the subject flattened by {flatten:.0%}' if flatten > 0 else ''}: "
        f"a gradient of {spans} from least to most taken out "
        f"({kept:.0%} of the field fitted)"
    )


def against_reference(context, values, header, scale, flatten, factor):
    """The gradient found against the image on in_reference (registered to this one) in place of a survey."""
    reference, reference_header = fitsio.read(context.path("in_reference"))
    channels, height, width = values.shape
    if reference.shape[1:] != values.shape[1:]:
        raise JobError(
            f"the reference is {reference.shape[2]} × {reference.shape[1]} pixels and the image {width} × {height}: "
            "the two have to be registered and of one size"
        )
    first = reference[0]
    # (the rows in the image's own order, whatever order the reference's file keeps them in)
    if fitsio.bottom_up(reference_header) != fitsio.bottom_up(header):
        first = first[::-1, :]
    binned = block_median(np.ascontiguousarray(first), factor)
    rows, columns = binned.shape
    covered = binned > 0
    if covered.mean() < LEAST_COVERED:
        raise JobError(f"the reference has pixels in only {covered.mean():.0%} of the field")
    references = [starless(np.where(covered, binned, float(np.median(binned[covered]))))]
    said = corrected(context, values, header, references, covered, scale, flatten, factor, rows, columns)
    context.message = described("the reference image", scale, flatten, said)
