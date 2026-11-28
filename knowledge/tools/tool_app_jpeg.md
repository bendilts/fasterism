---
tool: tool_app_jpeg
title: JPEG
summary: Writes the image as a full-size JPEG with a colour profile: the file a finished picture is looked at and shared as.
tier: short
stage: utility
distribution: app
reviewed: false
sources:
  - server/worker/ops_export.py
  - shared/src/tool/custom.ts
---

## What it does

Saves the image arriving as an 8-bit JPEG at its full size and at `quality` (90), with an sRGB profile (a grey
profile for a single-channel image). Nothing is stretched, resampled or sharpened: the file shows the image as
it is.

## Use it when

- A workflow's result is to be looked at outside the app, or shared.

## Gotchas

- Feed it a finished, stretched image. A linear master comes out black.
- JPEG is lossy and 8-bit: it is the end of a chain, not a step in one. For further editing elsewhere use TIFF
  (`tool_app_tiff`).
- Nothing is written to a folder of the user's choosing: the file is kept with the workflow's other results,
  and the step's Download button saves a copy, named `name` or else after the workflow.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image` (the JPEG). The status line gives the pixel size and the
quality. Connect its output to Write-up (`tool_app_writeup`) to have the account of the image made for this
very file. An assistant gets the file with `output`, or looks at any step's image with `picture`.
