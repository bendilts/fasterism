---
tool: tool_siril_ght
title: Generalised hyperbolic stretch
summary: Siril's shaped stretches placed by hand (ght, modasinh and their inverses) and its black-point move (linstretch).
tier: full
stage: either
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/stretching.html
  - https://siril.org/tutorials/ghs/
  - Siril 1.4.4, the help of its commands ght, invght, modasinh, invmodasinh, linstretch, and runs of them on known pixels
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/tool/ghs.ts
---

## What it does

Puts every value through a curve that is steepest at one level, the symmetry point, so contrast is added where
it is placed and taken from elsewhere. Siril's `ght` shapes it with five numbers: strength (`-D=`), intensity
(`-B=`), the symmetry point (`-SP=`) and the two levels beyond which the curve runs straight (`-LP=`, `-HP=`).
The same step runs `modasinh` (an arcsinh curve, no intensity), either one backwards (`invght`,
`invmodasinh`), or `linstretch`, a black point with nothing bent.

## Use it when

- The first stretch of a linear image is to bring out faint signal just above the sky without bloating stars.
- A stretched image needs contrast in one brightness range.
- The black point is to be set without bending anything (`linstretch`), or colour should survive the stretch
  (a luminance colour model stretches the luminance and keeps each pixel's colour ratios).

## Don't use it when

- An automatic result is wanted with nothing to tune: Auto stretch (`tool_siril_autostretch`) or the standard
  Auto stretch block.
- The background still has a gradient or a cast: a focused stretch magnifies it.

## Where it goes

The first stretch of linear, gradient-free, colour-calibrated data, usually as two or three steps in a row: a
black point, a stretch, a contrast pass. On the starless image where the stars are processed apart.

## Settings that matter

- `stretch`: `ght` (the default), `modasinh`, or `linstretch` for a black point alone.
- `symmetryPoint` (Symmetry point (SP)): for a first stretch, just below the sky's histogram peak, a small
  number that is never 0 and must come from this image. For contrast, inside the range that should gain it.
  Values just below it are lifted with it, and only those far below fall: a contrast pass darkens the sky
  only with its symmetry point at several times the sky (`fixes/stretch.md`).
- `strength` (Stretch strength (D)): 0 is none; it ends at 10. Raise it until the subject shows, not until it
  is bright.
- `intensity` (Intensity near the symmetry point (B)): high for the first stretch (Siril's tutorial starts at
  15; about 6 and more keeps stars small), 2 to 6 for later passes. From 0 to 15.
- `highlightsLinearFrom` (HP): below 1 straightens the top of the curve; lower it when stars grow or cores
  flatten. `shadowsLinearTo` (LP) does the same at the dark end.
- `colourModel`: `even` or `human` (luminance) for the first stretch of a colour image, `even` for a
  narrowband palette; `independent` stretches each channel alone and pales colour; `sat` stretches saturation.
  `clipMode` (`rgbblend` by default) says what a luminance model does above white.
- `channels`: `all`, or `R`, `G`, `B`, `RG`, `RB`, `GB` to stretch only those.
- `autoStretch` with `targetBackground` (Automatic stretch): the app finds the symmetry point at the sky and
  the strength that takes the sky to the target, each time the step runs. `autoBlackPoint` does the same for
  `linstretch`'s black point. The status line says what was found ("symmetry point … (the sky), strength …:
  the sky to 0.25", "black point …, 2.8 σ below the sky").

## What to expect

A first stretch at high intensity looks flat and grey in the midtones by design; a gentler second pass or a
curve adds contrast. Check by numbers (`measure`, and the guide `stretch`).

## Gotchas

- Settings carried over from another image are wrong for this one.
- Each channel alone (`independent`) at high intensity washes colour out: the channels' levels land close
  together. Seen on an SHO master, where a luminance model kept several times the saturation.
- A black point above the sky's low end crushes the faint outskirts.

## Alternatives

Arcsinh stretch (`tool_siril_asinh`): colour-keeping in two numbers. Auto generalised hyperbolic stretch
(`tool_siril_autoghs`): this curve placed by Siril. Histogram transformation (`tool_siril_mtf`) for Siril's
midtones transfer. Curves (`tool_app_curves`) for contrast on stretched data.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. Optional `in_stars` and `out_stars`: the
stars separated from the image, given the curve the image is given (with the numbers it found from the image),
so that screened back onto the result they are what the curve makes of the image with its stars; feed each
stretch's `out_stars` to the next one's `in_stars` and the last to a screen blend. `starsLuminance` (shown while
stars arrive) keeps their colour. Not for a step run over a set. The step's editor draws the curve
over the histogram and the result live. Where Siril applies a setting otherwise than asked, the step does what
Siril does and says so:

- a luminance of only some channels is weighted evenly (`human` becomes `even`);
- `linstretch` has no luminance model and no inverse: it stretches each chosen channel, or the saturation;
- `sat` takes every channel (`channels` is not shown with it);
- `autoStretch` is not for `inverse` or `sat`. Where the sky needs a strength above 10 it stops at 10, and its
  status line says the sky is still short of the target (lower the target, or stretch in two steps). A
  stars-only image has no sky for it to aim at: give the stars to the stretch of the starless image on
  `in_stars` instead.
- with stars on `in_stars`, a luminance model with `clipMode` `globalrescale` fails: its scale is the brightest
  pixel of the result, which the stars change, so it is no one curve for both.

The output counts as stretched unless the strength is 0 or the stretch is `linstretch`.
