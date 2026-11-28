---
tool: tool_siril_mtf
title: Histogram transformation
summary: Siril's mtf: a black point, a midtones balance and a white point, for every channel or for the ones chosen.
tier: full
stage: either
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/stretching.html
  - Siril 1.4.4, the help of its commands mtf and autostretch
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/tool/mtf.ts
  - shared/src/execution/linearity.ts
---

## What it does

Siril's midtones transfer: every value at or below the shadows level becomes black, every value at or above
the highlights level white, and what is between is bent by a midtones balance (0.5 bends nothing, lower lifts
the dark end). It is applied to all channels alike, or to the ones named.

## Use it when

- A stretch is wanted that is one number: the midtones balance.
- Only the black point is to move: shadows raised, midtones left at 0.5, which keeps a linear image linear.
- One or two channels need a correction of their own before calibration can do it properly (a narrowband
  palette balanced by hand).

## Don't use it when

- Colour was calibrated and only some channels would be stretched: that discards the balance. Stretch all.
- Stars bloat and pale under it: the midtones curve lifts everything faint, star wings included. The
  generalised hyperbolic stretch protects them.

## Where it goes

As the stretch itself, after all linear work; or, with the midtones at 0.5, anywhere a black point is to be
set.

## Settings that matter

- `mid` (Midtones balance): a stretch from linear is a small value, a few thousandths to a few hundredths by
  the image. Siril takes it only above 0 and below 1.
- `low` (Shadows): just under the sky. Above the darkest sky it clips faint signal to black for good.
- `high` (Highlights): leave at 1; lowering it clips stars for nothing.
- `channels` (Channels): `all`, or `R`, `G`, `B`, `RG`, `RB`, `GB`.

## What to expect

Instant. Watch the share of pixels at 0 in `measure` after raising the shadows.

## Gotchas

- On a greyscale image Siril counts the one channel as red: with a choice of channels that leaves red out,
  the step changes nothing.
- Shadows above highlights leave nothing of the image and fail the step; at one level they make a hard
  threshold.
- Numbers for one image are wrong for the next: for a stretch that fits whatever arrives, Auto stretch
  (`tool_siril_autostretch`) or the Auto stretch block. The step's editor has an Auto stretch button that
  fills in what Siril's linked autostretch would choose, as a start.

## Alternatives

Auto stretch (`tool_siril_autostretch`) for the automatic version. Generalised hyperbolic stretch
(`tool_siril_ght`) for placement and protection. Curves (`tool_app_curves`) on stretched data.

## In Fasterism

Ports: `in_image` (one image or a set), optional `in_mask`, `out_image`. Optional `in_stars` and `out_stars`: the
stars separated from the image, given the curve the image is given (with the numbers it found from the image),
so that screened back onto the result they are what the curve makes of the image with its stars; feed each
stretch's `out_stars` to the next one's `in_stars` and the last to a screen blend. `starsLuminance` (shown while
stars arrive) keeps their colour. Not for a step run over a set. Settings:
`{ "low": 0.001, "mid": 0.02, "high": 1, "channels": "all" }`. The step's editor shows the histogram arriving
with the three markers to drag and the result live. The output counts as stretched only when the midtones
balance is other than 0.5; otherwise it passes on what arrived.
