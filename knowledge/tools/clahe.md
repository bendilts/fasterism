---
tool: tool_siril_clahe
title: Local contrast (CLAHE)
summary: Raises contrast region by region with a limit on how far (adaptive histogram equalization): structure in flat-looking areas.
tier: short
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/clahe.html
  - Siril 1.4.4, the help of its commands clahe
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/execution/linearity.ts
---

## What it does

Divides the image into a grid of tiles, spreads the brightness values of each tile over more of the range, and
blends the tiles so that no seams show. Soft structure inside a nebula or a galaxy's arms stands out; the
overall brightness stays about where it was.

## Use it when

- A stretched image looks flat inside its subject although the detail is there.

## Gotchas

- Stretched images only: a known-linear image cannot be connected.
- `clipLimit` caps how much contrast a tile may gain, which is what keeps noise in smooth areas from being
  blown up. Start at the default of 2 and raise it slowly.
- `tileSize` is the number of tiles across and down: 8 by default. More tiles act on smaller structure and
  show more noise.
- It lifts noise and darkens rings round stars: denoise first, and confine it to the subject with a mask, or
  run it on the starless image.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step previews on the whole image
reduced (choose the tiles there) and on a crop (check the noise there). Its output counts as stretched.
