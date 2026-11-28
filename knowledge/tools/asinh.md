---
tool: tool_siril_asinh
title: Arcsinh stretch
summary: Stretches by one factor per pixel for all three channels, so colour (star colour above all) survives; two numbers.
tier: full
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/stretching.html
  - Siril 1.4.4, the help of its commands asinh
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/execution/linearity.ts
---

## What it does

Multiplies the three channels of every pixel by the same factor, which is large for faint pixels and small for
bright ones, following a hyperbolic arcsine. Because the channels of a pixel keep their ratio, a red star
stays red while it brightens, where a per-channel stretch would push it towards white.

## Use it when

- Stars come out white or pastel from the other stretches.
- A broadband image should keep the colour that calibration measured, into the stretch.

## Don't use it when

- The background is not neutral and flat: colour is carried up with everything else, so a cast or gradient
  becomes vivid.
- The data is noisy in colour: chroma noise is preserved as faithfully as star colour.

## Where it goes

The first stretch of a linear, calibrated, gradient-free colour image. A mild curve or a second, gentle
stretch usually follows, since this one alone leaves the midtones low.

## Settings that matter

- `stretch` (Stretch): the strength, from 1 to 1000 (Siril's own typical range). Its effect is far from
  proportional to the number: find it on the step's live picture, not by a rule.
- `blackPoint` (Black point offset): taken off before the stretch. It has to come from the image: just below the sky,
  so the sky ends dark but not clipped.
- `human` (Luminance weighted as the eye sees, Siril's `-human`): the brightness that decides each pixel's
  factor is the eye's weighting of the channels, not their plain mean. On for true colour, off for a palette.

## What to expect

A darker, more saturated result than a midtones stretch at the same sky level, with coloured stars. Values
that would pass white are cut off: bright star cores still clip.

## Gotchas

- A black point above the darkest sky clips it to 0: check the share of pixels at 0.
- Colour noise in the background shows more than after other stretches; denoise colour before or after.
- Star removers trained on ordinary stretches leave more residue on arcsinh-stretched stars: separate stars
  while linear.

## Alternatives

Generalised hyperbolic stretch (`tool_siril_ght`) with a luminance colour model keeps colour the same way with
a placed curve and linear highlights; its `modasinh` is this curve with a symmetry point. Auto stretch
(`tool_siril_autostretch`) when colour is not the concern.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. Optional `in_stars` and `out_stars`: the
stars separated from the image, given the curve the image is given (with the numbers it found from the image),
so that screened back onto the result they are what the curve makes of the image with its stars; feed each
stretch's `out_stars` to the next one's `in_stars` and the last to a screen blend. `starsLuminance` (shown while
stars arrive) keeps their colour. Not for a step run over a set. The step's editor draws the result
live. Its output always counts as stretched. Siril's choice of what to do above white is left at its default:
the app passes none, since in Siril 1.4.4 the alternatives either clip the same or return the image unchanged.
