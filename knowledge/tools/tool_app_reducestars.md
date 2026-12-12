---
tool: tool_app_reducestars
title: Reduce stars
summary: Separates an image into starless and stars, and can narrow every star and put it back. Needs StarNet or StarXTerminator.
tier: full
stage: either
distribution: app
reviewed: false
sources:
  - server/worker/ops_stars.py
  - shared/src/tool/custom.ts
  - shared/src/execution/linearity.ts
  - https://siril.readthedocs.io/en/stable/processing/stars/starnet.html
---

## What it does

Splits the image into a starless one and its stars with StarNet (or StarXTerminator: `separator`), narrows each star's profile about its own
peak, and screens the narrowed stars back. The peak of every star is kept, so faint stars get smaller without
vanishing. Besides the result it gives the starless image, the stars as they came out of the split, and the
narrowed stars by themselves.

## Use it when

- A stretch left the stars too big and they crowd the subject.
- A dense star field should recede behind a nebula.
- Starless and stars are wanted anyway and the stars should come back smaller: one step in place of three.
- The starless image is stretched apart and smaller stars are to follow it through the stretches: the starless
  image into the first stretch, Reduced stars (`out_stars_reduced`) into its Stars input, with `linear` on.

## Don't use it when

- Stars are misshapen, not large: that is an optical fault for BlurXTerminator's `correct_only`, on linear
  data.
- Neither StarNet nor StarXTerminator is installed: the step fails, saying so.

## Where it goes

Usually after the stretch, on the finished or nearly finished image, since star size is judged by eye there.
On linear data with `linear` on, when the split is also what feeds separate stretches.

## Settings that matter

- `factor` (Star size factor): the width of each star against what it was. 0.5, the default, halves it; 1
  leaves stars alone. Judge by eye and take the mildest factor that calms the field: strong reduction leaves
  stars that look pasted on.
- `starRadius` (Largest star radius, px): how far from a pixel its star's peak is looked for. It should cover
  the largest star to be shrunk; too large in a crowded field and faint stars are narrowed about a bright
  neighbour's peak.
- `saturation` (Star saturation): below 1 pulls the stars towards white. For narrowband palettes whose stars
  are magenta or green.
- `separator` (Separate the stars with): `starnet`, the default, or `starxterminator` for a user who has RC
  Astro's tool licensed for it. Nothing else changes; `linear` then does not apply.
- `linear` (Linear input): must say whether the image is linear, as for StarNet. Where the workflow knows,
  connecting the image sets it (a `connect` too), and the step points it out if it is changed back.

## What to expect

The same picture with smaller stars and unchanged nebulosity. As long as StarNet takes, plus seconds. Where
StarNet missed a star it is not shrunk; where it took a knot of nebula for a star, that knot shrinks too.

## Gotchas

- It is only as good as the split: check `out_starless` for leftovers and for bites out of the nebula.
- The parts of a star farther from its peak than `starRadius` are not narrowed about that peak: a big star
  keeps its outer halo, which can read as a ring. Raise `starRadius` for it.
- The stars on `out_stars` are the unnarrowed ones, made to be screened onto `out_starless` (Blend images,
  "Screen"); they are not the subtraction stars of the Star removal step. The narrowed ones are on
  `out_stars_reduced`, to be screened likewise: that blend gives exactly `out_image`.
- `out_image` is a whole picture, not stars: on the Stars input of a stretch it is taken for a layer of stars
  and comes out nearly white. `out_stars_reduced` is what goes there.
- Only one of the graphics-processor tools runs at a time.

## Alternatives

Star removal (`tool_siril_starnet`) or StarXTerminator, then separate work on the stars image (a gentler
stretch, a curve) and Blend images to put them back: more control, more steps. Raising BlurXTerminator's
`sharpen_stars` shrinks stars at the linear stage. Highlight protection in the hyperbolic stretch keeps them
from growing in the first place.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`, `out_starless`, `out_stars`, `out_stars_reduced`. No mask
port. It needs
StarNet set up for Siril (the Star removal card, "Getting it"), or, set to StarXTerminator, RC Astro's command
line tool; nothing else. All four outputs are of the
kind of the image that arrived. It is the app's own arithmetic round StarNet, run through StarNet.py at a
stride of 512 (the Star removal card).
