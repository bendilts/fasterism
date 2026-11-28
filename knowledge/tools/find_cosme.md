---
tool: tool_siril_find_cosme
title: Cosmetic correction
summary: Finds pixels far hotter or colder than their neighbours in the image itself and replaces them; no master dark needed.
tier: short
stage: preprocessing
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/cc.html
  - Siril 1.4.4, the help of its commands find_cosme, find_cosme_cfa
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Compares every pixel with the pixels round it. One that stands above them by more than `hotSigma` times the
image's average deviation is replaced by the mean of its neighbours; one below by more than `coldSigma` by
their median.

## Use it when

- Subs have hot pixels and no dark library has matching darks: run it over the calibrated set, before
  registration smears each hot pixel over its neighbours.
- A single image or an old master shows isolated bright or dead pixels.

## Gotchas

- With a master dark, Calibrate's own correction (`cosmetic` `dark`) is better: it knows which pixels are
  defective.
- Too low a `hotSigma` flattens the cores of small, sharp stars. 3 is the usual start; raise it if star counts
  drop after it.
- `cfa` must be on for the raw frames of a colour camera (Bayer patterns only), so that a pixel is compared
  with neighbours of its own colour.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. Known-stretched input draws a warning. The standard
Channel block does not use it: it corrects from the master dark inside Calibrate.
