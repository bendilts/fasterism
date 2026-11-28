---
tool: tool_siril_fixbanding
title: Remove banding
summary: Evens out the level of each row (or column) to remove the stripes some sensors leave across a frame.
tier: short
stage: preprocessing
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/banding.html
  - Siril 1.4.4, the help of its commands fixbanding
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Brings every row of the image to the level of its neighbours, removing horizontal bands of slightly different
brightness; with `vertical`, every column. Bright pixels are left out of the estimate so that a nebula does
not count as a band.

## Use it when

- Subs or a master show straight bands across the whole frame that darks, bias and flats did not remove: an
  electronic signature, strongest in short exposures.

## Gotchas

- `amount` at 1 and `sigma` at 1 are Siril's suggested start. More `amount` overcorrects into bands of the
  other sign.
- `sigma` is the highlight protection: lower it when a large bright object drags its rows down and leaves a
  dark stripe either side of it.
- Slanted or wavy patterns (walking noise) are not banding: the cure is dithering at capture.
- Best per sub, before registration, while the bands still run along the pixel rows; on a stack of dithered,
  rotated subs they no longer do.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. Over the calibrated set it runs on every frame: put it
between Calibrate and Select subframes. No standard block uses it.
