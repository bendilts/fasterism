---
tool: tool_app_autocrop
title: Auto crop
summary: Cuts away the borders that not every sub covers, down to what the image and any other images given all share.
tier: full
stage: linear
distribution: app
reviewed: false
sources:
  - server/worker/ops_tools.py
  - shared/src/tool/custom.ts
  - shared/src/workflow/standard.ts
---

## What it does

A master from the app's Stack (`tool_app_stack`) comes with the rectangle that every one of its subs covers,
and is cropped to that: the strips where only some subs reach (a night when the framing moved, a meridian flip)
go too, though they hold data. Any other image is cropped to the rectangle whose rows and columns carry data
over nearly all their length. Given other images too, it crops to the rectangle that all of them have in
common, so that masters cropped by steps that list each other come out the same size and still overlay: in a
Common crop, the area every sub of every filter covers.

## Use it when

- A master has the ragged, dark or empty borders of a stack of shifted subs.
- Several channels' masters, registered to one reference, are to be cut alike before they are combined.

## Don't use it when

- The framing is to be chosen: Crop (`tool_siril_crop`) takes margins.
- The masters are not on one pixel grid: the step fails, saying their sizes differ. Register the channels onto
  one reference first.

## Where it goes

Straight after stacking, before any gradient model, colour calibration or statistics: stacking edges mislead
all of them.

## Settings that matter

- `everySub` (Only what every sub covers): on (the default), a master from the app's Stack is cut to what
  every one of its subs covers. Off, it is cut like any other image, to where it holds data (by `coverage`
  and `threshold`): wherever any sub reaches. Turn it off when the area every sub covers cuts into the
  subject; the edges kept then had fewer subs, so are noisier and can be darker, and a gradient removal or
  a hand crop afterwards deals with them.
- `coverage` (Minimum coverage): the share of a row or column that must hold data for it to be kept. 0.95
  tolerates a few stray empty pixels; lower it when a notch at one corner makes the step cut far in. Not used
  for a master from the app's Stack while `everySub` is on, nor is `threshold`.
- `margin` (Extra margin, px): cut this much more on every side. 8 clears the soft edge of the subs; raise it
  when a dim strip survives.
- `threshold` (Empty at or below): what counts as no data. 0 is right for the app's own masters, whose
  uncovered pixels are exactly 0; raise it a little for masters made elsewhere whose borders are a small
  constant.

## What to expect

The cropped image, still linear, in the size the status line says ("W × H px (trimmed left / top / right /
bottom)"). All the steps of a common crop report the same size. Quick: it reads only the first channel of each
image.

## Gotchas

- Of a master from the app's Stack it cuts to what every sub covers, so a few subs pointed far off cost the
  whole master that much of its frame: the Stack's status line says the size every sub covers ("all cover W ×
  H px of …"). Drop those subs, or turn `everySub` off, where that is too much.
- Of an image from elsewhere it finds borders with no data, not borders with little: the strip where only half
  the subs overlap is noisier than the middle and stays unless `margin` covers it.
- A master whose border is not 0 (rescaled, or stacked with an output normalization) shows nothing to trim:
  "trimmed 8 / 8 / 8 / 8" with a band plainly in the picture means that. Use `threshold`, or crop by hand.
- Under 64 pixels left either way fails the step ("almost nothing is covered"): lower `coverage` or
  `threshold`.
- A night with two camera angles leaves a common area much smaller than either: say so before cropping a third
  of the frame away.

## Alternatives

Crop (`tool_siril_crop`) for a rectangle chosen by eye or the same hand-set margins on every channel;
Register's `framing` `min`, which crops the frames to their common area before the stack (one channel only).

## In Fasterism

Ports: `in_image`, optional `in_others` (a set: any number of lines), `out_image`. A plate solution in the
header is moved with the crop, so a solved image stays solved. The step's results hold the rectangle kept,
which the editor draws on the picture of the image arriving. The standard Common crop block
(`standard_common_crop`) is eight of these, each with the other seven on `in_others`: connect every master to
it, from "Image 1" down, and take each "Cropped" of the same number.
