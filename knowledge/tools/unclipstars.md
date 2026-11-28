---
tool: tool_siril_unclipstars
title: Unclip stars
summary: Gives the flat, saturated tops of bright stars a fitted profile again and rescales the image so that nothing exceeds 1.
tier: short
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/stars/unclipped.html
  - Siril 1.4.4, the help of its commands unclipstars
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Finds the stars whose cores are clipped at the maximum value, fits a star profile to their unclipped wings,
and fills the core with the peak that profile implies. Since the rebuilt peaks rise above white, the whole
image is then scaled down so that the brightest is 1.

## Use it when

- Bright stars are saturated in a linear master and a later step wants real profiles: deconvolution, a PSF
  measurement, a stretch that should keep star colour.

## Gotchas

- Linear images only: stretched stars have no profile that can be fitted, as Siril's documentation says.
- The rescaling dims the whole image by one factor: it is still linear, but channels treated separately end up
  at different scales. Run it on the combined colour image, or match the channels again afterwards.
- The rebuilt cores are estimates; colour in them is plausible, not measured.
- Nothing recovers a star saturated far into its wings; shorter exposures are the cure.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. No settings: the star detection runs at Siril's defaults.
