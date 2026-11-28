---
tool: tool_app_calibrate
title: Calibrate
summary: Takes the master bias, dark and flat out of every frame of a set (Siril's calibrate), with hot and cold pixels fixed from the dark.
tier: full
stage: preprocessing
distribution: app
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/preprocessing/calibration.html
  - Siril 1.4.4, the help of its commands calibrate
  - shared/src/tool/custom.ts
  - server/worker/ops_preprocess.py
  - shared/src/workflow/standard.ts
---

## What it does

Runs Siril's `calibrate` on a set of frames: each has the master dark (and bias) subtracted and is divided by
the master flat, (light − dark) / (flat − bias). It can also replace the hot and cold pixels found on the
master dark, scale the dark, and treat the frames as a colour sensor's mosaic.

## Use it when

- Lights are to be calibrated with masters stacked from matching darks and flats.
- Flats are to have their dark-flat or bias taken out before they are stacked into a master flat.
- Frames of a colour camera need calibrating before, or together with, demosaicing (`debayer`).

## Don't use it when

- The frames are not FITS: it refuses camera raw files, and the app has no step that converts them.

## Where it goes

First, on the frames as they came from the camera. Masters come from Stack (`tool_app_stack`) steps before it;
Select subframes (`tool_app_subframes`) and Register (`tool_app_register`) come after.

## Settings that matter

- `cosmetic` (Cosmetic correction): `dark` finds deviant pixels on the master dark and replaces them in every
  frame; `none` for flats and wherever no dark arrives.
- `coldSigma`, `hotSigma` (Cold pixels, Hot pixels): how many sigma from the dark's median a pixel must be. 3
  and 3 are the usual start; 0 turns that side off. Siril's own advice is to raise them when more than about 1
  % of the sensor is flagged.
- `darkOptimization` (Dark scaling): `none` subtracts the dark whole, right for darks matched to the lights.
  `auto` and `exposure` scale a dark that does not match; `auto` needs a master bias (or `biasLevel`) and
  fails without.
- `biasLevel` (Bias level without a master bias): a constant in camera units in place of a master bias, such
  as `64*$OFFSET`; used only when nothing is connected to `in_bias`. The better result for flats that have
  neither bias frames nor dark-flats: without it they go on with the camera's offset still in them.
- `cfa`, `debayer`, `equalizeCfa` (Colour sensor frames, Debayer, Equalize the flat's colour channels): for a
  one-shot-colour camera. `cfa` makes the cosmetic correction respect the mosaic, `debayer` gives colour
  frames, `equalizeCfa` keeps a coloured flat from tinting the lights.

## What to expect

One calibrated frame for each frame that arrived, under its own name. The status line says how many were
calibrated and with which masters. Where no master arrives, no `biasLevel` is set and `debayer` is off, the
frames are passed on unchanged ("31 frames passed on as they are: no master bias, dark or flat arrives"), so a
night without darks, flats or bias frames still runs to the end. Calibration adds the masters' noise to every
light, so masters want many frames.

## Gotchas

- A dark that does not match (other exposure, gain, offset or temperature) leaves glow and hot pixels, or digs
  dark holes. Matching is done before this step, by Match calibration frames (`tool_app_matchcalibration`).
- Without a bias or dark-flat the flat is not offset-corrected and overcorrects: corners come out bright.
  `biasLevel` on the flats' Calibrate is the cure where no such frames exist.
- `cosmetic` `dark` with no dark connected does nothing, and only the log says so.
- Vignetting or dust still in the result means the flats do not belong to these lights (another filter, focus
  or camera angle), not a setting here.

## Alternatives

Cosmetic correction (`tool_siril_find_cosme`) for hot pixels without a dark; Remove banding
(`tool_siril_fixbanding`) for row noise calibration cannot remove. Nothing else in the app subtracts darks or
divides by flats.

## In Fasterism

Ports: `in_frames` (a set), optional `in_bias`, `in_dark`, `in_flat` (one master each), `out_files`. An
optional input fed by a skipped step counts as unconnected, so one chain serves nights with and without flats.
The standard Channel block (`standard_channel`) uses it twice: flats with the master of their dark-flats (or
of the bias frames) on `in_dark` and `cosmetic` `none`, then lights with master dark and flat, `cosmetic`
`dark` at 3 and 3, no bias, no dark scaling. No standard block sets the colour sensor switches, and they were
not tried on real colour data: check the first result.
