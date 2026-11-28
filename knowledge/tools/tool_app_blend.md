---
tool: tool_app_blend
title: Blend images
summary: Makes one image of two to eight registered images: a weighted sum, or a screen, which puts stars back onto a starless image.
tier: full
stage: either
distribution: app
reviewed: false
sources:
  - server/worker/ops_tools.py
  - shared/src/tool/blend.ts
  - shared/src/tool/custom.ts
---

## What it does

Combines images pixel by pixel, each multiplied by a weight. As a weighted sum: wa·A + wb·B + …, divided by
the sum of the weights if asked. As a screen: 1 − (1 − wa·A)(1 − wb·B)…, the photographic way of laying one
bright image over another without clipping.

## Use it when

- Stars are to go back onto a starless image.
- Masters are to be mixed into one channel before a combination: some Hα into red, a green made of OIII with a
  little Hα.
- A synthetic luminance is wanted from several channels.
- Two versions of an image are to be averaged (a flat masked stretch with an ordinary one).

## Don't use it when

- The images are of different sizes or not registered: the step fails on size, and unregistered images give
  doubled stars.
- The mix needs conditions or differs per channel: Pixel math (`tool_siril_pm`).

## Where it goes

Wherever its inputs are ready. Its result is of the kind its inputs are; a linear image blended with a
stretched one is of no known kind.

## Settings that matter

- `mode` (Blend): `sum` or `screen`.
- `wa`, `wb` (Weight A, Weight B): what each image is multiplied by; `wc` to `wh` for the further inputs. In a
  screen a weight below 1 dims that layer: stars at 0.8 come back fainter.
- `normalize` (Divide by the sum of the weights): on, a sum is a weighted mean and keeps the level of its
  inputs. Off, the images are added as they are. It has no effect on a screen.

Stars back, by how they were made. Subtracted stars (the stars image of Star removal, or of StarXTerminator
without `unscreen`), both images untouched since: `sum`, weights 1 and 1, `normalize` off, which is exact, on
linear data too. Unscreened stars, two layers that were stretched apart, or the Stars output of the last of the
stretches the stars were carried through (their Stars ports): `screen`, weights 1 and 1, which puts back exactly
what the stretches make of the image with its stars; a weight of B below 1 is the one control of how strongly
they come back.

## What to expect

Instant. The result has the size and channels of A and is held within 0 and 1.

## Gotchas

- A sum with `normalize` off clips where the images together pass white; a screen never does.
- Mixing the two star methods (subtracted stars screened back, or unscreened stars added) gives stars too
  faint or too bright.
- A colour image blended into a grey A gives only its first channel; put the colour image on A.
- Fill the inputs in order: A and B are required, the rest are used as far as they are connected.
- A weighted mean of a noisy and a clean channel is noisier than the clean one alone: weight by quality, not
  by habit.

## Alternatives

Pixel math for anything beyond a sum or a screen; LRGB combination for a luminance over colour; Channel
combination to assign whole images to channels.

## In Fasterism

Ports: `in_a`, `in_b`, optional `in_c` to `in_h` (the canvas shows the ones in use and one more), `out_image`.
The step has its weights as sliders and draws the blend live. It is the app's own arithmetic; no Siril runs.
The usual end of a narrowband chain: the stretched starless image on A, the stretched stars on B, `mode`
`screen`.
