---
tool: tool_app_measurepsf
title: Measure PSF
summary: Measures the image's star profile (FWHM, shape, angle) and draws it as a small PSF image for Deconvolution.
tier: short
stage: linear
distribution: app
reviewed: false
sources:
  - server/worker/ops_stars.py
  - shared/src/tool/custom.ts
  - shared/src/execution/linearity.ts
---

## What it does

Fits the brightest unsaturated, isolated stars of an image with an elliptical Gaussian or Moffat profile and
takes the median of the fits: width along and across, and the angle of the long axis. It draws that as a small
image, peak 1 in the middle, and reports the FWHM in its status line.

## Use it when

- Deconvolution (`tool_siril_rl`) should use a PSF measured once and kept, on its "PSF" input.
- The star FWHM in pixels is wanted: for BlurXTerminator's manual PSF diameter, or to see whether an image is
  oversampled.

## Gotchas

- Measure the linear image the deconvolution is run on; a stretched one draws a warning, since stretched stars
  have another profile.
- One PSF for the whole frame: stars that change shape across the field are beyond it.
- No stars found, or every star saturated, fails the step.

## In Fasterism

Ports: `in_image` (one image or a set), `out_psf`. The output is an image of the PSF, not of the sky: connect
it only to a "PSF" input. The `measured:` line of `status` prints the FWHM, the two axes, the angle and the
profile.
