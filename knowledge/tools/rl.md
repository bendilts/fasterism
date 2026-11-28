---
tool: tool_siril_rl
title: Deconvolution
summary: Siril's classical deconvolution: a PSF from the image's stars (or given), then Richardson-Lucy, Split Bregman or Wiener.
tier: full
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/deconvolution.html
  - Siril 1.4.4, the help of its commands makepsf, rl, sb, wiener
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Reverses part of the blur that atmosphere and optics put on the image. It first needs the blur's shape, the
PSF: measured from the image's own stars, estimated blind, drawn from numbers, or given as an image. Then one
of three methods restores the image with it; Richardson-Lucy, iterative and regularized, is the one for
deep-sky images with stars.

## Use it when

- A linear master with strong signal is soft, and RC Astro's BlurXTerminator is not installed.
- Lunar or planetary stacks are to be sharpened: Split Bregman or Wiener with a blind or Airy PSF.

## Don't use it when

- The data is thin or noisy: deconvolution amplifies noise into curdled texture.
- Star shapes change across the field: it assumes one PSF for the whole frame and repairs no aberration.
- BlurXTerminator was or will be run: never both.

## Where it goes

On the linear master, after gradient removal and colour calibration. Siril advises a light noise reduction
before it (Denoise, `tool_siril_denoise`, at about half strength), so that it does not sharpen noise; the full
noise reduction comes after.

## Settings that matter

- `psf` (PSF): `stars` measures the blur on the image's unsaturated stars, which is right for a linear
  deep-sky image and wrong on a stretched one. `blind` estimates it without stars; `manual` draws it from
  `profile` and `fwhm`.
- `iterations` (Iterations, Richardson-Lucy): the main strength. Start low (the default 10 is already a lot
  for some data) and raise it until dark rings begin round stars, then go back a little.
- `alpha` (Regularisation): smaller regularizes more and smooths; larger keeps more detail and more noise.
  3000 is Siril's default.
- `regularisation` (Regularisation): total variation by default; it penalizes the noise the iterations
  amplify.
- `stop` (Stop when an iteration changes less than): above 0 it ends the iterations early; raising it is one
  cure for rings.
- `multiplicative`, `stepSize` (Multiplicative method, Gradient descent step): gradient descent, the default,
  suits linear data and allows stronger regularization; the multiplicative form is quicker on stretched data.

## What to expect

Slow on a large image. Tighter stars and crisper bright detail when it works; dark rings round stars and a
wormy background when pushed. Always compare against the input on a crop.

## Gotchas

- Dark rings: too many iterations, too little regularization, or a PSF larger than the real blur.
- A PSF from stars on a stretched image is invalid; so is one from a field with no unsaturated stars.
- `psfSize`, when set, must be odd, and large enough that the PSF is not cut off.
- Split Bregman and Wiener do poorly on star fields: keep them for the Moon and planets.

## Alternatives

BlurXTerminator (`tool_app_blurxterminator`, paid): no PSF to find, handles a blur that varies across the
frame, and is far harder to overdo. Wavelet sharpening and Unsharp mask are not deconvolution: they belong
after the stretch.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_psf`, optional `in_mask`, `out_image`. An image on
`in_psf` is used as the PSF and the PSF settings are ignored: Measure PSF (`tool_app_measurepsf`) makes one
from the same image's stars. The app runs Siril's `makepsf` and then `rl`, `sb` or `wiener`, as `method` says.
The step previews on a crop, where the iterations are found. Known-stretched input draws a warning. The Siril
variants of the Linear blocks (`standard_linear_channel_siril`, `standard_linear_colour_siril`) run it after
Denoise, with the PSF from the stars, `symmetric` on and 10 iterations: on a noisy master, deconvolving first
turns the noise into worms that denoising afterwards leaves, and a PSF that is not symmetric leaves a dark
crescent beside each bright star.
