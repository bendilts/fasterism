---
tool: tool_siril_mirror
title: Mirror
summary: Flips the image left to right, top to bottom, or both (a half turn), without touching a pixel value.
tier: short
stage: either
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands mirrorx, mirrory, rotatePi
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Mirrors the image about one axis, or about both, which is a half turn. Nothing is interpolated and nothing is
lost: a second step of the same kind undoes it.

## Use it when

- An optical train with an odd number of reflections (a star diagonal, some Newtonian setups) gave a mirror
  image of the sky.
- A master made elsewhere is upside down against the others.

## Gotchas

- A mirrored image cannot be turned into the right way round by rotating: check against a chart which of the
  two is wanted.
- A mask made before the flip no longer fits.
- Registration already copes with frames taken either side of a meridian flip: this step is for masters and
  finished pictures, not for subs.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. `axis` is `horizontal` (left to right), `vertical` (top
to bottom) or `both`, as the app shows the image. A plate solution is kept and flipped with the image (seen in
Siril 1.4.4).
