---
guide: processing-order
title: The order of operations
summary: The spine of a deep-sky run from raw frames to finished image, why each stage sits where it does.
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/preprocessing/calibration.html
  - https://siril.readthedocs.io/en/stable/preprocessing/registration.html
  - https://siril.readthedocs.io/en/stable/preprocessing/stacking.html
  - https://siril.readthedocs.io/en/stable/processing/background.html
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/pcc.html
  - https://siril.readthedocs.io/en/stable/processing/color-calibration/spcc.html
  - https://siril.readthedocs.io/en/stable/processing/deconvolution.html
  - https://siril.readthedocs.io/en/stable/processing/denoising.html
  - https://siril.readthedocs.io/en/stable/processing/stretching.html
  - https://siril.readthedocs.io/en/stable/processing/colors.html
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - shared/src/workflow/standard.ts
  - shared/src/execution/linearity.ts
---

## The one idea: linear, then stretched

Until it is stretched, a pixel's value is proportional to the light that fell on it. Everything that measures
or models the data physically needs that proportionality: calibration arithmetic, pixel rejection in stacking,
gradient models (a gradient is added light, so it is subtracted), photometric colour calibration (star fluxes
against a catalogue) and deconvolution (the blur is one shape only while the data are linear). The stretch
breaks proportionality for good. Tools that shape the picture as it is seen (curves, local contrast,
saturation) come after it. So the question to ask of any step is which side of the stretch it belongs on.

Fasterism tracks this per line: linear, stretched or unknown. It will not connect a known-stretched image
to BlurXTerminator or the two colour calibrations, nor a known-linear one to Curves, Local contrast or LRGB
combination; where a side is only convention (Background extraction, Deconvolution and Linear match on
stretched data; saturation and sharpening on linear data) the line is drawn with a warning. Unknown is let
through: Pixel math output and Files with no `linearity` set are unknown, and there the assistant must keep
track itself. `concepts` has the full list.

## The stages in order

Preprocessing (every sub, per filter):

1. **Calibration.** Darks, bias or dark-flats, and flats remove the sensor's and optics' signature; nothing
   later can undo it. Calibrate (`tool_app_calibrate`), masters from Stack (`tool_app_stack`), frames found by
   Select by header and Match calibration frames. Hot and cold pixels go here too, from the master dark,
   before interpolation smears them; without a dark, Cosmetic correction (`tool_siril_find_cosme`) over the
   set. Banded sensors: Remove banding (`tool_siril_fixbanding`) over the set.
2. **Demosaicing** (one-shot colour only): part of Calibrate (`debayer`), after the mosaic has been
   calibrated.
3. **Selection.** Select subframes (`tool_app_subframes`) measures the calibrated subs and drops the blurred,
   trailed and clouded ones.
4. **Registration.** Register (`tool_app_register`), every filter onto one reference frame.
5. **Sky matching.** Sky matching (`tool_app_skymatch`) gives every sub one sky (transparency and a smooth
   glow), so rejection works across a changing sky and the frames' edges leave no seams.
6. **Stacking.** Stack (`tool_app_stack`) with pixel rejection.

The standard Channel block runs 1 and 3 to 6 in this order. Drizzle, where wanted, is an option of stage 4.

Linear post-processing (the master):

7. **Crop** stacking edges first: they mislead gradient models and statistics. Auto crop (`tool_app_autocrop`;
   the Common crop block cuts every channel alike), Crop (`tool_siril_crop`).
8. **Combine** mono broadband channels (Channel combination, `tool_siril_rgbcomp`), so the colour image is
   treated as one from here.
9. **Plate solve** (`tool_siril_platesolve`), which the colour calibrations need.
10. **Gradient removal.** Background model (`tool_app_backgroundmodel`), a plane; the Starless gradient
    removal block where stars get in the way or the flats left the corners brighter or darker.
11. **Colour calibration.** Spectrophotometric colour calibration (`tool_siril_spcc`), the Linear colour
    block's, or Photometric (`tool_siril_pcc`) for equipment Siril's database lacks. Broadband only; HOO can
    use the former's narrowband mode.
12. **Deconvolution.** BlurXTerminator (RC Astro, paid); Siril's own Deconvolution (`tool_siril_rl`) needs a
    PSF and careful tuning.
13. **Linear noise reduction.** NoiseXTerminator (RC Astro, paid) or Denoise (`tool_siril_denoise`).
14. **Star removal** (optional). Star removal with StarNet (`tool_siril_starnet`, free) or StarXTerminator
    (paid): the starless image and the stars, processed apart from here.

The standard Linear channel block runs 10, 12, 13 on one mono channel; Linear colour runs 8 to 13.

15. **The stretch.** Generalised hyperbolic stretch (`tool_siril_ght`), placed by hand or with its automatic
    settings, often two or three passes; Arcsinh stretch for star colour; Auto stretch and the Auto stretch
    block for an automatic result. Narrowband channels are matched (Linear match) and combined before it.

Non-linear:

16. **Palette and colour.** Remove green noise (`tool_siril_rmgreen`) for a narrowband palette; Curves
    (`tool_app_curves`), Saturation (`tool_siril_satu`).
17. **Contrast.** Further hyperbolic stretch passes, Curves, Local contrast (`tool_siril_clahe`). LRGB
    combination belongs here.
18. **Noise reduction**, the remainder that the stretch revealed, lighter than the linear pass.
19. **Stars.** Separate stars (`tool_app_reducestars`); stars back with Blend images (`tool_app_blend`).
20. **Sharpening**, last and masked, because it amplifies whatever noise is left. Unsharp mask, Wavelet
    sharpening.
21. **Output.** JPEG, TIFF, Write-up.

## Where practitioners disagree

- **Gradient removal or colour calibration first.** Gradient first: a coloured gradient spoils the background
  reference and, by Siril's documentation, the star measurements. That is the default here.
- **Deconvolution and noise reduction.** RC Astro is categorical for its own tools: BlurXTerminator before any
  noise reduction. Siril's documentation says the opposite of its own tools: a light Denoise before
  Deconvolution, since classical deconvolution sharpens noise. Follow each maker for its own pair, and do not
  mix a classical deconvolution with BlurXTerminator.
- **Colour calibration and BlurXTerminator.** RC Astro suggests a correct-only pass, then calibration, then
  sharpening; many calibrate, then run one full pass. Default: calibration, then one pass (the Linear colour
  block).
- **Deconvolution per channel or combined.** RC Astro prefers the combined colour image; narrowband channels
  are deconvolved each before mixing. Default: combined for R, G, B, per channel for narrowband and luminance.
- **Remove green noise linear or stretched.** Siril's documentation designs it for stretched data. Default: after
  the first stretch, by eye, for palettes; none for calibrated broadband.
- **Noise reduction before or after the stretch.** Linear: noise is simplest before it is amplified, and
  Siril's Denoise assumes it. After: a linear pass can leave a blotchy background and makes an automatic
  stretch harder. Default: a linear pass after deconvolution, a light one after the stretch; move the first if
  the background turns blotchy.
- **Star removal linear or stretched.** Linear lets the two images be stretched apart and is the default here;
  some remove after a moderate stretch and report fewer leftovers (not documented).

## How the order changes

- **One-shot colour.** Stage 2 applies; the master is colour, so stage 8 is skipped and 9 to 14 run once.
- **Mono LRGB.** Each filter through stage 7. R, G, B through 8 to 13 (the Linear colour block), then
  stretched. Luminance takes 10, 12, 13 alone (a Linear channel block), is stretched separately and joins at
  stage 17.
- **Narrowband (SHO, HOO).** No white point exists to calibrate; skip stage 11 (HOO may use it). Each filter
  through a Linear channel block; match the weaker channels to the strongest, combine, remove stars, stretch.
- **Short or noisy data.** Skip or weaken deconvolution (it needs signal); lean on stages 13 and 18; keep
  stages 17 and 20 gentle.

## Symptoms that mean the order was wrong

- Colour calibration fails or finds few stars: no plate solution, or the image was already stretched.
- Calibrated colour is off, background tinted: gradient still present, or uncropped edges in the reference.
- Deconvolution gives rings, worms or little effect: data not linear, or thin.
- A gradient tool leaves dark hollows or bright rims: edges not cropped, or run after the stretch.
- Channels no longer overlay: cropped separately, or registered to different references.
- Green cast in a finished narrowband image: the palette was never balanced; Remove green noise.
- Blotchy background, halos where stars were: heavy linear denoising, or star removal on a hard stretch.
