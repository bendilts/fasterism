---
tool: tool_app_starxterminator
title: StarXTerminator
summary: Neural-network star removal (RC Astro): the starless image and the stars, from linear or stretched data, with no settings to tune.
tier: full
stage: either
distribution: third-party
vendor: RC Astro
license: paid
reviewed: false
sources:
  - https://www.rc-astro.com/software/sxt/
  - https://www.rc-astro.com/blurxterminator-technical-manual/
  - rc-astro sxt --json (the description of its parameters that RC Astro's command line tool 2.6.11 prints)
  - README-DEVS.md, the integration guide installed with RC Astro's command line tool
  - shared/src/tool/custom.ts
  - shared/src/tool/rcastro.ts
  - shared/src/execution/linearity.ts
  - server/worker/ops_external.py
---

## What it does

Separates the stars from everything else with a neural network: the starless image, with the places of the
stars filled in, and optionally the stars alone. It recognizes large stars and diffraction spikes as well as
small ones, and takes linear and stretched images alike.

## Use it when

- Nebula and stars are to be stretched, coloured or sharpened apart.
- A starless image is needed for a mask or a background model, and the cleanest fills matter.

## Don't use it when

- Only smaller stars are wanted: Separate stars (`tool_app_reducestars`).
- Deconvolution or colour calibration is still to come: both need the stars. RC Astro's advice is
  BlurXTerminator before star removal.

## Where it goes

As early as the stars are no longer needed: on linear data after deconvolution and colour calibration, which
allows separate stretches of the two images. After a stretch it expects an ordinary one; arcsinh, hard
hyperbolic stretches and compressed highlights leave more residue.

## Settings that matter

- `unscreen` (Unscreen the stars): how the stars image is made. Off, it is the original minus the starless
  image: exact, right for linear data, and added back by a plain sum. On, it is the layer that gives the
  original when screened onto the starless image: for stretched data, where stars are put back by screening.
  Connecting a linear image turns it off (a `connect` too); the step points it out if it is on for one.
- `overlap` (Tile overlap): how far the network's tiles overlap. Raise it from 0.2 only if seams or
  half-removed large stars appear; it costs time.

## What to expect

A starless image with smooth fills, in seconds on a graphics processor. An occasional star survives and a
small bright knot can go: no star remover is perfect.

## Gotchas

- Subtracted stars add back exactly (starless + stars); unscreened stars must be screened back. Mixing the two
  gives wrong star brightness.
- On a linear stars image a display stretch exaggerates faint residue; judge after a real stretch.
- The stars image is made only while a line leaves "Stars": connecting it runs the step once more.
- The step fails with a plain message when the command line tool is not installed or not licensed for this
  product.

## Alternatives

Star removal (StarNet) (`tool_siril_starnet`): free, with an upscaling option for tight stars. Reduce star
size uses StarNet, not this.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image` (starless), `out_stars`. No mask port. The app runs
`rc-astro sxt` on a copy and stores the results in 32 bits. To put the stars back use Blend images
(`tool_app_blend`): "Weighted sum", weights 1 and 1, `normalize` off for subtracted stars; "Screen" for
unscreened or separately stretched ones. `device` chooses graphics processor or processor. The step previews
on a crop.

## Getting it

Checked on rc-astro.com on 2026-11-27; prices change. A permanent licence is $59.95, or $189.85 for the
"Stand-Alone Bundle" with BlurXTerminator and NoiseXTerminator; a free trial is offered and recommended before
buying. The app uses the stand-alone command line tool (`rc-astro`): install it with RC Astro's installer and
activate it with the code from the RC Astro account (`rc-astro license <code>`). The app finds it on the PATH
or where the installer puts it; Settings › Siril, "Check", says whether it did and whether the product is
licensed.
