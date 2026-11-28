---
tool: tool_siril_subsky
title: Background extraction
summary: Fits a smooth model of the sky to samples Siril places itself and subtracts it: light pollution and moonlight gradients.
tier: full
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/background.html
  - Siril 1.4.4, the help of its commands subsky
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/workflow/standard.ts
---

## What it does

Lays a grid of small samples over the image, drops the ones that are brighter than the sky (stars, nebula),
fits a smooth surface through the rest and subtracts it. What is left is the image without the light that was
added to it evenly: light pollution, moonlight, glow near the horizon.

## Use it when

- A linear master brightens towards one side or corner.
- Subs of a night carry gradients that turn with the sky: a first-degree polynomial on every sub before
  registration is Siril's own suggestion.

## Don't use it when

- The unevenness is vignetting or dust: that is multiplied in, not added, and belongs to the flats.
- Nebulosity fills the frame: every sample then sits on signal and the model takes it away. Use the Starless
  gradient removal block, or leave the gradient.
- The image is stretched: a gradient is no longer a smooth addition then.

## Where it goes

Linear, after the crop (stacking edges throw the fit), before colour calibration, deconvolution and the
stretch.

## Settings that matter

- `model` (Model): `rbf` follows uneven, local gradients and is the tool's default; `polynomial` is stiffer
  and safer where the subject is large or nebulosity fills the frame.
- `degree` (Polynomial degree): 1 is a plane, for subs and simple tilts; each degree more bends further and
  overcorrects sooner. 4 is the most there is.
- `smoothing` (Smoothing, RBF only): higher for broad, even gradients, lower for local ones. 0.5 to start; a
  low value lets the model dig into the subject.
- `samples` (Samples per line): 20. More samples follow finer structure, and find more nebula to sit on.
- `tolerance` (Tolerance): a sample is kept while its level is no more than this many MADs above the image's
  median. Raise it when a strong gradient gets its bright side rejected as "not sky" (the default 1 does that
  to any gradient stronger than the sky's scatter); lower it when samples land on faint nebula.
- `dither` (Dither): on when banding shows in a faint, smooth background after the subtraction.

## What to expect

A flatter sky. Judge it by numbers: `measure` before and after, the map of the background in units of the
noise. Dark hollows round bright objects mean the model took signal; a slope left over means it took too
little.

## Gotchas

- There is no placing of samples by hand here, and no division (Siril's dialog has both; its command has
  neither). Where Siril's own placement fails, mask the subject out of the way with the starless route.
- A coloured image is fitted channel by channel: channels corrected with different settings give a sky whose
  colour changes across the frame. One setting for all.
- Run twice, the second pass models what the first left, and what it invented.

## Alternatives

Background model (`tool_app_backgroundmodel`), the app's own: samples kept off the subject by a sky mask,
rejected against the fitted surface rather than the median of the frame, and a model output; the standard
blocks use it. The Starless gradient removal block (`standard_starless_gradient`) for strong gradients and
star-dense fields; Sky matching (`tool_app_skymatch`) to stop the subs' differing gradients reaching the stack
at all.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`; no mask port and no model output. The step previews on
the whole image reduced. The standard blocks do not use it: on a strong gradient its tolerance (above the
median of the whole frame) rejects the sky of the bright side, and its plane leaves a third of the gradient
(measured on real masters); they use Background model. Known-stretched input draws a warning.
