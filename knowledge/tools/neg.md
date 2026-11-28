---
tool: tool_siril_neg
title: Invert
summary: Replaces every value v by 1 − v; for the invert, remove green, invert trick on magenta stars, and for looking at a mask's other side.
tier: short
stage: utility
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/colors.html
  - Siril 1.4.4, the help of its commands neg
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Makes a negative: black becomes white and each colour its complement. It has no settings and a second Invert
undoes it exactly.

## Use it when

- Narrowband (SHO) stars or a background are magenta: Invert, Remove green noise (`tool_siril_rmgreen`),
  Invert. Magenta is green's complement, so the green remover takes it out. Siril's documentation gives the
  recipe; it is used on stretched images, often on the stars only.
- A mask image is wanted the other way round as an image of its own.

## Gotchas

- For the magenta trick with a mask, mask only the Remove green noise step; a masked Invert leaves the picture
  partly negative.
- To use a mask the other way round on one step, no Invert is needed: every step with a mask input has "Invert
  mask" (`invertMask`).
- An inverted linear image is no longer usable as linear data, though the app goes on calling it linear: it
  passes on what arrived.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. Lightness mask
(`tool_app_lightnessmask`) has its own `invert` for a mask that should be white on the dark parts.
