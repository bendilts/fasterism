---
tool: tool_app_pick
title: Pick one frame
summary: Gives one frame of a set: the one with the most stars among a sample, a named one, or the one at a position.
tier: short
stage: preprocessing
distribution: app
reviewed: false
sources:
  - server/src/engine/runners.ts
  - server/worker/ops_stars.py
  - shared/src/tool/custom.ts
  - shared/src/tool/pick.ts
---

## What it does

Turns a set into a single file, the frame itself and no copy. `by` `stars` opens the first `sample` frames
(12) and gives the one in which the most stars are detected; `name` gives the frame whose file name is
`frame`; `index` gives the frame at a position.

## Use it when

- A registration reference (or a reference for Sky matching) is needed: `stars`, the app's stand-in for "a good sub".
- The user wants one particular sub as the reference (a framing, a camera angle): `name`.
- A set of one image (a master loaded with Files) must go into a single-file input.

## Gotchas

- A set has no order of its own: positions follow the files' content, so `index` names another frame whenever
  the frames before the step are made again. Prefer `name` for a choice that should hold.
- The sample of `stars` is the first frames in that same arbitrary order, not the best of the night: it avoids
  a bad reference, it does not find the sharpest.

## In Fasterism

Ports: `in_files` (set), `out_image`. The standard Channel block uses it by most stars among 12 for the
registration reference.
