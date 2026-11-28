---
tool: tool_siril_ccm
title: Colour correction matrix
summary: Makes each channel a weighted mix of the three, then applies a gamma: a camera's colour matrix, or a fixed channel remix.
tier: short
stage: either
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands ccm
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Computes new red, green and blue as sums of the old three, each with its own weight: red becomes `m00`·R +
`m01`·G + `m02`·B, and so on down the rows. Each result is then raised through `gamma`. At the identity (1 on
the diagonal, 0 elsewhere, gamma 1) nothing changes.

## Use it when

- A camera maker's colour matrix is to be applied to a calibrated image.
- A fixed remix of a combined image is wanted with plain numbers: part of one channel moved into another.

## Gotchas

- It is no colour calibration: nothing is measured. Photometric or spectrophotometric calibration finds the
  balance from the stars.
- Rows that do not sum to 1 change the brightness and tint the neutral sky; rows that do keep greys grey.
- A `gamma` other than 1 bends the values: the image is no longer linear, though the app goes on calling it
  what arrived.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. On a single-channel image the step
stops, saying it needs colour.
