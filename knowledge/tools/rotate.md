---
tool: tool_siril_rotate
title: Rotation
summary: Turns the image about its centre by any angle; quarter and half turns move pixels without interpolating.
tier: short
stage: either
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands rotate
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Rotates the image counter-clockwise by `angle`, which is in radians (a quarter turn is 1.570796). The canvas
grows to hold the turned image unless `keepSize` is on, which cuts the corners off instead.

## Use it when

- North should be up, or the subject sits better turned.
- A frame is upside down against the others (a meridian flip in a master made elsewhere): a half turn.

## Gotchas

- Any angle but a quarter or half turn interpolates: do it once, late, and leave `clamping` on, which keeps
  Lanczos-4 and bicubic from drawing dark rings round stars.
- Without `keepSize` the new corners are black: follow with Crop (`tool_siril_crop`). A gradient model or a
  stretch that reads the whole image will be thrown by them.
- The angle is not degrees. 0 does nothing.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. The app translates the setting for Siril, which turns
clockwise in degrees and refuses 0; a half turn is done without interpolation whatever the settings. A plate
solution is kept and turned with the image (seen in Siril 1.4.4). Mirror (`tool_siril_mirror`) flips without
turning.
