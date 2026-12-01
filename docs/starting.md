# Starting from your frames

A blank canvas is a lot to face with a night of new frames. **Start from your frames**
(`web/src/app/starter/`) asks for a folder of lights, says what is in it and around it, asks the few things the
headers cannot tell, and builds a workflow that goes from those lights to a JPEG: not a good image yet, but one
that runs, laid out in the stages the user will work in, for them to adjust from there. It is for a mono camera
with filters, the scenarios of narrowband palettes, broadband colour and one filter alone; a colour camera's
lights are refused, with why.

**Where it is offered.** On the empty top of a workflow that can be changed (`blank` in `editor.ts`): a line at
the top of the canvas with **Start from your frames…**, and the dialog itself, opened at once the first time a
workflow is opened empty (once per workflow opened: a new workflow from the start page is one). "Start with a
blank canvas", Escape or a click outside closes it, and the line stays. What it builds goes on the canvas as
one edit, "Start from your frames", under the workflow's own title, undone like any other (and refused if the
canvas gained steps meanwhile, in another window); the canvas then glides out to the whole of it, once it has
been measured.

## The three shapes

`shared/src/workflow/starter.ts`:

- **FrameScan** (`GET /api/starter/scan?folder=`, `scanFrames` in `server/src/starter.ts`): the folder is a
  path inside the home directory, or an absolute one inside it (403 outside, 404 not there). Of the FITS files
  in it and its folders (up to 5000), the lights by FILTER, each with its exposure lengths (within 5 % of each
  other they are one) and those the dark library has no dark for. A dark counts as the Channel block counts
  it: within 5 % of the exposure and 3 °C of the lights' median temperature, of the same gain where both say
  one. The libraries are `calibration/darks` and `calibration/biases`, the Channel block's own. Then every
  folder of the home directory with FITS files (not the libraries) is read in part, up to 40 headers spread over
  it, and those with flats are the candidates, with their filters, the night of their first flat and their
  camera angle (`cameraAngleOf`: the rotator's keyword, or a capture program's `…_57deg_…` in the file name).
  They are ordered inside the folder first, then by how near their night is to the lights', then the same
  camera angle before another. And where the lights were pointed (the centre of their RA/DEC, to 1e-4°), the
  night and the camera angle of most of them, and the warnings: lights of two OBJECTs whose centres are more
  than 30′ apart (one OBJECT left over from the last target, pointed at this one, is not a warning; nor is a
  camera turned between two parts of a night, which registration takes out), and of each filter a mount that
  was not tracking (`pointingSummary`'s sidereal-rate warning; its warning of a slow steady drift is left out,
  being what a guided or dithered night does). Whether StarNet is set up and RC Astro's tool installed is in it
  too: the plan depends on both.
- **StarterChoices**: the filters used, a flats folder for each ("" for none), whether nebulosity fills the
  frame or the subject is surrounded by sky (`subject`), a dark sky or one with light pollution or the moon
  (`sky`), the palette, and RC Astro's tools or Siril's. `defaultChoices`: every filter of the user's with
  lights (L left out where the rest are narrowband lines without broadband colour: luminance over a palette is
  the user's to ask for), each filter's flats the likeliest folder that has them, the subject surrounded, the
  sky bright (the safe side: it takes out more than a plane), the first palette, RC Astro where installed.
- **StarterPlan** (`starterPlan(scan, choices, filters)`, with `problems` where nothing can be built, and
  `notes` of what the plan leaves out or works around): every decision made, so that the wizard shows exactly
  what will be built (`planOutline`) and the server decides nothing. `POST /api/starter/build { plan }` builds
  it and answers `{ workflow }`, which is not saved there: the editor puts it on its canvas.

## What the filters make

The filters chosen say what is made (each filter's kind is `kindOf` of the user's filter, by its wavelength and
bandwidth, not by its name):

- **R, G and B: broadband colour.** L with them is the luminance, laid over the colour after both are stretched
  (LRGB combination). Hα with them is stretched on its own, made starless and added into red: `I1 + k·max(0, I2
  − med(I2) − 1.4826·mad(I2))` in red, clamped to 0–1, k 0.4, which adds what Hα has above its own sky and
  noise and nothing of its background. Without StarNet, Hα is left out, and said so. Other lines with broadband
  colour are not used.
- **Two or three narrowband lines: a palette** (`palettesFor`). Every palette offered uses every line chosen:
  a palette of fewer lines is had by unticking a filter, never by a palette that drops one. Three: each on the
  colour nearest its own wavelength (SII, Hα, OIII: SHO), or, where Hα is one of them, Hα on red with the other
  two on green and blue either way round (HSO, HOS). Of more than three lines, Hα, OIII and SII where all are
  there, else the three of the longest wavelengths; the rest are noted as unused. Two: Hα, or the longer line,
  on red and the other on green and blue (HOO, HSS). L with them, if chosen, is the luminance as above; R, G or
  B short of all three are noted as unused.
- **One filter alone**: an image of it, shown in a hue of its own wavelength where it is a line (Colourize,
  `hueOfWavelength`: Hα and SII red, OIII 148°), grey where it is broadband.

**What the wizard asks, and what it only says.** A question that decides nothing is not asked. The palette is
a choice only where the lines chosen make more than one; otherwise what the filters make is said in a sentence
(`planColour`: "HOO: Hα red, OIII green and blue.", "Broadband colour: R, G and B as red, green and blue, with
L as the luminance.", "Hα alone, shown in a colour of its own."), and where a line with lights was unticked,
that ticking it gives the palette of them all. The sky is asked only where sky surrounds the subject and
StarNet is set up: elsewhere the gradient is the same under either answer. Of a folder nothing can be built of
whatever is chosen (no lights, a colour camera's), the wizard shows why and the way back, and no choices.

The registration reference, the channel every other is registered onto, is Hα (L, then R, with broadband
colour, of which Hα is a part and fainter in stars), else L, else R, else the channel with the most frames. A
palette's channels are matched to its strongest line: Hα, else the line with the most frames.

The gradient: a plane, which the Linear blocks take out, where sky surrounds the subject under a dark sky; the
survey Linear blocks (each Filter set to its channel's) where nebulosity fills the frame and the survey has
plates of the field (narrowband lines and L; not broadband colour, which has no survey block; not south of
−16°, nor with no pointing in the headers); and otherwise Starless gradient removal before the plane, the
reference channel's sky mask lent to every other channel. Without StarNet, Starless gradient removal is out
and the plane is used.

## What is built

`starterOperations` turns a plan into the assistant's operations (`assistant/operations.ts`), which are the
editor's own edits, and `buildStarter` does them to an empty workflow under the app's settings (as the editor
adds a step: the sensor in a colour calibration). It is the first draft of the assistant's skill
(`.claude/skills/fasterism-workflows/SKILL.md`, "The first draft") and the part every one of the author's own
workflows had in common, and nothing more: a fix for one night's data, a palette's hue shifts, a saturation by
hue are not built in. Every setting is at the blocks' and the tools' own values except:

- the Files step of the lights, and one of each flats folder used ("Flats", or "Flats (2026-10-28/Flat)" by the
  fewest last parts of its path that tell it from the others), wired to the Channel blocks that use it;
- each Channel block's Filter and its dark and bias libraries; the reference's Selected frames to every other
  block's Reference frames; every Stacked into Common crop, the reference first;
- the Linear blocks of RC Astro or of Siril, as chosen, and the survey blocks' Filter; Linear colour's three
  filters;
- the stretch, as the skill's draft has it: a Generalised hyperbolic stretch for the black point (`linstretch`,
  automatic black point), one that finds its own stretch (`autoStretch`, intensity 8, target background 0.12;
  colour model `even` for a palette, `human` for broadband colour) and a contrast pass that does nothing until
  the user sets it; for narrowband the stars out first (Star removal, its "Stars, to screen" through the same
  stretches) and back after (Blend images, screen); green noise taken out after the stretch of a palette of
  three lines whose green is its strongest (SHO, not HSO or HOS);
- Curves left straight, a JPEG and a Write-up.

Each stage is in a frame of its own, as the author's workflows have them: "Calibrate, stack, crop" (grey), a
lane for each channel ("Hα linear" green, "OIII linear" blue, "SII linear" red, L yellow, R, G and B in their
colours, Hα for red orange), the combination (yellow), the stretch (purple) and "Finish and export" (teal). The
steps of a frame are added into it as they come, and Clean up (`tidy`) at the end lays the whole out, keeping
each frame's steps together.
