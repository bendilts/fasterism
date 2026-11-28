---
tool: tool_siril_crop
title: Crop
summary: Cuts a margin off each side of the image, set as fractions of its size or in pixels; for framing, and for edges by hand.
tier: full
stage: either
distribution: siril
reviewed: false
sources:
  - Siril 1.4.4, the help of its commands crop
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
---

## What it does

Keeps a rectangle of the image and discards the rest. The rectangle is given as four margins, each 0 or
negative: a margin of −0.1 cuts a tenth of the width or height from that side, or 10 pixels in pixel mode. No
pixel is interpolated.

## Use it when

- The picture is to be framed: a target off centre, an ugly edge, a satellite of the optics in a corner.
- Stacking borders are to be cut by hand, the same on every channel, where Auto crop cuts too little or too
  much.
- A strong gradient is easier to model on less sky: crop to the subject first.

## Don't use it when

- Borders differ from channel to channel and should be found automatically: Auto crop (`tool_app_autocrop`),
  or the Common crop block for several masters.
- Pixels are to be added: a positive margin is refused. Siril's crop cannot enlarge the canvas.

## Where it goes

Either side of the stretch. For edges: right after stacking, before gradient removal and colour calibration.
For framing: any time, though cropping early saves every later step time, and cropping after a combination
keeps the channels alike by construction.

## Settings that matter

- `leftMargin`, `topMargin`, `rightMargin`, `bottomMargin` (Left, Top, Right, Bottom margin): each 0 or below.
  Top and left are as the app shows the image.
- `mode` (Margins are): `RelativeMargins`, fractions of the width and height, survive a change of image size
  upstream (a rescale, another camera); `AbsolutePixels` is exact for one image.

## What to expect

A smaller image at once. With all margins at 0 the step passes the image on unchanged. The rectangle is
rounded to whole pixels and is at least one pixel each way.

## Gotchas

- Channels cropped separately must get identical margins, or they no longer overlay. Masters registered to one
  reference share a grid, so the same four numbers on each are safe.
- Relative margins on masters of different sizes cut different pixel counts: crop after they are on one grid.
- A crop made for one target is wrong for the next: remove it when a workflow is copied for another object.
- A mask made before a crop no longer fits the image after it: branch mask and image from the same point.

## Alternatives

Auto crop (`tool_app_autocrop`) and the standard Common crop block for stacking borders; Rotation
(`tool_siril_rotate`) with `keepSize` when the frame must turn as well; Resample (`tool_siril_resample`) for a
smaller copy of the whole picture.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image`. The step's editor draws the rectangle on the picture of
the image arriving, to drag; an assistant sets the four margins by number. A plate solution survives: Siril
moves it with the crop (seen in Siril 1.4.4: crop, rotation and mirror keep a solution, resample and binning
drop it). The rectangle is worked out from each image's own size when the step runs, so over a set of images
of different sizes relative margins cut each in proportion.
