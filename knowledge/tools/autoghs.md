---
tool: tool_siril_autoghs
title: Auto generalised hyperbolic stretch
summary: A hyperbolic stretch whose symmetry point Siril finds at the sky; automatic, and gentler on stars than the display stretch.
tier: full
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands autoghs
  - https://siril.readthedocs.io/en/stable/processing/stretching.html
  - https://siril.org/tutorials/ghs/
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Applies a generalised hyperbolic stretch with its symmetry point placed by Siril: at the median of the image,
or a chosen number of sigma from it. The other numbers of the curve are settings with defaults that focus the
stretch tightly on the sky's brightness and keep the highlights straight.

## Use it when

- An automatic stretch is wanted that holds stars smaller than Auto stretch does.
- A reusable workflow needs a first stretch that fits whatever image arrives.
- A stars-only image is to be stretched before it is screened back: the symmetry point lands at the black
  between the stars, which stays dark, and `stretchFactor` sets how big and bright the stars return (seen at
  the defaults on a synthetic stars image: no star clipped).

## Don't use it when

- The sky should land on a chosen brightness: this step takes a stretch amount, not a target. The generalised
  hyperbolic stretch (`tool_siril_ght`) with `autoStretch` solves for a target.
- A gradient or cast remains.

## Where it goes

The first stretch, after all linear work. A contrast pass usually follows.

## Settings that matter

- `stretchFactor` (Stretch factor): how hard, on the same scale as the other hyperbolic stretch. Start from
  the default of 5, judge by the sky level of the result and change it in small steps.
- `shadowsClip` (Symmetry point, sigma from the median): 0 puts the symmetry point on the median, which in a
  deep-sky image is the sky. Negative values move it to the sky's dark side, positive ones above the sky,
  which holds the sky down and stretches what is brighter.
- `linked` (One symmetry point for all channels): on for calibrated colour.
- `localIntensity` (Local intensity): 13 focuses the stretch narrowly on the sky. Lower it when the midtones
  come out flat and grey.
- `highlightProtection` (Highlight protection): 0.7 keeps the top of the range straight, for stars; raise it
  towards 1 if the subject itself reaches that high and looks dull.

## What to expect

A darker, more contrasty result than Auto stretch at similar sky levels, with smaller stars. How bright the
sky ends depends on the image: measure it.

## Gotchas

- The same `stretchFactor` gives different results on different images; it is not a brightness.
- Unlinked, each channel gets its own symmetry point and the colour balance shifts.
- Very dark masters may need two passes; a second step of the plain hyperbolic stretch is easier to control
  than a larger factor here.

## Alternatives

Auto stretch (`tool_siril_autostretch`) for the plain display stretch; Generalised hyperbolic stretch with
`autoStretch` for a target sky level and a choice of colour mode; Arcsinh stretch (`tool_siril_asinh`) where
star colour is the point.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step previews on the whole image
reduced. `clipMode` (Siril's `-clipmode=`) says what is done with a pixel a luminance stretch takes above white (blending with the
per-channel stretch by default). The output always counts as stretched. It has no Stars ports: the symmetry point Siril finds (sometimes below 0)
cannot be given to another image; the Generalised hyperbolic stretch with `autoStretch` can carry stars. Siril's own argument is the stretch
amount D; the setting is ln(D + 1), so that it reads like the stretch factor of the other step.
