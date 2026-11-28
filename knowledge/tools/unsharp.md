---
tool: tool_siril_unsharp
title: Unsharp mask
summary: Sharpens by adding back the difference between the image and a blurred copy of it; a last, masked touch on stretched images.
tier: short
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands unsharp
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/execution/linearity.ts
---

## What it does

Blurs a copy of the image by `sigma` pixels and pushes the image away from it: out = image × (1 + `amount`) −
blurred × `amount`. Edges at about the scale of the blur gain contrast.

## Use it when

- A finished, stretched image should look a little crisper: last, after noise reduction.

## Gotchas

- It amplifies whatever noise is left and draws dark rings round stars. Confine it with a mask that is white
  on bright structure and black on sky and stars (a Lightness mask made from the starless image), or apply it
  to the starless image before the stars return.
- `sigma` sets the scale sharpened: a few pixels for fine detail (2 is the default). `amount` is the strength:
  start at the default of 0.5 or below.
- On linear data it is the wrong tool (the step warns): detail recovery there is deconvolution.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step previews on a crop at full
resolution: set `sigma` and `amount` there.
