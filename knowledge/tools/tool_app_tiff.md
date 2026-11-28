---
tool: tool_app_tiff
title: TIFF
summary: Writes the image as a full-size, uncompressed 16-bit (or 8-bit) TIFF with a colour profile, for another program or a print.
tier: short
stage: utility
distribution: app
reviewed: false
sources:
  - server/worker/ops_export.py
  - shared/src/tool/custom.ts
---

## What it does

Saves the image arriving as a TIFF at its full size: 16 bits a channel unless `bits` says 8, not compressed,
with the colour profile in the file. Nothing is stretched or resampled.

## Use it when

- The picture goes on to an image editor or a print service and should lose nothing on the way.

## Gotchas

- Feed it a finished, stretched image, as for the JPEG step.
- It is the file to edit or print from, not the one to share: it is large. Use it beside a JPEG, not in place
  of one.
- Values are whole numbers from black to white: what the image holds below 0 or above 1 is cut off.
- Like the JPEG, it is not written to a folder of the user's choosing: the step's Download button saves a
  copy, named `name` or else after the workflow.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image` (the TIFF). The app's own writer; no Siril runs.
