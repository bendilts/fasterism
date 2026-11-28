---
tool: tool_app_colorize
title: Colourize
summary: Gives a greyscale (stretched) image one hue, keeping its brightness exactly; the brightest parts fade to white.
tier: short
stage: nonlinear
distribution: app
reviewed: false
sources:
  - shared/src/tool/colorize.ts
  - server/worker/ops_colorize.py
---

## What it does

Makes a colour image of a greyscale one: every pixel keeps its brightness (Rec. 709 luminance) and gets the
colour of `hue` (degrees: 0 red, 120 green, 210 sky blue, 240 blue) at `saturation` (0 grey to 1 pure). Where a
channel would pass white, the pixel is moved towards grey of the same brightness instead, so bright cores fade
to white rather than clipping in one channel. Of a colour image, its luminance is coloured (its own colours are
replaced).

## Use it when

- A single-channel capture (one Hα stack, a luminance alone) is to be shown in a colour: stretch it, then
  Colourize, then put the stars back. One step and two settings, chosen by eye on its live picture.
- Not for combining filters: that is RGB composition (or Pixel math with a palette), and an LRGB combination
  colours a luminance from a colour image of its own.

## Gotchas

- Made for a stretched image: on a linear one the colour is right but the image is as dark as it arrived.
- Brightening belongs in the stretch, not here: Colourize keeps brightness exactly. To make the result brighter
  or more contrasted, change the stretch (or Curves) before it, where the live picture shows it.
- A saturated dark hue (pure blue at 1) has little brightness of its own, so the image whitens sooner in its
  bright parts to stay as bright; around 0.4–0.6 looks natural. A greyscale image with three equal channels
  made from an LRGB combination of one image on R, G and B with channel weights is the same idea, with the hue
  hidden in three numbers: Colourize with the hue and saturation of those weights (HSV) replaces it. Seen: weights
  0.41 / 0.56 / 0.76 are hue 214°, saturation 0.46.
- Saturation afterwards (Siril's satu) still works on the result as on any colour image.

## In Fasterism

`tool_app_colorize`, category Colour; input `in_image` (one or three channels; two are refused), output
`out_image` (three channels). Its card has a live picture that follows both sliders, and it can be drawn live in
a chain after a stretch (a step after it is drawn through it too). The status line gives the hue and saturation.
