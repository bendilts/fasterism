---
guide: uneven-sky
title: The background is uneven, tinted or blotchy
summary: A gradient left in or made worse, a sky that changes colour, a tint, a patch that will not go, blotches from noise reduction.
reviewed: false
sources:
  - knowledge/tools/tool_app_neutralize.md
  - knowledge/workflows/diagnosing-problems.md
  - knowledge/fasterism/standard-workflows.md
  - knowledge/tools/subsky.md
  - knowledge/tools/pm.md
  - knowledge/tools/tool_app_backgroundmask.md
  - https://siril.readthedocs.io/en/stable/processing/background.html
---

Read this when `measure` of a master or of the combined image shows a sky that is not even (a slope, a band or
a corner in the map; the darker half of the blocks spanning about 1 of the noise or more), not the same in
every channel, or when the picture shows blotches. Find the entry by what is seen. Always measure before and
after a change, and change one thing at a time: pictures of linear images cannot be compared by eye.

## A gradient left on the master

The Linear blocks run Background model (`tool_app_backgroundmodel`) as a first-degree polynomial: a plane,
which takes out a tilt and can never take nebulosity for sky. What it leaves in needs more: corners brighter or
darker than the middle (what flats leave) want a spline on samples kept off the subject, which is what the
Starless gradient removal block does (a Background mask of a starless copy on the model's Sky mask). The blocks
show "Background model" and its degree; the samples, the tolerance and the smoothing are on the step inside
(`show --in <block>`, `set` with `in`). Generate only the block each time (seconds: everything before it is cached). By what `measure` and the
picture show:

- **A slope still there, mostly on the bright side.** The samples on that side were rejected as too bright to
  be sky: raise `tolerance` (2, then 3).
- **A broad curve the plane cannot follow** (brighter in the middle or towards two sides): the polynomial at
  degree 2, then 3.
- **A local glow in one corner, an uneven sky**: the RBF model; less `smoothing` and more `samples` follow it
  closer, at more risk to the subject.
- **Still rough under a bright sky.** Crop to the subject where the framing allows (Crop with the same margins
  on every channel, in place of or after Common crop): less sky, less gradient to model. Ask how tight if the
  user has not said.
- **Nebulosity over most of the frame** (bright edges, a dark or glowing middle, coloured bands after the
  stretch, while a sky mask finds little true sky): Survey gradient (`tool_app_surveygradient`) in place of
  Background model, for Hα (DSS2 red), and SII where a sky-sample model leaves bands; OIII has no survey: give
  it the gradient-corrected Hα on Survey gradient's Reference input (its OIII glow where Hα glows is kept), or
  keep Background model on a sky mask. It needs the network once per field, and a plate solution or the
  pointing and pixel scale in the header. Without flats this is often the only way to lift a dark corner the
  plane leaves: whether a corner's darkness is real is for the survey to say, not for how the subs look (they
  all share the fault). Seen: Hα subs without flats, nebulosity across the field, a lower-left corner a tenth
  of the subject's range below the sky elsewhere on every sub, where DSS2 red and IPHAS both showed it slightly
  brighter; Survey gradient against DSS2 red brought it to what the surveys show.
- **Stars and their halos under the samples** (a dense field, a wide lens): the Starless gradient removal
  block (`standard_starless_gradient`) on every channel that is combined, between its crop and its Linear
  block, with the same settings on each. Leave the Linear block's own model at the plane then: a second pass
  with a flexible model over a flat image models what the first one invented.

## The correction made the master worse

A nearly flat master came out with a bright middle and dark edges, or with dark hollows round the subject: the
model was fitted to the subject. Compare the step's input and output with `measure`.

1. If the input was already fairly flat (short narrowband subs often are), the correction is the problem:
   remove the step and measure again.
2. Otherwise stiffen the model: back to the polynomial at degree 1 or 2, or the RBF with more `smoothing` and
   fewer `samples`; and lower `tolerance` so that samples on faint nebula are dropped.
3. Nebulosity over the whole frame leaves no sky to sample: no setting cures that. A first-degree polynomial
   takes out a tilt and nothing else; offer that, or no correction.

**Faint clouds gone, the sky black and the subject hard.** Faint nebulosity spread over part of the frame
(clouds, dust lit by a nearby nebula) that the master shows and the corrected master no longer does, with a
spline or a high degree on a Sky mask. The mask calls only the bright subject subject (its status says what
share: around 10 % on a frame whose faint clouds cover a third is the sign), so the clouds are sampled as sky,
and a spline with a sample every few hundred pixels follows them out. What comes after shows it too: the
denoised master's sky has almost no scatter, an automatic black point lands just under the sky, and the first
stretch ends "strength 10: the largest there is, and the sky still short of …". Measure the clouds' level
against the sky before and after the step (`measure`, or blocks of the two images) and stiffen until they
stay: a plane first (it keeps faint clouds but cannot follow corners a master without flats has), or the same
spline on a mask that covers the clouds (a lower Background mask `threshold`, 1.5 for 2, which raised the
share of subject from 10 % to 19 % on one field). A spline on a mask with fewer samples extrapolates at the
edges: look at the corners of the picture after each change. Seen: the faint clouds kept 0.03 of the main
nebula's brightness for a careful correction's 0.10 with the spline on a 2σ mask, 0.14 with a plane.

## A glow that one sub had

A broad glow or band on the master (a brighter top, a patch at an edge) that is not on most subs. Sky matching
gives every frame the sky of one of them: the frame on its Reference input, or else the frame whose sky is the
most like all the others'. Its status line names that frame ("matched to the sky of …"). If the master's glow
is that frame's (look at its picture, or at the registered frame's sky against two others), connect a clean
frame of the set to Reference, or leave the glowing frame out of the set (the Select subframes table keeps or
drops a frame by hand). Seen: one sub of 26 with a glow across the top, chosen as the reference, gave the master
a top band and a blob a third as bright as the subject.

## Patches in the shape of what some subs do not cover

Dark or bright patches on the master (a dark corner, dark blotches with a brighter band between them) that no
sub has, lined up with the edges of the subs shot at another rotator angle. Look at the registered subs of each
angle stacked apart: if each is flat and the master is not, the sky given to all came from a frame that does not
cover the whole field, and every other frame's sky was guessed past its edge. Sky matching never chooses such a
frame itself; if one is connected to its Reference input (its log warns), connect one that covers everything.
Seen: subs at two angles 58° apart, the reference one of the turned ones, gave a black lower-left corner and two
dark blotches with a bright wave between them in the upper right.

## The sky changes colour across the frame

Purple here, green or red there, after the channels are combined. The channels' gradients were removed
differently. Use one method with the same settings for every channel, or move the correction after the
combination, where one Background extraction step acts on all three channels alike. Compare the three maps of
`measure` on the combined linear image: they should rise and fall together.

## One tint everywhere

The sky's channels differ by the same few percent all over the frame: an offset, not a gradient, and the
stretch will magnify it. For broadband data the colour calibration neutralizes the background: check that it
ran, on a gradient-free image. For a narrowband combination, where nothing does, bring the channels' sky together between the combination
and the stretch, and choose how by how much of the frame is sky:

- **Nebulosity fills the frame** (the usual case for a large emission nebula): Background neutralization
  (`tool_app_neutralize`) with a region of empty sky, the darkest patch without nebula (`picture --large`
  to see it, `measure`'s map for where the darkest blocks are), its `left`, `top`, `width`, `height` in
  pixels of the image as shown. Several hundred pixels across is plenty; no region at all is the whole frame,
  which fails just as the median does. If no patch is free of nebula, say that no neutral reference exists and
  leave the balance to the palette.
- **Sky dominates the frame**: the same step, or a Pixel math step, one expression per channel
  (`singleExpression` off), that brings each channel's median to green's. In such an expression an image
  stands for that channel only, so the masters go on the step's own ports: the combined image on I1, the red,
  green and blue masters on I2, I3, I4; red `I1 - med(I2) + med(I3)`, green `I1`, blue `I1 - med(I4) + med(I3)`
  (the statistics first in each, as Siril puts them in only before any other `function(image)`).

**A sky tinted after the combination though the colour image's sky was neutral**, with one channel's master
from far fewer subs than the others (its stack's noise twice theirs): the noise, not an offset. An LRGB
combination and a denoise after it move the sky of the noisy channel's colour towards its complement (a noisy
green, a purple sky; seen: the sky's green against red 0.91 for 0.955 with half the green subs). Measure each
channel's sky scatter on the combined image before it is stretched; even out the subs kept (`subs-lost`) before
correcting colour.

Why `med()` misleads on a full frame: it is the median of every pixel, which is the sky only while more than
half the pixels are sky. Where nebulosity covers most of the frame, each channel's median is the level of its
faint nebula, far higher in Hα than in OIII or SII; equalising those medians subtracts nebula from the strong
channel and leaves its true sky below the others, so the sky comes out tinted the opposite way (cyan or green
after an SHO or HOO combination), and the nebula's colour is flattened too. `measure` of the result tells: the
sky's channels, taken from the darkest tenth of the frame, still apart. Seen: Hα 2 % below the others in the
darkest sky made the whole background magenta after the stretch.

## A patch that will not go

Before correcting harder, check that it is gradient at all: `diagnosing-problems`, "A patch that will not go".
Real signal is in one channel only and has structure up close. If it is real, say so. To play it down: a
Curves step after the last stretch whose Mask is a Background mask (white on sky, made from the starless
linear image at the same size) darkens the outskirts and leaves the subject; or crop it away if it runs off an
edge.

## Blotchy, not sloped

Mottling at the scale of a few stars' widths, even after the gradient is gone. Linear noise reduction is the
usual cause (the standard Linear blocks end with NoiseXTerminator). Try it after the stretch instead: on some
images that is much cleaner, on others worse, so measure and show both and let the user choose. Denoising
before an automatic stretch also makes that stretch harder. Blotches of one channel's colour only:
`empty-channel`.
