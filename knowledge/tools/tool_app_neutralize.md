---
tool: tool_app_neutralize
title: Background neutralization
summary: Makes the sky of a linear colour image grey, from the median of each channel in a region of plain sky.
tier: short
stage: linear
distribution: app
reviewed: false
sources:
  - server/worker/ops_linearfit.py
  - shared/src/tool/custom.ts
---

## What it does

Measures each channel's median over the pixels of a region (`left`, `top`, `width`, `height`, in pixels as
the image is shown; the whole image when the width or height is 0) that are above `low` and below `high`, and
gives each channel less its median plus the least of the three medians.

## Use it when

- A narrowband palette or an uncalibrated colour image has a tinted sky after the gradient is out.
- The frame is full of nebula, so a median of the whole image (Pixel math's `med()`, or this step with no
  region) is the nebula's level, not the sky's: give this step a region of plain sky instead
  (`fixes/uneven-sky.md`, "One tint everywhere").

## Gotchas

- The region must be sky alone; nebulosity in it is made grey with the sky.
- Take the gradient out first: a sky whose colour changes across the frame is grey only in the region.
- After Flatten large scales, where there is one: it moves each channel's sky by a different amount, which
  would tint a sky made grey before it. Both go on the starless image of Star removal; the stars, which
  have no sky of their own, are not neutralized.
- On a linear image (the step warns otherwise).
- Not the tool for the colour balance of a stretched image. What it takes out is a level added to each
  channel, which is what a sky's cast is while the image is linear; after a stretch the cast is no longer a
  constant, and taking one off shifts the whole channel and crushes its darkest pixels. There the sky's
  balance is set by the stretches: each channel's black point and background target where the channels are
  stretched apart before a combination, a stretch of one channel (`channels`) on a colour image.
- Remove green noise, later, moves a grey sky a little: it lowers green only where green stands above red
  and blue, which in a grey sky is half of the noise, and with lightness kept it raises red and blue to make
  up for it, so the sky comes out magenta by a few per cent (4 to 5 % at an amount of 0.3 on a narrowband
  palette). That too is corrected with a stretch, not by neutralizing again.

## In Fasterism

Ports: `in_image` (a colour image, or a set of them), `out_image`. The status line says each channel's
background and the level all three were brought to. The app's own arithmetic. The step's editor draws the
result live beside it, with the backgrounds it finds, following `high` as a slider; its picture can be
switched to a step after it (Remove green noise, a stretch) to set that on the neutralized sky. "Pick the
region on the picture" draws the region on the picture of the image arriving (once the step before is
generated), the result following the drag; letting go sets the four region settings in one edit. Tell the user
to pick a patch of empty sky there rather than giving pixel numbers, when they are at the editor.
