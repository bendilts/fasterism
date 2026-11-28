---
tool: tool_app_subframes
title: Select subframes
summary: Measures every sub (FWHM, eccentricity, stars, noise, star signal) and drops those far from the rest of the set; the app's own.
tier: full
stage: preprocessing
distribution: app
reviewed: false
sources:
  - server/worker/ops_subframes.py
  - shared/src/execution/subframes.ts
  - server/src/engine/subframes.ts
  - shared/src/tool/custom.ts
  - shared/src/workflow/standard.ts
---

## What it does

Measures each frame of a set by itself and passes on the ones a rule approves. From the stars it detects and
fits come the frame's FWHM, its eccentricity (0 for round stars), its star count, the noise of its sky and a
star signal figure that falls with haze, bright sky and poor focus. The rule compares each frame with the
median of the set.

## Use it when

- A night's subs go into a stack and the blurred, trailed, clouded or starless ones should stay out.

## Don't use it when

- The set is a handful of frames: every one is needed, and a median of five says little.
- Frames are already registered: measure the calibrated subs, whose pixels were not interpolated.

## Where it goes

After Calibrate (`tool_app_calibrate`), before Register (`tool_app_register`). Satellite trails are not its
business: leave them to the stack's rejection.

## Settings that matter

- `maxFwhm` (Drop if FWHM is more than this above the median, %): 30 drops the frames whose stars are clearly
  wider than the night's. 0 is no limit, as for every limit here.
- `maxEccentricity` (Drop if eccentricity is above): absolute, 0.7. It never drops more than half the set:
  where most subs are above it, the limit used is the set's median (the `limits` of the `measured:` line show
  it). A night whose stars are all a little long (a mount, a tilt) still loses its longer half that way: raise it
  to just past them to keep them all. A limit carried from another program or an old workflow measured
  eccentricity another way; the same subs can come out up to 0.05 apart, which at a limit in the middle of the
  set's values decides whether a filter keeps two subs or five.
- `minStars` (Drop if stars are more than this below the median, %): 50. Cloud and dew show here first.
- `minPsfSignal` (Drop if PSF signal weight is more than this below the median, %): 50. Catches haze and thin
  cloud, which dim the stars against the sky's noise without widening them.
- `weighting` (Weights): `keyword` writes each approved frame's weight into its header, for Stack's `nbstack`
  weighting to read. The weight is `weightExpression` (the PSF signal weight by default: star signal against
  noise, and sharpness), relative to the best frame. Leave `weightKeyword` at `STACKCNT`, the one header
  number Siril's stack weighs by.
- `overrides` (Kept or dropped by hand): frames kept or dropped whatever the rule says. Leave it to the user,
  who sets it from the step's table.

## What to expect

The approved frames on `out_files`, unchanged; the others on `out_rejected`; a table of every frame's figures
on `out_table` (a CSV file, not an image). The status line says how many were dropped and why; the `measured:`
line of `status` has each frame's figures, the limits and the reasons. Measurements are remembered per frame:
a changed limit or a frame more measures nothing again.

## Gotchas

- Limits tuned on another night do not carry over. Many subs lost to one limit, each by a little, and
  otherwise among the best: the limit is wrong for this night (`subs-lost`).
- The limits are relative to the set's median, so they move when the set changes: check again after loosening
  one.
- With `weighting` `keyword` the approved frames are copies with the weight in their headers; a Stack that
  should use it must have `weighting` `nbstack`, or the weights are ignored.
- A frame in which no star is found is dropped.

## Alternatives

Stack's "Keep by" filters (`filterFwhm`, `filterRoundness`, `filterStars`…) drop frames by what Register
measured: quicker, with no table and no reasons.

## In Fasterism

Ports: `in_frames` (set), `out_files`, `out_rejected`, `out_table`. The standard Channel block
(`standard_channel`) runs it on the calibrated lights with the weights written, and shows three of the limits
as its own settings; what it approves is the block's "Selected frames" output, which the other channels
register onto. `approval` adds a condition in the measurements' names (`FWHMSigma < 2 && Stars > 100`);
`sensitivity` and `structureLayers` tune the star detection, for when the star counts are plainly wrong.
