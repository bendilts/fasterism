---
tool: tool_siril_extract_Ha
title: Extract Hα (CFA)
summary: Takes the red pixels of a colour camera's undebayered frame as an Hα image at half size: for an Hα filter on a colour camera.
tier: short
stage: preprocessing
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/extraction.html
  - Siril 1.4.4, the help of its commands extract_Ha
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Reads the Bayer pattern of a raw colour-camera frame and keeps only the pixels under the red filters, one in
four, as a greyscale image half as wide and half as high. Through an Hα filter those are the only pixels that
saw the line.

## Use it when

- A colour camera took subs through an Hα (or dual-band) filter and only the hydrogen is wanted: extract from
  every calibrated sub, then register and stack the Hα frames as a mono channel.

## Gotchas

- The frames must still be the mosaic: calibrated, **not** debayered (Calibrate with `cfa` on and `debayer`
  off).
- It needs the Bayer pattern in the frame's header; Fujifilm X-Trans sensors are not supported.
- `upscale` doubles the result back to the sensor's size, for matching other frames; it adds no detail.

## In Fasterism

Ports: `in_image` (the CFA image, or a set of them), `out_image` (Hα). Run over the calibrated set it gives
the set of Hα frames, which goes on to Select subframes, Register and Stack like any mono channel. Not tried
on real colour-camera data in the app.
