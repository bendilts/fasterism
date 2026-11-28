---
guide: diagnosing-problems
title: Diagnosing a bad result
summary: From what the user sees (green sky, bloated stars, plastic noise, trails, a failed step) to likely causes and the fix.
reviewed: false
sources:
  - knowledge/workflows/processing-order.md
  - knowledge/fasterism/concepts.md
  - knowledge/fasterism/standard-workflows.md
  - https://siril.readthedocs.io/en/stable/preprocessing/calibration.html
  - https://siril.readthedocs.io/en/stable/preprocessing/stacking.html
  - https://siril.readthedocs.io/en/stable/processing/background.html
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/pcc.html
  - https://siril.readthedocs.io/en/stable/processing/deconvolution.html
  - https://siril.readthedocs.io/en/stable/processing/stars/starnet.html
  - https://siril.readthedocs.io/en/stable/astrometry/platesolving.html
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - server/worker/ops_preprocess.py
  - server/worker/ops_external.py
  - shared/src/tool/sirilscript.ts
---

Find the entry by what the user says. Causes are listed likeliest first; the tool's card has the detail.
Before anything else, check which side of the stretch the suspect step sits on (`processing-order`).

## The background

**Green.** No colour calibration yet: a colour-camera image is strongly green until calibrated, and a fresh
SHO combination is mostly green because Hα sits in that channel. Calibrate (`choosing-a-tool`); for SHO use
Remove green noise at partial amount. Never on HOO or comets.

**Another tint (brown, magenta).** A colour offset: the sky's channels differ by the same amount everywhere. A
tint that appears only after a hard stretch can come from offsets of a fraction of a percent at linear, which
the stretch magnifies. Measure the sky per channel to tell it from a gradient; the fix is in `uneven-sky`,
"One tint everywhere". Magenta after Remove green noise: too much of it.

**A gradient.** Not removed (the blocks take out a plane and no more), removed after the stretch, or modelled
with stacking edges still on. Crop, then Background extraction; judge by numbers, since every picture of a
linear image is stretched by itself (`uneven-sky`). Dark hollows round bright objects mean the model took
signal. Bright corners or raised dust rings are a flats fault.

**The sky changes colour across the frame** (purple here, green or red there). The channels' gradients were
removed differently. One method and the same settings for all of them, or remove the gradient once, on the
combined image.

**A patch that will not go.** Before correcting harder, check that it is gradient at all. Real signal is in
one channel only and has structure up close (a rim, filaments); then no correction should remove it
(`uneven-sky`).

**Blotchy.** Heavy linear noise reduction (lower the amount, or move it after the stretch); a saturation boost
without a mask; a hard stretch on noisy data.

## The stars

**Bloated.** A midtones stretch lifts star wings: use the hyperbolic stretch with a high local intensity and
highlight protection; raise "sharpen stars" in BlurXTerminator; or add Separate stars.

**White, no colour.** The same stretch pales bright colour: the hyperbolic stretch with a luminance colour model, or Arcsinh
stretch. Cores clipped in the subs have no colour to keep.

**Dark rings.** Find the step that added them. BlurXTerminator: lower "sharpen stars", raise "adjust star
halos". Deconvolution: fewer iterations, more regularization, a smaller PSF. Unsharp mask or Wavelet
sharpening: mask the stars or work on the starless image. Local contrast unmasked. Registration, Rotation or
Resample with clamping turned off.

**Magenta.** Usual in narrowband palettes: Invert, Remove green noise, Invert, on the stars.

**Purple or blue halos** on a broadband image from a refractor or a lens: Remove purple fringing.

**Odd shapes in the corners.** Optical aberration: BlurXTerminator with `correct_only`. Siril's Deconvolution
assumes one blur for the frame and cannot. A coloured fringe on the same side of every star is channels out of
register: register every channel onto one reference before combining.

**Leftovers after star removal.** Removal after a hard stretch; tight stars (StarNet's `upscale`); single
narrowband channels in place of the colour image; the `stretch` setting not matching the image.

## Noise

**Noisy.** Check order first. Sharpening and Local contrast lift noise, so mask them. A colour-preserving
stretch carries colour noise up: NoiseXTerminator's colour separation. Thin data has a limit no tool beats.

**Plastic.** Too much denoising. Lower NoiseXTerminator's `denoise`, or Denoise's `modulation`; a little grain
should remain.

**Worms or curdled texture.** Classical Deconvolution on weak signal, with too many iterations or too little
regularization.

## Colour

**Washed out.** A per-channel or midtones stretch at high strength pales colour; Local contrast reduces
saturation, so a curve should follow; in LRGB combination, a luminance brighter than the colour's own
lightness.

**Wrong.** In rough order: no calibration (a fresh combination has an arbitrary cast); the wrong sensor or
filters named in the spectrophotometric calibration, which nothing warns about; calibration over a remaining
gradient; calibration undone afterwards by an unlinked stretch, per-channel curves or Remove green noise; masters
wired to the wrong ports of Channel combination; a wrong Bayer pattern (wrong colours, sometimes a
checkerboard).

## The core is blown out

- Data present, only stretched too far: restretch with highlight protection, a lower target, or a higher local
  intensity (`stretch`). Channel combination weights above 1 also clip.
- Saturated in the subs: nothing to recover; shorter exposures are the cure, and the app cannot merge them
  with the long ones.

## Trails, hot pixels, walking noise, banding

**Satellite or plane trails.** Rejection in Stack is not biting: too few frames, loose limits, or sky levels
differing between subs, which Sky matching cures. The status line's rejected shares tell; next to
nothing means no rejection. A faint trail in one sub can survive any rejection: `trail`.

**Every star a streak, in every sub of a run.** Not trails to reject: the mount was not tracking.
`frames "<folder>"` warns of it by the pointing; leave those subs out (`session-frames`, "Subs taken without
tracking").

**Hot pixels.** Calibrate's cosmetic correction from the master dark; without a dark, Cosmetic correction over
the calibrated set, before registration. Too low a sigma clips star cores.

**Walking noise.** No tool cures it: a capture matter (dithering between subs).

**Banding.** Remove banding over the calibrated subs, before registration.

## Black or bright borders

- Black or ragged edges on a master: registration leaves them. Auto crop or the Common crop block; raise
  `margin` if a strip survives.
- Black corners after Rotation: follow with Crop.
- Bright rims or hollows along the edges after gradient removal: the crop came too late.

## A step failed

A failing step stops its generation. The message is red on the step and in the history card; `log <id>` has
what Siril printed, and the lines before its complaint say why. A skipped step is not a failure: its required
input was empty (a Files folder missing, Select by header matching nothing).

- **"… takes FITS files."** Camera raw or other formats cannot be calibrated, registered or stacked here.
- **Register: "Registration aborted", or many subs skipped ("Not enough stars", "Cannot perform star
  matching").** Siril found too few stars to match. Its star detection at its defaults takes only round stars
  (short axis at least half the long one): stars drawn out by tracking, which Select subframes reports as an
  eccentricity of 0.7 or more, are passed over, and a reference sub with few of them fails the whole step. Turn
  on Relaxed star checks (`starRelax`) and lower Minimum star roundness (`starRoundness`, 0.2) on the Register
  step, as the Channel block does; if it still fails, the subs themselves have few usable stars (clouds, focus).
  When every sub of a filter, or a run of them, fails this way, check the pointing before any threshold:
  `frames "<folder>"` warns when the RA climbs at the sidereal rate (the mount was not tracking, the subs are
  trails) or the pointing drifts steadily, and shows two targets in one folder by `OBJECT` and pointing.
  Untracked subs are left out, not rescued (`session-frames`, "Subs taken without tracking").
- **Stack refuses its settings.** Percentile or ESD rejection with sigma-sized limits (they take fractions);
  noise weighting with no normalization; a weighting or a "Keep by" filter that needs frames from Register.
  The message says which.
- **Linear/stretched mismatch.** The message names the source. Check Files' `linearity`.
- **No plate solution.** The colour calibrations need Plate solve upstream, and a Resample or Binning in
  between drops the solution.
- **Plate solve or a colour calibration fails.** No coordinates, focal length or pixel size in the header
  (type them into the Plate solve step); no catalogue (no network, the online archive down, none installed);
  stars too soft to detect. The two calibrations read different online services (Photometric a catalogue
  served by VizieR, Spectrophotometric the Gaia archive), so when one is unreachable the other may work; an
  installed catalogue needs neither.
- **"Spectrophotometric colour calibration needs …"**: the sensor or a filter is not named. In the Linear
  colour block: its Red, Green and Blue filter set to filters with a name in Siril's database on the Settings
  page, and `monoSensor` inside (a block added in the editor once the sensor is named there takes it).
- **A tool of another maker missing.** Star removal and Separate stars need StarNet and its script
  StarNet.py; the three XTerminator steps need RC Astro's command line tool, installed and licensed. The
  message says which, and for an RC Astro step what can be swapped in: the Linear channel (Siril) or Linear
  colour (Siril) block for BlurXTerminator and NoiseXTerminator, Star removal (StarNet) for StarXTerminator.
  Offer the swap; do not make it unasked.
- **"StarNet.py did not do its work: …"**: the script failed and said why (the words after the colon: an
  option, no StarNet found, StarNet stopping). Siril itself carries on after a failed script; the step does
  not, so nothing downstream got an image with its stars still in. Settings › Siril,
  "Check", shows what the app found.
- **Sizes.** Auto crop, Blend images, the combinations, masks and the images on Pixel math's I1 … I10
  need equal dimensions: register the channels onto one reference and crop them together.
- **"Siril cannot …" or "Siril's … has no …".** The step's settings ask for a combination Siril's command does
  not have (a black point of 1, a crop that adds pixels). The message says what
  to change.
