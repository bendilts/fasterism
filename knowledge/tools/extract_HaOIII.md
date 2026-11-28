---
tool: tool_siril_extract_HaOIII
title: Extract Hα and OIII (CFA)
summary: Splits a colour camera's undebayered dual-band frame into an Hα image (red pixels) and an OIII image (green and blue pixels).
tier: short
stage: preprocessing
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/extraction.html
  - Siril 1.4.4, the help of its commands extract_HaOIII
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

From a raw colour-camera frame taken through a dual-band filter it makes two greyscale images: Hα from the red
pixels, at half size, and OIII from the green and blue pixels, which are first brought to one level, with the
red positions filled in by interpolation.

## Use it when

- A colour camera with a dual-band (Hα + OIII) filter is to give two narrowband channels for an HOO picture:
  extract from every calibrated sub, then treat each output set as a mono channel.

## Gotchas

- The frames must be calibrated and **not** debayered, with the Bayer pattern in their headers; X-Trans is not
  supported.
- `resample` decides the sizes: `ha` upscales Hα to the OIII's size (the default, so both overlay), `oiii`
  reduces the OIII to the Hα's, `none` leaves OIII twice the size of Hα, which then cannot be combined without
  a resample.
- Register both sets onto one reference, or the two masters will not overlay.

## In Fasterism

Ports: `in_image` (the CFA image, or a set of them), `out_ha`, `out_oiii`. Not in any standard block and not
tried on real colour-camera data in the app: check the first frames it gives.
