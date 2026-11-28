---
tool: tool_siril_unpurple
title: Remove purple fringing
summary: Turns down the purple halos that refractors and fast lenses put round stars, by lowering blue where purple is.
tier: short
stage: nonlinear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/unpurple.html
  - Siril 1.4.4, the help of its commands unpurple
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Finds purple pixels and reduces their blue, which is what makes an out-of-focus blue halo purple. Either
everywhere above a brightness threshold, or only round the stars Siril detects.

## Use it when

- A broadband colour image from an achromat or a camera lens has purple or blue rings round its stars.

## Gotchas

- It is cosmetic and made for stretched images.
- Without `starMask` it acts on every purple pixel brighter than `threshold`: right for a stars image, wrong
  on a picture with magenta or violet nebulosity, whose colour shifts. Keep `threshold` low there.
- With `starMask`, `threshold` means something else: how far round each star the effect reaches (about 0.5 is
  Siril's suggestion). Too small leaves a purple rim.
- `blue` is how much blue is kept in the purple: about 0.12 to 0.15 by Siril's documentation. Lower turns the
  fringe yellow.
- A fringe that is the same on one side of every star is channels out of register, not this.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. The step previews on a crop. On a
single-channel image the step stops, saying it needs colour.
