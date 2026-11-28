---
guide: subs-lost
title: Too many subs are dropped
summary: Subs lost in selection, registration or sky matching - reading the measurements, loosening the right limit, and soft stars.
reviewed: false
sources:
  - knowledge/workflows/calibration-and-stacking.md
  - knowledge/tools/tool_app_subframes.md
  - knowledge/tools/tool_app_register.md
  - knowledge/tools/tool_app_skymatch.md
  - server/worker/ops_preprocess.py
  - server/worker/ops_skymatch.py
---

Read this when a Channel block keeps clearly fewer subs than were taken. First find **where** they go: the
status lines of the block's Selected subs, Registered, Sky matching and Stacked steps (`status "<path>"
--steps <block> --brief`).

## Lost in selection

The Select subframes step's `measured:` line (`status "<path>" --steps <block>/node_selected`, without
`--brief`) has every sub with its FWHM, eccentricity, star count and star signal, the limits they were held
to, whether it was kept, and the reasons if not. Lay it out as a table, sub by sub, in time order.

- **Many subs lost to one limit, each by a little**, and otherwise among the sharpest of the night: the limit
  is wrong for this night. It came with a copied workflow, or the stars were a little long all night (seen: an
  eccentricity limit of 0.70 dropped 8 of 15 subs that sat at 0.72–0.80; 0.85 kept them). Loosen that one
  limit to just past them, on every channel, and generate the block again. (The eccentricity limit by itself
  never drops more than half a set: where most subs are above it, it becomes the set's median; the `limits` of
  the `measured:` line say which was used.)
- **One filter kept far fewer subs than the others** (two of ten green where red and blue kept seven or nine):
  its stack is much noisier than its siblings, and that noise turns into a colour cast after the stretch (an
  LRGB combination and a denoise afterwards push a noisy green's sky towards purple). Bring the filters to
  comparable counts by loosening the limit that took them, even at some cost in sharpness.
- **A sub that fails several limits at once**, or a run of consecutive subs with a fraction of the stars:
  cloud, a bump, lost focus. Not usable. Leave it out.
- **A sub that fails two or three narrowly**: a judgment call. Leave it out and name it in the report, so the
  user can force it in (the step's table keeps or drops a frame by hand).
- A relative limit (percent from the median) moves when the set changes: check again after loosening.

Report per filter: kept of taken, and the reason for each sub dropped.

## Lost in registration

The sign: "18 of 30 frames registered". Register's `measured:` line says which frames, with the stars, FWHM
and roundness Siril found in each. A frame is dropped when it shares fewer star pairs with the reference than
`minPairs`. First rule out frames with no usable stars at all: **every frame of a filter, or a run of
frames one after another, "Cannot perform star matching"** is not a threshold to loosen. Look at `frames
"<folder>"`: a warning that the RA climbs at the sidereal rate, or a pointing that drifts steadily, means the
mount was not tracking and the subs are trails (`session-frames`, "Subs taken without tracking"); leave them
out, and lower nothing. The same check catches frames of another target in the folder (`session-frames`, on
`OBJECT`). Otherwise, inside the Channel block, on the Registered step (`set` with `in`), in this order,
generating the block after each:

1. **Few stars found** in the dropped frames (narrowband, short subs, thin cloud): lower `starSigma` (the
   detection threshold, in sigma above the noise) and, if the frames still fall short, `minPairs`.
2. **Stars there but soft, long or odd-shaped** (poor seeing, a bump, a little trailing): turn on `starRelax`,
   and lower `starRoundness`. Stars that are trailed in the frames will be trailed in the stack: say so, and
   offer to leave those frames out instead.
3. **The reference is the odd one** (few stars, another camera angle, a corner of the field): the block took
   the best of twelve arbitrary subs. Fix the reference by name (Pick one frame, `by` `name`), a sub from the
   middle of the night's best run.

Frames that share almost no sky with the reference cannot be registered by stars at all, and the app has no
registration by plate solution: they stay out.

Do not sharpen the subs to rescue registration: the app has no way to register untouched frames by the stars
of sharpened copies, and stacking sharpened subs stacks their artifacts.

## Lost in sky matching

The `measured:` line names each frame it left out and why, and has every kept frame's transparency, the sky
taken off and the residual. A transparency far below 1 is a frame taken through cloud, which the stack's
rejection and weights will discount; a residual well above 1 is cloud passing during the exposure. A frame left
out is usually of another size or has almost no data where the others have. Say how many were kept.

## Lost in the stack

"Keep by" filters on the Stack step (`filterFwhm` and the like) drop frames silently by what Register
measured: the status line's "N of M frames stacked" shows it. A copied workflow may carry one from another
night; empty the filter.
