---
tool: tool_app_lightnessmask
title: Lightness mask
summary: The brightness of an image as a greyscale mask: white where it is bright, or inverted, white where it is dark.
tier: short
stage: nonlinear
distribution: app
reviewed: false
sources:
  - server/worker/ops_tools.py
  - shared/src/tool/custom.ts
  - shared/src/execution/linearity.ts
---

## What it does

Gives the lightness (CIE L\*) of the image as a single-channel image from 0 to 1, for the "Mask" input of
another step. `invert` turns it round.

## Use it when

- Sharpening, saturation or contrast should grow with signal and leave the noisy background alone.
- Noise reduction or a darkening curve should act on the background and spare the subject: the same mask,
  inverted.

## Gotchas

- Make it from a stretched image: from a linear one it is nearly black. To mask a linear step, branch the
  image, stretch the branch (the Auto stretch block) and make the mask from that.
- Stars are bright in it too: make it from the starless image where they should not be.
- It is rarely white anywhere but star cores, so settings tuned without it look weak through it: brighten the
  mask with Curves, or raise the amount.
- When only one of the steps it feeds wants it the other way round, leave `invert` off and turn on that step's
  "Invert mask".

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. The result counts as stretched (a mask is shown as it
is). Shape it on its way with Curves, Gaussian blur or Pixel math.
