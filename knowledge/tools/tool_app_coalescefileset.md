---
tool: tool_app_coalescefileset
title: Coalesce file set
summary: Passes on the first of its input sets that has anything in it, whole and alone: a fallback between sets of frames.
tier: short
stage: utility
distribution: app
reviewed: false
sources:
  - server/src/engine/runners.ts
  - shared/src/tool/custom.ts
  - shared/src/workflow/standard.ts
---

## What it does

Looks at its inputs from the top and gives the set arriving on the first one that is not empty. The sets are
not merged: one of them is passed on as it is.

## Use it when

- A block should use frames given from outside if there are any, and its own otherwise.

## Gotchas

- To merge sets, connect several lines to one set input instead: every set input takes any number of lines and
  receives them as one set.
- An input that is connected but receives an empty set (a folder with nothing in it, a selection that matched
  nothing) counts as empty.

## In Fasterism

Ports: `in_1` to `in_8`, all optional, `out_files`. The standard Channel block uses it for its registration
reference: the frames on "Reference frames", or else the channel's own selected subs. That is what lets one
block serve as the master channel (nothing connected) and as every other channel (the master's "Selected
frames" connected). Coalesce file (`tool_app_coalescefile`) is the same for single files.
