---
tool: tool_app_matchcalibration
title: Match calibration frames
summary: Picks from a library the darks, bias frames or flats whose camera settings, temperature and exposure fit a set of frames.
tier: short
stage: preprocessing
distribution: app
reviewed: false
sources:
  - server/src/engine/runners.ts
  - shared/src/tool/custom.ts
  - shared/src/workflow/standard.ts
---

## What it does

Reads the headers of a set of frames and of a library of calibration frames, and gives the library frames of
one kind (`imageType`: Dark, Bias or Flat) that share `GAIN`, `OFFSET`, `XBINNING` and `INSTRUME` with the
frames, with `CCD-TEMP` within `tempTol` and, for darks and flats, `EXPTIME` within `exposureTol` (a fraction
of the exposure).

## Use it when

- Darks for a night's lights, or dark-flats for its flats, are to come out of a library.
- Flats without dark-flats should fall back on bias frames: `fallbackImageType`, taken with the exposure
  ignored when nothing of `imageType` fits.

## Gotchas

- Only one frame of the set is the yardstick: feed it frames of one exposure and gain.
- A keyword the yardstick lacks is not compared (no `CCD-TEMP`: any temperature matches); a library frame
  lacking one the yardstick has is left out.
- An empty match is not an error: the status line says "No Dark frames fit" with the values the library has,
  and the steps after are skipped.

## In Fasterism

Ports: `in_frames`, optional `in_library` (any number of sets), `out_files`. The standard Channel block uses
it for the lights' darks (`tempTol` 3) and for the flats' dark-flats (`exposureTol` 0.1, fallback Bias).
