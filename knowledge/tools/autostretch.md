---
tool: tool_siril_autostretch
title: Auto stretch
summary: The stretch Siril's own display makes, applied to the pixels: black a few sigma under the sky peak, the peak to a target level.
tier: full
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/stretching.html
  - https://siril.org/tutorials/ghs/
  - Siril 1.4.4, the help of its commands autostretch
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Works out a midtones stretch from the image itself and applies it: the black point goes a few sigma below the
histogram's main peak (the sky) and the peak is taken to a target brightness. It is what a display stretch
shows, made permanent.

## Use it when

- A stretched picture is wanted with nothing to tune: a first look, a quick result, an image for a mask.

## Don't use it when

- The picture is the final one and the stars matter: this stretch lifts star wings and pales star colour more
  than a placed stretch does. Siril's documentation calls it rarely advisable as it is.
- A gradient or cast is still in the image: both are magnified.

## Where it goes

After all linear work. Everything that needs linear data must come before it.

## Settings that matter

- `linked` (One stretch for all channels): on keeps the colour balance. Off stretches each channel by its own
  statistics, which neutralizes a cast and destroys a calibrated white balance: only for an image whose
  colours are not calibrated, such as a fresh narrowband combination.
- `targetBackground` (Target background): how bright the sky ends. 0.25 is a bright, flat look that shows
  everything; a target near 0.1 is closer to a finished picture's sky.
- `shadowsClip` (Shadows clipping): where black goes, in sigma from the peak. −2.8 keeps nearly all of the
  sky's noise above black; closer to 0 clips more of it.

## What to expect

An evenly bright image with the sky at the target. Stars are large and many are white. An image denoised first
gets a harder stretch than the same image with its noise, because the black point follows the (now narrower)
sky.

## Gotchas

- Unlinked after colour calibration undoes the calibration; Siril's own help says not to.
- The result depends on what is in the frame: crop first, or dark borders and stacking edges pull the
  statistics.
- On a starless image the peak is still the sky and the stretch behaves. A stars-only image has no sky: the
  statistics are those of the residue between the stars, which is stretched to grey while the stars blow out
  (seen on a synthetic stars image in Siril 1.4.4). Stretch a stars image with typed settings or the Auto
  generalised hyperbolic stretch instead.

## Alternatives

The standard Auto stretch block (`standard_auto_stretch`): the app's own version of the same recipe, whose
parameters can be taken from one image and applied to several. Auto generalised hyperbolic stretch
(`tool_siril_autoghs`): automatic and kinder to stars. Generalised hyperbolic stretch (`tool_siril_ght`) with
`autoStretch` for a placed curve that still finds itself.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. Optional `in_stars` and `out_stars`: the
stars separated from the image, given the curve the image is given (with the numbers it found from the image),
so that screened back onto the result they are what the curve makes of the image with its stars; feed each
stretch's `out_stars` to the next one's `in_stars` and the last to a screen blend. `starsLuminance` (shown while
stars arrive) keeps their colour. Not for a step run over a set. The step previews on the whole image
reduced. Its output always counts as stretched. The stars on `in_stars` are given the curve Siril says it applied to
the image (as `mtf` with the numbers Siril printed, to six decimals). Run over a set, every image gets its own stretch from its own
statistics: images that must keep their relative brightness need one Histogram transformation (`tool_siril_mtf`)
with fixed numbers instead (its Auto stretch button starts them from one image).
