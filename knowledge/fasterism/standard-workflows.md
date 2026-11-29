---
guide: standard-workflows
title: Composites and the standard workflows
summary: The ready-made blocks from raw frames to the automatic stretch, what is inside each, how they chain, and how composites work.
reviewed: false
sources:
  - shared/src/workflow/standard.ts
  - shared/src/workflow/ports.ts
  - shared/src/workflow/promoted.ts
  - shared/src/filters.ts
  - shared/src/settings.ts
  - shared/src/tool/custom.ts
  - shared/src/tool/siril.ts
  - shared/src/execution/linearity.ts
  - server/worker/ops_preprocess.py
---

## Composites

A composite step holds a sub-workflow. Its ports are the Input and Output steps inside, named by their
`label`; read the port ids from `show` or `tool`. Its own settings are **promoted** interior settings: shown
on the closed step, values kept in the interior steps. Promoted settings given the same name become one
control that writes all its targets (a Channel block's two dark temperature tolerances). A promoted number can
be given the ends of a slider, and one parameter of a Pixel math step whose value is a number can be promoted
by itself.

A **filter choice** is a promoted setting that offers the user's filters (Settings page: per filter its name
in the `FILTER` header, wavelength, bandwidth, whether it is narrowband, and its name in Siril's filter
database) and writes into each of its targets the part of the chosen filter that the target takes. Nothing but
the targets is stored, so it shows the filter whose values the steps inside hold, and none when they hold what
no filter in the settings has. A filter the frames have and the settings lack must be added on the Settings
page before it can be chosen.

Execution flattens composites. A composite saved for re-use (`Composites/<name>.composite`) appears in the
tool search; picking a saved or standard one inserts an independent copy, which can be opened, edited or taken
apart. A workflow holds its own copy of a block: a block added before the standard one changed keeps what it
had.

## The blocks, in order of use

**Channel: calibrate, register, stack** (`standard_channel`). One filter's subs to a linear master.

- In: Lights, Flats, Reference frames (sets). Out: Stacked (image), Selected frames (set: the subs that passed
  the selection).
- Inside, in order: Select by header for lights (`imageType` Light) and flats (Flat), both `filter` "L"; Files
  for `calibration/darks` and `calibration/biases` in the home directory; Match calibration frames for the
  lights' darks (`tempTol` 3) and for the flats' dark-flats (`tempTol` 3, `exposureTol` 0.1, fallback Bias);
  Stack for the master dark and the master of the flats' darks (Winsorized 3/3, no normalization, no weights);
  Calibrate of the flats with that master (no cosmetic correction); Stack for the master flat (multiplicative
  normalization); Calibrate of the lights with master dark and flat (hot and cold pixels from the dark at 3
  sigma, the dark subtracted whole, no bias); Select subframes at its default limits, writing each approved
  sub's weight into its header; Coalesce file set (Reference frames, else its own selected frames); Pick one
  frame by most stars; Register onto it, with relaxed star checks and a minimum star roundness of 0.2 (so that
  stars a little drawn out by the mount still count); Sky matching (`tool_app_skymatch`), every
  registered frame given the sky of the one most like all of them; Stack of the lights (rejection
  chosen by the number of frames, no normalization, each sub weighted by what Select subframes wrote).
- Shown on the block: Filter (a filter choice: sets `filter` of both Select by header steps to the filter's
  name), Dark temperature tolerance, Dark library folder, Bias library folder, the three selection limits
  (FWHM, eccentricity, PSF signal), Pixel rejection (its limits are set on the Stack step inside, where they
  show only for an algorithm chosen by hand).
- Shows the master and the counts of selection, registration, normalization and stacking.
- Without flats the flat chain is skipped and the lights are calibrated with the dark alone; with neither
  darks nor flats the lights' Calibrate passes them on as they are, and the block still runs to the end.

What to know before relying on it (each read from the code or seen with Siril 1.4.4):

- **A Calibrate step with no master passes the frames on unchanged**, and says so in its status line ("…
  frames passed on as they are: no master bias, dark or flat arrives"). For flats with neither dark-flats nor
  bias frames in the libraries that means a master flat with the camera's offset still in it, which
  overcorrects: the better result is a bias level on "Calibrated flats" inside (`biasLevel`, the camera's
  offset as a number or a `64*$OFFSET`-style expression), or bias frames added to the library.
- **"Pixel rejection" is `auto`**: percentile clipping under 6 subs, Winsorized sigma clipping from there, the
  generalized ESD test from 50. Its low and high limits are on the Stack step inside ("Stacked"), shown there
  once an algorithm other than `auto` or `none` is chosen, and they must suit it: sigmas for the clipping
  algorithms, fractions between 0 and 1 for `percentile` and `generalized` (the step says so otherwise).
- The registration reference is the sub with the most stars among 12 frames taken in no particular order: a
  safe choice, not the best one.

**Common crop** (`standard_common_crop`). In: Image 1 to Image 8. Out: Cropped 1 to Cropped 8. Eight Auto crop
steps, each listing the other seven as Others, so every master is cut to the area all share. Unused slots stay
empty and do not run; the block shows the images in use and one more, but all sixteen ports exist. Fill the
slots from Image 1 down, without gaps. After each Auto crop, a Crop step (`tool_siril_crop`, "Crop 1" to "Crop
8") with the same margins for all, none at first: a crop of the user's own, made to every channel alike so they
still fit on one another, before the gradient is taken out. Shown: Only what every sub covers (on: the area
every sub of every filter covers; off: wherever any sub reaches, for a subject that would be cut into), Minimum
coverage of a row or column, Extra margin (px), and Crop: left, top, right and bottom margin and Crop: margins are, each one control for all eight
Crop steps. Using one of the crop controls on the block opens the picture of the image arriving at Crop 1, on
which the crop is drawn as on a Crop step; what is drawn there is set on all eight. The masters must be on one
grid (the Channel blocks' Reference frames).

**Starless gradient removal** (`standard_starless_gradient`). In: Image (a linear master, cropped), Sky mask
(optional: another channel's). Out: Corrected, Sky mask. For gradients a plane cannot take out (corners brighter
or darker than the middle, as flats leave them; an uneven sky) and for stars and halos under the samples: Star
removal (StarNet, `stretch` on) makes a starless copy; Background mask (`tool_app_backgroundmask`) finds its sky,
or the Sky mask given is used instead (a faint channel whose own mask finds little of the subject, SII, is given
Hα's: wire the Hα block's Sky mask out to it); Background model (`tool_app_backgroundmodel`) fits a thin-plate
spline to samples of that sky alone and flattens the copy; Pixel math `I1 - I2 + I3` (I2 the copy, I3 the copy
flattened) takes what that removed out of the original, stars and all. Shown: Subject threshold, Margin round
the subject, Background model, its smoothing and degree, Samples per row, Sample tolerance; the Background model
card says which to move for what. Where nebulosity fills the frame the mask finds little sky: lower the
threshold, or give it the mask of a channel that shows the nebula better. Use one method, with the same
settings, on every channel that is combined; when it goes in, the Linear block's own plane becomes a second pass
over a flat image, which is harmless. Needs StarNet.

**Linear channel (RC Astro)** (`standard_linear_channel`). In: Image (mono, cropped). Out: Linear. For a
channel processed on its own: narrowband and luminance. Background model (`tool_app_backgroundmodel`) as a
first-degree polynomial (a plane: what light pollution and moonlight lay over a frame, and nothing finer, so
that nebulosity is never taken for sky; the app's and not Siril's Background extraction, which rejects the sky
of the bright side of a strong gradient and leaves a third of it), BlurXTerminator (`sharpen_stars` 0.5, `sharpen_nonstellar` 0.5), NoiseXTerminator (`denoise`
0.9); no plate solve. Shown: Background model and its degree, and the three RC Astro values; it shows the
result and the Background model's status line. A gradient the plane leaves in wants the Starless gradient
removal block before this one, or a spline on a sky mask (`uneven-sky`). Without RC Astro's tool, or without its licence, the block fails at
BlurXTerminator, and the message names the Siril variant below: offer to put that in its place (remove this
block, add the other, wire the same lines). Never swap them unasked.

**Linear channel (Siril)** (`standard_linear_channel_siril`). The same with Siril's own tools alone, for who
has no RC Astro licence: Background model as above, then Denoise (NL-Bayes, `tool_siril_denoise`, at its
defaults) and then Deconvolution (`tool_siril_rl`: Richardson-Lucy, PSF from the image's own stars,
`symmetric` on, 10 iterations). Denoised first on purpose: Richardson-Lucy on a noisy master turns the noise
into a texture of worms that denoising afterwards does not remove, while after denoising the same iterations
narrow the stars as much and leave the sky clean. Shown: Background model and its degree, Denoise: strength
(`modulation`), Deconvolution: iterations. It sharpens far less than BlurXTerminator (on a master of three
subs, star FWHM down about 4% where BlurXTerminator took off about 40%), and the brightest stars get a faint
dark ring; more iterations sharpen more and ring more. Noise ends near NoiseXTerminator's at its 0.9, with a
smoother, slightly blotchy look under a hard stretch.

**Linear channel, survey gradient (RC Astro)** (`standard_linear_channel_survey`) and **(Siril)**
(`standard_linear_channel_survey_siril`). In: Image (mono, cropped), Reference (in place of the survey;
optional). Out: Linear. As the Linear channel blocks, with Survey gradient (`tool_app_surveygradient`) in place
of Background model: for a master whose nebulosity fills so much of the frame that no sample of the sky can
say what the gradient does under it. Inside: `scale` 768, `flatten` 10 (the middle of 0–20, what three Hα
fields wanted against a reference correction), `survey` "By the filter". Shown: Filter (a filter choice),
Survey, Gradient scale, Flatten, and the denoise and sharpening values. Set Filter to the master's filter and the
survey follows: a narrowband filter's NSNS line (Hα, OIII or SII: the Northern Sky Narrowband Survey, north of
−16°), a broadband one's DSS2 plates (red above 580 nm, blue below 520, both for G or L), NSNS Hα while no filter
is chosen. The same Flatten on every channel's block so the palette
keeps its balance, and a faint SII (its subject a fraction of the noise) a Gradient scale of 1024. Against NSNS
Hα every Hα field converted kept more of its subject than against DSS2 red (5 to 24 %), edges as even; NSNS
OIII kept a broad OIII glow off the Hα that a sky-sample model had taken for gradient (+47 % on one field). On
faint OIII and SII masters NSNS kept 15–27 % less than a sky-mask model, which can also keep residual gradient
as nebula: NSNS keeps what the survey shows to be there. For a luminance, red (DSS2 red) or blue (DSS2 blue),
or south of −16°: DSS2, and there an OIII or SII master takes the Hα survey block's Linear on Reference, which
keeps its glow where Hα glows: on one field OIII's share after the fit to Hα went from 0.41 to 0.85 of a
reference's that way, from cream back to lavender. Set its Flatten to 30 then: at the block's 10 that field's
OIII came out too strong (the core's blue against red 1.18 for a reference's 1.02), at 30 1.06. It needs the network the first time it meets a field and a plate solution or the
pointing and pixel scale in the header; where any of that, or the survey's coverage, is missing it fails and
says so, naming Background model as the other way: offer the Linear channel block then, never swap unasked.

Not a block: to lower a subject's broad glow of its own, put Flatten large scales (`tool_app_flatten`, `share`
0.3, σ 128 px) on every linear channel alike, after its Linear block and before the fits and the combination (a
share on one channel tints the frame). Optional, never automatic: for a subject whose lanes and filaments come
out washed out after the stretch. Seen on one field: fine contrast of the final in its filaments 0.54 → 0.82
of a reference's, in its star field 0.69 → 1.0.

**Linear colour (RC Astro)** (`standard_linear_colour`). In: Red, Green, Blue (linear, cropped mono masters).
Out: Linear. The broadband route: Channel combination, Plate solve, Background model (a first-degree
polynomial, as above, each channel fitted by itself), Spectrophotometric colour calibration (`tool_siril_spcc`), then BlurXTerminator and
NoiseXTerminator as above on the colour image. Shown: Red filter, Green filter, Blue filter (filter choices:
each writes the chosen filter's name in Siril's database, its `spccName`, into the calibration), White
reference, Background model and its degree, and the three RC Astro values. Shows the result and the
calibration's status line (the stars used and the three factors). The sensor is not shown: a block added in
the editor takes the sensor named in Settings › Filters, as a new calibration step does; otherwise it is the
tool's default, and is set inside (`monoSensor`). The calibration needs the solution, the sensor and the three
filters named (a filter whose `spccName` is empty on the Settings page leaves its setting empty, and the step
stops saying so), and the Gaia spectra, online or installed in Siril. For equipment Siril's database lacks,
replace the step inside with Photometric colour calibration (`tool_siril_pcc`), which names none. Without RC
Astro's tool or licence it fails at BlurXTerminator, naming the Siril variant.

**Linear colour (Siril)** (`standard_linear_colour_siril`). The same up to the colour calibration, then
Denoise and Deconvolution as in Linear channel (Siril), on the colour image. Shown: the filter choices, White
reference, Background model and its degree, Denoise: strength, Deconvolution: iterations.

**Remove noise stars** (`standard_noise_stars`). In: Reference (Hα), Channel 1, Channel 2 (optional). Out:
Channel 1 cleaned, Channel 2 cleaned. For a palette whose faint channels (SII, OIII) come out of a hard stretch
speckled with small stars of their own colour that are not stars: noise and leftover hot pixels that
BlurXTerminator, NoiseXTerminator or deconvolution sharpened to the size of a star. Put it **after the Linear
blocks** (it is their sharpening that makes the specks) and after the Linear match, before the Channel
combination: the matched channels on Channel 1 and 2, the strongest channel's Linear on Reference, which is not
changed. Inside: each image's fine detail (above a 5 × 5 median); its bright detail (3 σ above the detail's
median, Pixel math); that spread by a pixel (a Gaussian blur, σ 0.5); a channel's lone stars, its detail above the
lone star threshold where neither the reference's nor the other channel's spread bright detail is (without a
Channel 2, a blank image stands in through a Coalesce file); the mask of them widened twice by a pixel; and the
5 × 5 median put in through that mask (a Pixel math of `I2` with the mask on its Mask port, so that each output
carries its own channel's filter alone). Real stars, which every channel has, stay. Shown: Bright detail (σ above
the detail's median), Lone star threshold (σ), both 3; lower finds fainter specks and risks faint real stars.
The editor's Checks count lone stars a megapixel and offer to put the block in where they are many.

**Auto stretch** (`standard_auto_stretch`). In: Image. Out: Stretched. Siril's `autostretch`, one step.
Shown: Shadows clipping (sigma), Target background, One stretch for all channels.

**Not a block: the stretch by hand and the finish.** The blocks stop at Auto stretch on purpose. Work that
wants fiddling by eye goes on the top level of the workflow as single steps, where each one's settings and
live picture are one click away: star separation, two or three Generalised hyperbolic stretch passes on the
starless image, the stars carried through the same passes on their Stars ports, Remove green noise for a
palette, Blend images "Screen" to put the stars back, Curves and saturation, JPEG, Write-up. Build these as separate steps; do not group them into a
composite unasked.

## Chaining for a mono camera with filters

1. Files steps for the session folders, wired to Lights and Flats of every Channel block.
2. One Channel block per filter, its Filter set to the filter of that channel. Pick a master channel (Hα for
   narrowband, usually L or R for broadband) and leave its Reference frames unconnected; wire its Selected
   frames to Reference frames of every other block.
3. Every Stacked into Common crop.
4. Under a strong gradient: Starless gradient removal on each Cropped, every channel alike.
5. Narrowband: each channel into a Linear channel block (RC Astro, or Siril without RC Astro's tools; the
   survey variants where nebulosity fills the frame, each with its Filter set, or south of −16° Survey DSS2 and
   OIII and SII with Hα's Linear on Reference); each
   channel other than the strongest through Linear match (robust) (`tool_app_linearfit`) with the strongest
   channel's Linear output as Reference; where a faint channel is speckled with stars of its own (noise
   sharpened by the Linear block), Remove noise stars between the matches and the combination; Channel
   combination (`tool_siril_rgbcomp`) for the palette; then the stretch and finish as top-level steps.
6. Broadband: the three Cropped colour masters into a Linear colour block (RC Astro or Siril), then the
   stretch and finish on the top level, without Remove green noise. Luminance: through a Linear channel block
   and its own stretch, joined by LRGB combination (`tool_siril_lrgb`) after both are stretched.

Two exposure lengths of one filter cannot be merged for dynamic range: the app has no such step.

## One-shot colour

Possible in outline, and not tried on real data. The Channel block is set for a mono camera. For a colour
camera, inside the block: turn on `cfa`, `debayer` and `equalizeCfa` of the lights' Calibrate step, and empty
`filter` of both Select by header steps if the frames carry no `FILTER` (a filter choice cannot be set to
"none"). Registration, normalization and stacking then work on colour frames and give a colour master. The
Linear colour block takes three mono channels, so for a colour master add its steps singly: Auto crop, Plate
solve, Background extraction, a colour calibration, BlurXTerminator and NoiseXTerminator (or Denoise and
then Deconvolution). For a dual-band filter,
keep `debayer` off and split the calibrated frames with Extract Hα and OIII into two sets, each going on as a
mono channel. Check the first calibrated frame before running a night through any of this.
