---
tool: tool_app_register
title: Register
summary: Aligns the frames of a set on their stars onto one reference frame (Siril's register), by interpolation or drizzle.
tier: full
stage: preprocessing
distribution: app
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/preprocessing/registration.html
  - https://siril.readthedocs.io/en/stable/preprocessing/drizzle.html
  - Siril 1.4.4, the help of its commands register, seqapplyreg, setfindstar
  - shared/src/tool/custom.ts
  - server/worker/ops_preprocess.py
---

## What it does

Finds the stars of every frame, matches them to those of a reference frame and resamples each frame onto the
reference's pixel grid, with Siril's global star alignment. What it measured of each frame (FWHM, roundness,
star count, background) travels on with the frame, for a later Stack to weight or filter by.

## Use it when

- Calibrated subs are to be stacked: they must share one grid first.
- Several filters are to overlay: give every channel the same reference.
- Undersampled, dithered data is to be drizzled (`drizzle`).

## Don't use it when

- Panels of a mosaic are to be joined, or frames share too few stars to match: the app has no registration by
  plate solution.
- The frames are already registered (masters that come from channels registered to one reference).

## Where it goes

After calibration and the selection of subs, before Sky matching (`tool_app_skymatch`) and
Stack (`tool_app_stack`).

## Settings that matter

- `transformation` (Transformation): `homography` suits nearly everything and copes with wide fields;
  `similarity` or `shift` only for frames known to differ by no more than that.
- `minPairs` (Minimum star pairs): a frame with fewer stars in common with the reference is dropped. Lower it
  for star-poor narrowband subs before giving up on them.
- `starSigma`, `starRelax` (Star detection threshold, Relaxed star checks): how faint and how odd a source may
  be and still count as a star. Lower the threshold, or turn the relaxed checks on, when soft or trailed subs
  fail to register.
- `framing` (Framing): only without a reference connected. `current` frames as the reference Siril picks;
  `min` crops every frame to the common area; `cog` keeps the reference's size, centred where the frames lie
  (for a field that drifted).
- `interpolation`, `clamping` (Interpolation, Clamp interpolation overshoot): Lanczos-4 with clamping is the
  default and Siril's recommendation; clamping prevents dark rings round stars.
- `drizzle`, `scale`, `pixelFraction` (Drizzle, Output scale, Drizzle pixel fraction): drizzle in place of
  interpolation. Siril's rule of thumb is a pixel fraction near the reciprocal of the scale (0.5 at scale 2).

## What to expect

One registered frame for each frame that had enough stars, under its own name; borders a frame does not cover
are exactly 0, which the stack takes for missing. The status line counts them ("86 of 131 frames registered"),
and the `measured:` line of `status` has each frame's FWHM, roundness and star count, and which frame was the
reference.

## Gotchas

- Without `in_reference` Siril picks the reference itself (two passes: the frame best in stars and FWHM).
  Channels registered that way land on different grids: connect the same reference frame to every channel's
  step.
- With a reference connected, the framing is the reference's and `framing` is not used.
- Drizzle needs many well-dithered frames, costs time, and raises noise; it only gains resolution on
  undersampled data. Frames of a colour camera must not be debayered before a drizzle. Untested in the app.
- Siril's bounding-box framing (`max`) is not offered: it leaves frames of different sizes for a stack that
  places them, which the app's Stack does not do. A step that still says `max` is refused, saying why.

## Alternatives

None in the app: every stack of lights goes through this step.

## In Fasterism

Ports: `in_frames` (set), optional `in_reference` (one frame), `out_files`. The reference may be a frame of
another set: it is registered along and not given out. Pick the reference with Pick one frame
(`tool_app_pick`, by most stars). The standard Channel block registers every channel onto the best sub of the
frames on its "Reference frames" input, or of its own when nothing is connected there. A frame's measurements
are kept beside it and follow it through Sky matching to Stack, whose weighting by FWHM or star count
and whose frame filters need them.
