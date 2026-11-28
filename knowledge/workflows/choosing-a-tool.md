---
guide: choosing-a-tool
title: Which tool for which job
summary: Per processing job, the default tool in this app, when to take each alternative, and the free fallback for the paid tools.
reviewed: false
sources:
  - knowledge/workflows/processing-order.md
  - knowledge/fasterism/concepts.md
  - knowledge/fasterism/app-steps.md
  - knowledge/fasterism/standard-workflows.md
  - https://siril.readthedocs.io/en/stable/processing/background.html
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/spcc.html
  - https://siril.readthedocs.io/en/stable/processing/deconvolution.html
  - https://siril.readthedocs.io/en/stable/processing/denoising.html
  - https://siril.readthedocs.io/en/stable/processing/stretching.html
  - https://siril.readthedocs.io/en/stable/processing/stars/starnet.html
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - shared/src/tool/siril.ts
  - shared/src/tool/custom.ts
---

Defaults here suit a graph run with nobody at a dialog. Each tool's card has the detail; the id in backticks
is what `add` takes. Order is in `processing-order`.

## Gradient removal

- Default: Background model (`tool_app_backgroundmodel`) as a first-degree polynomial, on the cropped linear
  image: a plane cannot dig into the subject. The standard Linear blocks run it so. Siril's Background
  extraction (`tool_siril_subsky`) rejects the samples of the bright side of a strong gradient and leaves part
  of it.
- A gradient the plane leaves in (brighter or darker corners, an uneven sky), stars and halos under the
  samples, a dense field: the Starless gradient removal block (`standard_starless_gradient`), a spline on the
  sky a Background mask finds.
- Nebulosity that fills most of the frame, so that no mask finds enough sky: Survey gradient
  (`tool_app_surveygradient`), the image held against a sky survey of the field (the network once per field),
  for Hα, red and luminance (and SII where a sky-sample model leaves bands); for OIII, which no survey shows,
  with the gradient-corrected Hα of the same frames on its Reference input instead of the survey.
- Subs whose gradients differ, or seams in the shapes of the frames: Sky matching before the stack, so the master
  carries one sky.
- Nothing here places samples by hand or divides out a multiplicative fault. Vignetting or dust shadows are a
  flat-field fault, not a job for any of these.

## Colour calibration

- For a linear RGB or one-shot-colour image: Plate solve, then Spectrophotometric colour calibration
  (`tool_siril_spcc`), which Siril recommends and the Linear colour block uses. It needs the sensor and
  filters named as Siril's database has them (Settings › Filters keeps those names). Also for HOO, in its
  narrowband mode.
- Equipment Siril's database lacks: Photometric colour calibration (`tool_siril_pcc`), which names none. It
  also reads another online service than the spectrophotometric one (a catalogue served by VizieR, not the
  Gaia archive), so when one is unreachable the other may work; an installed catalogue needs neither.
- SHO, or an image that cannot be solved: no calibration. Balance by Linear match, channel weights and Remove
  green.
- Leftover green: Remove green noise (`tool_siril_rmgreen`). Not on HOO, comets or planetary nebulae, where green is
  real.
- A sky tint with no gradient: an offset between the channels; `uneven-sky` has the Pixel math for it.

## Deconvolution and sharpening of linear data

- Default: BlurXTerminator (`tool_app_blurxterminator`, paid), after gradient removal and colour calibration,
  before any noise reduction. `correct_only` when only star shapes need repair.
- Free fallback: Deconvolution (`tool_siril_rl`), Richardson-Lucy with the PSF from the image's stars, after a
  light Denoise. Only for strong signal and uniform star shapes; tune the iterations on the step's preview.
- If the data is thin or noisy: skip the stage.
- Avoid running both, and avoid Unsharp mask or Wavelet sharpening on linear data.

## Noise reduction

- Default: NoiseXTerminator (`tool_app_noisexterminator`, paid), after deconvolution; a second, lighter pass
  after the stretch if needed.
- Free fallback: Denoise (`tool_siril_denoise`), on linear data. With Siril's own Deconvolution it goes
  before, lightly, by Siril's advice.
- Smoothing a mask, or one channel following another's structure: the Edge-preserving filter; isolated specks:
  the Median filter. Neither is a master's noise tool, and Gaussian blur never is.

## Star removal and star reduction

- Removal: Star removal (`tool_siril_starnet`, StarNet, free) or StarXTerminator (`tool_app_starxterminator`,
  paid), on linear data after deconvolution and colour calibration. Both give the starless image and the
  stars.
- Recombining: Blend images (`tool_app_blend`), "Screen" for stretched layers, or "Weighted sum" with weights
  1 and 1, `normalize` off, to add subtracted stars back exactly.
- Reduction: Separate stars (`tool_app_reducestars`), which needs StarNet.
- Misshapen stars: BlurXTerminator `correct_only`; beyond repair, Synthetic stars.
- Avoid star removal after an arcsinh or a hard hyperbolic stretch.

## The stretch

- Automatic: the Auto stretch block (`standard_auto_stretch`); its parameters can serve several images. Auto
  stretch (`tool_siril_autostretch`) is the same in one step.
- For work by eye, and the default for a finished picture: Generalised hyperbolic stretch (`tool_siril_ght`)
  as several top-level steps (black point, initial stretch, contrast). Its `autoStretch` and `autoBlackPoint`
  find the first settings from the image, so a first draft needs no numbers.
- If stars come out white or pastel: the hyperbolic stretch with a luminance colour model, or Arcsinh stretch
  (`tool_siril_asinh`), on a neutral, gradient-free background.
- Automatic but kinder to stars: Auto generalised hyperbolic stretch (`tool_siril_autoghs`).
- If channels need different curves, or only a black point: Histogram transformation (`tool_siril_mtf`).

## Local contrast and dynamic range

- Overall contrast: a gentle S with Curves (`tool_app_curves`), or a hyperbolic stretch pass
  with its symmetry point inside the subject.
- Soft structure: Local contrast (`tool_siril_clahe`) after noise reduction, masked; gentle.
- A bright core without detail: a hyperbolic pass with highlight protection lowered, or a curve under a mask
  of the core. The app has no multiscale tone compression, and no merging of long and short exposures: a core
  clipped in the subs stays clipped.

## Colour saturation

- Default: Saturation (`tool_siril_satu`), with the background spared, after contrast work, which weakens colour.
- One hue lagging or shouting: Saturation's hue ranges, or Saturation under a mask.
- Avoid saturating to cure a calibration fault, and unmasked boosts, which blotch the background.

## Final sharpening

- Default: Unsharp mask (`tool_siril_unsharp`), last, after noise reduction, with a Lightness mask.
- Several scales: Wavelet sharpening (`tool_siril_wavelet`), the finest layer left alone.
- Avoid on noisy or linear data; detail recovery belongs to the deconvolution stage.

## Making masks

- Default: Lightness mask, from a stretched image. Sky only: Background mask, from a starless linear image.
- Stars: the stars image of a star remover. A range: Pixel math (`masks`).
- Shaping: Curves, Pixel math (`iif`, a threshold, Rescale), then Gaussian blur to feather.
- Inverting: "Invert mask" (`invertMask`) on the step the mask goes to.

## Combining channels

- RGB or a narrowband palette: Channel combination (`tool_siril_rgbcomp`); wiring decides the mapping.
- With luminance: LRGB combination (`tool_siril_lrgb`), everything stretched.
- Mixing masters (Hα into red): Blend images. Remixing channels: Pixel math with one expression per
  channel, the masters on I1 … I10.
- Balancing narrowband channels beforehand: Linear match (robust) (`tool_app_linearfit`, least absolute
  deviation) of each weak channel onto the strongest; Linear match (`tool_siril_linear_match`,
  least squares) comes out flatter on a faint channel. Never ahead of a colour calibration.
- A colour image back into three: Channel extraction (`tool_siril_split`).

## Cropping and geometry

- Stacking borders: Auto crop, or the Common crop block so every channel is cut alike.
- Framing: Crop (`tool_siril_crop`). Turning: Rotation (radians), then Crop the corners; Mirror for flips.
- Smaller copy: Binning for whole factors on linear data, else Resample; late. JPEG writes full size.
- Crop, Rotation and Mirror keep a plate solution; Resample and Binning drop it (seen in Siril 1.4.4).
