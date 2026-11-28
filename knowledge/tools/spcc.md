---
tool: tool_siril_spcc
title: Spectrophotometric colour calibration
summary: White balance from the Gaia spectra of the image's stars seen through the named sensor and filters; also balances HOO.
tier: full
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/spcc.html
  - Siril 1.4.4, the help of its commands spcc, spcc_list
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/filters.ts
  - shared/src/settings.ts
  - shared/src/workflow/standard.ts
  - server/worker/ops_siril.py
---

## What it does

For each star of a plate-solved image it takes the star's measured spectrum from Gaia DR3, works out what this
camera should have recorded through these filters, and scales the channels until the image agrees. Because
sensor and filters are modelled, the result is closer to true colour than a calibration on catalogue colour
indices, and a narrowband mode balances emission-line channels by their real strengths.

## Use it when

- A broadband colour image is to be calibrated and the sensor and filters are in Siril's database (or near
  matches are).
- An HOO or other two-line image should have its lines in their true ratio.

## Don't use it when

- The palette is SHO: calibrated to real intensities it comes out strongly green, as Siril's documentation
  says. Balance that palette by hand.
- The sensor and filters are unknown: a wrong curve gives a confidently wrong balance. Photometric colour
  calibration (`tool_siril_pcc`) asks for none.
- The image is stretched or unsolved.

## Where it goes

As Photometric colour calibration: linear, combined, solved, gradient removed. For LRGB, calibrate the RGB
image and add luminance after the stretch.

## Settings that matter

- `sensorType` (Camera): `mono` with `monoSensor`, `redFilter`, `greenFilter`, `blueFilter`; or `osc` with
  `oscSensor`, `oscFilter` and, for a DSLR, `oscLowPassFilter`. Each is a name exactly as Siril lists it
  (`spcc_list` in Siril's console prints them). The sensor and, unless `narrowband` is on, the three filters
  must be named: the step stops, saying which is missing.
- `whiteReference` (White reference): "Average Spiral Galaxy" suits most scenes; "Star, type G2(v)" for
  sunlight (`spcc_list whiteref`).
- `narrowband` with `redWavelength`, `redBandwidth` and the green and blue pairs (Narrowband filters): each
  channel's line and the filter's real bandwidth in nanometres. For HOO give green and blue the same values.
- `catalogue` (Gaia DR3 spectra): `auto` uses the installed catalogue if there is one and the online archive
  otherwise.

## What to expect

Seconds once the catalogue data is at hand. The status line gives the stars used and the factors ("64 stars:
red × 1.000, green × 0.774, blue × 0.658"); factors far from those of earlier nights with the same equipment
point to a wrong name.

## Gotchas

- A name Siril does not know is passed over without a word, and the calibration runs with something else:
  check the names against Siril's lists, and the log.
- The online Gaia archive is sometimes down; then a locally installed catalogue works (a large download,
  installed from Siril), or Photometric colour calibration, which reads another service (a catalogue served
  by VizieR) and may be reachable.
- `oscLowPassFilter` empty means the camera has none. For an unmodified DSLR, Siril's documentation says to
  name "Full spectrum": the camera curves in its database already include the stock filter.
- Narrowband and dual-band filters are not in the database: that is what `narrowband` is for.
- Do not follow it with an unlinked stretch.

## Alternatives

Photometric colour calibration for unknown equipment, or when the Gaia archive is out of reach and its
catalogue service is not. Remove
green (`tool_siril_rmgreen`) is no calibration, only a cosmetic for a palette.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. The Settings page (Filters) holds the sensor's name in
Siril's database and, per filter, the filter's: a composite can show `redFilter`, `greenFilter` and
`blueFilter` as filter choices that take that name (the `spccName` part), with the wavelength and bandwidth
settings taking theirs. A step added in the editor takes the sensor's name (`monoSensor`, or `sensorType`
`osc` and `oscSensor` for a colour sensor), and so do the steps inside a standard block or saved composite
added there whose sensor is still the tool's default; a step added any other way keeps the default. The Linear
colour block (`standard_linear_colour`) calibrates with this tool: its Red filter, Green filter and Blue
filter are such filter choices, and White reference is shown beside them. Known-stretched or single-channel
input is refused.
`atmosphericCorrection` is optional (it models scattering only) and takes the pressure at the site.
