---
tool: tool_app_level
title: Bring to a level
summary: Multiplies an image so a level of its histogram lands on a set value; puts separated stars on one level before their stretch.
tier: short
stage: either
distribution: app
reviewed: false
sources:
  - server/worker/ops_linearfit.py
  - shared/src/tool/custom.ts
---

## What it does

Multiplies the image by one factor, within white, so that the level with `percentile` % of the pixels (of the
mean of the channels) below it becomes `level`. A linear image stays linear; nothing is stretched.

## Use it when

First consider not stretching the stars apart at all: every stretch has Stars ports that give the stars the curve
it gives the starless image (`knowledge/workflows/narrowband.md`, "Stars back"), which needs neither this step nor
a stretch of the stars to tune. This step is for a stars stretch that is kept on purpose.

- The stars a star removal separated (`out_stars` of Separate stars or Star removal) are to be stretched by a
  step with settings of its own (a Generalised hyperbolic stretch with a symmetry point and strength, an Auto
  generalised hyperbolic stretch's `stretchFactor`): put this step between the two. How bright the stars arrive
  follows the masters they came from (the channel the others were fitted to, the stack's normalisation), and
  the same stretch on two star layers whose levels differ gives stars of different size and brightness. On star
  layers of six converted workflows whose raw levels differed by up to five times, the brightest 0.1 %
  (`percentile` 99.9) of each, at the level that gave each the look of its old result, came to 0.0018–0.0030:
  so `level` 0.0024 put them all within about a quarter of that, and one stretch then gave each about the
  brightness it was tuned for.
- A workflow is copied for another target and keeps its star stretch: with this step before it, that stretch
  holds.

## Gotchas

- A stars image is mostly black: the level of the brightest 0.1 % is that of the stars. A lower `percentile`
  measures the black between them, which says nothing.
- The factor is in the status line (× 4.0 means the stars came in at a quarter of the level). Tune the look
  with the stretch after it, or with `level` once; the point is that the number then holds from image to image.
- Fewer stars in the field (a narrow field, a high galactic latitude) give a lower 99.9 % level for the same
  brightness of each star, and so a bigger factor: check the stars on the blend.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. The app's own arithmetic. Not part of the standard
blocks, which stop before the stars are separated; `fasterism-workflows` puts it before the stars' stretch in
a first draft.
