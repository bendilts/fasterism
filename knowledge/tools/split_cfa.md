---
tool: tool_siril_split_cfa
title: Split CFA channels
summary: Gives the four pixels of each Bayer cell of an undebayered frame as four half-size images, to be processed apart.
tier: short
stage: preprocessing
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/extraction.html
  - Siril 1.4.4, the help of its commands split_cfa, merge_cfa
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Takes a raw colour-camera frame apart by position in the Bayer pattern: four greyscale images, each of one in
four pixels (usually one red, two green, one blue), each half the frame's size.

## Use it when

- Something has to be done to each colour of the mosaic separately before demosaicing: a gradient or a level
  taken out per sub-channel, then put together again with Merge CFA channels (`tool_siril_merge_cfa`).
- The four are to be registered and stacked as four mono channels.

## Gotchas

- The frame must still be the mosaic: calibrated, not debayered.
- Which of the four is which colour depends on the sensor's pattern; the outputs are numbered, not named.
- Over a set, each output is a set of its own, and sets have no order: four sets cannot be merged back frame
  by frame. Splitting and merging pair up only for single images.

## In Fasterism

Ports: `in_image` (the CFA image, or a set), `out_cfa0` to `out_cfa3`. No settings. Not used by any standard
block and not tried on real colour-camera data in the app.
