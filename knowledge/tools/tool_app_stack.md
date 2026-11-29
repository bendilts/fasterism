---
tool: tool_app_stack
title: Stack
summary: Makes one image of a set of frames (Siril's stack): calibration masters, or registered lights with pixel rejection and weights.
tier: full
stage: preprocessing
distribution: app
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/preprocessing/stacking.html
  - Siril 1.4.4, the help of its commands stack
  - shared/src/tool/custom.ts
  - server/worker/ops_preprocess.py
  - server/worker/ops_subframes.py
  - shared/src/workflow/standard.ts
---

## What it does

Combines the frames of a set pixel by pixel with Siril's `stack`: an average that first rejects the values
that stand apart (satellite trails, cosmic rays, hot pixels), or a median, sum, minimum or maximum. Before
combining it can bring the frames to one level and scale, and weight them.

## Use it when

- Darks, bias frames or calibrated flats are to become a master.
- Registered lights are to become the linear master of a channel.

## Don't use it when

- The frames are not registered (lights) or not of one size.
- One frame is all there is: nothing can be rejected or averaged.

## Where it goes

Twice in preprocessing: early for the masters, last for the lights, after Register (`tool_app_register`) and,
in the standard block, Sky matching (`tool_app_skymatch`).

## Settings that matter

- `method` (Method): `rej`, the average with rejection, for everything; `med` is the traditional choice for
  masters from few frames, at a lower signal-to-noise ratio.
- `rejection` (Rejection): `auto`, the default, chooses by the number of frames: percentile clipping under 6,
  Winsorized sigma clipping from there, the generalized ESD test from 50, each with its usual limits. That
  follows Siril's own guidance, which also suggests `linear` for large sets under changing gradients and `mad`
  for very noisy data.
- `sigmaLow`, `sigmaHigh` (Low limit, High limit): used with a rejection chosen by hand. Sigmas for the
  clipping algorithms (3 and 3 to start; lower the high one when trails survive). Fractions between 0 and 1
  for `percentile` (0.2 and 0.1 are usual) and for `generalized` (the share of outliers expected, 0.3, and a
  significance, 0.05); the step refuses anything else, saying so.
- `normalization` (Normalization): `none` for darks and bias (their level must survive), `mul` for flats,
  `addscale` for lights that were not sky-matched already.
- `weighting` (Weighting): `noise` favours the frames with the quieter background and needs a normalization;
  `wfwhm` and `nbstars` go by what Register measured; `nbstack` goes by the number under `STACKCNT` in each
  frame's header, which is where Select subframes writes its weights.

## What to expect

A 32-bit linear image. The status line says how many frames went in, which rejection `auto` chose, and the
share of pixels rejected low and high. Next to nothing rejected means rejection is not biting (too few frames
for the algorithm, limits too loose): a sigma clipping can reject nothing of fewer than about six frames, and
the status line says so when that happens.

The status line ends with the size of the rectangle every frame covers ("all cover 6190 × 3960 px of 6231 ×
4157"), which Auto crop and Common crop cut the master to. Much smaller than the image means some frames were
pointed elsewhere: the framing moved during the night, or a second night was framed differently.

## Gotchas

- `weighting` `noise` with `normalization` `none` stops the step: Siril measures the noise as it normalizes,
  and would otherwise drop the weights without a word.
- `weighting` `wfwhm` or `nbstars` and every "Keep by" filter need frames that come from a Register step;
  otherwise the step fails, saying so.
- Weighting or normalizing darks and bias frames corrupts the master; `outputNormalization` is not for masters
  either.
- Trails that survive: too few frames, limits too loose, or sky levels that differ between subs, which
  normalization (here, or Sky matching before) cures.
- FITS frames only.
- Pixels at exactly 0 (the empty borders of registered frames) are left out of the rejection, the
  normalization and the weights, so a place fewer frames cover is the mean of those (Siril 1.4.4).

## Alternatives

None in the app for stacking. Dropping whole subs is Select subframes (`tool_app_subframes`) before
registration, or the "Keep by" filters here (`filterFwhm` `90%` keeps the best nine tenths by FWHM).

## In Fasterism

Ports: `in_frames` (set), `out_image`, and two extra outputs, `out_rejection_low` and `out_rejection_high`
(maps of where pixels were rejected), made only while a line leaves them. The standard Channel block
(`standard_channel`) stacks masters with Winsorized clipping at 3 and 3 and `normalization` `none` (`mul` for
the master flat), and the lights, sky-matched already, with `rejection` `auto`, `normalization` `none`
and `weighting` `nbstack`: each sub by the weight Select subframes gave it. The block shows only `rejection`;
the limits are set on its Stack step inside, which shows them only for `method` `rej` with a rejection that is
neither `auto` nor `none`.
