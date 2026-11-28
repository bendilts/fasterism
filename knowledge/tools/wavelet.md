---
tool: tool_siril_wavelet
title: Wavelet sharpening
summary: Splits the image into layers of detail by scale and puts them back with each multiplied: sharpen or smooth chosen scales.
tier: short
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/atrouwavelets.html
  - https://siril.readthedocs.io/en/stable/processing/deconvolution.html
  - Siril 1.4.4, the help of its commands wavelet, wrecons
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Takes the image apart into `layers` layers, the first holding the finest detail (about a pixel) and each next
one detail twice as large, and reassembles it with every layer multiplied by its own factor. Above 1
strengthens that scale, below 1 weakens it, 1 leaves it. What is larger than the last layer is kept as it is.

## Use it when

- A lunar or planetary stack is to be sharpened: Siril documents the tool for that, with large factors on the
  first layers.
- A stretched deep-sky image should gain a little crispness at one scale (layers 2 to 4), or lose its finest
  grain (`layer1` below 1).

## Gotchas

- The finest layer holds most of the noise: raising `layer1` sharpens grain. On deep-sky images leave it at 1
  or below and work on the next ones.
- Factors much above 1 ring round stars: mask the stars, or work on the starless image.
- For stretched data by convention; on a linear image the step warns.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. Six layers at most. With every used
layer at 1 the image passes through untouched. The step previews on a crop.
