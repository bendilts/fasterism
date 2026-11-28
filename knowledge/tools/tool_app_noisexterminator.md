---
tool: tool_app_noisexterminator
title: NoiseXTerminator
summary: Neural-network noise reduction (RC Astro) for linear or stretched images, with colour and fine/coarse noise set apart.
tier: full
stage: either
distribution: third-party
vendor: RC Astro
license: paid
reviewed: false
sources:
  - https://www.rc-astro.com/software/nxt/
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - rc-astro nxt --json (the description of its parameters that RC Astro's command line tool 2.6.11 prints)
  - README-DEVS.md, the integration guide installed with RC Astro's command line tool
  - shared/src/tool/custom.ts
  - shared/src/tool/rcastro.ts
  - server/worker/ops_external.py
  - shared/src/workflow/standard.ts
---

## What it does

Removes a chosen fraction of the random noise from an image with a neural network trained on astronomical
data, leaving stars and structure in place. Linear and stretched images are both accepted. It can treat colour
noise apart from brightness noise, and fine grain apart from coarse blotches.

## Use it when

- A master is grainy after stacking and any deconvolution is already done.
- Colour mottle in the background is the complaint: separate colour from intensity and remove more colour.
- A stretch or a saturation boost has brought the noise back up: a second, lighter pass.

## Don't use it when

- BlurXTerminator is still to come: RC Astro asks for no noise reduction before it.
- The defect is not random noise: banding, walking noise and gradients are structure to it.
- The channels are not yet combined and could be: one pass on the colour image lets the network see every
  channel.

## Where it goes

After deconvolution, linear or stretched. "A light pass while linear, another after stretching" is forum
habit, not documented. Which side is better depends on the image: a linear pass can leave a blotchy background
that moving the step after the stretch cures, and on other images the linear pass is the cleaner; compare by
measurement. Denoised before an automatic stretch, an image gets a harder stretch.

## Settings that matter

- `denoise` (Denoise): the fraction of the noise removed. 0.9 is the default; 1 removes all of it and looks
  artificial.
- `enable_color_separation` with `denoise_intensity`, `denoise_color` (Intensity/colour separation): colour
  images only. Removing more colour noise than intensity noise is the usual use.
- `enable_frequency_separation` with `denoise_high_freq`, `denoise_low_freq` (Frequency separation): fine
  grain and coarse blotches set apart; use less on the coarse part where the subject has real large-scale
  variation (dust). `frequency_scale` is the size in pixels that divides the two.
- `iterations` (Iterations): 2 by default. More holds detail in very noisy areas at the cost of time.

With both separations on, the four `denoise_intensity_high_freq`, `denoise_intensity_low_freq`,
`denoise_color_high_freq` and `denoise_color_low_freq` apply instead.

## What to expect

A cleaner background with faint structure still present and a little grain left; seconds on a graphics
processor. Check with `measure`: the sky's noise before and after.

## Gotchas

- Over-smoothing shows as a plastic, textureless background and, pushed, as blotches: lower `denoise`, or the
  coarse amount alone.
- The step fails with a plain message when the command line tool is not installed, or not licensed for this
  product.
- Only one of the graphics-processor tools runs at a time, whatever "Steps at once" says.

## Alternatives

Denoise (`tool_siril_denoise`), Siril's own: free, automatic, linear data, weaker on colour noise.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The app runs `rc-astro nxt` on a copy
of the image and stores the result in 32 bits; a mask is applied by the app afterwards. `device` chooses
graphics processor or processor; `overlap` is how far the network's tiles overlap. The step previews on a
crop. The standard Linear channel and Linear colour blocks end with it at `denoise` 0.9, shown on the block;
without the tool those blocks fail at this step, and the message names the Siril variants of the blocks
(`standard_linear_channel_siril`, `standard_linear_colour_siril`), which denoise with Denoise (NL-Bayes).

## Getting it

Checked on rc-astro.com on 2026-11-27; prices change. RC Astro sells a permanent licence for $59.95, or the
three XTerminator tools as a "Stand-Alone Bundle" for $189.85, and offers a free trial, which it recommends
before buying to see that the software runs on the machine. The app uses the stand-alone command line tool
(`rc-astro`), not a plug-in for another program: install it with RC Astro's installer and activate it with the
code from the RC Astro account (`rc-astro license <code>`). On a Mac the graphics processor is used
automatically; Windows needs RC Astro's extra setup for it. The app finds the tool on the PATH or where the
installer puts it; Settings › Siril, "Check", says whether it did and whether each product is licensed.
