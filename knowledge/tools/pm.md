---
tool: tool_siril_pm
title: Pixel math
summary: Siril's PixelMath, a formula per pixel over up to ten images: mixes, differences, palettes, masks, stars put back.
tier: full
stage: either
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/pixelmath.html
  - Siril 1.4.4, its pm command on images of known pixels
  - shared/src/tool/sirilpm.ts
  - shared/src/tool/sirilpm-evaluate.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/workflow/standard.ts
---

## What it does

Runs Siril's `pm`: every pixel of the result is a formula of the images I1 … I10 at that pixel, I1 being the
image on `in_image` and I2 … I10 the images on ports of their own. One formula gives every channel (each image
standing for its own channel, a greyscale image giving its one channel to all), or red, green and blue each
have one. Parameters (`k=0.35, f=0.8`) are names put into the formulas as their values.

## Use it when

- Two images are to be joined in a way a blend does not cover: a gradient model taken out, Hα added to red
  only where it stands above its sky, a difference.
- A palette is to be made of narrowband masters, a channel each with its own formula (`singleExpression` off).
- A mask is to be made of a condition or two masks combined: `iif(I1 - 0.25, 1, 0)`, `max(I1, I2)`, `I1 * ~I2`.

## Don't use it when

- A weighted sum or a screen of whole images is all that is wanted: Blend images (`tool_app_blend`) is simpler
  and draws the weights as sliders.
- Channels are only to be assigned: Channel combination (`tool_siril_rgbcomp`).

## Where it goes

Anywhere. What it gives is of unknown kind to the app (neither linear nor stretched), so the steps after are
not checked: keep track by hand.

## Settings that matter

- `expression` (RGB/K expression): the formula of the whole result while `singleExpression` is on.
- `singleExpression` (Use single RGB/K expression) with `expressionRed`, `expressionGreen`, `expressionBlue`:
  off, each channel has its formula, and the result is a colour image. Each must name at least one image.
- `parameters` (Parameters): `name=value` separated by commas, put into the formulas as text where the name
  stands alone between operators. A value with an operator in it is best bracketed. Parameters whose value is a
  number are what a composite can show as sliders.
- `rescale` with `rescaleLow`, `rescaleHigh` (Rescale): maps the result from its least to its greatest sample,
  over all channels, onto that range. Only for masks and differences: one hot pixel sets the range.

## What to expect

The step checks the formula as it is typed, as Siril will read it, and draws the result live, statistics
included, as Siril works it out.

## Gotchas

- The language is Siril's: `+ - * / % ^`, comparisons, `&&`, `||`, `!`, `~x` (1 − x), `iif(c, a, b)`, `min(x,
  y)`, `max(x, y)`, `mtf(m, x)`, `pow`, `sqrt`, `exp`, `ln`, `log`, the trigonometric and hyperbolic functions,
  `floor`, `ceil`, `trunc`, `sign`, `fac`, `ncr`, `npr`, `pi`, `e`; and of a whole image `med(I1)`, `mean`,
  `min`, `max`, `sdev`, `mad`, `adev`, `bwmv`, `noise`, `width`, `height`. Names are case-sensitive.
- `iif` takes its first value where the condition is above 0, not where it is other than 0; `x/0` is 1.
- `^` goes from the left (`2^3^2` is 64) and a sign in front binds tighter than it (`-2^2` is 4).
- Siril puts the statistics into the formula as text, from the left, and stops at the first other
  `function(name)` it meets: in `sqrt(I1) * med(I1)` the median never goes in and the step fails. Put the
  statistics first, or write `sqrt((I1))`.
- The images must be of one size. A result whose samples go above 2 is taken by the app to be in camera units
  and divided by 65535 (a Siril step after it reads it undivided); what is no number becomes 0. The live picture
  says both.

## Alternatives

Blend images for sums and screens; Colour correction matrix (`tool_siril_ccm`) for a fixed mix of the three
channels of one image; Curves and the stretches for anything that is a curve.

## In Fasterism

Ports: `in_image` (I1, one image or a set), optional `in_i2` … `in_i10` (the canvas shows those in use and one
more), optional `in_mask`, `out_image`. The standard Starless gradient removal block uses `I1 - I2 + I3`, with
the starless copy on I2 and the same copy flattened on I3. For a palette tuned by its result, put the formula
in a composite, show its parameters on the composite as sliders (`promote` with `parameter`) and an Image to
display with `live` on (`app-steps`).
