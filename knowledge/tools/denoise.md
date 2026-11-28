---
tool: tool_siril_denoise
title: Denoise (NL-Bayes)
summary: Siril's own noise reduction (non-local Bayes), with optional boosters; free, automatic, for linear images.
tier: full
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/denoising.html
  - https://siril.readthedocs.io/en/stable/processing/deconvolution.html
  - Siril 1.4.4, the help of its commands denoise
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Reduces random noise by comparing every small patch of the image with the patches that resemble it and
averaging what they have in common. It measures the noise level itself, so there is no strength to guess: only
how much of the result to take. Hot and cold pixels are removed first, since they would mislead it.

## Use it when

- A master is grainy and RC Astro's NoiseXTerminator is not installed.
- A light pass is wanted before Siril's own deconvolution, to keep that from sharpening noise.

## Don't use it when

- The defect is not random noise: banding, walking noise and gradients are structure to it.
- Colour mottle is the complaint on a colour-camera or composited image: Siril's documentation says its model
  fits such chroma noise poorly.

## Where it goes

On the linear image: the algorithm assumes the even, signal-independent noise a stack has before it is
stretched, and Siril's documentation says a stretch makes it less effective. If Siril's Deconvolution
(`tool_siril_rl`) is used too, Siril advises denoising first, lightly. (RC Astro's tools want the opposite
order between themselves: BlurXTerminator before any noise reduction.)

## Settings that matter

- `modulation` (Amount): the share of the denoised result in the output, the rest being the image as it was. 1
  is everything; take it down to bring back fine texture when the result looks too smooth, or to make the
  light pass before a deconvolution (Siril suggests roughly half).
- `method` (Variant): `standard` is the algorithm alone and usually enough. `da3d` refines it with a second
  stage that reduces staircase artefacts; `sos` runs it several times and helps when blotches are left in the
  background (`sosIterations` 3 and `sosRho` 0.2 are Siril's defaults); both cost time for a small gain. `vst`
  is for photon-starved single frames, not for stacks.
- `independentChannels` (Each channel on its own): only when blocky coloured artefacts appear in a colour
  image.
- `cosmetic` (Remove hot and cold pixels first): leave on; it does no harm when there are none.

## What to expect

A smoother background with detail kept where it stood clearly above the noise. Slower than the filters, faster
than its boosters; minutes on a large image at worst. A little grain should remain.

## Gotchas

- Run after a stretch it still works, less well; do not judge it on a display stretch of a linear image alone,
  look after the real stretch.
- An image that was resampled or registered has noise that is no longer independent from pixel to pixel;
  expect less than on untouched pixels.
- Denoised before an automatic stretch, an image gets a harder stretch, since the sky's histogram is narrower.
- Too smooth, plastic backgrounds come from `modulation` 1 on a clean image: lower it.

## Alternatives

NoiseXTerminator (`tool_app_noisexterminator`, paid) is stronger, keeps stars better and separates colour from
brightness noise. Edge-preserving filter (`tool_siril_epf`) and Median filter (`tool_siril_fmedian`) are
simple smoothers for masks and special cases, not for a master.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step previews on a crop at full
resolution, the way to choose `modulation`. The Siril variants of the Linear blocks
(`standard_linear_channel_siril`, `standard_linear_colour_siril`) run it at its defaults, ahead of
Deconvolution; the RC Astro ones denoise with NoiseXTerminator.
