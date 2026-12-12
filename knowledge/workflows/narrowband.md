---
guide: narrowband
title: Narrowband (Hα, OIII, SII)
summary: Mono narrowband from subs to SHO or HOO in the app: the standard blocks, palettes, green and magenta, stars, dual-band filters.
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/rgbcomp.html
  - https://siril.readthedocs.io/en/stable/processing/lmatch.html
  - https://siril.readthedocs.io/en/stable/processing/colors.html
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/spcc.html
  - https://siril.readthedocs.io/en/stable/processing/extraction.html
  - https://siril.org/tutorials/ghs/
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - https://thecoldestnights.com/
  - https://ssr.app.astrobin.com/forum/topic/27823/processing/sho-pallete-advice-needed
  - https://ssr.app.astrobin.com/forum/topic/44389/russell-croman-astrophotography-starxterminator/an-excellent-method-of-blending-rgb-stars-with-a-narrowband-image
  - knowledge/workflows/processing-order.md
  - knowledge/fasterism/standard-workflows.md
  - shared/src/tool/sirilscript.ts
  - shared/src/tool/sirilpm.ts
---

## What is different from broadband

- **No white point.** Each filter passes one emission line and the palette assigns lines to colours by choice.
  The aim is a balance that shows structure; photometric calibration applies only to HOO (below).
- **Unequal channels.** Hα is usually far stronger than OIII and SII. Combined as they come, the picture is
  one colour, so the channels are balanced on purpose, and the weak ones bring their noise along.
- **Odd star colours.** Stars are continuum sources rescaled along with the nebula: magenta in SHO, often with
  coloured rings because star sizes differ per filter.

## The standard route, block by block

1. **Channel block per filter** (`standard_channel`), its Filter set to that channel's filter. Hα is the
   master channel: wire its Selected frames to Reference frames of the others. Star-poor OIII or SII subs that
   fail to register: lower Register's `minPairs` and `starSigma` inside that block.
2. **Common crop**, all masters.
3. **Linear channel block per master** (`standard_linear_channel`). RC Astro wants narrowband deconvolved per
   filter, before mixing, as here; lower "sharpen nonstellar" on a thin channel, and raise "denoise" for the
   weak ones. Without RC Astro's tools, Linear channel (Siril) (`standard_linear_channel_siril`) in its place:
   it sharpens much less.
4. **Match.** OIII and SII each through Linear match (robust) (`tool_app_linearfit`) with Hα's Linear output as
   Reference (Linear match, `tool_siril_linear_match`, fits by least squares, which a faint channel's noise
   flattens). It lifts the weak channels to Hα's levels, noise included, so one stretch of the combined image
   suits all three.
5. **Combine** with Channel combination (`tool_siril_rgbcomp`): next section.
6. **Stars out**, on the combined linear image: Star removal (`tool_siril_starnet`, `stretch` on) or
   StarXTerminator. From here the starless image and the stars go side by side: each stretch is given both.
7. **Stretch the starless image**, as top-level Generalised hyperbolic stretch steps (`tool_siril_ght`): a
   `linstretch` pass with `autoBlackPoint`; a `ght` pass with `autoStretch`, a high `intensity` and
   `colourModel` `even` (a luminance weighted evenly, as a palette wants); then a gentle contrast pass. The
   colour model matters: each channel stretched alone at high intensity lands the channels' nebula levels close
   together and washes the palette out.
8. **Palette**: Remove green noise (`tool_siril_rmgreen`) on the stretched starless image for SHO; not for HOO.
9. **Stars back**: the stars go through the stretches of step 7 on their Stars ports (`in_stars` of the first
   from the star removal, each `out_stars` into the next `in_stars`), which give them the curve each gives the
   image, and the last one's `out_stars` goes to Blend images (`tool_app_blend`) "Screen" on B, the starless
   image after the palette on A. The palette is left off the stars. Nothing about the stars is tuned; "Stretch
   only luminance" on a stretch keeps their colour, and the blend's weight of B how strongly they come back.
   Curves, saturation, JPEG, Write-up follow.

Steps 6 to 9 are single steps on the top level, tuned by eye and by `measure`; none belongs in a composite.

## Palettes

- **SHO ("Hubble").** SII to `in_r`, Hα to `in_g`, OIII to `in_b`. Green-heavy wherever hydrogen dominates;
  gold and blue appear once green is cut.
- **HOO.** Hα to `in_r`, OIII to both `in_g` and `in_b`: red hydrogen, teal oxygen.
- **Balance by weights.** `kR`, `kG`, `kB` scale a channel before combining, with a live picture: pull `kG`
  down for SHO. Above 1 a weight can clip bright stars.
- **Fixed blends.** Mix masters with Blend images before combining: some Hα into the SII-red of SHO, or a
  green made of OIII with a little Hα for HOO. Or remix with Pixel math in place of the combination: one expression per
  channel (`singleExpression` off), the three masters on I1, I2, I3, weights per channel summing to 1. With the
  weights as parameters (`k=0.35`) the block can show them as sliders.
- **Dynamic blends** (the "Foraxx" family, a community recipe from The Coldest Nights) vary the mix per
  pixel. Recipes name the masters; in a Pixel math step with one expression per channel put SII on I1, Hα on
  I2, OIII on I3. Red: `(I3^~I3)*I1 + ~(I3^~I3)*I2`. Green: `((I3*I2)^~(I3*I2))*I2 + ~((I3*I2)^~(I3*I2))*I3`.
  Blue: `I3`. Meant for stretched channels with matched
  backgrounds. The recipe has not been judged on real data here.

A remix can tint the background. The sky's channels should sit within a few percent of each other before the
stretch: where one is off everywhere, take the offset out (`uneven-sky`, "One tint everywhere"): with
Background neutralization on a region of empty sky where nebulosity fills the frame, as it usually does
for a large emission nebula, since there a channel's median is its nebula, not its sky; with Pixel math of
the medians only where sky dominates.

## Green and magenta

- **Green (SHO).** Remove green noise on the combined, stretched image, `type` `averageNeutral`. Full strength
  flattens hydrogen into the other channels; practitioners quote roughly a half to four fifths (community
  habit): the step's `amount`, which every type takes (for the neutral types the step keeps that share of
  Siril's full result, for the mask types it is Siril's own amount). `maximumNeutral` removes less. Never on HOO: its teal is partly green.
- **Magenta stars.** Three steps: Invert (`tool_siril_neg`), Remove green noise, Invert. Siril's documentation
  gives the recipe, for stretched images. To confine it to the stars, apply it to the stars image before it is
  blended back, or connect a stars image to the mask input of the Remove green noise step only.

## Stars

Remove stars before stretching the nebula hard or remixing colours, on the combined image.

- Star removal and StarXTerminator give the starless image and the stars; Reduce stars gives both too,
  with the stars shrunk in its main output, and the shrunk stars alone on Reduced stars (`out_stars_reduced`):
  those into the Stars port of the first stretch, where the stars are to come back smaller.
- Recombination: Blend images "Screen" for two stretched layers, or "Weighted sum" with weights 1 and 1 and
  `normalize` off, which is exact for subtracted stars while neither image has been changed.
- Reduce stars's `saturation` below 1 whitens the stars: the plain cure for a palette's star colours.
- **RGB stars** (star colour from short R, G, B sets; common practice): process the RGB sets as in
  `broadband-colour`, registered to the same reference (Common crop has eight slots), remove the stars from
  both images, and blend the RGB image's stars onto the narrowband starless image.

## HOO with spectrophotometric calibration

Spectrophotometric colour calibration (`tool_siril_spcc`) with `narrowband` on balances HOO by real line
strengths. It needs a linear, plate-solved colour image: combine the Linear outputs (no Linear match first),
Plate solve, then the calibration with each channel's wavelength and real bandwidth (green and blue alike for
OIII), then the stretch. Siril's documentation says the same method leaves SHO strongly green and recommends
balancing that palette by hand.

## Dual-band filters on colour cameras

Possible in outline; not tried on real data in the app. Calibrate the raw frames as a mosaic (`cfa` on,
`debayer` off), run Extract Hα and OIII (`tool_siril_extract_HaOIII`) over the calibrated set, and take each
of its two output sets through selection, registration and stacking as a mono channel, both registered onto
one reference; then HOO as above. The standard Channel block does not do the split: build that channel from
single steps. From a colour master made elsewhere, Channel extraction gives red (mostly Hα) and green and blue
(both OIII), cross-contaminated.

## Typical adjustments

- **Hα overwhelms everything.** Confirm the weak channels went through Linear match onto Hα; lower `kG` (SHO)
  or `kR` (HOO); raise Remove green noise's amount; blend less Hα into other channels.
- **A channel with no signal.** A thin stack, cloud, or dusk subs can leave a master (often OIII) that is
  gradient and noise with no nebula in it. Say so, and offer two channels (`empty-channel`).
- **OIII weak and noisy.** More denoising and less sharpening in its Linear block; a lower weight for it,
  accepting a redder picture; otherwise more exposure.
- **Too green.** Remove green noise's amount up in steps, or `kG` down; if stars then turn magenta, the Invert
  trick.
- **Too flat.** A contrast pass of the hyperbolic stretch with its symmetry point inside the nebula's range;
  an S on the lightness curve; Local contrast, masked.
