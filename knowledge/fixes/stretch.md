---
guide: stretch
title: The stretch fails a check
summary: Blown highlights, crushed blacks, a sky too bright or tinted, a flat or dim subject - which setting to move, measured each time.
reviewed: false
sources:
  - knowledge/tools/ght.md
  - knowledge/tools/tool_app_curves.md
  - knowledge/workflows/diagnosing-problems.md
  - shared/src/tool/sirilscript.ts
  - shared/src/tool/ghs.ts
  - https://siril.org/tutorials/ghs/
---

Read this when `measure` of a stretch step's output misses one of the targets. The steps here are Generalised
hyperbolic stretch passes (`tool_siril_ght`) on the top level, as the standard chains have them: a black
point, a first stretch from linear, then contrast. The card has the reasons behind what follows.

**The loop.** Work on the **starless** image where the stars are apart (stars are meant to reach white), one
pass at a time from the first. Change one setting, `generate` that step (seconds: everything before it is
cached), `measure` it, and compare with the last numbers. A handful of rounds is normal. When a pass holds, go
to the next; when all hold, look at the picture large, then check the final image once the stars are back.

**Start from the image, not from another one.** A stretch that came with a copied workflow belongs to another
target: set the first passes to find themselves (`autoBlackPoint` on a `linstretch` pass, each channel on
its own; `autoStretch` on the first hyperbolic pass, `intensity` 6 to 8, `colourModel` `even` or `human` with
`clipMode` `rgbblend`), and tune from there.

| What `measure` shows | What to move |
| --- | --- |
| **Blown**: `>= 0.99` more than a trace of the subject (set the share against how much of the frame the subject is) | First pass: raise `intensity` (below about 3 the curve is flat across the highlights; seen on a bright nebula, the blown share fell steeply up to 5 or 6 and little beyond); lower `targetBackground` (0.25 suits a faint target, about 0.1 a bright compact one). Later passes: lower `highlightsLinearFrom` below 1, or the pass's `strength`. |
| Blown in **one channel only**, whatever the curve | A luminance colour model pushing a nearly pure colour past 1: lower `targetBackground`. Not `clipMode` `globalrescale`: it dims everything. |
| **Crushed**: more than a trace `at 0`, or the 1 % level at 0 | A black point above the sky's low end: back `blackPoint` off (automatic: a more negative `blackPointSigma`), or raise `shadowsLinearTo` on the pass that did it. |
| **Sky too bright** (darkest blocks above about 0.12) | Lower `targetBackground` on the first pass: the cleanest cure. Or a black point after the stretch: a `linstretch` pass with `blackPoint` a little under the darkest sky (`measure`: its sky less two or three times its noise), which takes the sky down by that much and spreads the rest over the range; watch the share `at 0`. A contrast pass darkens the sky only with its `symmetryPoint` well above it (see "What a contrast pass does to the sky" below). Not a black point clipped into the sky. |
| **Sky too dark** (below about 0.05), faint outskirts gone | The reverse; or more `shadowsLinearTo`. |
| **Sky tinted**: its channels more than a few percent from their mean | Not a stretch fault: an offset at linear, magnified. `uneven-sky`, "One tint everywhere". Each channel stretched alone (`independent`) also tints: a luminance colour model. |
| **Subject dim**: brightest blocks below about 0.3 | More `strength` on the first pass (with `autoStretch`, a higher `targetBackground`), or a lower `intensity` (5 to 6). |
| **Subject flat**: all of it within a narrow band, or grey in the midtones after a first pass at high `intensity` | That is what the contrast pass is for: `symmetryPoint` inside the subject's range (between its dim and bright parts), `strength` about 1, `intensity` 2 to 3, `highlightsLinearFrom` a little under 1, a little `shadowsLinearTo`. A symmetry point above most of the subject darkens it instead. |
| **Colour washed out** | Each channel stretched alone at high `intensity`: `colourModel` `even` or `human` on the first pass. |
| **A corner or band lifted** in the map | Not the stretch: a gradient it made visible. `uneven-sky`. |

**What a contrast pass does to the sky.** Not what one expects from "a symmetry point above the sky". Below the
symmetry point the curve is the mirror of the one above it, steepest at the symmetry point and flattest at 0,
and the whole curve is then spread back over 0 to 1, which lifts the symmetry point itself. So a value just
under the symmetry point is lifted with it, and only one far below it falls. Worked out with the step's own
curve (Siril's `ght`) for a sky at 0.10, `strength` 1: a symmetry point of 0.12 to 0.2 lifts the sky to 0.13
to 0.2 at any `intensity`; about 0.25 leaves it near 0.10; 0.3 takes it to about 0.09, 0.4 to 0.06 to 0.07,
0.5 to 0.05 to 0.07, a higher `intensity` lowering it more. `shadowsLinearTo` keeps the shadows from being
moved at all: it raises the sky a little, never lowers it, so leave it at 0 on a pass meant to darken. To
darken the sky with a contrast pass, then: `symmetryPoint` inside the subject, at least three times the sky,
`shadowsLinearTo` 0, and `measure` it, since the subject's faint parts fall with the sky. When the sky must go
down and the subject stay, the black point or a lower `targetBackground` does it more simply.

**When the sky stays short.** Where even a strength of 10, Siril's limit, leaves the sky below
`targetBackground` (a very dark sky and a high target), `autoStretch` stretches that far and its status line
ends "the largest there is, and the sky still short of …". Lower `targetBackground`, or stretch in two passes
(the second without `autoStretch`). Before that, look at what the black point found: the line of the black
point pass says how far under the sky it went. A black point only a hair under the sky (on a denoised master,
a few millionths) means the image has almost no scatter, which is a background correction that took the
faint nebulosity with the gradient: `uneven-sky`, "Faint clouds gone, the sky black and the subject hard".
Fix that, and the stretch finds its sky again.

**A black point and the colour model.** `linstretch` has no luminance model: whatever `colourModel` says
(but `sat`), it moves the black point of each chosen channel by the same amount, which keeps colour.

The ranges for the sky and the subject are starting points, not rules: where the user has a look they like (a
finished workflow of theirs on similar data), `measure` that and aim for its numbers.

Give the user the numbers ended on, and name the two or three settings that move the look (how dark the sky,
how hard the contrast), since taste is theirs.

A stretch tuned before an upstream change (a gradient fix, a channel dropped, another palette) was tuned on
another image: run the checks again afterwards. Passes with `autoStretch` or `autoBlackPoint` follow by
themselves; typed numbers do not.
