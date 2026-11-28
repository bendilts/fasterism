---
tool: tool_app_linearfit
title: Linear match (robust)
summary: Brings an image to the levels of a reference by a line of least absolute deviation, which noise does not flatten.
tier: short
stage: linear
distribution: app
reviewed: false
sources:
  - server/worker/ops_linearfit.py
  - shared/src/tool/custom.ts
---

## What it does

Fits reference = a + b × image, pixel against pixel, over the pixels that are inside the limits in both, and
applies it. The line is the one of least absolute deviation (Numerical Recipes' `medfit`), so it follows the bulk
of the pixels.

## Use it when

- Narrowband masters are to be combined: OIII and SII matched to Hα, so that one stretch of the combined image
  suits all three. On a faint master, mostly sky, Linear match's least-squares line is pulled flat by the
  noise of the image (its slope can come out a third of this one's), and the channel ends weak in the palette.

## Gotchas

- Image and reference must be registered to one grid. Masters from Channel blocks that share a reference are.
- Take the gradients out of both first: a gradient left in one of them tilts the line.
- Never before colour calibration of broadband channels.
- For linear images, both of them (the step warns otherwise).
- The slope is decided by the bulk of the pixels, which on a narrowband master is sky. The status line gives,
  beside each line, the slope of the same fit on the subject alone, and says "the line is decided by the sky"
  where the two differ by more than half again: the channel's share then moves with whatever the gradient step
  left in the sky's faint structure. Seen: OIII's slope 1.76 with one gradient correction of a pair of masters,
  2.46 with another, while the fit on the subject alone gave 0.64 and 0.66; the palette went from mint to
  blue-white. No fit that is stable that way gives the whole-frame convention, so after a gradient change
  check the balance by region (`first-draft-quality`, check 3) and set a share by eye where it moved.

## In Fasterism

Ports: `in_image` (one image or a set), `in_reference` (required; one channel serves every channel of a colour
image), `out_image`. The status line says each channel's line. The app's own arithmetic.
