---
guide: masks
title: Masks
summary: What a mask is, which kind suits which adjustment, and how to build, soften, invert and wire one in a graph.
reviewed: false
sources:
  - knowledge/fasterism/concepts.md
  - knowledge/fasterism/app-steps.md
  - shared/src/tool/mask.ts
  - shared/src/tool/custom.ts
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilpm-evaluate.ts
  - server/worker/masking.py
  - server/worker/ops_tools.py
  - https://siril.readthedocs.io/en/stable/processing/colors.html
---

## What a mask is

A mask is a greyscale image the size of the target that weights a step pixel by pixel: where it is white the
step acts in full, where it is black the image is untouched, and grey gives a proportional mix.

A stretched image holds bright structure with signal to spare, a background that is mostly noise, and stars.
Sharpening and saturation amplify background noise; contrast tools ring or bloat stars; noise reduction blurs
detail. So nearly every non-linear adjustment is better confined to the part it suits.

In this app a mask is applied by the app itself, after the tool has run on the whole image: the result is
taken where the mask is white and the image as it arrived where it is black. Siril's tools know nothing of it.

## The kinds

- **Lightness mask**: the image's own brightness. Effect grows with signal: sharpening, saturation, contrast.
  Stars are bright in it too.
- **Inverted lightness mask**: white on the background. Noise reduction, background darkening. A lightness
  mask with "Invert mask" on at the step.
- **Background mask**: white on plain sky, black on the subject and a margin round it, soft between. The sky
  alone darkened or smoothed.
- **Range mask**: white between two brightness limits, black outside. A firmer cut than a lightness mask, for
  one object or a core.
- **Star mask**: white on stars. Star colour, star-only fixes; inverted, it protects stars from contrast and
  sharpening.

## Making one in the app

Every generator is an ordinary step whose output is the mask.

- **Lightness mask** (`tool_app_lightnessmask`): one setting, `invert`. Shape the result with Curves or
  Histogram transformation on the mask's line to deepen the protection.
- **Background mask** (`tool_app_backgroundmask`): from a starless linear image; its status line says how much
  of the frame is subject.
- **A range mask** has no tool of its own: Pixel math on a lightness mask or a starless image. `iif(I1 - 0.25,
  1, 0)` is the hard cut (Siril's `iif` chooses its first value where the condition is above 0);
  `max(0, min(1, (I1 - 0.2)*10))` ramps from black at 0.2 to white at 0.3, which is a soft edge already. The numbers come from the image: read its levels with `measure`.
- **A stars image** from a star remover is the star mask: `out_stars` of Star removal, StarXTerminator or
  Separate stars. Faint stars are faint in it: brighten it with a stretch or with Pixel math (`min(1,
  I1*4)`), which also grows each star a little, then soften.

**Softening.** A hard edge shows as an outline in the result. Gaussian blur (`tool_siril_gauss`) on the mask's
line: a small sigma for star masks, much larger for nebula masks. Blurring greys small stars; brighten them first.

**Combining masks.** Pixel math with one mask on I1 and the other on I2: `max(I1, I2)` joins them, `I1 * ~I2`
takes the second out of the first (a range mask without its stars).

## How a mask travels

Connect the mask's line to the `in_mask` port of the step to restrict. The stretches, Curves, the colour
tools, the filters and sharpeners, Deconvolution, Pixel math, BlurXTerminator and NoiseXTerminator have one;
Background extraction, the colour calibrations, the star removers and the geometry tools do not. The mask must
have the target's pixel dimensions, so branch mask and target from the same point; a crop or resample between
them breaks the pair, and the step fails saying the sizes differ.

**Inverting is a setting of the step the mask goes to**: every step with an `in_mask` port has "Invert mask"
(`invertMask`). So one mask serves both ways (protect the stars here, work only on them there) with no step
between: wire it to both and turn the setting on where it should be the other way. Lightness mask's own
`invert` turns the mask itself round, for every step it feeds; an Invert step (`tool_siril_neg`) on the mask's
line does the same.

**Seeing it.** An assistant inspects the generator's output with `picture`: what is white is where the step
will act (unless "Invert mask" is on). Check polarity and coverage before running the masked step.

## Linear images

In a linear image nearly everything sits just above zero, so a mask taken from it is almost black and the
masked step does next to nothing. The usual way is a mask that is stretched though the target is not: branch
the linear image, run the branch through the Auto stretch block, build the mask from that, and wire it to the
linear step's `in_mask`. Geometry is unchanged, so it fits, and the target's line still counts as linear.
Background mask is the exception: it is made from the linear image directly.

## Adjustment and usual mask

| Adjustment                                             | Usual mask                                                     |
| ------------------------------------------------------ | -------------------------------------------------------------- |
| Sharpening (Unsharp mask, Wavelet sharpening)          | lightness or range mask; stars ideally black in it             |
| Saturation                                             | lightness mask (Saturation also has its own background guard)  |
| Local contrast (CLAHE)                                 | lightness or range mask, or an inverted star mask              |
| Noise reduction after the stretch                      | inverted lightness mask, or a background mask                  |
| Darkening the sky (Curves)                             | background mask                                                |
| Remove green noise                                           | none; a stars image to act on the stars only                   |
| Deconvolution (Siril's)                                | none needed; a mask can shield the background from its noise   |
| BlurXTerminator                                        | none: the maker's manual does not mention masks                |

## Common mistakes

- **Hard edges.** A binary or unsmoothed mask leaves outlines.
- **Wrong polarity.** A star mask straight into a contrast step works on the stars alone; a lightness mask
  straight into noise reduction denoises bright detail and skips the background. Check what is white.
- **Stale mask.** A mask describes the image it was made from. After star reduction, a crop or a strong
  contrast change it no longer fits: make it again from the image entering the masked step. A mask from a
  noisy image stamps that noise into the result unless smoothed.
- **Forgetting dilution.** A grey mask scales the effect down; a lightness mask is rarely white anywhere but
  star cores. Settings tuned unmasked will look weak: raise the amount or brighten the mask with a curve.
- **Masking a step that changes the image's size.** It fails: the result can no longer be blended with what
  arrived.
