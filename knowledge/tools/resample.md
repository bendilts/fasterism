---
tool: tool_siril_resample
title: Resample
summary: Makes the image larger or smaller by a factor or to a width, height or longest side in pixels, keeping its proportions.
tier: short
stage: either
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands resample
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/tool/resample.ts
---

## What it does

Interpolates the image to another size. `mode` `RelativeDimensions` scales by the factor in `xSize`;
`AbsolutePixels` scales to the size in `xSize` (width or longest side) or `ySize` (height), as `absoluteMode`
says. The proportions are always kept.

## Use it when

- A smaller copy is wanted for the web, or an oversampled image should lose pixels it does not need.
- Two images of different scale must be brought to one size before they are combined.

## Gotchas

- Do it late. Every interpolation softens, and deconvolution and noise reduction expect the stack's own
  pixels.
- For reducing, `area` averages and gives the cleanest result; Lanczos-4 and bicubic keep more edge but can
  ring, which `clamping` prevents.
- Resampling removes a plate solution (seen in Siril 1.4.4): solve again afterwards if a later step needs one,
  or resample after everything that does.
- For whole factors on linear data, Binning (`tool_siril_binxy`) averages blocks without interpolating.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. JPEG and TIFF steps write the image at the size it has:
resample before them for a smaller file.
