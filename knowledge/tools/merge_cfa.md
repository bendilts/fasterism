---
tool: tool_siril_merge_cfa
title: Merge CFA channels
summary: Puts four half-size images back as the pixels of a Bayer mosaic: the reverse of Split CFA channels.
tier: short
stage: preprocessing
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands merge_cfa
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Interleaves four greyscale images into one image of twice their size, each supplying one position of the Bayer
cell. The result is a raw colour-camera frame again, ready to be demosaiced.

## Use it when

- The four sub-channels of a frame were split (Split CFA channels, `tool_siril_split_cfa`), worked on apart,
  and are to become a mosaic again.

## Gotchas

- `bayerPattern` must be the sensor's own (RGGB, BGGR, GRBG or GBRG): the wrong one gives wrong colours after
  demosaicing, sometimes a checkerboard.
- The four images must be the same size, and go to the port of the number they came from.
- It takes single images only: every port is one file. A split set cannot be merged back frame by frame.
- Nothing in the app demosaics a single image afterwards: Calibrate's `debayer` works on sets as part of
  calibration. The merged mosaic is for steps that work on a mosaic.

## In Fasterism

Ports: `in_cfa0` to `in_cfa3` (all required), `out_image`. Any port left unconnected stops the step, saying
which. Not tried on real colour-camera data in the app.
