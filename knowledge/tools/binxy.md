---
tool: tool_siril_binxy
title: Binning
summary: Makes one pixel of each square of 2 × 2 or more, by mean or sum, as a camera bins: smaller, less noisy, no interpolation.
tier: short
stage: linear
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands binxy
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Replaces every block of `factor` × `factor` pixels by their mean, or with `sum` by their sum. The image
shrinks by the factor each way and its noise falls, since each new pixel averages several.

## Use it when

- A master is heavily oversampled: stars many pixels wide, with nothing to gain from the fine grid. RC Astro
  advises halving an image whose star FWHM is above about 6 to 8 pixels before BlurXTerminator.
- A channel was taken at another binning than the rest and must match them.

## Gotchas

- Bin linear data, before deconvolution; binning afterwards throws away what that step recovered.
- `sum` multiplies the values by the number of pixels in a block and can push a float image past white: use
  the mean (off) unless counts are wanted.
- Binning removes a plate solution (seen in Siril 1.4.4): bin before Plate solve.
- Every channel that is to overlay must be binned alike.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. Run over a set of calibrated subs it bins every frame
before registration. Resample (`tool_siril_resample`) is the tool for factors that are not whole numbers.
