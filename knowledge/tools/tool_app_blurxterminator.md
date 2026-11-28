---
tool: tool_app_blurxterminator
title: BlurXTerminator
summary: Neural-network deconvolution (RC Astro) for linear images: sharpens detail, tightens stars, repairs misshapen stars.
tier: full
stage: linear
distribution: third-party
vendor: RC Astro
license: paid
reviewed: false
sources:
  - https://www.rc-astro.com/software/bxt/
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - rc-astro bxt --json (the description of its parameters that RC Astro's command line tool 2.6.11 prints)
  - README-DEVS.md, the integration guide installed with RC Astro's command line tool
  - shared/src/tool/custom.ts
  - shared/src/tool/rcastro.ts
  - server/worker/ops_external.py
  - shared/src/workflow/standard.ts
---

## What it does

Deconvolves a linear image with a neural network that reads the blur from the stars in each part of the frame,
so the blur may vary across the field and nothing has to be measured first. It shrinks stars and sharpens
extended detail by separate amounts, and repairs limited coma, astigmatism, defocus, chromatic aberration and
guiding trails.

## Use it when

- A linear master is soft from seeing or guiding and has the signal to support sharpening.
- Stars are misshapen in the corners or differ in size between channels: `correct_only` alone.

## Don't use it when

- The image is stretched: the step refuses it. Deconvolution needs linear data.
- It was denoised or deconvolved already: the fine detail the network works from is gone.
- Stars are far oversampled (RC Astro: FWHM above about 6 to 8 pixels): bin by 2 first.
- The data is thin: nothing beats the signal-to-noise limit.

## Where it goes

Linear, early: after stacking, channel combination and gradient removal, before noise reduction and star
removal. RC Astro prefers the combined colour image to separate channels, and suggests a `correct_only` pass
before colour calibration with the sharpening pass after; one pass after calibration is the common shortcut.
Narrowband channels are deconvolved each on its own, before strong mixing.

## Settings that matter

- `correct_only` (Correct only): repairs star shapes without sharpening.
- `sharpen_stars` (Sharpen stars): how much star diameter shrinks. Start at 0.5; back off when dark rings
  appear.
- `adjust_star_halos` (Adjust star halos): raise to soften stars, keep their colour and cure dark rings. Leave
  at 0 until a ring shows.
- `sharpen_nonstellar` (Sharpen nonstellar): the share of the blur removed from extended detail. Start at 0.5;
  lower it on noisy data.
- `auto_nonstellar_psf`, `nonstellar_diameter` (Automatic PSF, PSF diameter): automatic reads the blur from
  the stars. With few or no stars (a starless image, a sparse field) it can over-sharpen smooth areas: turn it
  off and give the star FWHM in pixels, as Measure PSF (`tool_app_measurepsf`) reports it. A made-up diameter
  is no longer deconvolution.

## What to expect

Rounder, smaller stars with their colour, and finer structure in bright regions, without ringing or invented
texture in faint ones. Seconds on a graphics processor.

## Gotchas

- Blank patches round bright stars come from clipped cores: sharpening concentrates light.
- Correcting coma can move star centres a little; a plate solution made before may want redoing if exactness
  matters.
- A second full pass looks sharper and is no longer honest.
- The step fails with a plain message when the command line tool is not installed, or not licensed for this
  product.

## Alternatives

Deconvolution (`tool_siril_rl`), Siril's own: free, classical, one blur for the whole frame, more tuning, no
repair of aberrations. Do not run both.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The app runs `rc-astro bxt` on a copy
and stores the result in 32 bits. RC Astro's manual says nothing of masks: leave `in_mask` empty.
`lunar_planetary` turns the star controls off. The step previews on a crop: place it on stars, which the
automatic PSF is measured from. The standard Linear channel and Linear colour blocks run it after gradient
removal (Linear colour: after colour calibration too), before NoiseXTerminator, with both sharpening amounts
at 0.5 and shown on the block. Without the tool or its licence the step fails naming the Siril variants
(`standard_linear_channel_siril`, `standard_linear_colour_siril`), which deconvolve with Siril's
Richardson-Lucy instead: far less sharpening (measured on a master of three subs: star FWHM down about 4%
there, about 40% here).

## Getting it

Checked on rc-astro.com on 2026-11-27; prices change. A permanent licence is $99.95, or $189.85 for the
"Stand-Alone Bundle" with NoiseXTerminator and StarXTerminator; a free trial is offered and recommended before
buying. The app uses the stand-alone command line tool (`rc-astro`): install it with RC Astro's installer and
activate it with the code from the RC Astro account (`rc-astro license <code>`). It needs a processor with AVX
and, on a Mac, macOS 14 or later, where the graphics processor is used automatically. The app finds it on the
PATH or where the installer puts it; Settings › Siril, "Check", says whether it did and whether the product is
licensed.
