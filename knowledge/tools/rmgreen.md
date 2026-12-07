---
tool: tool_siril_rmgreen
title: Remove green noise
summary: Takes out the green that red and blue do not account for: the cast of an SHO palette, green noise in a broadband sky.
tier: full
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/colors.html
  - https://siril.org/tutorials/ghs/
  - Siril 1.4.4, the help of its commands rmgreen
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Lowers the green channel of every pixel to a level that red and blue justify, and leaves pixels alone whose
green is already at or below it. Deep-sky objects have almost no green of their own, so green that stands
above the other two is taken for noise or for a palette's side effect.

## Use it when

- An SHO combination is green wherever hydrogen dominates: this is the palette's main control.
- A calibrated broadband image still has green mottle in its background.
- Narrowband stars are magenta: Invert, Remove green noise, Invert again turns the green remover on magenta.

## Don't use it when

- Green is real: comets, some planetary nebulae, and an HOO palette, whose teal is partly green.
- The image has a cast because it was never calibrated or its sky never neutralized: that is the wrong cure
  and, by Siril's documentation, destroys the colour.
- Two channels of the image are the same master (an HSS or HHS palette): there is no green cast to take out,
  and it would only tint.

## Where it goes

On the combined, stretched image: Siril's documentation designs it for stretched data. On the starless image
where stars are apart. For broadband data only after colour calibration, and usually not at all.

It judges green by red and blue, so the channels must be near balance when it runs: neutralized while
linear, or each stretched to the same sky level. It tints a grey sky a little magenta (it takes the green
half of the sky's noise down and, keeping lightness, lifts red and blue; 4 to 5 % at an amount of 0.3 on a
narrowband palette): where that shows, correct it with a stretch of the channels, not with a Background
neutralization of the stretched image, which is a linear image's tool.

## Settings that matter

- `type` (Protection type, Siril's 0 to 3): `averageNeutral` limits green to the mean of red and blue, the
  usual choice; `maximumNeutral` limits it to the larger of the two and removes less. The two mask types,
  `maximumMask` and `additiveMask`, scale green down by how dark red and blue are.
- `amount` (Amount, every type): 1 is the full effect, 0 none. For the mask types it is Siril's own amount.
  Siril applies the neutral types in full whatever it is told, so for those the step keeps this share of
  Siril's result and the image as it arrived for the rest, evenly over the image. For SHO, where full strength
  flattens the hydrogen into the other channels, practitioners commonly use roughly a half to four fifths
  (habit, not documented), judged by eye. No separate step is needed for a part of the effect.
- `preserveLightness` (Preserve lightness): on keeps each pixel's brightness, so that removing green does not
  darken the nebula. Siril recommends leaving it on.

## What to expect

Instant. Gold and blue appear in an SHO image once green is cut; the sky loses its green speckle. Too much
shows as a magenta cast in the background and magenta stars.

## Gotchas

- Magenta after it: too much, or the wrong protection. Lower `amount` before anything else.
- Average neutral limits green to the mean of red and blue, so where green is the brightest it is set by them:
  the balance between blue and green then varies less across the subject than before (on one SHO nebula the
  spread of blue against green in the core halved), green-heavy highlights lose more green (a mint cap turns
  cream) and a cloud where red is far below blue keeps its green (teal). An amount below 1 trades one against
  the other; no amount moves both. Measure the regions that matter (`measure`, or the step's live picture) and
  say which way the user's taste goes. Where the cream highlights matter more, maximum neutral (green limited to
the larger of red and blue) keeps more green in them and in the blue cloud alike; where the teal cloud matters
more, average neutral at 1 and then a `satu` step on the cyan range (Siril's hue ranges) lowers that cloud's
saturation without touching the highlights' hue. Neither brings back the variation the clamp took out; less
`amount` keeps more of it, with more green everywhere.
- Under a mask that is dark on the sky it spares the very background noise it is often wanted for.
- For the magenta trick, only the Remove green noise step may carry a mask; both Invert steps must be
  unmasked, or the image is left partly negative.
- On a single-channel image the step stops, saying it needs colour.

## Alternatives

A lower green weight in Channel combination (`tool_siril_rgbcomp`), which acts on the whole channel, signal
and all; a Pixel math remix of the palette; Spectrophotometric colour calibration for HOO. Colour calibration,
not this, for a broadband cast.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step's editor draws the result
live, with the mask applied and the amount followed for every type. The amount is given to Siril for the
two mask types; for the neutral types the result is blended with the image arriving by the amount, multiplied
with the mask where one is connected (`amount` 0.5 under a mask of 0.6 keeps 30 % of the change there). Any
type at `amount` 0 passes the image through untouched. `preserveLightness` off is Siril's `-nopreserve`. Either
kind of image can be connected; nothing warns about a linear one.
