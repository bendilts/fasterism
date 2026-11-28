---
tool: tool_siril_extract_Green
title: Extract green (CFA)
summary: Averages the two green pixels of each Bayer cell of an undebayered frame into one half-size image; mainly for photometry.
tier: short
stage: preprocessing
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/extraction.html
  - Siril 1.4.4, the help of its commands extract_Green
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Reads the Bayer pattern of a raw colour-camera frame and gives the mean of the two green pixels of every cell,
as a greyscale image at half the size. Two pixels averaged make it the least noisy single channel a colour
camera has.

## Use it when

- A green-channel image is wanted for measuring star brightness, which is what Siril documents it for.
- An OIII filter was used on a colour camera and the green pixels alone are wanted.

## Gotchas

- The frame must still be the mosaic (calibrated, not debayered), with its Bayer pattern in the header;
  X-Trans is not supported.
- Half the size each way: it does not overlay the full frame without a resample.
- For a dual-band filter, Extract Hα and OIII (`tool_siril_extract_HaOIII`) uses green and blue together and
  is the better OIII.

## In Fasterism

Ports: `in_image` (the CFA image, or a set of them), `out_image`. No settings. Not tried on real colour-camera
data in the app.
