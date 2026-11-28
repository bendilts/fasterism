---
tool: tool_siril_split
title: Channel extraction
summary: Splits a colour image into three greyscale images: its red, green and blue, or hue/saturation/lightness, or CIE L*a*b*.
tier: short
stage: either
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/extraction.html
  - Siril 1.4.4, the help of its commands split
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Gives the three components of a colour image as three images on three ports. `space` chooses which components:
`rgb` (the channels as they are), `hsl`, `hsv` or `lab`.

## Use it when

- A colour master is to be worked on channel by channel, or fed to a step that takes three images.
- A lightness image is wanted from a colour image: the first output in `lab`, for matching a luminance or as
  the base of a mask.
- A dual-band colour master is to be split into its red (mostly Hα) and its green and blue (both OIII).

## Gotchas

- The three outputs are named for RGB; in the other spaces they are, in order, H, S, L (or V), and L\*, a\*,
  b\*.
- Splitting to RGB and combining again (`tool_siril_rgbcomp`) loses nothing. Nothing combines HSL or L\*a\*b\*
  components again: those are for masks and matching, not for a round trip.
- A single-channel image stops the step, saying it needs colour.

## In Fasterism

Ports: `in_image` (one image or a set), `out_r`, `out_g`, `out_b`. For raw frames of a colour camera behind a
narrowband filter, the CFA extraction steps (`tool_siril_extract_HaOIII`) work on the mosaic itself and are
the cleaner way.
