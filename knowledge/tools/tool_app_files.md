---
tool: tool_app_files
title: Files
summary: Lists the image files of a folder as a set: where every workflow's data comes from.
tier: short
stage: utility
distribution: app
reviewed: false
sources:
  - server/src/engine/runners.ts
  - shared/src/tool/custom.ts
  - shared/src/execution/linearity.ts
---

## What it does

Gives the image files in `path` (FITS, TIFF, PNG, JPEG and common camera raw formats) as a set. A relative
folder is inside the home directory of the app's settings. `glob` filters by name (`*`, `?`, `{a,b}`) and
`recursive` (on) includes the folders inside.

## Use it when

- Lights, flats, a calibration library, or masters made elsewhere are to enter a workflow.

## Gotchas

- `linearity` says what the files are, which they do not say themselves: set it to `linear` or `stretched`
  when loading masters or finished images, or the steps after cannot check that they are given the right kind.
- A folder that does not exist gives an empty set, not an error: the steps after are skipped.
- It lists everything of those formats, thumbnails included; Select by header (`tool_app_select`) sorts frames
  out.
- Calibrate, Register and Stack take FITS only: camera raw files are listed but cannot be preprocessed here.

## In Fasterism

No inputs; `out_files`. Never cached: the folder is read at every run, and each file is known by its content,
so a file renamed or moved runs nothing again. The standard Channel block has two inside, for its dark and
bias libraries.
