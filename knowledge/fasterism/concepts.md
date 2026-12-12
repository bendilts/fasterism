---
guide: concepts
title: How Fasterism works
summary: The app's model: steps, ports, sets, masks, empty inputs, what runs a step, caching, linearity checks, pictures, failures.
reviewed: false
sources:
  - shared/src/tool/siril.ts
  - shared/src/tool/sirilscript.ts
  - shared/src/tool/custom.ts
  - shared/src/tool/definition.ts
  - shared/src/tool/outputs.ts
  - shared/src/tool/mask.ts
  - shared/src/tool/realpreview.ts
  - shared/src/tool/layouts.ts
  - shared/src/execution/linearity.ts
  - shared/src/execution/results.ts
  - shared/src/settings.ts
  - shared/src/filters.ts
  - server/src/engine/engine.ts
  - server/src/engine/runners.ts
  - server/src/engine/gpu.ts
  - server/src/engine/previews.ts
  - server/src/sirilconfig.ts
  - server/src/rcastro.ts
  - server/worker/sirilcli.py
  - server/worker/ops_siril.py
  - server/worker/masking.py
  - server/worker/fitsio.py
---

## Workflow, steps, tools

A workflow is a graph of steps joined by lines between ports, saved in the `Workflows` folder of the home
directory. Every edit is saved at once and can be undone. Each step is run by one tool, which fixes its ports
and settings:

- Siril tools, `tool_siril_<command>`: a step that is Siril commands on an image (stretches, background,
  colour, filters, geometry, star removal, plate solving).
- App tools, `tool_app_<name>`: everything else. Picking files, the preprocessing stages (which use Siril's
  sequence commands), arithmetic of the app's own, and RC Astro's tools. See `app-steps`.
- The composite, `tool_app_composite`: a step holding a sub-workflow; see `standard-workflows`.

Every tool is part of the app: nothing is imported and nothing can be missing from the toolbox. A tool that
needs a program of another maker (StarNet for Star removal and Reduce stars; RC Astro's command line tool
for the three XTerminator steps) is always there and fails when run, with a message that says what to install,
if that program is not. Settings › Siril, "Check", lists what was found.

## How a step shows its settings

A tool with a long list shows the settings that decide the result first and the rest behind "Show all". A
setting that goes with another one's value is shown only while it applies (the polynomial degree of Background
extraction while its model is the polynomial) and keeps its value meanwhile. This is display only: any setting
can be set by id, and `tool <id>` lists a tool in the same order, with `while …` on the conditional ones.
Choices are stored as identifiers (`winsorized`, `human`): that is what `set` takes.

## Ports and sets

A port carries one file (`file`) or a set of files (`fileset`).

- A `file` input takes one line, from a `file` output (a mappable one takes more: below).
- A `fileset` input takes any number of lines from outputs of either kind and receives them merged.
- A `fileset` output cannot go into a plain `file` input: to get one image out of a set use Pick one frame, or
  stack it. The preprocessing tools take sets as such: Calibrate, Register, Sky matching, Select
  subframes (`in_frames` to `out_files`) and Stack (`in_frames` to `out_image`).
- **A step over a set.** The image input of nearly every tool that works on one image is _mappable_
  (`file|fileset mappable` in `tool`): every Siril tool with an `in_image`, and of the app's tools
  Curves, Pixel math, Lightness mask, Background mask, Reduce stars, Measure PSF, the
  three RC Astro tools, JPEG and TIFF. One line carrying one file is one file; anything more (two files on two
  lines, a file and a set) is a set of all that arrives. Given a set, the step is run on each frame with the
  same settings and the same mask, reference and other second images, and every output of it gives a set, one
  file for each frame under the frame's name. So Background extraction, Cosmetic correction, Remove banding or
  Extract Hα and OIII work on a whole night of subs. Whether a step runs over a set is decided by what its
  lines carry, never by the count: a set of one is a set. Only one input of a step maps; the others take one
  file, shared by every frame. A line from such a step's output into a plain `file` input is refused when
  drawn; one that stops fitting because a set was connected upstream is shown as a mistake (`REFUSED` in the
  outline) and its step cannot be generated. A step over a set is cached as one: change one frame and the
  whole set runs again.
- **Second images** have ports of their own: `in_psf` of Deconvolution, `in_guide` of the Edge-preserving
  filter, `in_reference` of Linear match, Register and Sky matching, `in_i2` to `in_i10` of Pixel
  math (named `I2` … `I10` in expressions, `I1` being the image on `in_image`), the channel ports of the
  combinations, `in_cfa0` to `in_cfa3` of Merge CFA channels. A second image that is compared pixel by pixel
  must be the image's size.
- **Extra outputs.** The rejection maps of Stack and the stars of StarXTerminator are made only while a line
  leaves their port, so connecting one runs the step once more, after which both versions are cached. The
  stars of Star removal and the starless image and both stars images of Reduce stars are made on every run. A stars
  image is of the kind of the image it came from (linear or stretched); a rejection map is of no kind.
- No loops. A set has no order and no duplicates (files are sorted by content).

**Masks.** A tool that can be kept off part of the image has an `in_mask` input, last, and with it the setting
"Invert mask" (`invertMask`). The tool itself never sees the mask: the app runs the tool on the whole image
and then blends the result with the image that arrived, taking the result where the mask is white and the
original where it is black (the other way round with "Invert mask" on). The mask must be the image's size, and
a step that changes the image's size cannot be masked. The stretches, Curves, the colour tools, the filters,
Deconvolution, Pixel math and BlurXTerminator and NoiseXTerminator take a mask; Background extraction, the
colour calibrations, the star removers and the geometry tools do not.

**Empty inputs.** A step whose required input receives nothing (not connected, or an empty set) is skipped,
not failed, and gives nothing; steps that need it are skipped in turn. An optional input fed by a skipped step
counts as unconnected, which is how one block serves sessions with and without flats.

## What runs a step

- A Siril tool is a few lines of Siril's own command language, made from the step's settings and run by
  Siril's command line program in a directory of its own: the image is loaded, the commands run, the result is
  saved. Where Siril cannot do what the settings ask, the step fails before anything runs, with a message that
  says what to change.
- Calibrate, Register and Stack run Siril's sequence commands on a sequence the app builds from the set.
- Sky matching, Select subframes, Auto crop, the masks, Blend images, Reduce stars and Measure PSF are
  the app's own arithmetic. Pixel math is Siril's own `pm`, whose live picture works the
  expression out as Siril does, and so is Curves: Siril's Curves dialog has no command, so its curve is
  written out as one `pm` expression.
- BlurXTerminator, NoiseXTerminator and StarXTerminator run RC Astro's command line tool. Star removal runs
  StarNet through StarNet.py, the script StarNet's authors keep for Siril; so does Reduce stars.

Images travel between steps as 32-bit FITS files with values from 0 to 1; inputs are never modified. The app
runs Siril with a configuration file of its own, `siril.ini` beside the app's settings file, which starts as a
copy of the user's Siril configuration: where StarNet is, which star catalogues are installed, memory limits.
The copy is made once; if it is removed, the app copies the user's current configuration again. Where StarNet,
its weights, the two Gaia catalogues and astrometry.net are is read from the user's configuration each time
Siril is started and taken over where the copy names none, so those set up in Siril later are seen; nothing
else is. The user's own Siril is never touched.

As many steps run at once as "Steps at once" says (Settings › Siril; 1 unless raised), each with a Siril of
its own. The tools that take the graphics processor for themselves (Star removal, Reduce stars, the three
RC Astro tools) run one at a time whatever that says.

## Generating, caching, history

Nothing runs until steps are selected and **Generate** is pressed (or an assistant runs `generate`). Each
selected step becomes one generation: that step plus everything upstream of it, run in order. The execution
history panel lists generations with each step's status, time and status line.

Two notions of "up to date" differ:

- The canvas dot follows the step's fingerprint: tool, tool version, settings and the fingerprints upstream.
  Changing a setting turns that step and everything downstream grey; renaming or moving does not.
- The cache key is the tool, its version, its settings and the content of the files arriving. So after an
  edit, upstream steps come from cache, the edited step runs, and a downstream step runs again only if its
  input files actually changed. Files steps are never cached: the folder is listed each time. The cache is
  `<home directory>/.fasterism/`, kept within the size and age limits of the Settings page.

## Linear, stretched, unknown

An image file does not say whether it was stretched; the app works it out from the steps, per output:

- **Linear**: what Calibrate and Stack give. Files gives what its `linearity` setting says.
- **Stretched**: Auto stretch, Auto generalised hyperbolic stretch, Arcsinh stretch, Local contrast, LRGB
  combination, and the masks of Lightness mask and Background mask (shown as they are). By settings: the
  Generalised hyperbolic stretch unless its stretch factor is 0 or its type is Linear; Histogram
  transformation only with a midtones balance other than 0.5; Curves unless its curve is the straight diagonal.
- **Unknown**: Files with nothing said, Pixel math and Measure PSF (no image of the
  sky), rejection maps, and any mix of kinds.
- Every other tool passes on what arrives on its main input; a combination or a blend passes on what all its
  inputs agree on.

**Refused**: a known-stretched image into BlurXTerminator, Photometric or Spectrophotometric colour
calibration; a known-linear image into Curves, Local contrast, or any port of LRGB combination. Such a line
cannot be drawn (in the editor, or by `apply`), and if an edit upstream creates the situation the step says so
and is not generated.

**Warned** (by convention): known-stretched into Background extraction, Deconvolution, Linear match (both
inputs), Register and Sky matching (frames and reference), Select subframes, Cosmetic correction,
Measure PSF and Background mask; known-linear into Saturation, Unsharp mask and Wavelet
sharpening. The line is drawn in the warning colour, `show` and `apply` list it as `WARNING`, and nothing is
stopped.

**Settings that follow the line**: `stretch` of Star removal and `linear` of Reduce stars must be on for a
linear image and off for a stretched one; `unscreen` of StarXTerminator must be off for a linear one. Where
what arrives is known and the setting says the other, the step says so with a button that sets it (`show`:
`SETTING`); it is never changed by itself. Unknown always passes: there the assistant keeps track.

## Pictures and measurements

Each finished step shows its status line and a picture of its first single-image output. A dark linear image
is auto-stretched for the picture only. A composite shows the image wired to its Image to display step, or
without one, the image leaving through its only Output.

A picture is a small 8-bit JPEG (800 pixels, 2048 opened large): for looking at, never what the next step
reads. Beside every picture the app keeps the image's real values reduced, its histogram and per-channel
statistics, which is what the assistant's `measure` reads. Because each picture of a linear image is stretched
by itself, two of them cannot be compared by eye: compare numbers.

## Live pictures and previews

- **Drawn in the browser while a setting moves**: the stretches (Generalised hyperbolic stretch, Histogram
  transformation, Arcsinh stretch), Remove green noise, Saturation, Background neutralization, Crop, Channel
  combination and LRGB combination, Curves, Pixel math and Blend images. These need the image arriving: the
  step before generated, or itself one of the stretches, Curves, Remove green noise, Saturation, Background
  neutralization or a Pixel math of I1 alone, drawn in the browser in its place. The picture beside one of
  those can be switched ("Live picture of") to a later step reached through such steps only (a Blend images
  or a Pixel math of several images among them, the other images generated), so that green
  removal or a stretch is set on what a neutralization or a formula before it gives. What a step finds of the
  whole image arriving (a statistic in a formula, Saturation's background threshold, Flatten's large scales)
  is found only by the first step drawn, so the list offers no step past one of those that it cannot reach
  that way; a Background neutralization along the way measures its sky in what the step before it gives.
- **A real preview**, the tool itself run on a part of the image: on a crop at full resolution for
  BlurXTerminator, NoiseXTerminator, both star removers (starless and stars), Denoise, Deconvolution, Unsharp
  mask, Wavelet sharpening, the Edge-preserving, Median and Gaussian filters, Remove purple fringing and
  Synthetic stars; on the whole image reduced for Background extraction, Auto stretch and Auto generalised
  hyperbolic stretch; either for Remove banding, Local contrast and Saturation. Before and after are wiped
  against each other. Nothing is generated for a preview, and the step itself still has to be.

Only a person at the browser sees these. An assistant judges by `picture` and `measure` of generated steps.

## Failures and logs

A failing step stops its generation. The message shows in red on the step and in the history card, and the
card has the log of the step: what Siril (or the other program) printed (`log <id>` for an assistant). Siril's
own complaint is often short; the lines before it in the log say why. A skipped step is not a failure.

Some steps hand back what they measured, which `generate` and `status` print as a `measured:` line: Register
(per frame: registered or not, FWHM, roundness, stars, background, and the reference), Stack (frames stacked,
the rejection used, the share of pixels rejected low and high, noise), Sky matching (the reference; per frame:
transparency, the sky taken off, the residual; frames left out and why), Select subframes (every frame's
figures, the limits, kept or not and why), Measure PSF and Auto crop.

## Settings

The Settings page has the home directory (raw files, `Workflows`, `Composites`, the cache; relative Files
folders resolve inside it), the Write-up defaults, the filters (per filter: its name in the `FILTER` header,
wavelength, bandwidth, whether it is narrowband, and what Siril's database of filters calls it) with the
sensor's name in that database, the cache's limits, and Siril: where it is, "Steps at once", and "Check",
which tries Siril, the app's Python environment, StarNet and RC Astro's tool and says what is missing.
