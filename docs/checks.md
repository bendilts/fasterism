# Checks

**Checks** (the toolbar button beside the histories, `web/src/app/checks/`) measure what a generated workflow
gave against what a good image needs, phase by phase, and offer a fix where one is a change the app can make. They
are the quality checks of the assistant's skill (`.claude/skills/fasterism-workflows/SKILL.md`, "Quality checks,
phase by phase") that numbers alone can make, made by the app itself: a user without an assistant gets the same
numbers and, for the commonest faults, the same remedies. What wants eyes (star shapes, trails, whether a bright
patch is nebula or gradient) is not checked.

The panel takes the place of either history on the right (one panel at a time: the toolbar's toggles), and is
only beside the editor. While it is open the checks are made, and made again `SETTLE_MS` after what the steps
last gave changes (a run changes it step by step), in `ImageChecks` (`image-checks.ts`); "Check again" makes them
at once. Under each phase's heading, "What this checks" opens what it measures and the bands it judges by
(`PHASE_ABOUT`). Each number a finding is judged by is drawn as a **gauge** (`Gauge`): a bar of its bands, green
(fine), yellow (a note) and red (a problem), every band as wide as every other whatever its range (`gaugePosition`:
the blown bands are 0.1 % and 1 % wide, the sky's some hundredths), a pointer at the value placed in a straight
line within its band (beyond the last band, at the end), the value beside it, and the bands in words when the bar
is pointed at. The bands are the very numbers the judgements below go by. A finding has **Show** (the step on the canvas, as "Going to a step"
([generating.md](generating.md)) shows one) and, where there is one, a fix. A fix is one edit, undone like any
other; what it changes has to be generated again to be checked again.

## What is checked

`checkWorkflow` (`shared/src/execution/checks.ts`) reads the workflow as the editor has it (its flat steps, what
the workflow says of each step's linearity, and the last attempt at each as it is now: `StepStatuses.forChecks`)
and what the engine keeps beside every picture ("The real values" ([engine.md](engine.md))): nothing is run. The
steps are found by what they are, not where a builder put them, so a workflow made by hand is checked as one
built by "Start from your frames" ([starting.md](starting.md)) is:

- **the stretch**: a Generalised hyperbolic stretch, not a black point, that a linear image arrives at; with the
  black point pass feeding it, if there is one, and the one hyperbolic pass its result goes on to, if there is
  one (the contrast pass). Linear is as the workflow says (`linearityOn`) or, where it cannot say (a step of
  another maker's program, a composite of the user's), as the last run said: its picture had to be stretched
  for the screen (`StepRecord.stretched`);
- **the colour**: the linear image that goes into the stretch, before a star removal on the way (StarNet,
  Separate stars, StarXTerminator);
- **the masters**: what goes into a Channel combination, or for an image of one channel that linear image;
- **the final image**: what goes into each JPEG.

| Phase | Problem | Note | Fix |
| --- | --- | --- | --- |
| The run | a step failed; a step that leads to a JPEG has no attempt as it is now | no JPEG step | Generate everything |
| Each master's background | the darker half of its blocks, less the sky, spans `UNEVEN` (1) times its noise or more (the measure of the assistant's `measure`) | half of that | none: what to do depends on why (the finding says the usual two) |
| Noise stars | `NOISE_STARS` (15) lone stars a megapixel or more | `SOME_NOISE_STARS` (10) | Put Remove noise stars before the combination |
| The colour, still linear | the sky's channels more than `TINT` (5 %) from their mean | | Put Background neutralization before the stretch |
| The stretch, its contrast pass | | the contrast pass does nothing (strength 0): the stretch before it is doing all the work | Guess both stretches |
| The stretch | of a channel, more than `DAMAGE` (1 %) blown or at 0 beyond what arrived | blown or at 0 beyond a trace (0.1 %) and up to 1 %; sky outside 0.06–0.12, tinted; brightest blocks under 0.3 or over 0.9 | Find stretch settings (not for a tint alone, which is no fault of the stretch) |
| The final image | at 0 beyond 1 % | at 0 from 0.1 % to 1 %; blown beyond 0.1 % (star cores are white, as they should be, so never a problem); the sky and the subject as above; a tint not where a Colourize step leads to the JPEG | |

The levels are those of `shared/src/picture/health.ts`, the same as under every live picture.

**Noise stars.** A faint channel's noise and the hot pixels calibration left are turned by BlurXTerminator,
NoiseXTerminator or deconvolution into specks the size of a star, which a hard stretch shows as small stars of
the channel's colour. Real stars are in every channel, so a point the reference lacks is not one.
`noiseStarsIn` (`shared/src/picture/noisestars.ts`) reads three tiles of 512 × 512 pixels of the image at its full
size (a speck of a pixel is averaged away in the 800-pixel values: `regionValuesUrl`), the same of the matched
channel (a Linear match's result going into a combination) and of its reference: the fine detail of each is what
stands above a 5 × 5 median; a peak is a pixel of the channel's detail at least `PEAK` (5) times its noise, the
highest of its 3 × 3 neighbours, and compact (the detail two pixels out at most `COMPACT` of its own: a filament's
ridge is not); it is lone where no pixel of the reference's detail within `RADIUS` (2) reaches `NEAR` (3) times
its noise. Seen on the author's nights: 20 to 180 a megapixel where Remove noise stars was wanted (and after it,
1 on one of them), 3 to 11 where it was not. It is the slow check (about a second for each channel), and is not
made where a step of the workflow is inside a composite called "Remove noise stars" (the standard block, or a
user's composite of that name): what it would offer is there.

## The stretch guess

`guessStretch` (`shared/src/picture/stretchguess.ts`) finds, from the image arriving at the stretch, the automatic
stretch's target background and intensity, and the contrast pass's curve, that meet the stretch check. The
automatic stretch stays automatic: it goes on finding its symmetry point and strength from the image when it is
run, so it follows upstream changes. Nothing is run: a curve rises everywhere, so the median of a block of pixels
after it is the curve of the block's median before it, and the share of a channel at or above a level is the
share above the one value the curve takes there. Each candidate is judged on the 12-across blocks of the health
measures, 48-across blocks for the contrast, and two lookups in the histogram of the whole image; a luminance
colour model is applied to a block as Siril applies it to a pixel. What is blown is not only what each channel's
histogram says: a luminance colour model scales the three channels of a pixel by what the curve does to its
luminance, so a pixel of a strong colour (a red nebula's) has its brightest channel pushed past white long before
that channel alone would be. Of a colour image, then, the brightest 3 % of the reduced pixels (up to 4000 of them,
each standing for its share) go through the passes whole, and a channel's blown is the larger of the two. On the
author's workflows it predicts the sky, the brightest blocks and what is blown of what Siril then gives to the
third decimal (before the pixels were counted whole, a guess predicted to blow nothing blew 0.9 % of a red
channel).

The candidates: target backgrounds 0.04 to 0.26 and intensities 0 to 8 for the stretch (beyond 8 the midtones
go flat); for the contrast pass, symmetry points at the 40th to 90th percentile of the blocks' brightness after
the stretch, strengths 0.25 to 1.5, intensities 0 to 4, highlights kept linear from 1, 0.95 or 0.9 (harder ones
posterize). The score is a penalty: the sky away from 0.07 (the lower part of the range: higher, a master's noise
and blotches show; the author's own sat at 0.02 to 0.09), steeply outside 0.06–0.12; the brightest blocks away
from 0.65, steeply outside 0.3–0.8; anything blown or crushed beyond a trace and beyond what arrived, heavily, and anything blown at all a little (the
check's "fine" is no allowance to spend);
more than a tenth of the frame at or above 0.6 (a washed-out subject, a gradient blown up); less the subject's
local contrast (how much each of the brightest 30 % of the fine blocks differs from its neighbours), weighted.
With a contrast pass the two are found together. Every stretch candidate is scored alone; the `ROOMY` (6) best by
the same score with the brightest parts aimed at `ROOM_AIM` (0.5, under the final aim of 0.65) are each tried with
every contrast pass, so that the stretch leaves the top of the range for the contrast pass to work in, rather than
taking the brights as far up as they are to end; the best pair is taken. "Find stretch settings" takes it where it
beats the stretch alone by `WORTH`, otherwise sets the contrast pass back to doing nothing; "Guess both stretches"
(the fix of a contrast pass left at strength 0) takes the best pair whatever it gains. A guess takes a second or a
few; the checks keep the last ones made, by the image and the settings (`guesses` in checks.ts), so that checking
again does not make them again.

## Fixes

`fixEdit` (`shared/src/execution/checkfixes.ts`) makes each fix one edit of the whole document
(`WorkflowStore.applyToDocument`), labelled with the fix; one that no longer fits the workflow (it changed since
the checks were made) is refused with why, in the panel.

- **Find stretch settings**, **Guess both stretches**: the stretch's `autoStretch`, `targetBackground`, `intensity` (its linear ends back at
  0 and 1), and the contrast pass's `strength`, `intensity`, `symmetryPoint`, `shadowsLinearTo` and
  `highlightsLinearFrom`, inside whatever composites they are in.
- **Put Background neutralization before the stretch**: the step in the cell of the step the linear image goes
  into (what is in that row from there moves a column on), the line into that step's input going into it, and
  its result going on. Inside a composite, there.
- **Put Remove noise stars before the combination**: the standard block in the combination's cell, the reference
  of the first Linear match on its Reference, the matched channels on Channel 1 and 2, and the lines from them into
  the combination from its cleaned outputs instead. Only where the combination and the matches are on the top
  level of the workflow.
