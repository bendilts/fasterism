---
tool: tool_siril_fmedian
title: Median filter
summary: Replaces each pixel by the median of the square round it: removes isolated specks, smooths masks; not a master's noise tool.
tier: short
stage: either
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands fmedian
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Sets every pixel to the median of the `kernelSize` × `kernelSize` square centred on it. Anything smaller than
about half the square (a hot pixel, a speck, a small star) disappears; edges of larger things stay in place.
`modulation` mixes the result with the image as it was.

## Use it when

- Isolated specks remain that no rejection or cosmetic correction caught.
- A mask needs its small holes and stray dots removed before it is softened.
- A starless image has small leftovers a star remover left behind.

## Gotchas

- On a picture it removes fine detail and small stars along with the noise, and leaves a painted look at
  larger sizes. For a master's noise use Denoise (`tool_siril_denoise`) or NoiseXTerminator.
- The 3 × 3 size is the gentle one; each size up removes larger features.
- A mask on `in_mask` confines it, for instance to the background.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step previews on a crop. Pixel
math has no filter of its own: put this step on a copy and give that to Pixel math on a port of its own.
