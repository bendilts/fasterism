---
guide: calibration-and-stacking
title: From raw frames to a linear master
summary: What lights, darks, flats and bias are, how the app pairs and stacks them, and how to judge the master that comes out.
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/preprocessing/calibration.html
  - https://siril.readthedocs.io/en/stable/preprocessing/registration.html
  - https://siril.readthedocs.io/en/stable/preprocessing/drizzle.html
  - https://siril.readthedocs.io/en/stable/preprocessing/stacking.html
  - https://www.skyandtelescope.com/astronomy-blogs/astrophotography-jerry-lodriguss/why-how-dither-astro-images/
  - https://astrobackyard.com/dithering-astrophotography/
  - https://www.astropixelprocessor.com/community/main-forum/calibration-frames-summary-and-how-many/
  - https://ssr.app.astrobin.com/forum/topic/105373/integration-time-diminishing-returns
  - knowledge/fasterism/standard-workflows.md
  - knowledge/fasterism/concepts.md
  - server/src/engine/runners.ts
  - server/worker/ops_preprocess.py
  - shared/src/workflow/standard.ts
---

## The frames

A raw sub is sky signal multiplied by the optics' uneven illumination, plus a constant offset, plus heat
signal from the sensor. Calibration frames measure those additions so they can be undone. Each kind is
averaged into a master first, because a single frame's random noise would be added to every light.

| Frame     | How it is taken                          | Must match                                                       | Removes                               | Missing or wrong: what shows                                                                                     |
| --------- | ---------------------------------------- | ---------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Dark      | covered, same exposure as the lights     | exposure, gain, offset, temperature, binning                     | heat signal, hot pixels, glow, offset | hot-pixel speckle or streaks, glow in corners or edges; mismatched, glow is left over or dug out as dark patches |
| Flat      | evenly lit, through the telescope        | the optical train: filter, focus, camera rotation, dust; binning | vignetting, dust shadows              | dark corners, dust rings; if anything moved, rings come out embossed or bright                                   |
| Flat-dark | covered, at the flats' exposure and gain | the flats                                                        | offset and heat signal in the flats   | flats over- or under-correct: corners too bright or still dark                                                   |
| Bias      | covered, shortest exposure               | gain, offset, binning                                            | offset alone                          | as for flat-darks; also needed for dark scaling                                                                  |

Lights are the exposures of the target. A flat's exposure need not match theirs; flats are needed per filter,
and again whenever the camera is rotated or removed. The flat symptoms are community diagnosis.

**How many.** Calibration adds the masters' noise to every light, so Siril's documentation asks for many
frames. Guides and forums commonly say 20 to 50 of each (habit).

## Matched darks, or scaled darks

- **Scaled darks** (the older, CCD-era way): bias frames plus one set of long darks; the dark has its bias
  taken out and is scaled to each light, so nothing need match in exposure or temperature. Calibrate's
  `darkOptimization` does this and needs a master bias.
- **Matched darks** (current practice for cooled CMOS cameras): darks at the lights' exposure, gain and
  temperature, subtracted whole, with no bias, since the dark already contains the offset; dark-flats for the
  flats. Amplifier glow does not scale with exposure, and some sensors give unstable bias at very short
  exposures. Bias in place of dark-flats is accepted where the camera's bias is stable and the flats are
  short; Siril also takes a constant bias level in place of a master bias.

The standard Channel block follows the matched route: no bias on the lights, no dark scaling.

## How the app finds and pairs frames

- **Files** lists a folder (recursively, with a name pattern). Point it at the session; the block's own Files
  steps read `calibration/darks` and `calibration/biases` in the home directory (block settings).
- **Select by header** keeps frames by `IMAGETYP` and `FILTER`. When nothing matches, its status line lists
  the values present.
- **Match calibration frames** takes from the library the darks sharing `GAIN`, `OFFSET`, `XBINNING` and
  `INSTRUME` with the first light, `CCD-TEMP` within the tolerance (3° in the block) and `EXPTIME` near. The
  block runs it again for the flats: darks within 10% of the flats' exposure are the dark-flats (so keep them
  in the dark library), and bias frames are the fallback.

Missing headers: a keyword the lights lack is not compared (no `CCD-TEMP` means darks of any temperature
match), but a library frame lacking a keyword the lights have is left out. Then sort by folder or name inside
the block: a Files step with a pattern, wired straight to the master's Stack.

An empty match is not an error: that master is skipped. "No Dark frames fit" in a status line means no dark
was subtracted. But a Calibrate step left with no master at all fails; `standard-workflows` says what to do
then.

## The Channel block, step by step

1. Masters: Stack of the darks, of the flats' darks, and of the calibrated flats.
2. Calibrate: subtracts the master dark from each light, divides by the master flat, and replaces the hot and
   cold pixels found on the master dark.
3. Select subframes: drops blurred, elongated, starless and clouded subs by their distance from the median
   (limits on the block) and writes a weight into each of the rest. The approved subs are the block's Selected
   frames.
4. Pick one frame, then Register: puts every sub on one pixel grid.
5. Sky matching: gives every sub one sky (one transparency factor and a smooth glow taken off each).
6. Stack: rejects outliers (trails, cosmic rays) and averages, each sub by its weight.

**Registration reference.** Every output inherits its framing. A sharp, well-centred, star-rich sub is the
usual choice (habit). The block takes the sub with most stars among 12 arbitrary frames. All filters must
share one reference: wire the master channel's Selected frames to every other block's Reference frames.

**Sky matching** matters when subs differ in gradient or transparency (Moon, changing altitude, several
nights), and whenever they do not cover the same area (a field turned between frames): without it the master
shows seams in the shapes of the frames, and rejection misses trails or eats signal. The master carries the
sky of one sub: the one most like all the others, unless one is given.

**Stacking settings** depend on the frame count, and the block's Stack chooses by it (`rejection` `auto`):
percentile clipping under six frames, where no sigma clipping can reject anything, Winsorized sigma clipping
from there, the generalized ESD test from fifty. Each sub counts by the weight Select subframes gave it: star
signal against noise, and sharpness.

## Dithering

Dithering moves the pointing a little, at random, between exposures. Registered on the stars, the sensor's
fixed defects then land on different sky pixels in each sub, so rejection discards hot pixels and the fixed
pattern averages down. Without it, slow drift in one direction drags the pattern into streaks across the stack
(walking noise); drift is no substitute. Dithering happens at capture: the app can only reveal its absence.
Drizzle (an option of Register) depends on it.

## How much is enough

Signal-to-noise grows with the square root of total exposure: doubling it costs four times the hours. No
source gives a threshold; community figures run from a few hours to twenty or more. Say what more data would
buy, not a requirement.

## Judging the master

- Status lines: Select counts ("n of m files"), Match counts, frames calibrated, registered, normalized and
  stacked; no skipped steps that should have run.
- Register's `measured:` line names the frames that did not register; few stars or a wide FWHM marks them.
- Stack gives the share of pixels rejected low and high. Next to nothing rejected means rejection is not
  working; a trail in the master means the same.
- **Flats that do not belong.** A folder of flats often holds a few test exposures: another exposure time, or
  taken before the camera had cooled. Mixed into a master flat they spoil it quietly. Leave them out by
  exposure with Select by header ("Other keywords": `EXPTIME` and the value exactly as the header has it).
- **A camera rotated during the night** (a meridian flip is half a turn and harmless; anything else is not).
  The subs then cover different parts of the sky: the area all of them cover is small, the master has steps
  where coverage ends, and a reference from the odd group is a poor one. Pick the reference from the largest
  group with clean sky, crop to the area every channel covers, and expect a gradient that differs between the
  groups.
- **Culling.** Limits tuned on another night do not carry over (`subs-lost`).
- The picture (auto-stretched): round stars, no trails, no speckle or streaks, no dust rings, corners no
  darker than a smooth sky gradient explains. Ragged dark borders are normal: crop next.

## Not possible in the app today

- **Camera raw files.** The preprocessing steps take FITS frames; nothing converts DSLR raw files.
- **Mosaics and stacks of unlike setups.** Registration is by star matching onto one frame; there is none by
  plate solution.
- **Merging exposure lengths** for a core the long subs saturate.
