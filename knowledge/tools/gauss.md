---
tool: tool_siril_gauss
title: Gaussian blur
summary: Blurs the image by a Gaussian of a given width: for feathering masks and making smooth versions of an image, not for noise.
tier: short
stage: either
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands gauss
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Replaces every pixel by a weighted mean of its surroundings, the weights falling off as a Gaussian of `sigma`
pixels. Everything finer than about that width is smeared out.

## Use it when

- A mask has hard edges: blur it so that the masked step leaves no outline. A small sigma for star masks, a
  much larger one for nebula masks.
- A smooth, large-scale version of an image is needed inside a formula or a blend (a soft glow, a background
  estimate).
- Stars in a stars-only image should be softened a little before they are put back.

## Gotchas

- It blurs detail and noise alike: as noise reduction on a picture it only makes it soft.
- Blurring a star mask greys its small stars; grow them first (a Minimum/maximum filter, or a lower threshold in Pixel math) and then blur.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step previews on a crop. A mask
from Lightness mask or a stars image, through this step, into a step's "Mask" input is the usual chain; mask
and target must be the same size.
