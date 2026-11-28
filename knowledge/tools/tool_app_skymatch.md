---
tool: tool_app_skymatch
title: Sky matching
summary: Gives every registered frame one sky (transparency and a smooth glow taken off) so the stack shows no seams; the app's own.
tier: full
stage: preprocessing
distribution: app
reviewed: false
sources:
  - server/worker/ops_skymatch.py
  - shared/src/tool/custom.ts
  - shared/src/workflow/standard.ts
---

## What it does

Once frames are registered, the stars and nebula lie on the same pixels in all of them, so whatever differs
between two frames is the night: a glow that changes slowly across the field (twilight, Moon, light pollution at
another altitude), light lost to haze, and transients. Each frame is fitted as frame ≈ k × common sky + s(x, y),
k one transparency factor per channel and s a smooth surface, and written as (frame − s) / k. The common sky is
the median of the frames so matched (computed on reduced images), given the level and broad gradient of one
reference frame. The app's own arithmetic.

## Use it when

- The frames do not all cover the same area: a mount or rotator that turns the field between frames, frames
  dithered far, a meridian flip, several nights or camera angles in one stack. Without it, the average sky
  changes wherever the set of frames covering a place changes, and the master shows hard-edged seams in the
  shapes of the frames, which no background extraction afterwards removes cleanly.
- Subs differ in gradient or transparency: a rising Moon, a target followed down into light pollution.
- Trails survive the stack although there are enough frames: frames at different levels defeat the rejection.

## Don't use it when

- The frames are not registered: the comparison is pixel against pixel.
- A single frame, or frames of different sizes: there is nothing to match, or they are left out.

## Where it goes

Between Register (`tool_app_register`) and Stack (`tool_app_stack`). Stack the frames it gives with
`normalization` `none`: they are matched already.

## Settings that matter

- `detail` (Sky detail, px): how finely the surface taken off each frame can bend (a free value every so many
  pixels). 256 suits most fields. The subject is safe at any value, since it is the same in every frame and is
  not in what is fitted. Lower for glows that change over short distances; higher for few, noisy frames.
- `transparency` (Match transparency): on, each frame is divided by how bright its stars are against the
  common sky (the summed light of each star, so seeing does not count). Keep on.
- `clip` (Outlier threshold, sigma): what is left out of the fit (trails, cosmic rays, hot pixels). 3 suits
  nearly every set.

## What to expect

One frame out for each frame it could match, under its own name, still linear; empty borders (exact 0) stay 0,
which Stack leaves out of everything. A matched sky may dip a little below 0. The status line names the
reference, the range of transparency factors and the largest sky surface taken off. The `measured:` line of
`status` lists for each frame its transparency, the least and greatest of the sky taken off, and the residual
(the scatter left over that of noise alone: about 1 is good; well above 1 means passing cloud or a glow finer
than `detail`).

## Gotchas

- The master gets the sky of the reference, as fine as `detail`: the frame on `in_reference`, or else the one the
  step finds most like all the others (each frame's own glow, a band of twilight, would otherwise be laid over
  every frame and survive a background extraction of low degree). The step only chooses among the frames that
  cover the whole field: subs turned against the others (a rotator moved, a meridian flip with a rotated camera)
  cover a rotated part of it after registration and are never chosen. Connect a reference only if its sky is
  clean and it covers the whole field: past the edge of a reference that does not, every frame's sky is guessed,
  and the master shows dark or bright patches there in the shape of what the reference misses (the log warns).
- Nebulosity is never taken for sky: it cancels between frames. A frame that shows nothing above its noise gets
  transparency 1, and the results say so.
- A frame that cannot be matched is left out and named in the results; the step fails only when none can.

## Alternatives

Stack's own `normalization` `addscale` matches each whole frame by one level and one scale: enough when every
frame covers the same area under a steady sky. Background extraction (`tool_siril_subsky`) run over the set
before registration flattens each sub but leaves differences that the frames' footprints then turn into seams.

## In Fasterism

Ports: `in_frames` (set), `in_reference` (one image, optional), `out_files`. The standard Channel block
(`standard_channel`) leaves the reference unconnected. What Register measured of each frame stays with it, so the
Stack after it can still weight and filter by those figures. Known-stretched frames draw a warning.
