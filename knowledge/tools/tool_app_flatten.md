---
tool: tool_app_flatten
title: Flatten large scales
summary: A starless linear image less a share of its own large scales; lowers a broad glow so a stretch shows the lanes inside it.
tier: short
stage: linear
distribution: app
reviewed: false
sources:
  - shared/src/tool/flatten.ts
  - server/worker/ops_flatten.py
---

## What it does

`out = image − share · (L − median(L))`, each channel alike, where `L` is a Gaussian blur of `sigma` pixels of
the image (made on block means 16 to a sigma, read back bilinearly). A broad glow is lowered against the sky,
which keeps its level; anything narrower than the blur (filaments, lanes) is kept as it is. A glow about as wide
as the blur is lowered by about half the share.

## Use it when

- A subject sits on a broad glow of its own and its lanes come out washed out after the stretch (the stretch
  lifts the glow instead of separating what is inside it).
- Place: on the starless image of the star removal (Separate stars's `out_starless`), before the stretches.
  There it acts on the combined colour image once, and its card's live picture can show the last stretch
  after it while the share is dragged: tune it by eye on the stretched result. One step does every channel:
  each channel is flattened by its own large scales, so per-channel steps before the combination give the
  same result and are needed only for a different share or blur per channel.
- Before Background neutralization (`tool_app_neutralize`): flattening lowers each channel's sky by a
  different amount (each has its own glow), so after a neutralization it would tint the sky again. The
  order is Separate stars, Flatten large scales, Background neutralization, the stretches. The stars skip
  both and go straight to the first stretch's Stars input: their layer has no sky to flatten or neutralize.
- Not where Survey gradient already flattens the channel (its `flatten` setting): both would take the same
  large scales out twice.

## Gotchas

- Never on an image with its stars (the line says so): a bright star is a lot of light in a few pixels, and a
  blur of 128 pixels spreads it into a disc that wide; taken out of the image, each disc is a dark hole round
  its star. Seen: an SII master flattened that way had two black holes, each about the blur's width, round its
  two brightest stars.
- `share` above about 0.5 can put the dark lanes inside a bright glow below the sky. Look at the darkest lane
  after the stretch.
- Seen: a narrowband target on a bright Hα glow wanted 0.3 at 128 px.

## In Fasterism

`tool_app_flatten`, category Background; input `in_image` (starless, linear, any channels), output `out_image`.
The step's live picture is exact (the same arithmetic as the worker, to 32-bit rounding), also zoomed in, and
chains into the stretches after it. The status line says the share and the blur.
