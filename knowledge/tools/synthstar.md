---
tool: tool_siril_synthstar
title: Synthetic stars
summary: Draws every detected star anew as a perfectly round one: a stars-only image to put onto a starless image.
tier: short
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/stars/resynthesis.html
  - Siril 1.4.4, the help of its commands synthstar
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Detects the stars of the image, measures each one's brightness, width and colour, and draws a new image that
holds only round, clean stars with those measurements. The nebula is not in it: the result is a star layer.

## Use it when

- Stars are badly distorted (coma, trailing, tilt) beyond what deconvolution repairs, and honest-looking round
  stars are preferred to the real misshapen ones.

## Gotchas

- Run it on the linear image: Siril says the result is best before stretching, and the profiles it fits are
  those of linear stars.
- The output replaces the stars; it must be combined with a starless version of the same image (Star removal,
  then Blend images).
- Only what the star finder detects is redrawn: faint stars are simply missing, and a small galaxy or a bright
  knot can be redrawn as a star.
- The stars are synthetic: say so to the user.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image` (the stars). The step previews on a crop. A typical chain:
this step and Star removal both from the linear image, each result stretched, then Blend images "Screen" of
the starless image and these stars.
