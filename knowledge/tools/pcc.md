---
tool: tool_siril_pcc
title: Photometric colour calibration
summary: Sets the white balance of a plate-solved linear colour image from the catalogue colours of its own stars.
tier: full
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/pcc.html
  - Siril 1.4.4, the help of its commands pcc
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/workflow/standard.ts
---

## What it does

Measures the stars of the image, looks up the colour each has in a catalogue, and scales the three channels so
that measured and catalogued colours agree. It also makes the sky background neutral. The result is a white
balance fixed by measurement, with no choice of "what is white" by eye.

## Use it when

- A broadband colour image (R, G, B filters combined, or a colour camera) is to get natural colour.
- Spectrophotometric calibration is not possible: sensor and filters are unknown to Siril's database, or the
  Gaia archive it reads is out of reach and no catalogue is installed. This step reads another service (NOMAD
  and APASS from a catalogue served by VizieR), so it may work when that one does not.

## Don't use it when

- The channels are narrowband: star colours through line filters do not match a catalogue. The palette is
  balanced by hand instead (`narrowband`).
- The image is stretched or has no plate solution: the step is refused or fails.
- A light-pollution or dual-band filter was in the path: Siril's documentation says the result then deviates
  clearly.

## Where it goes

Linear, on the combined colour image, after Plate solve (`tool_siril_platesolve`) and after gradient removal:
a coloured gradient spoils both the star measurements and the background reference. Before deconvolution and
noise reduction.

## Settings that matter

- `catalogue` (Star catalogue): `auto` is Siril's choice, an online catalogue unless one is installed. `gaia`
  or `localgaia` use Gaia's modelled star temperatures, which Siril's documentation calls more accurate than
  the colour indices of the older catalogues.
- `limitMagnitude` (Limit magnitude): empty is automatic. `+1` brings fainter stars when too few are found.
- `backgroundToleranceLow`, `backgroundToleranceHigh` (Background reference tolerance): which pixels count as
  sky for the neutral background, in sigma round the image's median. Narrow the upper one when nebulosity is
  tinting the reference.

## What to expect

Seconds, plus the catalogue download. The status line gives the stars used and the three factors ("64 stars:
red × 1.000, green × 0.774, blue × 0.658"); the log adds their deviation. Hundreds of stars and a small
deviation are a good run. Siril warns when the solution is
imprecise and names the usual cause: a gradient still in the image.

## Gotchas

- It needs the network, or a catalogue installed in Siril (NOMAD and the Gaia extract can be; APASS is online
  only).
- A nebula that covers the whole field leaves no sky for the background reference: the background comes out
  tinted the nebula's complement.
- Many stars rejected is normal; too few used (a small, star-poor field) makes the factors unreliable.
- Do not follow it with an unlinked stretch or per-channel curves: they undo the balance.

## Alternatives

Spectrophotometric colour calibration (`tool_siril_spcc`) uses the stars' spectra with the sensor's and
filters' own curves, and is the method Siril now recommends and the standard block's; it needs those named and
a larger catalogue.
Without stars to go by, Linear match (`tool_siril_linear_match`) of the channels to one of them at least
removes a cast.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. A single-channel image stops the step, saying it needs
colour; known-stretched input cannot be connected. No standard block uses it: the Linear colour block
(`standard_linear_colour`) calibrates spectrophotometrically, and replacing that step inside with this one
(after the same Plate solve and Background extraction) is how to calibrate equipment Siril's database lacks.
