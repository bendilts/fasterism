---
guide: first-draft-quality
title: Checking a first draft against what the data can give
summary: Six checks for every draft (edges, faint nebulosity, channel balance, stars, local contrast, sky), how to measure each and what fixes it.
reviewed: false
sources:
  - knowledge/fixes/uneven-sky.md
  - knowledge/fixes/stretch.md
  - knowledge/tools/tool_app_backgroundmodel.md
  - knowledge/tools/tool_app_surveygradient.md
  - knowledge/tools/tool_app_linearfit.md
  - knowledge/tools/tool_app_level.md
  - server/worker/ops_background.py
  - server/worker/ops_linearfit.py
---

A first draft built from the standard blocks runs, but whether it gets the most out of the data is decided by
a handful of things that differ from capture to capture. This guide is the checklist for them, run on every
draft that is generated: after the linear masters, after the combination, and on the final image. Each check
names what to measure, what the number means, and what to change. Measure before and after every change
(`measure`): pictures of linear images are each stretched on their own and cannot be compared by eye. Change
one thing at a time, and generate only the block changed (everything before it is cached).

The numbers below are rules of thumb, seen on real captures; where a check still fails after its fixes, say so
with the numbers, as the data's limit.

## 1. Gradient and edges

**Measure**: `measure --step <Linear block>` of each master after its gradient step: the map, and how far the
darker half of its blocks spans. Then the final image's map.

**Means**: a slope, a bowl (edges darker or brighter than the middle) or a band left in. A master whose
perimeter sits below its centre by more than about half the noise comes out with tinted edges after a palette
combination.

**Fix**, by what the frame holds (`uneven-sky`, "A gradient left on the master"):
- Sky round the subject: the plane of the Linear block; a bowl left: Background model `model` `auto` (the
  lowest degree that fits the sky, with a sky mask on `in_sky`), or the Starless gradient removal block.
- Nebulosity filling most of the frame (a sky mask finds under a fifth of sky, or the map's "sky" is nebula):
  the survey variant of the Linear block (`standard_linear_channel_survey`) on every channel, its Filter set (the
  survey follows: the filter's NSNS line north of −16°, DSS2 for a luminance, red or blue), which needs the
  field plate-solved or solvable and the network once. If it fails it says why and names the
  Background model; the choice is the user's.
- Dark or bright patches shaped like what a turned frame does not cover: the sky matching reference
  (`uneven-sky`, "Patches in the shape of what some subs do not cover").
- No flats: corners a smooth model cannot follow. Say so; flats are the cure. A spline that follows them takes
  faint nebulosity too (check 2), and a plane leaves them. Where the emission also fills the frame, the survey
  variant against DSS2 red (not IPHAS, whose fields are not levelled against one another and leave the
  rectangles of its tiles) takes them out, and the corners are to be judged by what the survey shows there,
  not by the subs: on one master without flats, a corner every sub had darker was brighter than the rest of the
  sky in both surveys, and only the survey gradient lifted it.

## 2. Faint nebulosity kept

**Measure**: the level of the faint areas (outer clouds, the glow between lobes) against the sky, in the master
before its gradient step and after it (`measure` of both, or `output` and blocks of the two). The Background
model's status line says too: "under the fainter half of the subject it takes N % of its level more than a
plane would".

**Means**: a model that follows the sky closely (a spline, degree 3 or 4) takes faint emission for sky.
Symptoms after the stretch: faint clouds gone, the sky black and the subject hard, the first automatic stretch
ending at its largest strength with the sky still short. A third or more in the status line is the warning
sign; a really curved gradient takes some too, so compare the models of one image by it.

**Fix**: stiffen the model (`auto` or a lower degree), or make the sky mask cover the faint areas (a lower
Background mask `threshold`). For frame-filling nebulosity, the survey variant (check 1). On the survey
gradient, "Flatten the subject's large scales by" gives part of a bright glow to the gradient: 10 % is the
block's default; 20 % lifted faint outskirts that a bright core dominated, and 0 % suited a field whose
perimeter came out bright. Too much puts dark lanes inside a bright glow below the sky: measure the darkest
lane against the sky after each change.

## 3. Channel balance by region

**Measure**: on the combined linear image (`measure` of the combination), and on the final, the ratios of the
channels in a few named regions: the core, the faint outskirts, a filament, the sky. The Linear match (robust)
steps' status lines say each slope and, beside it, the slope fitted on the subject alone.

**Means**: the whole-frame fit's slope is decided by the bulk of the pixels, which on a narrowband master is
sky; when the status line says "the line is decided by the sky", the channel's share moves with whatever the
gradient step left in the sky. A change of gradient model then shifts the palette (one master's OIII slope went
from 1.76 to 2.46 between two gradient corrections of the same data, its highlights blue-white for mint).

**Fix**: after any gradient change, look at the balance by region again. OIII (and SII) whose share is lost
where it overlaps Hα: its block's gradient against the Hα block's Linear on `Reference` (the survey variant),
which keeps the OIII glow where Hα glows; its Flatten at 30 to start, and up (40) where the OIII is still too
strong in the core, down (20) where it is too weak. A share that is a matter of taste is the user's: a Pixel math after
the fit, `(I1-med(I1))*share+med(I1)`, shown as a slider.

## 4. Star brightness

**Measure**: the final against the starless image: the stars' count and brightness (`measure` of the blend and
of the starless stretch; the picture at full size of a crowded part).

**Means**: stars stretched with settings of their own (a symmetry point, a strength, a stretch factor) come out
as bright as the star layer's level allows, and that level follows the masters (the channel the others were
fitted to). The same settings gave half the brightness and a third of the stars on one capture as on another.
Stars carried through the stretches of the starless image on their Stars ports come back as bright as those
stretches make them in the image with its stars, whatever the level.

**Fix**: the stars through the Stars ports of the starless image's stretches, in place of a stretch of their own
(`knowledge/workflows/narrowband.md`, "Stars back"). Too bright then: lower the blend's weight of B; their
colour washed out: "Stretch only luminance" on the stretch that whitens them.

## 5. Local contrast in bright regions

**Measure**: a crop of the brightest nebulosity at full size (`picture --large`) and, in numbers, the fine
detail's spread there (the 2–16 px scales) against the filaments' surroundings.

**Means**: a subject sitting on a broad glow of its own: the stretch lifts the glow, and the lanes and
filaments inside it come out washed out, grey on grey.

**Fix**: Flatten large scales (`tool_app_flatten`) on every linear
channel, after the gradient step and before the fits and the combination, with one share for all (a share on
one channel tints the frame). Its `share` 0.3 of the large scales from σ 128 px restored the filaments' contrast on one
field (fine contrast 0.54 → 0.82 of the reference). Not automatic: on a subject without its own glow it only
darkens.

## 6. Sky neutrality

**Measure**: the final's sky (the darkest tenth) and its colour per channel, and the map of each channel.

**Means**: an offset of one channel tints everything; a colour that changes across the frame is a gradient
handled differently per channel. A sky bluer or redder than the rest only in the faint parts, after an LRGB
combination, is Siril's lrgb keeping the colour image's saturation at every level of the lightness: the
faint sky keeps the colour image's full chroma where the bright parts are dominated by the luminance.

**Fix**: `uneven-sky`, "One tint everywhere" and "The sky changes colour across the frame". For the LRGB case,
desaturate the sky alone (Colour saturation with a negative amount through a Background mask, or a Lightness
mask inverted), or neutralise the colour image's sky before the combination (both untested on a real capture so far);
a saturation boost over the whole image made it worse where it was tried.

## Order

Checks 1 and 2 on each master (they decide everything after), 3 on the combination, 4 to 6 on the final. A fix
to an earlier check moves the later ones: run them again.
