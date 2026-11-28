---
tool: tool_siril_linear_match
title: Linear match
summary: Brings an image to the levels of a reference by a straight-line fit between the two: channels balanced before combining.
tier: short
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/lmatch.html
  - https://siril.readthedocs.io/en/stable/processing/rgbcomp.html
  - Siril 1.4.4, the help of its commands linear_match
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Fits the straight line that best maps the image's pixel values onto a reference image's, pixel against pixel,
and applies it: one factor and one offset.

## Use it when

- Narrowband masters are to be combined: OIII and SII matched to Hα, so that one stretch of the combined image
  suits all three and the palette is not one colour.
- A luminance is to be matched to the lightness of the colour image before an LRGB combination.

## Gotchas

- Image and reference must be registered to one grid: the fit pairs pixels. Masters from Channel blocks that
  share a reference are.
- Never before colour calibration of broadband channels: it erases the very differences calibration measures.
- It lifts a weak channel's noise with its signal; a channel with no signal becomes noise at the reference's
  level.
- `high` (0.92) leaves the reference's brightest pixels out of the fit, so that saturated stars do not steer
  it; `low` does the same at the dark end.
- For linear images, both of them (the step warns otherwise).

## Alternatives

Linear match (robust) (`tool_app_linearfit`): the line of least absolute deviation. This step fits by least
squares, which the noise of a faint, mostly-sky master pulls flat: on real SII masters its slope came out a
quarter of the robust one's, and the channel weak in the palette.

## In Fasterism

Ports: `in_image` (one image or a set), `in_reference` (required), `out_image`. Given a set on `in_image`,
every image is matched to the same reference.
