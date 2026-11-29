---
tool: tool_siril_starnet
title: Star removal (StarNet)
summary: Removes the stars with StarNet, run through its authors' script for Siril, and gives the starless image and the stars it took out; free.
tier: full
stage: either
distribution: third-party
vendor: StarNet
license: free
reviewed: false
sources:
  - https://siril.readthedocs.io/en/latest/processing/stars/starnet.html
  - StarNet.py 1.1.1, StarNetAstro's script for Siril (its command line options)
  - https://www.starnetastro.com/
  - Siril 1.4.4, its command pyscript
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/execution/linearity.ts
  - server/src/sirilconfig.ts
---

## What it does

Hands the image to StarNet, a neural network that paints the stars out, through StarNet.py, the script
StarNet's authors keep for Siril, and returns the starless image and, for each line that asks, the stars: the
original minus the starless one (`out_stars`), or the stars made to be screened back (`out_stars_screen`).
StarNet works on stretched images; for a linear one the script stretches it first (Siril's automatic stretch,
each channel apart) and undoes the stretch on what comes back.

## Use it when

- Nebulosity is to be stretched and coloured without the stars, or the stars processed on their own.
- A starless copy is needed for a mask or a background model.
- No paid star remover is installed.

## Don't use it when

- Only smaller stars are wanted: Separate stars (`tool_app_reducestars`) does the split, the shrinking and
  the recombination in one step.
- Channels are still separate and could be combined first: star removers do better on the colour image.

## Where it goes

Either side of the stretch. Removing stars while linear lets the starless image and the stars be stretched
apart; it goes after deconvolution and colour calibration, which both need the stars. After a stretch it works
on what the stretch made of the stars: a moderate one, not arcsinh or a hard hyperbolic stretch.

## Settings that matter

- `stretch` (Linear image; the script's `--linear`): on for a linear image, off for a stretched one. It has to
  say what arrives: wrong either way, StarNet looks at an image too dark or stretched twice, and misses stars.
  Where the workflow knows, connecting the image sets it (a `connect` too), and the step points it out if it
  is changed back.
- `stride` (Stride): 512 here, 256 the default of StarNet's authors. 512 takes about half the time and was
  found to give the same starless image to a few millionths with no tile seams; go to 256 or lower only where
  tile borders show or very large stars are left behind. Even numbers only.
- `upscale` (Upsample ×2; `--upsample`): for very tight stars that are left behind. Several times slower.
- `protectHighlights` (Protect highlights): on. Off only where a bright star survives in the starless image;
  it lets bright nebula cores go with the stars more easily. Needs StarNet 2.5.3 or later.

## What to expect

A starless image with smooth fills where the stars were, and a stars image that is black between the stars.
About 10 seconds for a 26-megapixel image on a recent Mac at stride 512, more on a slower machine. No star
remover is perfect: a few stars survive, and a small bright knot of nebula can go with the stars.

## Gotchas

- Bright, fine filaments can be taken for stars, more often on single narrowband channels than on colour.
- Starless plus `out_stars` rebuilds the original (it is a subtraction): add them back with Blend images as a
  weighted sum with weights 1 and 1 and `normalize` off. Once the two have been stretched apart, screen them
  instead, with the stars from `out_stars_screen`, which is what screened onto the starless image gives the
  original.
- Each stars port is made only while a line leaves it: connecting one generates the step again.
- On a linear stars image a display stretch exaggerates faint residue; judge it after a real stretch.
- Only one of the graphics-processor tools runs at a time, whatever "Steps at once" says.
- When the script fails Siril carries on regardless; the step catches that and fails with the script's own
  words (an unknown option, no StarNet found, StarNet stopping), so a failed run never passes on the image
  untouched as if it were starless.

## Alternatives

StarXTerminator (`tool_app_starxterminator`, paid): widely held to leave cleaner fills round big stars and in
crowded fields (community opinion, not measured here). On difficult data try both.

## In Fasterism

Ports: `in_image` (one image or a set), `out_image` (starless), `out_stars`, `out_stars_screen`. No mask port.
The stars images are of the kind of the image (linear while it is). The step previews on a crop of at least
512 pixels, starless and stars together. The standard Starless gradient removal block uses it with `stretch`
on to make the starless copy a background model is fitted to (no stars image is made there).

## Getting it

StarNet is a separate program by another author, free of charge; Siril is not affiliated with it. Two things
are needed: StarNet's **command line** version (not the plug-ins or the windowed program), from
starnetastro.com, installed where its installer puts it, on the PATH, or named in Siril's preferences; and the
script StarNet.py, which comes with Siril's scripts repository (Siril's Preferences, Scripts: use the online
repository, and update it). The script installs the Python packages it needs into Siril's own Python the
first time it runs, which takes the network once. Siril's own `starnet` command is not used: it was not made
for StarNet 2.5 and later and is to be removed in Siril 1.6. Settings › Siril, "Check", says whether StarNet and
the script were found.
