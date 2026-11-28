---
tool: tool_siril_epf
title: Edge-preserving filter
summary: Smooths where neighbouring pixels differ little and keeps what differs more (Siril's guided filter), optionally guided by another image.
tier: short
stage: either
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/epf.html
  - Siril 1.4.4, the help of its commands epf
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Averages each pixel with its neighbours within `diameter`, but only across differences smaller than
`intensitySigma`: flat areas are smoothed, edges and stars kept. The edges can be taken from another image of
the same size on the "Guide image" port.

## Use it when

- A mask should be smoothed without its outline moving.
- A noisy channel is to be smoothed following the structure of a cleaner one (the chroma of a colour image
  guided by its luminance; a weak narrowband channel guided by Hα).

## Gotchas

- `intensitySigma` is in the image's own range, 0 to 1, and must be near the size of the noise to be removed:
  tiny on a linear master, larger on a stretched image.
- Too large a sigma or diameter flattens faint real structure into plateaus.
- It is a filter, not a noise model: for a master, Denoise or NoiseXTerminator do better.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_guide`, optional `in_mask`, `out_image`. Only Siril's
guided filter is offered (its bilateral filter stopped part-way in Siril 1.4.4). `modulation` mixes the result
with the image as it was. The step previews on a crop.
