---
tool: tool_app_backgroundmask
title: Background mask
summary: A soft mask that is white on plain sky and black on the subject and a margin round it, made from a starless linear image.
tier: short
stage: linear
distribution: app
reviewed: false
sources:
  - server/worker/ops_tools.py
  - shared/src/tool/custom.ts
  - shared/src/execution/linearity.ts
---

## What it does

Finds the subject on a starless image (what rises more than `threshold` sigma above a smooth fit of the sky;
patches smaller than `smallest` are dropped) and draws a mask that is 0 on it and for `margin` pixels round
it, then rises smoothly to 1 over `feather` pixels. Its values are continuous, so a curve through it does not
band.

## Use it when

- The sky alone is to be darkened, denoised or neutralized after the stretch, leaving the subject as it is.
- A step should act on the subject only: that step's "Invert mask" on.

## Gotchas

- Feed it a starless, linear image; stars would count as subject.
- The status line says how much of the image is subject. Too little on a frame full of nebulosity: lower
  `threshold`. Too much on a small galaxy: a gradient is being taken for subject (remove it first, or raise
  `threshold`).
- A target that fills the frame leaves no sky to fit: the mask is then meaningless.
- `smallest` (1 % by default, 0.5 % on steps made before): small islands of "subject" in a mask that a
  spline's samples go round let it interpolate a strong gradient over them. Seen: the faint glow a gradient
  step left round two small knots made such islands in the Hα mask another channel was given, and the SII spline
  rose over them and took their SII glow (cyan there in the final); at 1 % they went. A small but bright real
  subject is still kept out of a Background model's samples by their tolerance; lower `smallest` where the mask
  itself is to protect a small galaxy from a step.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. The result counts as stretched (a mask is shown as it
is); a stretched input draws a warning. The app's own arithmetic.
