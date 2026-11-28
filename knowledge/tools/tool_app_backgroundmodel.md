---
tool: tool_app_backgroundmodel
title: Background model
summary: Takes a background gradient out of a linear image with a smooth model fitted to samples of the sky, kept off the subject by a sky mask.
tier: full
stage: linear
distribution: app
reviewed: false
sources:
  - server/worker/ops_background.py
  - shared/src/tool/custom.ts
  - shared/src/workflow/standard.ts
---

## What it does

Lays a grid of boxes over the image (`samples` to a row), takes the median of each box's sky, fits a smooth
surface through those medians and subtracts it, adding back the surface's median so the sky keeps its level.
With a sky mask on `in_sky` (Background mask), only what the mask calls sky is sampled, and a box that is less
than three quarters sky is no sample. Each time the surface is fitted, samples standing more than `tolerance`
times the samples' scatter above it (a star, the subject, what the mask missed) are dropped and it is fitted
again, until nothing more is dropped; a sample below the surface is dropped only three times as far down. Pixels that are 0 (empty
borders of a registered frame) are no sky, and stay 0. A colour image is fitted channel by channel.

## Use it when

- A linear master brightens towards one side or corner (light pollution, moonlight): a plane (polynomial,
  degree 1) without a mask.
- The flats left the corners brighter or darker than the middle, or the gradient is uneven: a spline, with a
  sky mask made from a starless copy. That is what the Starless gradient removal block does.
- Siril's Background extraction leaves part of a strong gradient: it drops every sample brighter than the
  median of the whole frame by more than its tolerance, which on a strong gradient is the sky of the bright
  side, so its plane comes out too flat. This step measures the samples against the surface itself.

## Don't use it when

- The image is stretched: a gradient is no longer a smooth addition then.
- Nebulosity fills the frame and no mask can find the sky: only a plane is safe, and even it takes the
  average of the nebulosity away.

## Where it goes

Linear, after the crop (stacking edges throw the fit), before colour calibration, deconvolution and the
stretch.

## Settings that matter

- `model` (Model): `spline`, a thin-plate spline, follows any smooth gradient and is the default; it needs the
  subject kept out of the samples (a sky mask). `polynomial` is stiffer. `auto` is a polynomial of the lowest
  degree (1 to 4) beyond which one more degree takes less than a quarter off the samples' scatter: the choice
  for a sky mask's samples where a plane leaves a bowl and a spline would follow faint emission. On two masters
  whose best model had been found by hand (a degree 2, where the spline took the faint glow between the lobes
  of the subject: 0.05 of the core's brightness left there for a reference's 0.36), it chose exactly that.
- `degree` (Polynomial degree): 1 is a plane; 2 adds a bowl or saddle (vignetting); 3 and 4 bend more.
- `smoothing` (Smoothing, spline only): 0, the default, passes through the samples (each the median of
  thousands of pixels); 1 is all but a plane. Raise it when soft blotches the size of the grid appear; a stiff
  spline leaves brighter or darker corners in.
- `samples` (Samples per row): 24. Fewer make bigger boxes, for a small image or a mask with little sky.
- `tolerance` (Sample tolerance, σ): 3. Lower drops more (faint halo); higher keeps samples on a strong
  gradient. With a mask made from a starless copy the subject is out already: 6, as the Starless gradient
  removal block has it, or the samples of a corner the flats left brighter are dropped and the corner stays.

## What to expect

A flat sky, the subject untouched where the mask kept the samples off it. The status line says how many
samples the model was fitted to of how many were taken; most of them should be kept. Connect `out_model` to
see what was taken out: the shape of the subject in it means samples fell on the subject (lower `threshold` of
the Background mask, or widen its margin).

## Gotchas

- Use one method, with the same settings, on every channel that is combined.
- The mask comes from a starless, linear image of the same size; made from an image with stars, every star is
  a hole in the sky and few boxes are sky enough.
- A sky mask that leaves almost no sky fails the step: it says how many samples it found.
- The status line says, for a model that is not a plane, how much of the level of the fainter half of the
  subject it takes beyond what a plane fitted to the same samples would ("takes 34 %"): a spline that follows
  faint emission took a third or more on the masters where it was seen; the right degree 2 there took about a
  fifth (the gradient itself bent). A number to compare the models of one image by, then look at the faint
  areas (`first-draft-quality`, check 2).
- No flats: the corners a master without flats has are not what a smooth model is for; one flexible enough to
  follow them follows faint nebulosity too. A radial (vignetting-shaped) term was tried on such a master and
  did no better than a plane, as its corners were not symmetric about the centre. Shoot flats.

## Alternatives

Background extraction (`tool_siril_subsky`), Siril's own, which places its samples itself and takes no mask;
Sky matching (`tool_app_skymatch`) to stop the subs' differing gradients reaching the stack at all.

## In Fasterism

Ports: `in_image` (one image or a set), `in_sky` (optional sky mask: where to sample, not a mask the result
is blended through), `out_image`, and `out_model` (made only while a line leaves it). No live preview. The
standard Starless gradient removal block runs it as a spline on a starless copy, with a Background mask of
that copy; the Linear channel and Linear colour blocks run it as a plane on the image itself. The app's own
arithmetic. Known-stretched input draws a warning.
