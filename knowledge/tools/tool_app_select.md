---
tool: tool_app_select
title: Select by header
summary: Keeps the frames of a set whose FITS headers say a given image type, filter or other keyword value.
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

Passes on the frames whose headers match: `imageType` against `IMAGETYP` ("Light Frame" equals "Light"),
`filter` against `FILTER` (exact, case ignored), and each row of `where` against the keyword it names. An
empty setting matches anything.

## Use it when

- One filter's lights or flats are to be taken out of a session folder that holds several.
- Frames that do not belong are to be left out by a header value: a row of `where` with `EXPTIME` keeps only
  the flats of one exposure.

## Gotchas

- Numbers are compared by value and must be given as the header has them: an exposure of `2.4166660308838` is
  not matched by `2.4`. The `frames` command prints the values as they are.
- When nothing matches, the status line lists the `IMAGETYP` and `FILTER` values present.
- Files without a header (a capture program's thumbnails) never match; an empty result is not an error, and
  the steps after are skipped.
- A `where` row that came with a copied workflow (the `EXPTIME` of another night's flats) matches nothing in
  this session: inside a Channel block the flats are then all left out and the lights are calibrated without
  them, silently but for a warning. `status` says `WARNING:` when a Select was given files and picked none, and
  the block's Calibrate "without flats". Check every Select's `where` in a copied workflow before its first run.

## In Fasterism

Ports: optional `in_files`, `out_files`. Shown on a composite, `filter` becomes a filter choice: one of the
filters of the Settings page is picked and its `FILTER` name written here. The standard Channel block has two,
for lights and flats, both set by its "Filter".
