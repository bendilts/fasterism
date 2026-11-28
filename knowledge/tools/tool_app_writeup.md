---
tool: tool_app_writeup
title: Write-up
summary: Writes an account of how the image connected to it was captured and processed, from the workflow and the frames' headers.
tier: short
stage: utility
distribution: app
reviewed: false
sources:
  - shared/src/execution/writeup.ts
  - server/src/engine/runners.ts
  - shared/src/tool/custom.ts
---

## What it does

Follows the workflow back from the image connected to it and writes what it finds: the filters and how much
exposure each got (from the headers of the frames that went in), how many frames were stacked, and the
processing steps in order. The result is a text, as Markdown and as HTML.

## Use it when

- A finished image is to be posted with its acquisition and processing details.
- The user wants a record of what a workflow did to get a result.

## Gotchas

- It describes the steps upstream of what is connected: connect the final image (or its JPEG), not a branch.
- `telescope`, `mount` and `notes` are free text the frames cannot supply; left empty, the defaults of the
  Settings page are used. `title` defaults to the workflow's.
- Totals come from the frames that actually reached the stack: subs dropped by selection or registration are
  not counted as exposure.

## In Fasterism

Ports: `in_final` (a set: one or more lines), `out_writeup`. The step shows the text with buttons to copy it.
Its output is a document, not an image. An assistant reads the file with `output`.
