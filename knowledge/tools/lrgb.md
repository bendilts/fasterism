---
tool: tool_siril_lrgb
title: LRGB combination
summary: Puts a luminance image onto a colour image (or onto three channel images): detail from L, colour from RGB; stretched inputs.
tier: full
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/rgbcomp.html
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/spcc.html
  - Siril 1.4.4, the help of its commands rgbcomp
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/execution/linearity.ts
---

## What it does

Replaces the brightness of a colour image with a separately processed luminance image and keeps the colour.
The colour comes from one colour image, or from greyscale images given as R, G and B (a channel left
unconnected is black). It is Siril's
composition with a luminance layer.

## Use it when

- A luminance master (an L filter, or a synthetic luminance) carries more depth or sharper detail than the
  colour channels.
- Hα or another deep channel is to lead the picture's detail over an RGB colour image.

## Don't use it when

- The images are linear: a luminance swap is a perceptual operation, and the step refuses known-linear inputs.
  Calibrate colour on the linear RGB, stretch both, then combine.
- L has little more integration than a colour channel, or worse seeing: it then adds nothing and bleaches
  colour. For star fields and clusters, where colour is the subject, leave it out.

## Where it goes

After both images are stretched, among the contrast and colour work. Siril's own advice for LRGB is to
calibrate colour on RGB alone and add L after the stretch.

## Settings that matter

- `kL` (Weight L): a factor on the luminance before combining. A luminance brighter than the colour image's
  own lightness washes the colour out: bring it down, or better, match the two first (below).
- `kR`, `kG`, `kB` (Weight R, G, B): only for colour given as three images on the channel ports.

## What to expect

The detail and noise of L with the hues of the colour image. Colour usually looks weaker than in the RGB alone
and wants a saturation step after.

## Gotchas

- L and colour must be registered and the same size: process L from a master that shared the channels'
  reference and crop.
- Match brightness first. A common way: stretch both so that their skies and midtones sit alike, or Linear
  match the luminance to a lightness image extracted from the colour image (Channel extraction,
  `tool_siril_split`, CIE L\*a\*b\*); that step warns about stretched input, which is meant here.
- Chroma noise of a thin RGB shows under a clean L: denoise the colour image harder than the luminance.
- Connect the colour as one image or as three, not both: the step stops, saying so.
- Siril's combination puts the luminance in as it is and keeps the colour image's saturation: there is no
  lightness or saturation curve inside it. A luminance to be brightened as part of the combination is a
  Histogram transformation (`tool_siril_mtf`, midtones below 0.5) on the image going to L, before it; a
  workflow from a program whose combination had a lightness setting needs that step to come out as bright
  (seen: a midtones of 0.386 left out, the sky after the combination at 0.083 for 0.126 and the whole image
  dark). Saturation afterwards with `satu`, measured: the colour of the faint parts is already as strong as
  the colour image's, which other programs' combinations weaken.
- So the faint sky keeps the colour image's full colour under a dark luminance: a sky bluer (or of whatever
  tint the colour image's sky has) than the bright parts suggest. Seen: a sky's blue against red 1.86 after the
  combination where another program's gave 1.17; a saturation boost after it (×1.45 over the whole image) made
  the sky deep blue. Neutralise the colour image's sky before the combination (`first-draft-quality`, check 6),
  and raise saturation through a mask that protects the sky, not over everything.

## Alternatives

Blend images (`tool_app_blend`) to mix L into each channel by a weighted sum, cruder but linear; Pixel math
for a formula. Skipping L altogether is a legitimate choice.

## In Fasterism

Ports: `in_l` (required), then either `in_rgb` (the colour image) or `in_r`, `in_g`, `in_b`; `out_image`. The
step's editor draws the combination live. Its output counts as stretched. A weight other than 1 is applied by
the app to a copy of that image before Siril combines. No standard block contains it: add it on the top level
after the colour image's and the luminance's stretches.
