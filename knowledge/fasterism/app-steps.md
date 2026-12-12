---
guide: app-steps
title: The app's own steps
summary: The tools Fasterism provides itself, by group, with what each is for, and the steps that are the plumbing of a composite.
reviewed: false
sources:
  - shared/src/tool/custom.ts
  - shared/src/tool/outputs.ts
  - shared/src/execution/linearity.ts
  - shared/src/workflow/ports.ts
  - shared/src/workflow/promoted.ts
  - server/src/engine/runners.ts
  - server/worker/ops_preprocess.py
  - server/worker/ops_tools.py
  - server/worker/ops_background.py
  - server/worker/ops_linearfit.py
  - server/worker/ops_stars.py
  - server/worker/ops_external.py
---

Tool ids are `tool_app_<name>`, and each tool below has a card, `knowledge/tools/tool_app_<name>.md`, except
the last group. "No pixels" means the step only chooses among files. Inputs are never modified; images are
written as 32-bit FITS. The steps that are Siril commands on one image (`tool_siril_<command>`) are not listed
here: `tools` lists them, and each has a card `knowledge/tools/<command>.md`.

## Sources and selection (no pixels)

- **Files** (`files`): the image files of a folder as a set. Set `linearity` when loading masters or finished
  images. Never cached.
- **Select by header** (`select`): the frames whose `IMAGETYP`, `FILTER` or other keywords match. Its `filter`
  is what a composite's filter choice sets.
- **Match calibration frames** (`matchcalibration`): the darks, bias frames or flats of a library that fit a
  set of frames in camera settings, temperature and exposure.
- **Pick one frame** (`pick`): one frame of a set, by most stars (a reference), by name, or by position.
- **Coalesce file** / **Coalesce file set** (`coalescefile`, `coalescefileset`): the first of up to eight
  inputs that receives anything. For fallbacks.

## Preprocessing

- **Calibrate** (`calibrate`): Siril's calibration of a set with master bias, dark and flat, with cosmetic
  correction from the dark.
- **Select subframes** (`subframes`): measures every sub and drops the ones far from the set's median in FWHM,
  eccentricity, star count or star signal. The app's own measuring.
- **Register** (`register`): Siril's star alignment of a set onto a reference frame; interpolation or drizzle.
  Each frame's measurements travel on with it.
- **Sky matching** (`skymatch`): every registered frame given one sky: one transparency factor and a smooth
  glow surface taken off each, against the median of the frames on the sky of one reference. The app's own.
- **Stack** (`stack`): Siril's stacking: masters, and lights with rejection, normalization and weights.

## Geometry, stretch, masks

- **Auto crop** (`autocrop`): cuts the borders without data, down to what the image and any others given all
  cover. The Common crop block is eight of these.
- **Curves** (`curves`): one tone curve, by cubic spline or straight lines, on the channels switched on: Siril's
  Curves dialog, run as Siril's `pm`.
- **Lightness mask** (`lightnessmask`): the image's brightness as a mask. **Background mask**
  (`backgroundmask`): a soft mask, white on plain sky, from a starless linear image.

## Background and colour

- **Background model** (`backgroundmodel`): a spline or a polynomial fitted to grid samples of the sky and
  taken out; with a Background mask on its Sky mask the samples are the mask's sky alone. The standard blocks'
  gradient removal. Its model on an extra output.
- **Survey gradient** (`surveygradient`): the gradient of a plate-solved linear image found against a sky
  survey of the same field (DSS2 red or blue, IPHAS Hα, NSNS Hα, OIII or SII; a cutout from CDS, kept once fetched) and taken out:
  for nebulosity that fills the frame. Or against an image of the same field on its Reference input (for OIII,
  the gradient-corrected Hα of the same frames). Its model on an extra output.
- **Linear match (robust)** (`linearfit`): an image brought to a reference's levels by the line of least
  absolute deviation; for narrowband channels before a palette.
- **Background neutralization** (`neutralize`): each channel less the median of its sky in a region, plus the
  least of the three: a grey sky. Its editor draws the result live, the upper limit as a slider.

## Pixels and stars

- **Blend images** (`blend`): a weighted sum or a screen of two to eight images. Stars back onto a starless
  image.
- **Reduce stars** (`reducestars`): StarNet (or StarXTerminator, `separator`) split, every star narrowed about its peak, screened back; also
  gives the starless image, the stars as they were, and the stars made smaller (Reduced stars). Needs StarNet, or RC Astro's tool when set to StarXTerminator.
- **Measure PSF** (`measurepsf`): the star profile of an image as a small PSF image and an FWHM figure.
- **BlurXTerminator**, **NoiseXTerminator**, **StarXTerminator** (`blurxterminator`, `noisexterminator`,
  `starxterminator`): RC Astro's command line tool, which must be installed and licensed.

## Output

- **JPEG** (`jpeg`) and **TIFF** (`tiff`): the image as a file at full size, as it is (nothing is stretched).
  Kept with the workflow's results; the step's Download button saves a copy.
- **Write-up** (`writeup`): an account of capture and processing, from the steps upstream and the frames'
  headers.

## Structure (inside composites only; no cards)

**Input** (`input`) and **Output** (`output`): each is one port of the enclosing composite, named by `label`;
their own ports are `out_value` and `in_value`. The composite's port ids follow from them and are read from
`show` or `tool`, never guessed. Kind follows the lines: an Input is a single file once it feeds any `file`
port, and mappable when it feeds only mappable or set inputs; an Output is a set once it has several lines or
one set. An Input's `progressive` ("Shown once the port above is in use") makes its port one the closed step
shows only once a line ends on it or on the input above it: for a composite with spare slots.

**Image to display** (`displayimage`, `in_image`) and **Status to display** (`displaystatus`, `in_steps`):
choose the picture and the status lines the closed composite shows. Not ports; they never run. A composite
with a single Output step and no Image to display shows the image leaving through that Output. Image to
display has one setting, `live` ("Follow the composite's settings live"): with it on, the picture that opens
beside the composite while one of its shown settings is being changed is of this image, the composite's own
result, worked out in the browser through the steps between the setting and here. That works where each of
those steps is one the browser can draw: a stretch (Generalised hyperbolic stretch, Histogram transformation,
Arcsinh stretch, Stretch with its own numbers), Curves, Remove green noise, Saturation, Background
neutralization, a Blend images, a Channel combination, or a Pixel math, of one image or of several (a palette formula of two
channels; its statistics, if it has any, of I1 only). What a step finds of the whole image arriving (a statistic such as
`med(I1)` in a formula, Saturation's background threshold, the large scales of a Flatten) is found only by
the first of those steps, the setting's own; a Background neutralization further along measures its sky in what
the step before it gives (zoomed in, with its region in view). Otherwise
the picture is that of the setting's own step. Turn it on for a
block tuned by its result: a palette formula with its weights shown as sliders, and the Remove green noise
after it.

**Composite** (`composite`): the container itself; see `standard-workflows`.
