---
tool: tool_siril_satu
title: Saturation
summary: Siril's satu: the HSL saturation of the pixels above a background threshold multiplied up or down, for all hues or one range.
tier: full
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/colors.html
  - Siril 1.4.4, the help of its commands satu, and its output for known pixels
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/execution/linearity.ts
---

## What it does

Takes each pixel to hue, saturation and lightness (HSL) and multiplies the saturation by 1 + amount, kept
between 0 and 1. Only pixels whose lightness is above a threshold change: the background factor times the
median plus the standard deviation of the green channel. It can be confined to one of six ranges of hue,
which have hard edges.

## Use it when

- A stretched image looks pale: stretching and contrast work both weaken colour.
- One family of colours lags (the blue of reflection nebulae, the red of hydrogen): a hue range.

## Don't use it when

- The colour is wrong, not weak: saturation magnifies a cast. Calibrate, or fix the palette.
- The image is linear: the convention is to saturate after the stretch, and the step warns.

## Where it goes

Late, after the stretch and after contrast, before final noise reduction. On the starless image where stars
are apart, so that stars do not turn garish with the nebula.

## Settings that matter

- `amount` (Amount): 1 doubles the saturation, 0 does nothing, −1 makes the pixels grey. Siril's advice is to
  go in small steps and repeat; 0.25 is the default.
- `backgroundFactor` (Background factor): 1 protects the sky; raise it when colour mottle appears in the
  background, 0 changes every pixel.
- `hueRange` (Hue range): `all`, or `pinkToOrange` (346° to 20°), `orangeToYellow` (21° to 60°),
  `yellowToCyan` (61° to 200°), `cyan` (170° to 200°), `cyanToMagenta` (201° to 280°), `magentaToPink`
  (281° to 345°). Hues between two ranges (20° to 21°, 60° to 61°) are in none.

## What to expect

Instant. Stronger colour where there is signal. Pushed far, bright areas posterize and noise turns into
coloured grain.

## Gotchas

- A star whose core clipped has no colour left to saturate; colour then lives only in its halo.
- The threshold goes by the green channel's median: on an image that is mostly bright nebula it protects too
  much, on one that is mostly sky too little. Look at the sky after.
- The hard edges of a hue range can show as a seam in a smooth gradient of colour.
- On a single-channel image the step stops, saying it needs colour.

## Alternatives

Curves (`tool_app_curves`) on one channel for a cast; a mask (`tool_app_lightnessmask`) to confine it further
than its threshold does; Generalised hyperbolic stretch (`tool_siril_ght`) with its saturation colour model to
stretch the saturation itself.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step's editor shows its result
live beside it, worked out as Siril works it out, and says the threshold it found. With `amount` at 0 the image
passes through untouched.
