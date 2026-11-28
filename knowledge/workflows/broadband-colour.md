---
guide: broadband-colour
title: Broadband colour (RGB, LRGB, one-shot colour)
summary: Natural-colour processing in the app: combine linear, calibrate on the stars, a colour-preserving stretch, luminance, colour cameras.
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/pcc.html
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/spcc.html
  - https://siril.readthedocs.io/en/stable/processing/rgbcomp.html
  - https://siril.readthedocs.io/en/stable/processing/stretching.html
  - https://siril.readthedocs.io/en/stable/processing/denoising.html
  - https://siril.org/tutorials/ghs/
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - https://ssr.app.astrobin.com/forum/topic/104715/lrgb-vs-lrgb-processing-comparison
  - knowledge/workflows/processing-order.md
  - knowledge/fasterism/standard-workflows.md
  - shared/src/workflow/standard.ts
  - shared/src/tool/sirilscript.ts
---

## The goal

Natural colour: a white balance fixed by measurement, a neutral background, and star colour that survives the
stretch. All three rest on the R, G, B ratios set at calibration, so every later step must treat the channels
alike.

## Where this leaves the standard workflows

The route below is what the standard blocks do: Channel blocks, Common crop, a Linear colour block (steps 3 to
7), then the stretch and the finishing steps on the top level, without Remove green noise. Not for broadband: Linear
match of the colour channels (it erases the differences calibration should measure), and the Linear channel
block, except for luminance.

## The route for mono R, G, B

1. **Channel block per filter**, the master channel's Selected frames wired to Reference frames of the others.
2. **Common crop**, every master, L included.
3. **Channel combination** (`tool_siril_rgbcomp`) on the linear Cropped outputs, R, G, B to `in_r`, `in_g`,
   `in_b`, weights at 1. No matching first: the calibration computes its own factors.
4. **Plate solve** (`tool_siril_platesolve`).
5. **Gradient removal on the colour image**: Background extraction (`tool_siril_subsky`), a plane in the
   block. One step for the three channels' sake: the same settings act on each, so the sky keeps one colour.
6. **Colour calibration.** The block uses Spectrophotometric colour calibration (`tool_siril_spcc`), the
   method Siril now recommends: it models the sensor and each filter, which must be named exactly as Siril's
   database has them. The Settings page keeps those names (Settings › Filters); the block's Red filter, Green
   filter and Blue filter are filter choices that write them in, and the sensor is taken from the settings
   when the block is added. White reference is a setting of the block. A wrong sensor or filter gives a
   confident wrong balance; where the exact ones are not listed, choose the nearest (Siril's `spcc_list`
   prints the names). Photometric colour calibration (`tool_siril_pcc`) names no equipment, for what the
   database lacks. Either needs the network unless the catalogue is installed in Siril, and they read
   different services (a catalogue served by VizieR, the Gaia archive): when one is unreachable, try the
   other. The status line gives the stars used and the three factors.
7. **BlurXTerminator** on the colour image, which is how RC Astro prefers it, then **NoiseXTerminator**; turn
   its colour separation on inside the block to remove more colour noise than brightness noise. Without RC
   Astro's tools: Denoise (`tool_siril_denoise`), which Siril's documentation finds weak on the colour noise
   of composited images, and no deconvolution unless the data is strong.
8. **A colour-preserving stretch**, one for all channels (below).
9. **Finish.** Curves for contrast, then saturation, as top-level steps. No Remove green noise, which alters
   calibrated colour, unless green noise remains in the sky.

## The stretch and star colour

- A linked midtones stretch (the Auto stretch block, Auto stretch with `linked` on) keeps the balance, but any
  such stretch pushes bright colours toward white: stars come out pale.
- Arcsinh stretch (`tool_siril_asinh`) scales the three channels of a pixel by one factor and keeps star
  colour. Its strength and black point must be found on the image, on the step's live picture. It usually
  needs a mild curve afterwards.
- Generalised hyperbolic stretch (`tool_siril_ght`) with a luminance `colourModel` (`human`) does the same with a curve placed by
  hand or by its automatic settings, and protects the highlights.
- Never stretch channels separately after calibration: Auto stretch unlinked, a single-colour row of Histogram
  transformation and per-channel curves all discard the balance.
- Saturate after the stretch, through a mask that is dark on the sky. A star whose core clipped has no colour
  left to saturate; colour then lives only in its halo, which "adjust star halos" in BlurXTerminator helps
  keep.

## Luminance

Process L apart while linear: a Linear channel block suits a mono L master. Stretch L and the RGB separately.
LRGB combination (`tool_siril_lrgb`) refuses linear inputs; the stretched RGB goes on its "Colour image"
input, with L on `in_l`. Siril's own advice is the same: calibrate colour on RGB alone, add L after the
stretch.

Match brightness first; a luminance brighter than the colour's own lightness washes the colour out and brings
up chroma noise. `kL` scales the luminance; a closer match is Linear match of L against the lightness
extracted from the colour image (the LRGB card).

L is not always worth it (practitioner judgment, not documented). It pays for faint galaxies and dust, where a
deep L carries detail the colour lacks. Skip it when L has little more integration than a colour channel, when
its seeing was worse, or for star fields and clusters, where colour is the subject and bright L cores bleach
stars.

**Hα into red (HaRGB).** After colour calibration and the colour stretch: a Pixel math step on the stretched
colour image, per channel (`singleExpression` off), red `I1 + k*max(0, I2 - med(I2) - mdev(I2))` with `k=0.6`
in Parameters, green `I1`, blue `I1`, and on I2 the stretched, starless Hα. Only Hα above its sky
goes in, so the background keeps its colour and the stars theirs. Lower `k` if the hydrogen regions look
painted on. (Practice, not documented.)

## One-shot colour

- **Raw subs**: Calibrate can treat frames as a colour sensor's mosaic and demosaic them (`cfa`, `debayer`,
  `equalizeCfa`), after which registration and stacking give a colour master. No standard block sets this up
  and it was not tried on real data: `standard-workflows`, "One-shot colour". Siril's documentation notes that
  drizzling the undebayered frames gives cleaner colour than interpolated demosaicing; Register's drizzle
  option is the app's way to that, equally untried.
- **From a colour master**: Files with `linearity` linear and Pick one frame; Auto crop if edges are ragged;
  then steps 4 to 9 as single steps. For the spectrophotometric calibration set `sensorType` to `osc`.
- Dual-band filters belong to `narrowband`.

## Typical adjustments

- **Green cast.** Find the cause first: calibration skipped or given wrong equipment, a remaining gradient,
  uncropped edges. Only then Remove green noise, at low amount, for green background noise.
- **Magenta cast.** Remove green noise overdone, or the background reference held nebulosity: narrow the
  calibration's upper background tolerance.
- **Dull colour.** Swap the automatic stretch for the arcsinh or the hyperbolic stretch with a luminance colour model; lift
  the saturation curve; dim an over-bright L.
- **Burnt star cores.** Clipped in the subs: Unclip stars (`tool_siril_unclipstars`) rebuilds a profile on the
  linear image, as an estimate. Clipped in processing: stretch less, lower the hyperbolic stretch's highlight
  protection point. Dark rings after sharpening: lower "sharpen stars" or raise "adjust star halos".
