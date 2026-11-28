---
tool: tool_siril_platesolve
title: Plate solve
summary: Finds where in the sky the image is from its stars and writes the solution into it; what the colour calibrations need.
tier: full
stage: linear
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/astrometry/platesolving.html
  - Siril 1.4.4, the help of its commands platesolve
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/workflow/standard.ts
---

## What it does

Matches the stars of the image against a star catalogue and stores the result in the image's header: the sky
coordinates of every pixel, the image scale and the rotation. The pixels are not changed. It needs a starting
point (roughly where the image is centred) and the image scale, which it works out from the focal length and
the pixel size.

## Use it when

- Photometric or spectrophotometric colour calibration follows: both refuse an image without a solution.
- The scale, field of view or orientation of an image is wanted (the log reports them).

## Don't use it when

- The image already has a solution and nothing since has dropped it: the step then does nothing, unless
  `force` is on.
- The image is starless or heavily stretched and processed: solve the linear master and let the solution
  travel with it.

## Where it goes

On the linear master, after the crop, before colour calibration. Most steps keep the solution; Resample and
Binning drop it (seen in Siril 1.4.4).

## Settings that matter

- `centre` (Centre): right ascension and declination, as `22:47:42, +58:10:07` or in degrees. Empty takes them
  from the header, where the capture program usually wrote them. A master with no coordinates in its header
  needs this typed in.
- `focalLength`, `pixelSize` (Focal length, Pixel size): 0 reads them from the header. Set them when the
  header lacks them or has them wrong (a reducer not accounted for, binning); a wrong scale is the commonest
  reason a solve fails.
- `catalogue` (Star catalogue): `auto` lets Siril choose, preferring catalogues installed locally and
  otherwise fetching one over the network.
- `limitMagnitude` (Limit magnitude): empty is automatic; `+1` or `-1` shifts it when Siril finds too few or
  far too many catalogue stars for the field.
- `localAstrometryNet` with `blindPosition`, `blindResolution` (Solve with the astrometry.net installed here;
  position or scale unknown): the way to solve an image of unknown position or scale, if that solver and its
  index files are installed.

## What to expect

Seconds. The picture looks the same; the log has the centre found, the scale in arcseconds per pixel, the
rotation and the field of view. A failure stops the step with Siril's message.

## Gotchas

- No network and no local catalogue: nothing to match against. Siril's documentation recommends installing its
  local Gaia extract for all astrometry.
- Soft or trailed stars are not detected, and a field with few stars may not match. The step has no star
  detection settings: where a soft master will not solve, solve it after deconvolution has tightened its
  stars.
- Fields wider than about 5° are solved on their centre only, to keep distortion out; `noCrop` uses the whole
  frame.
- `sipOrder` adds a distortion model; 0 leaves it as set in Siril.

## Alternatives

None in the app. A solution written by the capture program or by another solver is as good, if it is still
valid for the pixels (no resampling since).

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`: the same image with the solution in its header. `noFlip`
is on: Siril would otherwise turn over an image it finds mirrored, which no step after expects. The catalogues
and the astrometry preferences are those of the app's own Siril configuration, which starts as a copy of the
user's: catalogues installed in the user's Siril are found. The standard Linear colour block runs it on the
combined image, at its defaults, before its colour calibration.
