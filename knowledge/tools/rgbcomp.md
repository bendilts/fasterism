---
tool: tool_siril_rgbcomp
title: Channel combination
summary: Makes a colour image of single-channel images as its red, green and blue, each weighted; an unconnected channel is black.
tier: full
stage: either
distribution: siril
reviewed: false
sources:
  - https://siril.readthedocs.io/en/stable/processing/rgbcomp.html
  - Siril 1.4.4, the help of its commands rgbcomp
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/workflow/standard.ts
---

## What it does

Takes three registered greyscale images and makes them the red, green and blue channel of one colour image.
Which image goes to which port is the whole mapping: R, G and B masters give natural colour, narrowband
masters give a palette. Each channel can be multiplied by a weight on the way in. A port with nothing connected gives a black channel.

## Use it when

- Mono R, G, B masters are to become a colour image for calibration.
- Narrowband masters are to become SHO (SII to red, Hα to green, OIII to blue), HOO (Hα to red, OIII to green
  and blue), or a two-channel palette with one master on two ports.

## Don't use it when

- The masters are not on one grid or not of one size: register every channel onto one reference and crop them
  alike first.
- A channel should be a mix of masters: blend them first (Blend images, `tool_app_blend`) or remix afterwards
  (Pixel math).
- Luminance is to be added: LRGB combination (`tool_siril_lrgb`).

## Where it goes

Broadband: on the linear, cropped masters, before plate solving, gradient removal and colour calibration, with
all weights at 1 and no matching first (calibration finds the factors). Narrowband: on linear masters that
were each prepared and matched to the strongest (Linear match, `tool_siril_linear_match`), before the stretch;
or on stretched channels where each was stretched alone.

## Settings that matter

- `kR`, `kG`, `kB` (Weight R, G, B): a factor on each channel before combining. For a palette they are the
  balance: lower `kG` in SHO to tame hydrogen's green, lower `kR` in HOO. Leave them at 1 for channels that
  colour calibration will balance.

## What to expect

Instant. A broadband combination has an arbitrary cast until it is calibrated; an SHO combination is mostly
green until the palette is balanced. Neither is a fault of this step.

## Gotchas

- A weight above 1 clips what it pushes past white: bright stars lose their cores in that channel and turn the
  complementary colour.
- Channels wired to the wrong ports give wrong colour and no error.
- A port left unconnected is no error either: that channel is black, so a forgotten line shows as a picture
  without that colour.
- A channel with no signal (a thin OIII stack) contributes only noise of its colour; no weight fixes that
  (`empty-channel`).
- The three inputs should all be linear or all stretched; a mix gives an image the app calls "unknown".

## Alternatives

Blend images for a weighted sum of masters into one channel (Hα into red); Pixel math for a remix of the
combined image by formula, per channel, with its weights as sliders; LRGB combination when a luminance leads.

## In Fasterism

Ports: `in_r`, `in_g`, `in_b` (one image each; at least one connected, and a channel with none is black, of
the size of the others), `out_image`. One master may be connected to two ports. The step's editor draws the combination live as the weights move. A weight other than 1 is applied by
the app to a copy of that channel (cut off at white above 1) before Siril combines. The result is of the kind
its inputs are. The standard Linear colour block (`standard_linear_colour`) begins with this step at weights
of 1.
