---
tool: tool_app_coalescefile
title: Coalesce file
summary: Passes on the file of the first of its inputs that receives one: "this image if there is one, else that one".
tier: short
stage: utility
distribution: app
reviewed: false
sources:
  - server/src/engine/runners.ts
  - shared/src/tool/custom.ts
---

## What it does

Looks at its inputs from the top and gives the file arriving on the first one that has any. Nothing arriving
anywhere gives nothing, and the steps after are skipped.

## Use it when

- A workflow should use an image if a branch produced one and fall back on another if not: a mask given from
  outside, or else the one made inside a composite.
- An optional input of a composite needs a default made inside it.

## Gotchas

- It chooses by what arrives when the workflow runs, not by what is connected: an input fed by a skipped step
  counts as empty.
- The order of the inputs is the order of preference; fill them from `in_1` down.
- What it gives is as linear or as stretched as its inputs, and "unknown" when they differ.

## In Fasterism

Ports: `in_1` to `in_8`, all optional (the canvas shows the ones in use and one more), `out_file`. Runs
without touching any pixels. Coalesce file set (`tool_app_coalescefileset`) is the same for sets.
