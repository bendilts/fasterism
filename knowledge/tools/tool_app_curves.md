---
tool: tool_app_curves
title: Curves
summary: Siril's Curves dialog, run as pm: one tone curve through points, on the channels switched on; stretched images only.
tier: full
stage: nonlinear
distribution: app
reviewed: false
sources:
  - shared/src/tool/custom.ts
  - shared/src/tool/curves.ts
  - shared/src/tool/curvesscript.ts
  - shared/src/execution/linearity.ts
  - https://siril.readthedocs.io/en/stable/processing/curves.html
---

## What it does

Siril's Curves dialog as a step: one curve, input level along the bottom, output level up the side, through
points the user places; it is applied to red, green and blue, or to the ones switched on, the others left as
they arrive. Below the first point the curve stays at that point's height and above the last at the last
one's. A curve left as the straight diagonal changes nothing. The dialog has no command, so the step writes
the curve out as one Pixel math expression and runs Siril's `pm`: the same curve, exactly.

## Use it when

- A stretched image needs contrast: a gentle S (the dark part lowered, the bright part raised).
- The sky should be darker without touching the subject: the low end pulled down, through a mask that is
  white on sky.
- One channel is off after a palette combination or a stretch: that channel alone (the others switched off)
  bent a little at the levels where the cast shows.
- A black or white point by eye on a stretched image: the end point moved in.

## Don't use it when

- The image is linear: the step refuses it. Stretch first.
- Colour was calibrated and only some channels would be bent: that discards the balance.
- The aim is more colour: Saturation (`tool_siril_satu`) does that; a curve on all channels changes
  saturation only as a side effect of contrast.

## Where it goes

After the stretch, as one of the finishing steps on the top level of a workflow: contrast first, then
saturation, since contrast work weakens colour.

## Settings that matter

- `points`: the curve, a list `[{ "x": 0, "y": 0 }, …, { "x": 1, "y": 1 }]` in increasing x, each from 0 to
  1, at least two and up to 100. The ends may move in (x of the first above 0, of the last below 1).
- `interpolation`: `"spline"` (default; natural cubic spline, smooth through every point, cut off at 0 and 1
  where it swings past them) or `"linear"` (straight lines, a corner at each point).
- `red`, `green`, `blue`: whether each channel takes the curve (all `true` by default). A greyscale image's
  one channel always does.

## What to expect

Instant on screen; one `pm` run when generated (with some channels off: the image split, a `pm` for each
channel and the channels put back together). A good curve is small: two or three points moved a few
percent, the ends left at (0, 0) and (1, 1).

## Gotchas

- A spline through points close together in x swings hard between them, clipping to black or white there:
  spread the points, or use `"linear"`.
- A curve pulled down at the dark end crushes the sky to black once it reaches 0: the Clip readout under the
  graph says how much it cuts.
- Bending all three channels strongly also changes how saturated colours look.

## Alternatives

Generalised hyperbolic stretch (`tool_siril_ght`) for contrast placed at one level with protected ends;
Histogram transformation (`tool_siril_mtf`) for black, midtones and white alone; Saturation
(`tool_siril_satu`) for colour; Local contrast (`tool_siril_clahe`) for contrast that adapts to each part of
the picture.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. Optional `in_stars` and `out_stars`: the
stars separated from the image, given the curve the image is given (with the numbers it found from the image),
so that screened back onto the result they are what the curve makes of the image with its stars; feed each
stretch's `out_stars` to the next one's `in_stars` and the last to a screen blend. `starsLuminance` (shown while
stars arrive) keeps their colour. Not for a step run over a set. The step body is Siril's dialog: the
graph over the histogram of the image arriving (zoom 1 to 100, logarithmic scale, grid), the R, G and B
switches, the interpolation, the chosen point by its ID with its X and Y, the Clip (%) of the shadows and
highlights, Preview and Reset, and a live picture of the result. A known-linear image cannot be connected.
The output counts as stretched once the curve is not the straight diagonal.
