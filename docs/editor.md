# Editor

The main window (`web/src/app/workflow/`) shows the workflow as the grid its layout describes: plain HTML in a
CSS grid, in which a column is as wide as the biggest step in it, every row is of one height, and a step is as
many rows tall as it spans (see "Rows and spans" ([canvas.md](canvas.md))). The grid goes on past the last
column and row for as far as the window reaches; hovering an empty cell shows a + and "Double-click to add a
step", and a double-click there opens a search box for the tool to add there (a single click is one on the
empty canvas, which clears the selection and what the preview shows; Enter or Space on the focused + opens it at
once). Where two steps are neighbours with no empty cell between them, pointing at the gap
where their cells meet shows a small + in its middle (only the + is the button, so a line through the gap can
still be clicked): between two steps of a row it makes room in that row only (the rest of the row moves one
column right), between two steps of a column it puts in a whole new row.

With nothing typed, the search box lists **your composites** first (the ones saved for re-use, if there are
any: see "Saved composites" ([composites.md](composites.md))), then the **standard workflows**, then the
**common steps** (a short list of the tools most used between them, in `tool-picker.ts`), then every tool by
name under the title of its category, each part under a title and ruled off from the one before; typing
searches saved composites, standard workflows and tools together. A standard workflow
(`shared/src/workflow/standard.ts`) is a ready-made composite step for a stage nearly every image goes
through. There are eleven: "Channel: calibrate, register, stack", one filter's lights and flats to a linear
master, which also drops the bad subs with Select subframes; "Common crop", which crops the masters of up to
eight channels to the area they all cover, then by a crop of the user's own drawn once for all of them: the
one step that needs every channel, kept out of the blocks after it so that they need no lines to one another; "Starless gradient removal", which has StarNet make a starless
copy, finds its sky with Background mask (or takes the sky mask another channel's block gives it), flattens the
copy with the app's Background model, a spline fitted to samples of that sky alone, and takes what that removed
out of the original with Pixel math; "Linear channel (RC Astro)", a mono master with its gradient taken out (the
app's Background model as a plane), sharpened with
BlurXTerminator and denoised with NoiseXTerminator; "Linear colour (RC Astro)", the broadband route (red, green
and blue combined linear, plate-solved, gradient taken out, colour-calibrated on the spectra of its stars by
Siril's spectrophotometric calibration, with the sensor from the settings and a filter choice for each of the
three filters, sharpened and denoised as one image); "Linear channel (Siril)" and "Linear colour (Siril)", the
same two with Siril's own NL-Bayes denoising and then its Richardson-Lucy deconvolution (a symmetric PSF from
the image's stars, ten iterations) in place of RC Astro's tools, for who has no licence for them (they are
blocks to swap in by hand: a step never switches tools by itself, and an RC Astro step that fails for want of
the tool or its licence names them); "Linear channel, survey gradient (RC Astro)" and "(Siril)", the Linear
channel blocks with the app's Survey gradient in place of Background model, for nebulosity that fills the
frame, against the survey their Filter choice comes to (an NSNS line for a narrowband filter, the DSS2 plates
for a broadband one, NSNS Hα while none is chosen: Survey "By the filter"), with an
optional Reference input on which another channel's linear master (Hα's, for OIII where NSNS has no data)
stands for the survey; and "Auto stretch". (A standard block's shown setting can be a Pixel math parameter: `parameter`
on its `PromotedSpec`.) They stop at the automatic stretch on purpose: a stretch by
hand and the finish (generalised hyperbolic stretches, star separation, curves, green removal, JPEG) are tuned
by eye, so they go on the top level of a workflow as steps of their own. Their contents and how they chain are
in `knowledge/fasterism/standard-workflows.md`. Each is written in `standard.ts` as a short description
(ports, interior steps, the settings that differ from the tools' defaults, what feeds what) and built against
the tools the first time they are asked for (`standardWorkflows()`: when the search box first opens, not while
the page loads) and kept from then on; one that this build cannot make (`unavailableStandardWorkflows()`: a
description that names a tool or a setting there is not) is still listed, after the others and greyed out,
with what it lacks next to its name and the whole reason on hover, and cannot be picked. Both lists are
compiled into the page from the same tools as the server's, so none of this goes through the API. Picking one
puts a copy into the workflow, which from then on is an ordinary composite step; the copy is made under the
app's settings as any new step is (`newStepUnder`: a spectrophotometric calibration inside it whose sensor is
still the tool's default takes the sensor the settings name).

A composite step says how much is in it ("7 steps inside", not counting its Input, Output and display steps)
on a button that **opens it**: the canvas then shows the sub-workflow inside, edited like the workflow itself
(the search box offers Input and Output steps there, which are the composite's ports, and the display steps).
A breadcrumb above the canvas lists the workflow and every composite on the way in; a click on one goes back
out to it. A composite opened is shown from its top left corner, at the zoom there was; what is gone back out to
is shown as it was when it was left (its zoom and scroll position, kept by the editor for as long as it has that
workflow open). The `WorkflowStore` does this: its `workflow` is whatever is on the canvas and `apply` changes that
(through `insideComposite` in `edit.ts`), so nothing on the canvas knows how deep it is. Undo and redo are of
the whole document. Removing a step inside takes along what depended on it outside: its promoted settings, and
the lines to a port whose Input or Output step is gone.

Steps that are there already are made into a composite with **Make composite** in the toolbar, which can be
used while two or more steps are selected and no other step is between them (one that reads from one of them
and feeds another: it would both feed the composite and be fed by it). It is the one edit `groupSteps`
(`groupProblem` says whether it can be done): the steps and the lines between them move into a new composite
step in the place of the first of them, and nothing else on the canvas moves. Inside they keep their
arrangement, one column to the right of the Input steps: one for every output outside that some of them read
(in the row of the first step it feeds). Past them is an Output step for every output of theirs that is read
outside, and for the first output of a step that feeds nothing at all (the end of what was grouped), each in
the row of its step. The lines outside stay the lines they were, now to and from those ports. The canvas stays
on the workflow, with the new step selected.

While one composite step is all that is selected, that button is **Expand composite**, the opposite
(`ungroupStep`; `ungroupProblem` says whether it can be done): the steps inside and the lines between them are
put where the composite was, in the arrangement they had inside, and the composite is gone. The lines through
its ports become lines from end to end (what fed an input now feeds every step its Input step fed; what read
an output reads what was connected to its Output step); its display steps and promoted settings go, the values
staying in the steps. What is in the way is moved as a whole: a new column is put in where a column the steps
need has something in their rows, and likewise a new row, so what was aligned stays aligned, and cells that
are free are used as they are. Expanding what was just combined gives back the workflow as it was.

A composite's port is a single file or a set of files according to the lines inside, and nothing else says
which (`ports.ts`): an Input step stands for one file as soon as it feeds a port that needs one, and for a set
while every port it feeds takes sets; an Output step passes on one file while a single line with one file ends
on it, and a set once several lines do or one of them carries a set. So drawing, moving or removing a line
inside can change a port as seen from outside, and the lines outside that no longer fit go with that same edit
(`fittingEdges` in `edit.ts`): a set of files into what is now a single-file input, every line but the first
into it, a line from what is now a set into a single-file input. They cannot be seen while the composite is
open, so the edit's label says how many went ("Connect Input to JPEG (2 lines outside removed)"), and undo
brings them back. A change the other way (a port that now takes or gives more) removes nothing.

**Every change is an edit.** `shared/src/workflow/edit.ts` has one function per kind of change (`addStep`,
`insertStepInRow`, `insertStepInNewRow`, `removeStep`, `setParam`, `setParams`, `setPromoted`,
`promoteSetting`, `renameStep`, `connect`, `addStepConnected`, `moveSteps`, `resizeStep`, `removeItems`,
`pasteSteps`, `reconnect`, `groupSteps`, `ungroupStep`, `addFrame`, `resizeFrame`, `setFrame`, `moveFrame`,
`moveFrames`, `removeFrame`; and `tidyLayout` in `tidy.ts`); each returns an edit, which turns a document into
a changed copy plus a label and never modifies what it is given. The editor's `WorkflowStore` holds the
document and has exactly one way to change it, `apply(edit)`, which records the edit for undo and redo
(toolbar, Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y, anywhere on the page but in a box to type in; on a
keyboard that types no Latin letters, the keys where QWERTY has Z and Y). The document the store hands out is
read-only in its type (`ReadonlyWorkflow`) and frozen at run time, and every edit's result is checked with
`isWorkflow`. To add a kind of change, add a function to `edit.ts`.

**A step that came with a shared workflow** says "Shared" in its title bar, is drawn back and takes no change:
"A kept step is not to be changed" ([sharing.md](sharing.md)).

**A step on screen** is a `NodeFrame` (title bar with the name the step was given, on the right the name of
its tool, and the status dot, ports, under them what its last run gave (see "On the canvas"
([generating.md](generating.md))), and while it is selected a × in a bubble on its upper right corner that
deletes it, and beside it a ↻ that generates it again with its cached result thrown away) around a body
component chosen by tool in `step-registry.ts`; on a step with a mask connected the frame also has the switch
that shows the mask over the image (see "The mask over the image" ([generating.md](generating.md))), and under
the picture the step's "Invert mask" (see "Invert mask" ([generating.md](generating.md))), whatever its body.
The dialog the picture is shown large in has the button that shows its image in Siril ("Open in Siril"
([generating.md](generating.md))). A tool with no entry in the registry gets `GenericStep`,
which builds one control per field from the tool's definition, laid out as said below. To give a tool its own
UI, write a component that extends `StepBody` and register it: `own(JpegStep, JPEG)` for a body written for
exactly that tool's steps, `any(GhsStep, GHT)` for one that reads the settings by name, as `GenericStep` does.
`Field` / `FieldInput` are the label-and-control for a single field, for use in such components. What a
control offers follows from the field's definition alone, so that it is the same wherever the field is shown
(in its step, promoted to a composite, in a table): a text field with `chooser: "directory"` gets a Browse
button that opens the folder chooser.

**The title bar** shows the name the step was given on the left (nothing, for a step that was given none) and
the name of its tool on the right, which looks the same on every step, named or not. A double click anywhere
on the bar (or F2) edits the name, in a box in the name's place.

**What a port carries.** A port's dot has in it the names of the user's filters that what the port carries was
taken through, where that is known, and is then as long as they are: "S" in the dot of "R" on a combination
says the sulphur image arrives on its red input, and "SHO" in the dot of its output that the image is made of
all three ("LRGBH" for a luminance and a hydrogen image put onto a colour one). The dot's round end stays on
the step's edge, where the lines end (`end` in `canvas-lines.ts`), and the names run inwards; a port of a set,
an optional one and what a dragged line could do there look as on a plain dot. Nothing of it is stored;
`carried` in `shared/src/workflow/carried.ts` reads it off the steps and the lines, and `Canvas.carried` hands
each step its part. A step that says its filter (a composite's one filter choice, a setting `filter`: what
Clean up's lanes go by too) gives that filter on every output. Any other step gives what it was given: the
filters of all its inputs, each once, in the order the filters have in the settings, whichever input each
arrives on. So a stretch, a stack of one filter's frames and a calibration with darks of no filter give the
one filter, and a combination of channels all of them. The inputs that are beside the image do not count
(`ASIDE`: a mask, a reference of any kind, a calibration master, the other channels a crop is made to fit, the
parameters of a stretch, a PSF or a guide image, and of Match calibration frames the frames its library is
matched to), so a channel registered to another's reference stays its own. A Coalesce gives one of its inputs
and combines nothing: it gives a filter only where its inputs carry the same. Every other input of every tool
is an image the result is made of; a tool with a new kind of second image has its port added to `ASIDE`. A
composite that says no one filter is looked into, which is one with no filter choice or with several
(`filterOf` gives none for it): its Input steps carry what arrives on its ports outside, and each of its
outputs what arrives at its Output step; the canvas inside a composite shows the same. An input with several
lines carries the filters of all of them. Without filters in the settings no dot has a name. No step is taller
for it, and the port's title (on hover) says it in words.

**StarNet missing.** When the workflow open has a step that runs StarNet (`STARNET_TOOLS` in
`shared/src/tool/programs.ts`: the star removal, and Reduce stars unless it is set to separate with StarXTerminator, `runsStarNet`; inside a composite too, as the flattened
steps have them) and StarNet is not set up, a large notice in the warning colour sits above the canvas
(`StarnetBanner`, `starnet-banner.ts`). It names the steps that need it (the first three, then how many more),
says that they will stop with an error when generated, and how to install StarNet: its command line program
(the download link the server gives), Siril told where it is (or `starnet2` on the PATH), Siril's online scripts
repository on (it brings StarNet.py), then "Check again" or the full check in Settings › Siril. Whether StarNet
is set up is `GET /api/siril/starnet` (`server/src/sirilapi.ts`): what can be seen without running anything, the
program the app's Siril configuration names and the script, so it is quick; it is asked the first time a
workflow needing StarNet is open, on "Check again", and when the window comes back to the front while the notice
is up (StarNet installed meanwhile). A workflow without StarNet steps never asks.

**Help on hover.** The pointer on a setting's label (`LabelHelp`), or on the tool's name in the title bar
(`ToolHelpTip`), brings up a panel beside the step (`help-panel.ts`): for a setting what it means and what
values it takes, for a tool what it does, what it is for, what to watch for and what else does the same job.
The panel stays while the pointer goes over to it, and goes with a click elsewhere, a scroll or Escape. The
toolbar's Help button turns both off and on (`HoverHelp`, remembered in the browser). The texts are in
`shared/src/tool/help/`, one file per tool (`siril/<command>.ts` for a Siril tool, `app/<tool id>.ts` for one
of the app's own, what several say alike in `common/`) that exports `ABOUT` (the tool) and `HELP` (its
settings, by field id), in the small markup `help.ts` describes, with pictures from `web/public/help/`;
`node scripts/help-index.mjs` writes their index after a file is added, and `shared/test/help.test.ts` checks
every key of it against the tools, that every setting of every tool has help, and every text against the
markup. They are loaded apart from the editor, once it has a moment (`SettingHelp`).

**A step is as tall as its rows**, whatever is in it, and room is the only thing that keeps a setting out of
sight. The title bar and the ports are always there (of a run of ports that come into use one by one, the ones
in use and one more: "Ports shown as they come into use" ([tools.md](tools.md))); under them the status, the
picture and the body, which lists every setting that applies to the step as it is, the ones that matter most
first; what does not fit is cut off. Only then is there a button where the step ends, and it says exactly what
is cut off: "6 more settings" counts the settings that are not in sight (or not all of them), with how many of
those are not at their default ("(1 changed)": a row says so itself, `data-changed` on `Field`), and "Show
more" is for anything else, a picture or a text. One click shows the step **whole**: as tall as the rows that
what is in it needs (whole rows, as tall as they really are where lines or a frame make them taller:
`CanvasLines.stepHeight`; so that it is exactly as tall as "Keep this size" then makes it), over
whatever is below, until another step is selected. Shown whole, the step has under it (outside it, taking no
room) "Show less" and "Keep this size", which makes it span the rows all of it needs for good (the edit
`resizeStep`, as a double click on the lower edge does) so that what is below moves down. Nothing on the canvas moves for showing a step whole,
and nothing in a step scrolls, so that the wheel is always the canvas's. It is one state for the whole step
(`StepExpansion`, `step-expansion.ts`), which the frame owns (`NodeFrame.measure` finds what is cut off): a
body holds no setting back, has no button for more of them and folds none away, so nothing in a step expands
inside something that expands, and a step that has room for everything has no button. (A body may read
`stepExpanded()` for what is different while the step is shown whole: the write-up's Markdown is open then.)
The step's lower edge is a grip: dragged, the step spans the rows down to the line between two rows nearest
the pointer, which are outlined
meanwhile, as the one edit `resizeStep` when the pointer comes up (`CanvasPointer.resize`); a double click on
it makes the step span what its content needs; and Alt and Shift with the up or down arrow, with the focus on
the step, make it a row shorter or taller. A live preview beside a step is placed by the step, not by what is
cut off, and is never cut.

**The wheel never sets a value.** A browser gives the wheel, and two fingers on a trackpad, to the control
under the pointer where that control takes it: a number box that has the focus counts up and down, and in some
browsers a slider moves and a list goes to its next option, so that scrolling past a control changes a
setting. Nowhere in the app: `keepWheelForScrolling` (`web/src/app/wheel.ts`, started with the app in
`web/src/main.ts`) listens on the window, takes the wheel from a slider, a list and a focused number box, and
scrolls what the control is in by as much instead (the nearest thing around it that scrolls that way and has
further to go, and nothing behind a modal dialog), as if the pointer were beside the control. With Ctrl or Cmd
the wheel is a zoom and is left to the canvas. A control of the app's own that is added later must not listen
to the wheel for its value either.

**Long lists of settings are laid out** (`shared/src/tool/layout.ts`, with the data in `layouts.ts`: per Siril
tool by its command, `PROCESS_LAYOUTS`, and per tool of the app's own by its id, `TOOL_LAYOUTS`;
`processLayout` finds either): Deconvolution has two dozen settings, and the handful that decide the result
are not the first ones. A tool with a layout lists its **essential** settings first, in the layout's order,
and the rest after them under headings (`SettingGroups`, `setting-groups.ts`: "Richardson-Lucy", "PSF"),
which only name what is under them: nothing folds. A new step is as tall as its essential settings
("Rows and spans" ([canvas.md](canvas.md))), so the settings under headings are what its button offers
("A step is as tall as its rows", above), and a step made taller shows them without being asked.
A setting with a **condition** is among the shown ones
exactly while it applies: the degree of a background model with the polynomial model and its smoothing with
radial basis functions, the iterations of each deconvolution method with that method, the numbers of a PSF
with the profile they describe, the coefficient of a wavelet layer while there are that many layers; of the
app's own tools, the limits of Stack's rejection only for Average with rejection and a rejection that is
neither automatic nor none, and of NoiseXTerminator only the amounts its colour and frequency separations
make. A
condition can also be on what is connected (`{ port, connected }`): the PSF settings of Deconvolution are
shown while no line ends on `in_psf`, and the weight of a channel of an LRGB combination while one ends on
that channel's port. The port may be an output too, which is connected while at least one line leaves it, to
anything. `connectedPorts(edges, node)` gives both kinds for a step, and the step bodies pass it on
(`layoutOf(tool, params, connected)`; a tool described for itself, with no lines known, shows them; the
assistant's `tool <id>` says the condition in words). Settings that mean nothing in a step can be **hidden**,
each for a reason (`hidden`, `HIDDEN_REASONS`: what the app sets itself, what serves a person at a program's
own window, threads and memory, what makes something no port carries); no tool has one now, since the
definitions are written for the steps and hold nothing else, and how many threads Siril takes is the worker's
business. A setting that does not apply, and one that is hidden, is not on the step at all: it keeps its
value, and is back with it as soon as it applies (so it is set, or shown on a composite, while it does). A
tool with no layout lists its settings in the order it has them. Of the app's own tools Calibrate, Register, Stack,
BlurXTerminator and NoiseXTerminator have layouts.

All of this is the view's. A setting that is not shown keeps its value and goes into the step's commands like
any other; fingerprints, validators, saved workflows and promoted settings know nothing of layouts.
`layoutOf(tool, params)` gives the essentials, the groups and what is left out for a step's values, so a step
body of its own can show a few settings itself and hand the rest to
`<app-setting-groups [groups] [values] (commit)>`. `layoutProblems` checks a layout
against a tool's fields, and its port conditions against the tool's ports where it is given them;
`shared/test/layout.test.ts`, `layout-conditions.test.ts` and `sirilscript.test.ts` do that for the layouts
and this build's definitions. The assistant's `tool <id>` lists a tool the same way.

**A number set by eye is a slider on its own row**: the name, the slider, and a box with the exact value, in
that order on one line, so that a slider costs a step no height (`Field`, `FieldInput`; the row is `.wide` in
`field.scss`). A definition says so with `slider` (`shared/src/tool/field.ts`), in `siril.ts` and `custom.ts`
alike; a layout can add one for a number whose definition has none (`sliders`, or `PROCESS_CONTROLS` in
`layouts.ts` for a tool with no layout: empty as yet, `processControls` finds either). `{ detent: 1 }` marks a
value and stops there when dragged near; `{ scale: "log" }` is a logarithmic slider, each tenfold as long as
the next, whose value is written beside it as a coefficient from 1 to 9.99 and a power of ten
(`shared/src/tool/logscale.ts`); `{ min, max }` are ends of the slider's own, inside what the field takes, for
a number with no range or a far wider one than is set by feel (a blend's or a combination's weight, any number
from 0, on a slider from 0 to 4; a wavelet layer's coefficient, up to 100, on one up to 10): the box still
takes everything the field does, and a value beyond the slider's end leaves the thumb at that end
(`sliderEnds`). What gets a slider is what is bounded and judged by eye (an amount, a threshold, a balance);
not a count, a coordinate or a fact of the equipment, nor a level of linear data, whose useful values are in
the first thousandth of its range.

The row has to hold the name too, so a long one is shortened where it stands: `names` in a layout gives a
control another name than its definition has ("Black point (sigma from the sky)" → "Black point σ"). It is the
control's name; the definition keeps its own, which heads the setting's help and is what the assistant is
told. Where name and slider still do not fit (a setting shown on a composite under a long name), it is the
name that is cut short: the slider keeps a least width (`.track` in `field-input.scss`). The definition a
control gets has all of this (`layoutOf`, `shownField`, and `shownFields` for a body that lists its settings
itself); the value and its validator are as they were. A step that knows where a number's useful values are
gives the scale itself (`[scaled]` of `Field`: where the thumb is and what value that means are two functions,
`ScaledBy` in `steps/scaled-slider.ts`), and the slider on the row is then that one: see the two stretch steps
below.

**The curves step** (`steps/curves/`, for the app's own Curves) is Siril's Curves dialog: one curve drawn over
the histogram of the image arriving (each channel in its colour, faint where the curve is not applied to it;
its zoom along the x axis from 1 to 100, with a Position slider while it is zoomed, "Logarithmic scale" for the
heights, and the grid), the R, G and B switches for the channels the curve is applied to (disabled for a
greyscale image, whose one channel always takes it), the interpolation (Cubic spline, Linear), the chosen
point by its ID (previous, next, and a button that takes it out) with its X and Y set by number, "Clip (%)"
of the shadows and the highlights (the share of the pixels of the curved channels the curve takes to 0 and
to 1, counted in the histogram of the image arriving), Preview and Reset. A press on the graph takes hold of
the point near it or adds one there, a drag moves it (an end point too, never past its neighbour), and the
edit is made when the pointer comes up; a right click or Delete takes a point out, the arrows move it, and a
curve keeps two points at least. How the curve runs through its points, and the `pm` expression the step is
run as, are `shared/src/tool/curves.ts` ("Curves is Siril's `pm` too" ([tools.md](tools.md))). Once the
control has been used, and until its step is no longer selected or has been generated, a large picture
beside the step shows the curve applied to the image arriving at it, following a drag as it happens (by the
sketch engine: "Live pictures" below), so the step before must have been generated as it is now, or be one
that is worked out live itself ("Through steps that are not generated"); with Preview off it shows the image
as it arrives. The mask that arrives is applied. The arithmetic is the expression's as Siril's `pm` works it
out (`curveTransfer`: the same operations in double precision, stored as 32-bit floats; `curves-render.ts`
on the workers, `curves-gpu.ts` the same in 32-bit floats on the GPU), held to what Siril 1.4.4 gave for
the step's own lines on known pixels (`curves.siril.ts`: the workers to the last bit, `curves.spec.ts`; the
GPU within 1e-5, 2.2e-6 at worst, `curves.gpu-spec.ts`), so the picture is the result but for its size.

**The saturation step** (`steps/saturation/`, for Siril's `satu amount [background_factor [hue_range_index]]`:
`amount`, `backgroundFactor` and `hueRange`, the hue ranges by Siril's own names and degrees) shows the tool's
settings as any step does, the amount as a slider, and beside it a live picture of the result. What Siril
does was found from its output for known pixels (`satu.siril.ts`, an image the spec makes again exactly): each
pixel to HSL in 32-bit floats; a pixel whose lightness is not above the threshold left exactly as it was; of
the others, the saturation of those whose hue is in the range multiplied by 1 + amount and kept within [0, 1],
and every one of them taken back to RGB (so a pixel outside the range may move by the last bit); the ranges
with hard ends, 346° to 20°, 21° to 60°, 61° to 200°, 170° to 200°, 201° to 280°, 281° to 345°, and all. The
threshold is the background factor times the median plus the standard deviation of the green channel, as
Siril's statistics have them (`sirilpm-statistics.ts`: zeros left out, the median from its histogram
search, the deviation of the whole population), which the preview works out from the whole image arriving at
full size, once for an image, and says. `satu.ts` is that arithmetic (on the workers; `satu-gpu.ts` on the
GPU), held to Siril within 2.4e-7, a step or two of a float near 1 (`satu.spec.ts`), and the GPU to the
workers' picture within half a level of 8 bits (`satu.gpu-spec.ts`). It works on the real values, through the
mask that arrives, with the screen stretch of the image arriving put on last if that is linear.

**The arcsinh stretch step** (`steps/arcsinh/`, for Siril's `asinh`: `stretch`, the black point offset
`blackPoint` and `human` for `-human`; its `-clipmode=` is not offered, since Siril 1.4.4's clip, rgbblend and
globalrescale all cut off at white as nothing given does, and rescale returns the image unchanged) shows the
tool's settings as any step does, with a slider on the row of each of the two that decide the result: the stretch's is logarithmic, the
black point's finer the nearer it is to black, and under that one is said how much of the image the black
point cuts off, counted in the histogram of the whole image. Such a slider is `steps/scaled-slider.ts`
(`<app-scaled-slider>`: where the thumb is and what value that means are two functions it is given), which a
setting's row shows in the slider's place when the step gives it the scale (`[scaled]`), for any setting whose
useful values are not spread evenly over its range. The live picture beside the step is worked out from the
real values of the image arriving (`arcsinh.ts` is the command's arithmetic, written from Siril's
documentation and held to what Siril 1.4.4 gave for the same pixels: `arcsinh.spec.ts`) and shown as it is,
since what comes out is a stretched image; held, it shows the image as it arrives through its screen stretch.
It says when highlights are cut off at white, which shifts the colour there.

**The generalised hyperbolic stretch step** (`steps/ghs/`, for Siril's `ght`, `modasinh`, their inverses and
`linstretch`) is a graph in place of a dozen numbers: the histogram of the image arriving (its 65536 levels,
enlarged to the dark end by itself when it first arrives, as a linear image needs) with the curve the settings
make drawn over it, the histogram of the result above it (worked out level by level where each channel is
stretched on its own, again for every movement of a slider, so where a level goes is worked out once for all
the channels, `transformedHistograms`; the luminance and saturation colour models mix a pixel's channels, and
say so; channels the Channels setting leaves out are drawn faintly; enlarged with the arriving one, as the
histogram step's is: `resultView`), and under it the axis with a marker for
the symmetry point and the ends of the two linear parts (`-LP=`, `-HP=`), or the black point of linstretch,
dragged or moved with the keys like the histogram control's. A click on the histogram puts the symmetry point
there; **Pick** makes the next click on the picture beside the step do it, at the level the stretch is read at
there (the mean of a few pixels around it: `readout` of `ghs-render.ts`). Under the graph are the settings as
the layout has them (those of the stretch and colour model chosen), each number with a scaled slider on its row
(a slider dragged moves its marker, and those it takes along, with it, as a marker dragged moves its number):
the symmetry point's and the linear shadows' finer near black (a cube), the strength's finer at the low end.
The settings are Siril's arguments (`stretch`: the command; `strength`, `intensity`, `symmetryPoint`,
`shadowsLinearTo`, `highlightsLinearFrom`, `blackPoint`: `-D=`, `-B=`, `-SP=`, `-LP=`, `-HP=`, `-BP=`;
`colourModel`: `-independent`, `-human`, `-even`, `-sat`; `channels`: R, G, B, RG, RB, GB or none for all;
`clipMode`: `-clipmode=`), and where Siril 1.4.4 applies them otherwise than asked the step goes by what it
does (`appliedTo` in `shared/src/tool/ghs.ts`) and says so under the colour model: a luminance of some of the
channels is weighted evenly, linstretch has no luminance (Siril refuses `-human` and `-even` for it), and the
saturation takes every channel (Siril refuses `-sat` with fewer: Channels is not shown then). linstretch's
black point is set by hand or, with **Automatic black point**, found from the image whenever the step is run:
`blackPointSigma` (−2.8, as the automatic screen stretch has it) standard deviations of the sky from its
median, linked over the channels stretched (`autoBlackPointOf` of `shared/src/tool/ghs.ts`, on `autoShadows`
of `shared/src/picture/stretch.ts`). The engine does it from the statistics of the image at full size, which
it has the worker measure before the step's commands are made (`needsStatistics`, `resolvedGhs`:
"A Siril step" ([engine.md](engine.md))), and the editor from the statistics kept with the picture of the
image arriving, the same numbers: it shows the value the step will use, draws the marker there and sketches
with it. Dragging that marker sets the black point by hand again, in the same edit. So a black-point pass can
stand in a composite or a standard workflow and suit whatever image arrives. Under the black point is said how
much of each channel it clips, counted in the full histogram. ght and modasinh have the same in
**Automatic stretch**: the symmetry point at the sky (the median of the channels stretched) and the strength
found, by halving its range, that takes the sky to `targetBackground` (0.25), the intensity and the linear
ends left as set (`autoStretchOf`). Both are the app's own, not Siril's: what they found is on the step's
status line (`automaticSummary`). Turning either off, or setting one of its levels by hand (a marker dragged,
the histogram clicked), makes the numbers found for the image arriving the step's own, in the same edit
(`ordered` of `ghs-step.ts`), so that the hand starts from them; without statistics of the image arriving the
step's own numbers stay as they were. The linear ends stay on their side of the symmetry point: a change that
would cross one takes it along, in the same edit. The curve is `shared/src/tool/ghs.ts` (held to what Siril
1.4.4's ght, modasinh, linstretch and inverses gave on known pixels of a greyscale image:
`shared/test/ghs.test.ts`) and the colour models `ghs-render.ts`, as Siril applies the curve in each (each
chosen channel, the saturation of HSL, or the luminance of the chosen channels with what is done above white,
where Siril measures "above white" on all three channels times the factor, those not chosen too), held to
what Siril 1.4.4 gave for known pixels (`ghs.siril.ts`: every colour model, clip mode and choice of channels;
`ghs-render.spec.ts`, within 2·10⁻⁶ of Siril on colour images and 5·10⁻⁷ on greyscale ones; the GPU,
`ghs-gpu.ts`, within half a level of the picture of the workers', `ghs.gpu-spec.ts`). So the live picture
beside the step is the result but for its size (globalrescale, whose scale is the largest of the whole result,
found in a first pass). Where Siril cannot do what the settings ask (a black point of 1, a sky too dark for
strength 10), the step says so before it is generated, in the words it would fail with (`sirilScript` throws
them: "What the commands are" ([tools.md](tools.md))). The step counts as a stretch unless its settings change
nothing or it is linstretch; its inverse on a stretched image gives an image of unknown kind
(`shared/src/execution/linearity.ts`).

**The histogram step** (`steps/histogram/`, for Siril's `mtf low mid high [channels]` as the Histogram
transformation step: `low`, `mid`, `high` and `channels`, all or R, G, B, RG, RB, GB) is a histogram control in
place of its three numbers, under the channels: the histogram of the image arriving, of the channels chosen, drawn from the 65536 levels the engine keeps of it at full size, with the
transfer curve over it; under it the axis with the three markers, shadows, midtones and highlights, which are
dragged, moved with the arrow keys (each is a slider; a two-hundredth of what is seen at a time, so a zoom
makes them finer) or set by number; above it the histogram of the result, worked out from the arriving one
level by level (channels that go through the same transformation together: `transformedHistograms`), exact and
with no pixel looked at; and how many pixels the two clipping points clip. The axis is enlarged up to 4096
times, about the marker used last, and **Dark end** goes straight to the zoom that holds a linear image, whose
whole histogram is otherwise one column at the left edge; heights are in proportion or by logarithm. The
result's histogram is enlarged with it (`resultView` in `plot.ts`): it shows the levels seen of the arriving
one and where the curve puts them, in one stretch of its axis, so that a channel stretched alone can be laid
beside those left as they are; the picture's label says from where to where.
**Auto stretch** fills in the black point and midtones balance Siril's `autostretch -linked` works out for
the channels chosen (`autoStretch` of `shared/src/picture/stretch.ts` from the statistics kept with the
picture, with autostretch's two arguments beside the button). A warning says when only some channels of a
colour image are stretched, which changes the colour, and when a greyscale image is given channels without R
(Siril counts its one channel as red, and stretches it only then). What the command does
(`shared/src/tool/mtf.ts`: black at and below `low`, white at and above `high`, the midtones transfer
between) is held to what Siril 1.4.4 gave on known pixels, channel subsets included (`render.spec.ts`, to a
step of a 32-bit float); a balance of 0 or 1, which Siril refuses, and shadows above the highlights fail the
step with that said, and the markers keep the balance inside. The live picture beside the step is worked out from the real values of the image arriving and
shown as it is, with no screen stretch on top, as the engine's picture of the result will be; held, it shows
the image as it arrives. A composite that shows a number of the step gets the control along with the
picture.

**The Remove green noise step** (`steps/rmgreen/`, for Siril's `rmgreen`) shows the tool's settings, the
amount as a slider for every type (Siril's own amount for the two mask types; Siril applies the neutral types in
full whatever amount it is given, so for those the step keeps that share of Siril's result and the image as it
arrived for the rest, `weight` of the script, which `rmgreen.ts` does after the lightness is given back, as the
worker does after Siril: `BLENDED_RUNS` of `rmgreen.siril.ts` are what the worker made of Siril's result so,
with a mask and without), and beside it a live picture of the image with the green taken out,
following the amount as it is dragged and every other setting as it is changed. Two buttons above the picture
flip it between after and before and stay where they are put (holding the picture does the same for as long as
it is held). `rmgreen.ts` has Siril's four protection types and the lightness that is kept, written from
Siril's documentation and held to what Siril 1.4.4 gave for the same pixels (`rmgreen.siril.ts`,
`rmgreen.spec.ts`). It works on the real values, with the screen stretch of the arriving image put on last,
the same before and after, so it is right for a linear image too. The image arriving may be one worked out live
("Through steps that are not generated"), so the green is taken out of a formula's result before the formula
is generated.

**The Background neutralization step** (`steps/neutralize/`, for the app's own Background neutralization) shows
the tool's settings, the upper limit of the background ("Background below") as a slider over 0 to 0.25, and
beside it a live picture of the image with its sky made grey, following the slider as it is dragged and every
other setting as it is changed, and under the picture the backgrounds found, in the words of the step's status
line. `neutralize.ts` is the worker's `neutralize` (`server/worker/ops_linearfit.py`): the median of each
channel over the pixels of the region above the lower limit and below the upper one, both compared as 32-bit
floats as numpy compares them, the median numpy's (of an even count, the two middle samples added and halved in
32-bit floats), and each pixel less its channel's background plus the least of the three, in double precision,
cut off at black and white. The backgrounds are of the whole image arriving at its full size, fetched whole
(`PictureData.whole`) even while the picture is zoomed in, and found on the page (`neutralDrawing`): the
region's samples of each channel are sorted once for an image and a region (a radix sort of their bits, kept
for the last one), and a median between the limits is then two binary searches, so the slider is followed at
once; the kernel only adds the three offsets. Held to what the worker gave for known pixels
(`neutralize-runs.ts`, an image the spec makes again exactly: a region within the image and across its edge,
the whole image, limits on a sample's value as a float, an odd and an even count, and the worker's two failures
in its words), to the last bit (`neutralize.spec.ts`), and the GPU (`neutralize-gpu.ts`) within one step of a
32-bit float (`neutralize.gpu-spec.ts`). It works on the real values, with the screen stretch of the image
arriving put on last, as the image is linear. A grey image, a region outside the image and limits that leave no
pixel are said over the picture, which then shows the image as it arrives.

The live pictures that have a mask on their step apply it, from its real values (`steps/masked.ts`:
`throughMask`, the worker's blend of what the step did with what was there; turned round with the step's
"Invert mask"), and say so when a mask is connected that has no picture yet. `steps/sketch-testing.ts` is what
their specs stand on: a canvas that notes what is drawn on it, a `PictureData` with given values, and the
server's word that a step has been generated.

**Live pictures** (`steps/sketch/`) are what the step editors here show beside their steps: the step's own
arithmetic applied to the images arriving, redrawn as a setting is dragged. They are all worked out by one
engine from the real values of **every pixel of the images at their full size**, and only then averaged down
to the size of the picture (blocks of pixels, as the worker makes the reduced values). The order matters: a
curve applied to an average is not the average of the curve applied, and the noise a reduced copy has averaged
away changes what a curve makes of each channel (a noisier red and blue, lifted more than green by a stretch,
turn a grey sky magenta in the real result and not in a sketch of the reduced copy). A step gives the engine a
kernel (`kernels.ts`: its arithmetic on a band of rows, the module the step already has, such as
`ghs-render.ts` or `curves-render.ts`); the engine does the rest once for all of them
(`sketcher.ts`): the whole image is fetched at full size (`PictureData.whole`) into memory shared with a pool
of workers, one per hardware thread (`navigator.hardwareConcurrency`, 4 if it does not say: `pool.ts`,
`sketch.worker.ts`), each pass is split into a band of rows for each worker (`band.ts`), the mask is applied,
the result averaged down, and the picture is a promise the live picture waits for, keeping what it shows until
then and doing only the newest drawing asked for meanwhile, so the page stays free. A kernel that needs a
number of the whole result first (the largest channel that "Rescale the whole image" divides by) gets a first
pass that finds it; a result that is still linear gets a screen stretch from the median and MAD of every
pixel, found without sorting (`plan.ts`: a histogram of each channel narrowed down until few enough samples
are left to collect and pick the one of the rank out of), as the worker works them out for its picture. Transfer
functions are read from tables (`table.ts`: exact where a straight line between entries would be
more than 1e-5 off). Memory is shared only with a page that is cross-origin isolated, so the server sends the
headers for it with the app (`static.ts`); where it is not, or a worker has failed, the same passes run on the
page's own thread.

**The health of the result** is said under every live picture of a stretch, of curves, saturation,
green removal, Background neutralization and Pixel math, and of a composite's result, in a row of small tags (`image-health.ts`) that
follows the sliders: **Blown** and **Crushed**, the share of the pixels at or above 0.99 and at 0 in the
channel that has most, and of a result that is not linear **Sky** and **Subject**, the level of the darkest
tenth and of the brightest twentieth of the picture's blocks (a block is the median of its pixels, so a star
in it does not count). They are the numbers and the limits the assistant's `measure` judges a stretch by
(`shared/src/picture/health.ts`: `healthFindings`), so that what the skill calls blown or crushed is said
while the slider is still held. Blown and crushed are held against the image as it arrives at the step (at the
first step drawn, of a composite): more than a trace (a thousandth of the pixels) and more than arrived is a
warning, in the warning colour with the sign and "was …"; more than a trace that arrived so is only set off,
with "as it arrived". Where the sky and the subject sit is partly taste, so one outside the usual (0.06 to
0.12, 0.3 to 0.8, a channel of the sky 5 % off the mean) is only set off, with a word ("bright", "dim",
"B +7 %"). Every tag says all of it in its tooltip. The two shares are counted at the image's full size, where
a pixel crushed among its neighbours has not been averaged away: by the drawing itself (`tallied` in
`sketch/band.ts` for the workers, the run pass of `gpu-sketcher.ts` on the GPU, both into the drawing's
report), and of the image arriving in the pass that averages it down for the held picture
(`Sketcher.arrivingMeasured`), once for an image. The sky and the subject are read off the picture the drawing
gave, an even grid of each block's pixels. A preview has a `LiveHealth` (`steps/live-health.ts`) beside its
sketcher, tells it of each drawing, and hands its `findings` to the picture (`[health]`). **Where they are**
is shown over the picture for as long as the pointer is on Blown or on Crushed: the blown pixels in black and
the crushed ones in white, colours they cannot be mistaken in, and gone when the pointer leaves the tag. The
run pass says it with the counts (`markInto` in `band.ts`, two more planes of the picture on the GPU): for
each pixel of the picture, the share of the image's pixels it stands for that are at 0 in any channel, and the
share blown in any, drawn the stronger the larger the share (its square root, so that one pixel of a block is
seen), on a canvas of its own over the picture (`marked` in `live-picture.ts`; `LiveHealth.marks`). Zoomed in,
the numbers are of the part shown, and that is said. The GPU specs hold the GPU's counts to the workers'
(`gpu-testing.ts`).

**On the GPU.** Where the browser has WebGPU and the step's kernel has a GPU version (`gpu-kernels.ts`, its
WGSL beside the step: `ghs-gpu.ts`), the same passes are compute shaders over the whole image at once
(`gpu-sketcher.ts`, on the page's one device: `gpu.ts`), and only the picture is read back: milliseconds where
the workers take hundreds. The workers are what is left when that is not to be had, and nothing but the
slowness would say so, so it is said under every live picture (`gpuTrouble`, shown by `live-picture.ts`) with
as much of the reason as the browser gave: no WebGPU in this browser (or a page that is not from https or
localhost), no adapter, a device refused, a drawing that failed (and what the browser said if it had taken the
device away), or one kind of picture whose shader the GPU refused, which alone goes to the workers.
"Try the GPU again" (`gpuRetry`) gives up the device there was, forgets what was refused, asks for a new
device and draws the pictures on screen again: the notice goes if that works and comes back with the new
reason if it does not. There is no button where the browser has no WebGPU at all. While it works, a green dot
and "GPU" beside the picture's size say so (`gpuWorking`: a drawing has come from the GPU and none has failed
since, nor the device been lost). The GPU versions are compared with the CPU's in a real Chrome
(`npm run test:gpu`, the `*.gpu-spec.ts` files).

**Steps in a row** are drawn as one picture by `Sketcher.drawChain` (what a composite shows of its result
while a setting is dragged): every pixel at full size through each step in turn, and only the last averaged
down, so the picture is what drawing each step on what the one before gave would be (`chain.spec.ts`). On the
GPU the image between two steps does not leave it: each step but the last is drawn with `keep`
(`gpu-sketcher.ts`: its result written at full size and nothing read back) and the next drawn `from` that
buffer. On the workers each step but the last has a sketcher of its own whose full-size result the next is
drawn on. A step whose settings depend on the statistics of the image arriving at it (an automatic stretch, a
formula with `med(I1)`: `readsStatistics` in `sketch/stages.ts`) is made from them in the middle of the chain
(`ChainLink.given`): the step before is measured where its result is, all five statistics at full size
(`channelStatistics` in `plan.ts`: the extent pass, which adds up the samples as well, then the median and MAD
search), on the GPU over the buffer kept there. No histogram and no copy of the image is made between steps.
A step whose drawing does not depend on them is told only how many channels its image has: those of the step
before it, not of the image the chain is drawn on (`linksOf` in `composite-picture.ts` counts them link by link
as `drawChain` does), so a blend after a Colourize of a grey image blends the three channels it made.
`chain.gpu-spec.ts` holds the GPU's chains to the workers'. **What a step finds of the whole image arriving**
other than those five (a formula's `noise(I1)` or `med(I1)` as Siril works them out, Saturation's background
threshold, the backgrounds of a Background neutralization in a region of the image: `readsWhole` in
`sketch/stages.ts`) it is given only as the first step drawn: the image it is applied to is then the picture of
a generated step or an image worked out live whole ("Through steps that are not generated"), which
`composite-picture.ts` fetches at full size (`PictureData.whole`, even while the picture is zoomed in) and the
stage measures exactly as the step's own live picture does (`sirilpm-statistics.ts`, `neutralize.ts`), once for
an image. After another step in the same drawing it is not had: that image is on the GPU or with the workers, and
reading it back (the rows of a region 1200 rows tall in an image 6210 pixels wide are 89 MB, for every
drawing) or measuring it from the picture instead (on the sky of a narrowband image, a region's median of the
image reduced was up to 8.5·10⁻⁷ off, 1.3 % of the cast the neutralization took out) would not be the step. So
`liveChain` never puts such a step after another: where the image arriving at it changes, the chain starts at
it, on that image worked out live whole with the change in it ("Through steps that are not generated"), and
where that cannot be had (the step before reads other images) there is no chain, and "Live picture of" offers
nothing from that step on. **A Background neutralization is measured where the image is** instead (`measured`
in `sketch/stages.ts`): `linksOf` puts a link before it that draws the step before's result with every pixel
that is not of the background (outside the region, or not between the limits) as no number (the
`neutralSample` kernel, `neutralize.ts` `sampleBand`), has that result measured as an automatic stretch's
image is (no statistic counts a NaN), and makes the neutralization's drawing from the medians (`given`,
`givenFrom`). The region is in the whole image's pixels: the sample is told where the pixels drawn are in it
(the part zoomed in on, or a draft's every second pixel), and a part that shows nothing of the region says so.
Zoomed in, the first step is given
where the part's pixels are in the whole image (`ValuedPicture.place`: the corner and every how many pixels the
server cut, `LiveValuesPicture.pictureData`), so that what it reads of the whole image is read at the right
places (Flatten large scales' blocks, made on the page from the whole image and kept per blur by the stage).
**A step that reads other images** (Blend images' B to H, Pixel math's I2 to I10, Channel combination's G and B
after its R: `others` in
`sketch/stages.ts`) is drawn in a chain
with them after the image arriving (`ChainLink.inputs`), each loaded with the rest at the image's size and crop
where it is had as it is (generated, or worked out live whole). A step with one connected is not worked out as a
live image by itself (`stageGiving`). So a palette formula of two stretched channels follows its own numbers,
and a stretch of either channel, into the blend and the curves after it (the image that changes may arrive on
any of its images: `ChainStep.via`), and gives the channels its formulas make, a colour image of grey ones
(`StageRequest.channels`). A statistic in the formula can only be of the image that changes, whose whole is
had: one of another image (`med(I2)`) says to generate the step. A Channel combination is drawn as a formula
for each channel (its image times its weight, cut off at white; nothing for a channel no line ends on), held to
the step's own picture (`chain.spec.ts`); one image on two of its channels is a lane, and where nothing arrives
on R the chain goes in by the first channel that has an image. LRGB combination is not drawn in a chain.

**A chain is a graph: lanes.** An image a step reads that the drag changes too is not had whole: it is a
**lane** of the same drawing, its steps drawn beside the image's (`liveChain` in `live-arriving.ts` gives the
steps in an order that has each after those it reads, with `flow`, where its image comes from when that is not
the step before, and `lanes`, the other images that are steps of the chain, as `ChainRef`s). So a blend of a
stretched image and of the stars the same stretches carry, a Pixel math of the stars alone between the last
stretch and the blend, or a third image into it, each follows a drag of a stretch before them at the speed of one
picture. **The stars a stretch carries** (its Stars input and output: "A stretch's stars"
([tools.md](tools.md))) are a lane of three links after the stretch's own, put in only where a step of the chain
reads them (`linksOf` in `composite-picture.ts`, the `stars` kernel of `steps/stars/`, the arithmetic
`starsBand` of `shared/src/tool/stretchstars.ts`): the image with the stars screened onto it, the stretch drawn
again on that with the numbers found from the image without them (`ChainLink.givenFrom`), and the stars that
screened onto the stretched image give it, as the worker makes them (`chain.spec.ts` holds the blend at the end
to the stretches drawn on the image with its stars). A link reads any earlier link's result (`ChainLink.inputs`:
its index, −1 for the chain's image, or a picture). On the GPU a drawing reads its images from up to four
buffers where they are (the prelude's `src` and `src1` … `src3`, which buffer an image is in the high bits of its
channel count in `E.images`), so nothing is copied between links; more than four are copied into one. A link kept
for the next whose numbers nobody reads is queued and not waited for (`Drawing.reported`), so the GPU goes from
one link to the next without a round trip between.

**Drafts while a slider moves.** At the size of a real master a chain with lanes is many passes of hundreds of
megabytes each (the Tadpole's three stretches carrying their stars, a palette formula, Remove green noise and the
blend: 15 links, 49 ms a frame on an Apple silicon laptop at 6210 × 3984, against 25 ms for the image alone), more
than the GPU's memory can carry at a slider's pace. So while the chain keeps changing, `CompositePicture` draws
it on every second pixel of every image each way (`sketch/draft.ts`, a quarter of the work: 17 ms), and once it
has stayed the same for 150 ms (`SETTLE_MS`) at full size again. Nothing of a draft is averaged: each of its
pixels is a pixel of the image, with its own noise, so the curves see what they see at full size, and only each
block of the picture is made of fewer of them; the statistics stay the whole image's. The GPU's run pass maps
the draft's pixels onto the blocks of the whole image's picture (`E.stride`, `SketchRequest.full`), whatever the
factor; a draft is drawn on the GPU only, of a picture not zoomed in, and of a chain whose first step needs
nothing of the whole image. What is said of the result's health counts a draft's pixels against as many
(`LiveHealth.drawn`'s `drawn`): the shares are those at full size to a few percent (`lanes.gpu-spec.ts`, which
also times the chain). A stage may give another
number of channels than arrive (`StageRequest.channels`: Colourize, a grey image blended with colour stars), and
the steps after it are drawn on that many. Drawings are keyed for what is kept for them by their settings with
any typed array in them written as its kind and length (`settingsKey`): a drawing that carries one says what it
was made of in a key of its own.

**A step after this one** can be what the live picture is of. The preview of a step that is worked out live
(`sketch/stages.ts`) has at its top a list, "Live picture of" (`LiveFollow`, `steps/live-follow.ts`):
"This step", then every step after it whose result follows its settings live, the nearest first, each by its
name and how many steps on it is (`liveFollowers` in `live-arriving.ts`, `StepStatuses.liveFollowers`: the
image has to pass from this step to that one through steps that are all worked out live, none of them run over
a set or given a mask its kernel does not apply; a step the change reaches by its mask only is not one). With
one chosen, the body's own picture gives way to a picture of that step's result (`CompositePicture`, drawn by
`drawChain` as above, from `StepStatuses.liveGiving` with this step's settings as they are at that moment:
`PreviewedStep.followed`), which follows a drag here as the step's own picture does: `liveSettings` of the
body says its settings with the drag in them. So a stretch is set on what the curves two steps on make of it.
The steps on the way need not be generated; the image arriving at this one does (or be worked out live itself,
below). The choice is the body's, kept while the step is on the canvas, and goes back to the step's own
picture where the step chosen is no longer one to choose (a line removed, a step between that has to be
generated). There is no list where there is no such step. A new body of a live stage gets this with
`<app-live-follow>` at the top of its preview, its own picture shown only while `followed()` is undefined, and
`liveSettings` if it keeps a drag of its own.

**Through steps that are not generated.** A live picture needs the image arriving at its step, and that was
the picture of a step generated as it is now: of several stretches in a row, each had to be generated before
the next could be set. Where the step before is one whose kernel is the step's own arithmetic
(`sketch/stages.ts`: the generalised hyperbolic stretch, Histogram transformation, Arcsinh stretch, Curves,
Remove green noise, Saturation, Background neutralization, and a Pixel math step of I1 alone, with nothing on
I2 … I10: one with other images is drawn in a chain only, above), it is worked out in the browser instead,
and so on back to the last image there is a picture of (`arrivingLive` of `live-arriving.ts`,
`StepStatuses.arrivingLive`). Such an image has an address like a picture's (`live:7`) that stands for what it
is worked out from: the tool and settings of its step, the address of the image arriving there (a picture's,
or another live one's) and of the mask; the same for the same, and another once anything on the way changes.
`PictureData` answers for it as for a picture (`live-images.ts`): the step's kernel is run by the sketch
engine over every pixel at full size, on the GPU where there is one, and what is read back is kept as an image
with what the engine keeps beside a picture, worked out the same way: the median, MAD, minimum, maximum and
mean of each channel, the histogram of 65536 levels, and the screen stretch the engine would give it (none
where the workflow says the step stretches, or the median is not low). The automatic settings of a generalised
hyperbolic stretch on the way are found from the statistics of the image arriving at it, as the engine finds
them, and what a step finds of the whole image arriving (a statistic in a formula, Saturation's background
threshold, the backgrounds of a neutralization: `readsWhole`) from that image itself, which is had whole here. So a body is given the same for a live image as for a picture: its graph, its automatic settings, Pick,
the zoom (a part is cut from the image worked out, as the server cuts one from a file) and its own live
picture, which says beneath it that the image arriving is worked out live too, and from how many steps. The
last three such images are kept, each as large as the image, and one is worked out at a time. It is not done
for a step with a mask its kernel does not apply, a Stretch whose parameters arrive on its port, or a step run
over a set, and not through any other step: those have to be generated. A stage whose commands Siril could not
run with the settings as they are (`sirilScript` throws) is not worked out either: the step itself would fail
so. A body opts in (`followsLive` of `PreviewedStep`: the histogram step, the two stretches, the curves,
the saturation, Remove green noise, Background neutralization and Pixel math), which it may if it gets at the image arriving only
through `PictureData`, since such an address is no picture to show and the server knows nothing of it; and an
image is worked out only for the step being worked on (its preview is open, or it alone is selected: until
then the graph says to select it), not for every step on the canvas.

**The Pixel math step** (`steps/pixelmath/`, for Siril's `pm`) is an expression editor in small: "Use single
RGB/K expression", a box of several lines for the expression (RGB/K while that is on; R, G and B, labelled,
while it is off), the parameters, and the list of what Siril's PixelMath has (its functions, the statistics of
an image, its operators and constants, each with a line of the app's own words: `sirilpm-functions.ts`),
after the step's images I1 … I10, searchable, which inserts at the caret of the box that had it last; then
Rescale, with its two ends right under it while it is on. A box is an `ExpressionBox`: typing in it is a
draft, checked and sketched as it is typed, and becomes one edit when the box is left or typing pauses for a
second, so that undo does not go back a character at a time. The language is Siril's, read as Siril 1.4.4
reads it (`shared/src/tool/sirilpm.ts`, a port of the tinyexpr Siril uses, with its oddities, which the file's
header lists): the spaces taken out first, the parameters put in as text, a statistic of an image (`med(I1)`)
put in as text with six digits, for each channel its own, and the rest parsed with Siril's precedence and its
table of functions. What Siril would refuse is said under the box where it was typed (the line and column,
each message a button that puts the caret there): a name that is no function and no image connected to a
port (names are case-sensitive), the arguments a function takes (`atanh` takes two in Siril), brackets, a
statistic Siril would never put in because another `function(name)` comes before it, an expression that names
no image. The editor's checking is `checkPm` in `sirilpm-evaluate.ts`, and what the step's commands throw is the
same (`pmError`). Beside the step, the live picture works the expressions out as Siril does
(`shared/src/tool/sirilpm-evaluate.ts`: double precision, stored as 32-bit floats, Siril's division by 0, its
`iif`, its `min` and `max`, its `mtf`, and so on) on the real values of the images at their full size, on the
workers (`pixelMath` in `sketch/kernels.ts`) or on the GPU (`pixelmath-gpu.ts`, the same plan made into WGSL,
in 32-bit floats), with the statistics an expression puts in worked out from every pixel of the whole images
as Siril works them out (`sirilpm-statistics.ts`: the median from Siril's histogram search, the noise
estimate of cfitsio, the zeros left out, once for each image). A first pass finds the least and greatest of
the raw result, and the second makes of it what the app reads of the file Siril writes: rescaled where the step
says so, what is no finite number as 0, and all of it divided by 65535 where it goes above 2. The picture says
in words when the result has samples that are no number, when it will be divided, and how much of it falls
below 0 or above 1. The mask is applied after, as the worker applies it. A colour image with images of one
channel, or three expressions on images of one, give a colour result, as the step's commands do. An image
whose picture is not there yet, or images not of one size, have no picture. Pinned against Siril by
`pixelmath.siril.ts`: what Siril gave for every case, which the workers match to the last bit
(`pixelmath.spec.ts`) and the GPU to five digits (`pixelmath.gpu-spec.ts`), and the statistics of a crop of a
light frame. The image arriving may be one worked out live ("Through steps that are not generated"). Inside a
composite, under the parameters, each parameter whose value is a number (`k=0.5`) has a row of its own: the
toggle that shows that number on the composite, its name there, and the ends of the slider it is there ("A
parameter of a Pixel math step is a setting too" ([tools.md](tools.md))).

**The Blend images step** (`steps/blend/`, for the app's own Blend images) shows its settings as any step
does, a weight for A, for B and for each further image that is connected, as sliders from 0 to 4 that stop at
1 (a weight is any number: the box takes a negative one, which subtracts), and beside it a live picture of the
blend, following a weight as it is dragged. The blend is written once as an expression of Siril's PixelMath
(`shared/src/tool/blend.ts`: `blendExpression`), for the editor, so the picture is the Pixel math step's own
sketch of that expression (`PixelMathPreview` with `clip`), with the image on A as I1, the one it is of, and
the others as I2 … by their slots: every pixel of the images, cut off at black and white. The worker does the same arithmetic on
the whole images (`blend` in `server/worker/ops_tools.py`), and the two must stay the same. It is shown as the
engine will show the result: with a screen stretch where the workflow says the images blended are linear,
without one where it says they are stretched, and by how the result looks where it says neither (`kind` of the
preview). While A or B has no line the picture says which, and images that are not of one size are said to be
so, as the step would stop with an error.

**The combination steps** (`steps/combination/`, one body for Channel combination and LRGB combination, both
Siril's `rgbcomp`) show a slider for the weight of each image that is weighted (every one but a colour image,
which is taken as it is; of an LRGB combination the weight of a channel only while a line ends on its port) and, opened and closed
like the curves preview, a live picture of the combination, worked out from every pixel of the images arriving
at their full size (`render.ts`: each channel its image multiplied by its weight and cut off at white, a channel no line ends on
black, as the step makes it; with a
luminance image the colour goes to hue, saturation and lightness, the luminance takes the place of the
lightness, and it comes back; held to what Siril 1.4.4 gave for the same pixels: `combination.siril.ts`,
`render.spec.ts`). It needs the picture of every image arriving, so the steps before must have been generated
as they are now. Where the step could not be run as it is connected (no colour for a luminance, or two), it
says so in the words it would fail with. A Channel combination has "Live picture of" at the top of its picture
("A step after this one"), so its weights are set on what the steps after it make of them.

**The crop step** (`steps/crop/`, for Siril's `crop`) shows the four margins and the mode, and, opened and
closed like the curves preview, a large picture of the image arriving at it with the part that is kept marked
on it: what is cut away is darker. The kept part has a grip on every side and corner, is moved by dragging
inside it and drawn anew by dragging outside it; with the focus on a grip or on the kept part the arrow keys
move it one pixel of the image at a time (ten with Shift). The margins among the settings follow a drag as it
goes, and the drag is one edit when the pointer comes up. Everything is counted in pixels of the image itself,
whose size the server keeps with its picture (see "Pictures" ([engine.md](engine.md))), and written as margins
in the mode the step is in (`crop.ts`, by whose arithmetic the step's command is made too: the rectangle
marked is the one Siril is given, the right way up); a side that was not moved keeps its margin exactly as it
was. Only cutting away is done: a margin above zero, which would add pixels, Siril's crop cannot do, and the
step says that it would fail.

**The Auto crop step** (`steps/autocrop/`, the app's own) has the generic settings, what its last run kept in
words (the step's results, which the worker reports: see "What a run measured" ([engine.md](engine.md))), and,
once touched after a run as the step is now, the crop step's picture of the image arriving with that rectangle
on it, what was cut away darker. There the rectangle is only shown (`CropPreview` with `fixed`: no grips, no
focus, no drag), as the step chooses it from its settings; before a run, or once a setting has changed, the
picture says to generate the step. **The Resample step** (`steps/resample/`, for Siril's `resample`) is the
generic step with a line under the factor (or under the size) that says the size in pixels the settings give
the image arriving, asked of the server as the crop step asks it: `size.ts` works it out for every mode (a
factor, a width, a height or a longest side, the other side in proportion), each rule as Siril 1.4.4 gave it.
**The Rotation step** (`steps/rotation-step.ts`, for Siril's `rotate`) is the generic step with a button for
each quarter turn above the settings, named as the image turns on the screen, which sets the angle.

**Pick one frame** (`steps/pick-step.ts`) shows, beside the step, the frames arriving at it as small pictures,
to choose one by looking: a click on a frame sets "Choose by" to the named frame and the frame to that file's
name, as one edit. A name stays the same frame when the steps before are worked out again, where a position (a
place among the files sorted by content hash) does not. The pictures are made by the worker the first time
they are asked for, a few at a time (`GET /api/frames`: [generating.md](generating.md)).

**The steps that work on sets of frames** (`steps/preprocessing/`, one body for Calibrate, Register, Sky
matching and Stack) are the generic step's settings with what helps to set them and to judge a run that
takes minutes. Beside Stack's `rejection`, once the step before is generated as it is now, a line says how
many frames arrive and which algorithm suits that many, or what the step's choice by their number comes to
(`rejection.ts`, the ladder the worker's "auto" goes by), with a button that sets it; and where percentile
clipping or the ESD test is chosen with sigmas for its two limits, which the step would fail with, what it
takes in their place. GenericStep takes such lines as `notes` by setting id. Calibrate says in words which
masters are connected (`masters.ts`). After a run as the step is now, what it measured (see
"What a run measured" ([engine.md](engine.md))) is said in a few lines (`describe.ts`: the share a stack
rejected low and high, with a warning when it is zero, the frames it took and its noise; the frames a
registration aligned, how sharp they are and the frame they were aligned to; whose sky a sky matching gave the frames,
the range of their transparency, those whose transparency could not be measured and, with a warning, those with
more left after the fit than noise (a residual above 1.5) and those left out), with the figures of every frame in a table folded under them
(`StepResultsPanel`, `step-results.ts`). "Frames in" and, where the step gives a new set, "Frames out" open
the **frame viewer** (`web/src/app/frames/frame-viewer.ts`, `<app-frame-viewer [sources] [label] (closed)>`,
for any outputs that StepStatuses `arrivingFrom` or `gave` names): the frames one at a time, as large as the
window, stepped through with the arrow keys, Home and End, and blinked at a chosen pace (Space); a blink waits
on a frame whose picture the worker is still making. The picture is zoomed and moved as the one of a step
shown large is (`PanZoom`, see "What an edit costs": a pinch or the wheel with Ctrl or Cmd, two fingers or a
drag; F, or the button beside the pace, fits it again), and where it is looked at stays from one frame to the
next, stepped or blinked: one star, or one edge of a nebula, in every frame, to see which frames are softer
there. The frames are small pictures (800 pixels) until the switch in the heading asks for them at full
resolution: each is then made when the frame has been looked at for a moment (and the next one ahead of time,
once this one is here), over the small one, which stands in until then; the server keeps only the last few
(`KEPT_FULL_PICTURES`, `server/src/engine/previews.ts`), the browser the ones it has had. An owner that knows
more of each frame gives `[notes]` (by content hash: a line under the picture and whether it is approved),
`[start]` (the hash to open on) and `[marking]`, with which the frame shown can be kept or dropped by hand (K,
D, R, or the buttons; `(marked)` says so, the setting is the owner's).

**Subframe selection** (`steps/subframes/`, the app's Select subframes step, `tool_app_subframes`) measures
every frame of a set and decides which go on: frames in; the approved frames out (as they arrived, or as
copies with their weight in a header keyword, which Siril's stack weighs by: `STACKCNT`, written in
thousandths as Siril reads it as a whole number, for the Stack step's weighting by `nbstack`), the rejected
ones on a second output, and the measurements as a CSV file on a third. The rule is limits a newcomer can set,
each relative to the median of the set ("drop frames whose FWHM is more than 30 % above the median", the same
for stars, PSF signal weight and noise, and a largest eccentricity, which never drops more than half the set:
where most frames are above it, it is the set's median, as stars long all night are the night's and not a bad
frame's), and an approval and a weighting expression over the measurements for the rest. The worker only measures (`measureSubframes` in
`server/worker/ops_subframes.py`, whose description says what each measurement is and how it is made: the
stars found with `sep`, each fitted by its moments, the background on a mesh), every frame by itself with
nothing but the frame to go by, and the rule is `shared/src/execution/subframes.ts`, with its own parser for
the expressions (`shared/src/execution/expression.ts`: an expression arrives with a workflow file, and is
never run as JavaScript). Measuring a night takes minutes and deciding nothing, so the two are cached apart
(`server/src/engine/subframes.ts`): each frame's measurement is an entry of the cache of its own, keyed by the
frame's content hash and the star detection settings, and the frames are handed to the worker 24 at a time (it
measures them side by side), the status line saying how far it is (a runner's `progress`, the step's message
while it works). A change of the rule, a frame kept by hand, a night added, or a run cancelled half way and
started again, measures only what was never measured. A frame is kept or dropped by hand (`overrides`) by its
content hash, or by its file name where exactly one frame of the set has it and no frame has the row's hash:
the same frame calibrated again keeps what was said of it, and two nights' frames of one name are never
confused. The step body shows every frame in a table that sorts by any column, with why the rule drops it and
a choice per frame (keep, drop, as the rule says), and opens the frame viewer with the measurements and those
choices. Because the decision is a pure function of the measurements, a changed setting is decided again in
the browser from the last run's results at once (where the expressions read only what a row keeps), before the
step is generated again.

**A real preview** (`steps/real-preview/`) is the operation of a step itself, run by the engine on a part of
the image arriving at it: the only way to see what a setting does for everything that is not simple arithmetic
on single pixels (which is all a sketch in the browser can redo). It opens and closes like the other previews
(`RealPreviewedStep` is a `PreviewedStep`, so a composite hosts it the same way) and shows the picture of the
image arriving with a rectangle on it (the middle, 512 pixels a side, to begin with): dragged inside to move
it, by a corner to resize it, drawn anew or put with a click elsewhere on the picture, moved by the arrow keys
(`region-picker.ts`, `region.ts`). Under it are the pictures the engine made of that part, before and after,
on top of each other with a line that wipes between them (a slider, for the keyboard), and the whole of
"before" for as long as the picture is held or the Before button is on (`compare-pictures.ts`). The preview
runs when it opens and again 300 ms after anything it depends on has last changed (a setting, when the pointer
has come up; the rectangle, when its drag ends; the image arriving); what was shown stays, dimmed, until the
new pictures are there, a preview seen before is shown again without asking, and Stop ends one that takes too
long. A step run over a set is previewed on one frame of it (the request's `frame`): the first by content
hash, unless another is chosen (`preview.frames` and `preview.chooseFrame`, for a body that offers the choice
with a `FrameChooser`, `web/src/app/frames/frame-chooser.ts`; none does as yet).

Which tools have one is a table, `shared/src/tool/realpreview.ts`, by tool id: the forms offered (`crop`: the
rectangle at full resolution, for what works locally; `reduced`: the whole image reduced by a whole factor,
for what measures the whole frame), the settings counted in pixels that the reduced form divides by that
factor (`scaled`) and those counted in dyadic layers that it takes log2 of the factor from (`layers`),
settings the preview runs with whatever the step has (`params`), further result pictures by the output port
the step gives them on (`pictures`: a star removal's stars; a picture of what was taken out of the image is
shown `unclipped`: before's midtones with no black point), pictures the editor draws itself from two of those
(`overlays`: a mask laid over before with the mask overlay's `overlayMask`), inputs given to the step as they
are and never cut (`whole`: a PSF), the least side of a crop (`cropMin`: StarNet and StarXTerminator need 512,
the other two networks 256), and a note where the preview cannot be trusted (`caution`). Every tool in the
table gets `RealPreviewStep`, the generic settings with the preview beside them, with no line of its own in
`step-registry.ts`; a tool with a body of its own has that body extend `RealPreviewedStep` and put
`<app-real-preview [of]="preview" />` in its `.preview` element. The local operators have the crop (Denoise,
Deconvolution, Unsharp mask, Wavelet sharpening, the edge-preserving, median and Gaussian filters, Remove
purple fringing, Synthetic stars, the star removals and RC Astro's three); Remove banding and Local contrast the
reduced form first and the crop too; and what measures the whole frame the reduced
form only: Background extraction, Auto stretch and Auto generalised hyperbolic stretch. A PSF arriving on a
`whole` port is given to the preview uncut, which is right only at full resolution, so Deconvolution is
previewed on a crop alone, with a caution that a PSF made from the stars or estimated blind is made from the
rectangle alone.

**Background extraction** is previewed on the whole image reduced, and its entry says `values`: every picture
comes with its real values too (`<name>.values` beside `<name>.jpg`, unstretched floats as `decodeValues`
reads them, reduced to at most `VALUES_SIZE` 1024 pixels), and the panel then has a **Stretch** slider
(`HardStretch`, `real-preview/hard-stretch.ts`) from the screen stretch the JPEGs have to a hard one
(`shared/src/picture/hardstretch.ts`: the shadows clipped one deviation below the background, which goes to
the middle), the pictures drawn in the browser, before and after with one stretch worked out from after: what
is left of a gradient is judged under it. Its samples are laid out on the reduced image, the same number to a
line, so each covers more of the sky, which the panel says.

**The BlurXTerminator step** (`steps/blurx/`) keeps the generic settings and the real preview, and under the
settings shows the PSF measured on the same image by a Measure PSF step: one whose Image is brought exactly
what BlurXTerminator's Image is, lines through composite ports followed (`psfMeasurementsOf`,
`shared/src/execution/measuredpsf.ts`; `StepStatuses.measuredPsf`), as
"Measured PSF: FWHM 3.1 px (3.4 × 2.8 px, Moffat, 30 stars)" from that step's results. Without one generated
as it is now it says what to do (generate the Measure PSF step that is there, or add one on the same image).
Its **Use measured PSF** button, disabled while there is no measurement or the settings match it already,
turns `auto_nonstellar_psf` off and sets `nonstellar_diameter` to the FWHM rounded to 0.1 px, as one edit;
BlurXTerminator takes no more than 8 px, and above that the step says the image is oversampled and that
binning it is advised.

Where the rectangle is, and the form, is kept with the step for the editor only (`preview-regions.ts`): by the
workflow's library path and the step's path, in the browser's local storage, as the canvas's zoom and scroll
position are kept and for the same reason. It is how the step is looked at. In the document it would be an
edit: a save, a line of the history, a step of undo and something to rebase on for every nudge; and it must
never be part of a step's fingerprint.

**Selecting.** A click on a step (outside its controls), on a line or on a frame's title selects it; with
Shift, Ctrl or Cmd it is added to the selection or taken out of it.
**Steps, lines and frames are one selection** (`Selection`): whatever is done to what is selected (moved, by a
drag of any of it or by the keys; removed; copied, cut) is done to all of it, a frame among steps like a step.
A drag that starts on the empty canvas draws a rectangle that selects every step, line and frame it touches (a
frame is its edge: the rectangle selects it by touching that or by holding all of it, and from within the
frame it selects only what is in it; `PointerSurface.frames`): alone it replaces the selection, with Shift it
adds to it, with Ctrl/Cmd it toggles what it touches. A click on the empty canvas, or Escape, selects nothing.
Delete or Backspace removes everything selected as one edit (`removeItems`), while the focus is on the canvas
(a step, a line, a +) or on nothing at all: with the focus on a control (a drop-down or a checkbox of a step,
a button of the toolbar) the key is that control's. The selection (`selection.ts`) is how the workflow is
looked at, not part of it: undo does not change it, and what is selected stays selected if it comes back.

**Frames** (`frames.ts`; what a frame is, and what the edits do with it, is "Frames"
([canvas.md](canvas.md))). A frame is drawn in the grid as a shaded rectangle around its cells, in its colour,
under the lines and the steps, and the pointer goes through it: the cells in it are cells like any other. Its
title is above the steps of its first row, large enough to find a part of a big workflow by, and larger still
the further the canvas is zoomed out (`Frames.titleScale`): upwards, over the frame's edge, for which there is
room above and left of the whole grid (`CANVAS_MARGIN` in `canvas-view.ts`, the sizer's padding). A frame's
edges take room: its first row is taller by the room for the title (`FRAME_HEAD` in `canvas-lines.ts`), its
last row taller and its first and last column wider by the room between the edge and the steps (`FRAME_PAD`);
`rowHeights` and `cellPadding` take the rows and columns that are the first or the last of a frame
(`CanvasLines.frameEdges`), and every step of such a row or column has the room, in a frame or not, so that
they stay in line. A frame changes the canvas in no other way. **Frame** in the toolbar puts one around the
selected steps, where they are (`frameAround`: the rectangle of cells around them, so whatever else is in it
is in the frame too); it is disabled while no step is selected or that rectangle cannot be a frame, and says
why. The new frame is selected, with its title to be typed. The title is what a frame is held by: a click on
it selects the frame (with Shift, Ctrl or Cmd: adds it to the selection or takes it out; `Selection.frames`),
a drag moves the frame with what is in it, and with it everything else that is selected, steps and frames (the
edit `moveFrames`: its first cell goes to the cell under the pointer, the rest keeps its place beside it, and
what it all lands on makes way; a press on a title that is not selected selects that frame alone first, as a
press on a step does, so a drag of it moves it alone), a double click or F2 lets the title be typed (Enter
keeps it, Escape does not). Delete removes a selected frame and leaves its steps. While a frame is the one
thing selected it shows its colours to choose from, a × that removes it, and grips on its edges and corners: a
grip dragged puts those edges on the lines of the grid nearest the pointer, as the one edit `resizeFrame` when
the pointer comes up, and no step moves; the rectangle it would be is outlined meanwhile, in the colour of a
mistake with the reason where it cannot be that (`CanvasPointer.holdFrame`, `framing`); a frame that is moved
has the frames and the steps that go with it outlined where they would be. From the keyboard, with the focus
on a title: Alt with an arrow key moves the frame one cell (with everything else that is selected, as a drag
does; a frame that is not selected alone, which is then what is selected), and Alt and Shift with an arrow key
moves its right or lower edge one cell.

A step is in a frame by being in its cells, so adding and dropping say it by where: an empty cell of a frame
adds into the frame, and a step dropped in one is in it. Steps that are all there is in a frame take the frame
with them when they are moved, by a drag or by the keys ("Frames" ([canvas.md](canvas.md))).
**At a frame's edge there is a + on each side**: in the gap between a step and the next cell, where a frame's
edge runs between the two, the + on the step's side adds on that side (in the step's frame, which grows by a
column or by rows; or, the step being outside, outside the frame that starts there, which makes way), and
where a step is on the other side too, a second + adds on that side (`gapAdds` in `editor.ts`; each says in
its title what it does). A drop goes by the cell under the pointer the same way (`dropTarget`): from a cell of
a frame, the place beside it and the rows above and below it are in that frame; from a cell outside, they are
outside.

**Copy, cut and paste.** Ctrl/Cmd+C copies the selected steps, with their settings (a composite with
everything inside it) and the lines between them, and the selected frames, each with every step in it (a frame
whose every step is copied goes with them unselected, as it does when they are moved); Ctrl/Cmd+X does that
and removes what was copied; Ctrl/Cmd+V puts it on the canvas as new steps and frames, as one edit
(`pasteSteps`), and selects them (`canvas-clipboard.ts`). A line is copied when the steps at both its ends
are: one to a step that is not copied stays behind. What is copied goes on the system clipboard as text
(`shared/src/workflow/clipboard.ts`: a piece of a workflow as JSON), so it can be pasted into the same
workflow, into the inside of a composite, into another workflow, or into the app in another window; it is
checked like a file when it comes back. A paste goes to the cell the pointer is over: the top left corner of
what was copied lands there if the cells it needs are free (for a copied frame: every cell of it free, and in
no frame), and otherwise it gets new rows of its own just under that row (so a paste with the pointer still on
the step that was copied puts the copy under it). No step that is there is moved sideways. With the pointer
off the canvas the paste goes into new rows below everything. Input, Output and display steps are pasted
inside a composite only. A box to type in, and text highlighted on the page, keep the clipboard for
themselves.

**Touch and pen.** One pointer is followed at a time, the one that went down (`canvas-pointer.ts`): a second
finger neither moves nor ends what the first is dragging. A finger or a pen drags a step by its title bar only
(elsewhere on a step its drag scrolls the canvas), a line from an output's dot and the handles of a selected
line (`touch-action: none` on those). A finger that drags on the empty canvas scrolls it, as it scrolls any
page, and draws no rectangle; a tap there still selects nothing. A pen draws the rectangle, like the mouse.

**Moving.** A step is dragged with the mouse by any part of it that does nothing of its own with a drag: its
title bar (a double click on it, or F2 with the focus on the step, edits the name instead), its ports' names,
its picture, the labels and the empty room of its body. Not by its controls (text boxes, sliders, drop-downs,
buttons), nor by what is marked `data-drag="own"` (the pictures that are drawn on or held, text that can be
selected, a box that scrolls): a new part of a step body that handles a drag itself says so the same way.
Dragging one moves every selected step with it, each keeping its place relative to the others, as the one edit
`moveSteps`; the cells they would land in are outlined while dragging, each as many rows as its step spans. A
step that spans several rows is one cell for all of this: its top and bottom quarters are of the whole of it,
and "below" is under its last row. Where the drop goes depends on what is under the pointer (`moving.ts`): an
empty cell is just the place; on a step that stays, the left half of its cell means "here" and the right half
"the next cell", and what is in the way is pushed right, that step and the rest of its row, only as far as
needed and in no other row (what the + between two steps of a row does for a new step); the top and bottom
quarter of such a cell are the lines between rows, where the moved steps get new rows of their own, as many as
they span (what the + between two steps of a column does). A row that such a move leaves with nothing in it is
taken out, so dragging whole rows elsewhere reorders them. Nothing is closed up otherwise. From the keyboard,
Alt with an arrow key moves the selected steps one cell that way, and the selected frames with them (the step
the focus is on alone, if it is not selected): the drop a drag would make in the next cell, so a free cell is
the place, a step that stays there is pushed right, and moving right goes past such a step into the cell after
it.

**Lines.** An output port's dot is where a line starts. Dragging from it lights up every input the line may
end on (`shared/src/workflow/connect.ts` has the rules: the kinds fit, a single-file input is free (one that
takes a set too, by being mappable, takes any number of lines as a fileset input does: [tools.md](tools.md),
"A step over a set, frame by frame"), no loop, not the same line twice; an Input or Output step inside a
composite is judged by what it can become, not by the lines it happens to have: an Output step takes any
number of lines of either kind, and an Input step may feed single-file and fileset ports in any order) and
dropping on one of them, or anywhere on its step, is the edit `connect`. Clicking an output that has no line
yet opens the tool search for the cell to its right, exactly as that cell's + does, and the edit
`addStepConnected` adds the step and its line to the new step's first fitting input as one change. What a line
may end on is worked out when a press on a dot has become a drag (`Linking.targets`), not for a click.

The dot is a button, for the keyboard: Enter or Space on it lists the inputs a line from it may end on (the
ones a drag lights up), each as "step › port", and picking one is the same edit `connect`
(`connect-picker.ts`). On an output with no line yet it opens the tool search, as a click does, which then
also has "Connect to an existing step…" for that list.

When one line is all that is selected, each of its ends has a handle that can be dragged to another port by
the same rules (judged as if that line were not there); the drop is the edit `reconnect`, and the line stays
the same line. A line dragged over a port it may not end on, drawn or moved, turns red and a note next to the
pointer says why. For a loop that also holds anywhere on a step upstream:
"“B” already feeds “A”, so this line would make a loop".

**Linear and stretched images** (`shared/src/execution/linearity.ts`). What travels on each line is linear,
stretched or unknown, worked out from the steps (`linearities`): a tool gives one kind, or what a setting says
(Files), or what its settings make it (a Histogram transformation with its midtones balance at
0.5 is no stretch, nor an Arcsinh stretch of 0, a generalised hyperbolic stretch that changes nothing or is
linstretch, or Curves whose curve is straight; `keepsLinear`), or passes on what arrives; an extra output
that is a mask or a map (`tool/outputs.ts`) is unknown (`linearityOn`). A rule says of a tool's input either
`needs` (the other kind is a mistake: `linearityIssues`; the line cannot be drawn, `Linking.targets` gives it
as the target's `issue`, the assistant's `apply` refuses it, and a step that comes to hold one shows the line
red and dashed, says it in red and is not generated), or `expects`, a convention (`linearityWarnings`: the
target keeps `issue` undefined and gets a `warning`; dragged over it the port and the line turn the warning
colour and the note says "Can connect, but: …" as `role="status"`; the keyboard's list says it under the
input; the line is drawn dotted in `--warning` with "Warning: …" in its name and title; the step lists it with
the warning symbol; `show` and `apply` list it as `WARNING`; nothing is ever blocked). A JPEG
brought to a step that works on its image is such a warning too (`compressedWarnings`,
`shared/src/execution/compressed.ts`: what the JPEG step gives, through Coalesce and Pick one frame, on every
input but those of the Write-up and Image to display, which take a finished picture as it is), shown and listed
the same way: a JPEG holds 8 bits a channel and has lost detail, so it is what a workflow ends in. `follows` names a
setting that must say which kind arrives (Star removal's `stretch` and Reduce stars's `linear`,
StarXTerminator's `unscreen`): a line drawn or moved into that input sets it to what the line brings, in the
same change (`withFollowingSettings`, `shared/src/execution/following.ts`: the editor's lines, by
`WorkflowStore.applyLine`, a step added from an output too, and the assistant's `connect`; its label says what
was set, "Connect Pick one frame to Reduce stars (Linear input on)"), on each step whose input the change
brought something else, through the ports of composites too, and only where what arrives is known. Where it
says the other kind all the same (changed by hand afterwards, a stretch taken out upstream): `settingNotes`,
shown by `GenericStep` under the setting with a button that sets it, and by `show` as `SETTING`. The engine gives a picture its screen stretch only where the workflow
does not say the image is stretched; the live pictures (of the histogram step, the two stretches and the
combination steps, and of a straight curve) go by `keepsLinear` too, so a black point alone is
shown with a screen stretch of the result, as the engine will.

**Clean up** in the toolbar lays out anew what is on the canvas (the workflow, or the inside of the composite
that is open), as the one edit `tidyLayout` (`shared/src/workflow/tidy.ts`); it is the one thing that moves
steps without being told where to. It is layered graph drawing (Sugiyama's method, as in dot and ELK) fitted
to the grid: a step goes one column past the last step it reads, so no line runs back to the left, and steps
with room to spare move towards what they are joined to while that shortens the lines; the order within each
column is the one with the fewest crossings found (barycenter sweeps and swaps of neighbours, from where the
steps were and from a number of shuffled orders, fewer of them the bigger the workflow, counted and not timed,
so the result is always the same and a hundred steps take a fraction of a second; a line that passes columns
has a placeholder in each); then as many lines as can be without crossing are made straight (lines between
neighbouring steps before long ones, a first input before a later one), which puts a chain of steps on one row
and parallel chains on rows of their own, packed upwards and then moved towards what else they are joined to.
A placeholder ends up as an empty cell the line runs straight through; rows with nothing else in them are left
out. A step is as many rows tall as it spans, which Clean up does not change: a chain goes under the whole of
each step above it, and what is under a short step moves up beside a tall one in the next column. What a row
is for above all is a **lane**: the steps that pass the same image on, each reading on its main input (the
first that has a line) what the one before gives; of several steps that carry on what one step gives, the one
from which it is carried on furthest keeps the lane (`lanesOf`), and of those from which it is carried on
equally far, one of the same filter as the step they read before one of another (the red that a common crop
gives does not take the hydrogen's lane from the hydrogen). A line along a lane, long or short, counts
for four others where the straight lines are picked, and a line from one lane to another is never made
straight. Where the steps are of two or more of the user's filters (the app's settings, which the toolbar and
the assistant's `tidy` give `tidyLayout`), the lanes are under each other as wholes (`laneOrder`): each has
rows of its own, under everything the lanes above it have in the columns it runs through, from its first to
its last (and no further down for what they have elsewhere: a lane that ends early is not pushed down by a
tall step far to its right; and under every step above it in a column that has its rows, not the nearest
alone, so that no two steps are ever given one cell), and each starts lower than the one above it starts, so that the channels never
overlap and are never one after the other along a row. A step is of the filter it says (a composite's filter
choice, a setting `filter`), or else of what arrives on its main input; a step that passes several images
through side by side (as many outputs as inputs, a common crop) gives each output the filter of the input of
the same place. The lanes of one filter share their rows, so a channel runs along one row from its frames on,
also where another step took its lane over in between; and the filters are in the order they have in the
settings. With fewer than two filters among the steps (inside most composites) there are no channels to keep
apart: the lanes are packed, each chain as far up as it can go, and only no two lanes start on the same row.
Parts no line joins are put under each other in the order they were in, and steps with no line at all go into
rows at the bottom. Inside a composite every Input step goes to the first column and every Output and display
step to the last (one column for the whole canvas), each in the order they had (the layout's reading order:
column by column, top to bottom), so Clean up never changes the order of the composite's ports or what it
shows. That holds for the ones with no line too, and across parts: parts whose Input or Output steps alternate
cannot be put under each other, so those are laid out together as one. The standard workflows are laid out by
the same function.

**Clean up keeps what is in a frame in it**, with nothing else in it. A lane is cut where it crosses a frame's
edge (`Step.lane`; `course` is the lane whatever the frames), and the lanes of one frame are one group of
`laneOrder`, like the lanes of one filter: rows of their own, which nothing that comes later is in, from the
frame's first column to its last. So with a frame on the canvas the lanes are always under each other as
wholes, whatever the filters. A lane that goes on from one a frame cut it from comes after it in that order
and is put in the row it comes from, where that is free, so that a channel runs straight out of its frame; and
a frame, or such a lane, may start on the row another group starts on (two frames side by side), though a
frame no higher than the first row a lane comes into it on. A frame that is for one of the user's filters is a
lane of that filter (`soleFilters`): one whose steps pass on to the steps outside it what was taken through
that filter and no other, by what the lines that leave it carry ("What a port carries"; of a frame no line
leaves, what its steps give). So the frame with the work on one channel is of that channel, also where a step
in it works on another channel's image for it (a sky mask made of the hydrogen for the sulphur), and the frame
the channels are made in, or combined in, is of none. Such frames are in the order of the filters, and each is
under all that the frames of another filter before it have, whatever their columns: the channels are under
each other also where one is worked on after the other (the sulphur fitted to the hydrogen), and not side by
side. Parts of the workflow that have steps of one frame are laid out together; a step of a frame that no line
joins to anything stays in the frame's columns (`placeLoose`). The frame is then the rectangle around its
steps, and one with nothing in it goes under everything, as large as it was. Should the result not have every
step in the frame it was in (it always should), the layout is left as it was (`tidied`).

**The keyboard.** Everything on the canvas can be done without a pointer (`canvas-keys.ts`). Each step takes
the focus as a whole, as a group named by its name, its tool and its status. One step at a time is a stop of
the Tab key (the one the focus was on last, or the first), and the arrow keys go from it to the neighbouring
step: the nearest that way in its row or column, or else in the nearest row or column that has one; Home and
End go to the first and the last. Tab goes on from a step through what is in it: its delete button while it is
selected, the dots of its outputs, its settings.

| key | with the focus on | does |
|-----|-------------------|------|
| Enter, Space | a step, a line | selects it; with Shift, Ctrl or Cmd adds it to the selection or takes it out |
| arrow keys, Home, End | a step | go to another step |
| arrow keys, Home, End | a line | go to another line (the lines are one Tab stop, before the steps) |
| Alt + arrow key | a step | moves the selected steps one cell |
| Alt + Shift + up or down arrow | a step | makes it span a row fewer, or a row more |
| Enter, Space | a frame's title | selects the frame; with Shift, Ctrl or Cmd adds it to the selection or takes it out |
| F2 | a frame's title | edits the title (Enter keeps it, Escape does not) |
| Alt + arrow key | a frame's title | moves the frame, with what is in it, one cell |
| Alt + Shift + arrow key | a frame's title | moves the frame's right or lower edge one cell |
| F2 | a step | edits its name (Enter keeps it, Escape does not) |
| Enter, Space | an output's dot | lists the inputs to connect it to, or opens the tool search |
| Delete, Backspace | the canvas, or nothing | removes the selection |
| Ctrl/Cmd+C, Ctrl/Cmd+X, Ctrl/Cmd+V | anywhere but a box to type in | copy, cut and paste the selected steps |
| Escape | anywhere | ends a drag, closes a popup, or else clears the selection |
| Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y | anywhere but a box to type in | undo, redo |

The tool search is a combobox: the focus stays in its box, which says which entry of the list is marked; the
arrow keys, Page Up, Page Down, Home and End move the mark, Tab stays inside while it is open, and when it
closes the focus goes back to the + or the dot that opened it (or to the step that was added, where that + is
gone).

**Motion.** A change of state is seen happening, briefly: nothing is anywhere at once that could be seen
getting there. The rules are few. It is short (`--motion-fast`, 110 ms, for what answers the pointer;
`--motion`, 170 ms, for what appears, goes or moves; `--motion-slow`, 230 ms, for a panel from the window's
edge: `styles/_tokens.scss`), it eases out (`--ease-out`) on arriving and in on leaving, and it is only ever
**what the compositor does by itself**: opacity and the transforms (`translate`, `scale`), never a size or a
position that the page would be laid out again for at every frame. So the layout is never in between: the page
is laid out as it will be in the one render, and what is seen on the way is a layer being moved. Who asked
their system for less motion gets none: the three times are 0 under `prefers-reduced-motion`, and
`motionAllowed` (`motion.ts`) says no to what a script moves (also in the tests, whose DOM cannot animate).

- **In CSS**, with the mixins of `styles/_mixins.scss`: `eased-colours` (part of `control`, so every button
  has it: the colours under the pointer, pressed, disabled), `appear` (an animation that runs when the element
  is made: `fade-in`, `pop-in` for a popup, `drop-in` for a menu, `rise-in`, `slide-in-right` and `-left` for
  a panel, which `slide-over` uses; the keyframes are in `styles.scss`, one set for all components) and
  `leave` (the same for going, on the class that Angular's `animate.leave="leaving"` puts on the element until
  its animation is over: the menu, the tool search and the list of ports, the panel on the right, the badge on
  the execution history's button). The keyframes name one end only, and move `translate` and `scale`, not
  `transform`, which an element may be placed with. An element that Angular moves in a list starts its
  `appear` again, so nothing in a list that is reordered has one (the lines).
- **On the canvas** (`canvas-motion.ts`, `CanvasMotion`): after an edit that changed where things are, each
  step goes from where it was to where it is (it is laid out there already, drawn where it was, and let go: a
  `translate` that runs out), a new step appears, a removed one is seen going (its element, which is nobody's
  any more, put back over the grid until it has faded), and the frames follow, their shades changing size as
  well. Steps are followed by id: a step in another cell is another element. The lines are routed, not
  stretched, so they are taken away as the steps set off and fade back in as they arrive. Another canvas
  altogether (a workflow opened, a composite entered or left) appears as a whole. A step that grew by itself
  moved its neighbours a frame ago: that is only taken note of. More than 24 steps appearing or going at once
  do so without. **Whoever measures the canvas must not measure a step on its way**: `CanvasLines.measure`
  asks `CanvasMotion.settled` for where a moving step's ports will be, and measures again, exactly, once
  everything has arrived (`rested`).
- **The panels slide over the page** (the mixin `slide-over`, from either side): the Claude panel at the left,
  and at the right the one panel that is the workflow history or the execution history (`App.side`: opening
  one closes the other, `EditorToolbar.toggleRuns` and `WorkflowFile.openHistory`, and it is then changed
  where it is, without sliding). Coming in, a panel takes no room until it has arrived (a margin as wide as
  itself, the other way, for as long as its animation runs), so the canvas stays as wide as it was, under the
  panel, and is laid out narrower once, when the part that goes is covered. Going, the panel gives its room
  back first and slides out over the canvas as it then is. The canvas is never laid out on the way, and never
  seen missing; beside the Claude panel it is laid out further right once the panel has arrived, and back at
  once when it goes, and scrolls by as much in the same frame (`ClaudePanel.keepSteady`, `CanvasView.shift`),
  so that what is on it stays where it is in the window, the part at the left under the panel (as far as it
  can be scrolled: a canvas at its left end comes back out from under a panel that goes). A page loaded with
  the Claude panel open has it there without sliding, and the canvas beside it from its left end. The panel on
  the right is made and taken away (Angular's `animate.enter` and `animate.leave` give it the classes
  `arriving` and `leaving` meanwhile); the Claude panel is only hidden, once it has gone, and has the same
  classes from its own `phase` (`claude-terminal.ts`).
- **The ends of the toolbar go with the panels** (`styles.scss`, `motion-follow-out` and `-back`): the buttons
  that open the panels are at the toolbar's two ends, and an end is moved with the edge of the panel at its
  side for as long as the panel has `arriving` or `leaving`, by as much as the layout is behind or ahead of
  it: the same time and easing, started in the same frame, so the buttons stay at the panel's edge.
- **Each thing a script moves is on a layer of its own while it moves** (`animateOnLayer`, `motion.ts`):
  `will-change` is set before the animation starts and taken off when it ends, so that no frame goes into
  making the layer halfway and none is kept afterwards. The panels that slide out have it for as long as they
  are there (`layer`), and the grid has `will-change: transform` while a zoom glides, so that it is scaled on
  the way and drawn again, sharp, once.
- **The zoom buttons glide** (`CanvasView.glideTo`): a zoom of its own every frame for 170 ms, each no more
  than a notch of the wheel is; a second press goes on from where the first is going. The wheel and the pinch
  are followed as they come, as before.
- **A step shown whole** is as tall as all of it at once, and what is new of it is uncovered downwards (a
  `clip-path` on the step, far off on its other sides, where it shows things beside itself). Shown less, it is
  cut off at once.
- **A modal dialog** appears with its backdrop, and goes after it is closed: closing gives the app back at
  once, and the dialog's element is put back at the end of `<body>`, open and inert, to fade (`Modal.leave`).
  That, and the step that is seen going, are elements of components that no longer exist, so the styles of a
  component stay in the page when the last of its kind goes (`REMOVE_STYLES_ON_COMPONENT_DESTROY` is false,
  `app.config.ts`).

**What an edit costs.** The store's `workflow` is another object after every edit, but an edit leaves alone
the parts it did not change: a changed setting keeps the layout, the lines and every other step. So nothing
that draws the canvas reads `workflow` itself. `Canvas` (`canvas.ts`) takes it apart once (the layout, the
lines, the steps, and for all steps together their ports, names and what they show of their runs, as maps
whose entries stay the same objects while they say the same), and each thing drawn reads its part: after a
change to a setting no line is routed, no cell is made anew and no port is measured (`canvas.spec.ts` holds
that down). The editor itself (`editor.ts`) is the grid and adding to it; how the canvas is looked at is
`CanvasView` (zoom, the size of the window), where the lines are drawn `CanvasLines`, what the pointer does
`CanvasPointer`, what the keys do `CanvasKeys`. A pinch on a trackpad (or the wheel with Ctrl or Cmd) zooms
the canvas about the pointer wherever in the window the pointer is, over a toolbar or a panel as over the
canvas (about the nearest point of the canvas then): `CanvasView` listens on the window, so that the browser
never zooms the page instead. Not while a modal dialog is open over it: the pinch is then for what is in the
dialog, and the canvas stays as it is. The pictures in the dialogs take it (the `PanZoom` directive,
`web/src/app/modal/pan-zoom.ts`: the picture of a step shown large, `PictureModal`, and the frames of a set,
the frame viewer): the pinch zooms the picture about the pointer, from fitted to the dialog up to 8 pixels of
the page to one of the picture, whichever picture is shown (the quicker one, or the one at full resolution),
and two fingers, the wheel or a drag move a picture that is larger than the dialog. It is done on the elements
at once rather than by a render (the picture's holder is given a size in pixels and its frame is scrolled), as
a wheel sends several events within a frame.

Where the lines run is computed, never stored (`web/src/app/workflow/routing/`). `route.ts` is the two stages
of VLSI routing, which is also how layered graph drawing (ELK) routes between its layers: global routing picks
each line's way through the channels between the columns and rows (straight through empty cells of its row
where it can; where it has to go along a channel between two rows, along one that no step lies across on the
way, a step that spans several rows lying across those between them), then channel routing gives each piece of
line a track in its channel, in the order with the fewest crossings, splitting a piece with a jog where two
lines would otherwise have to lie on top of each other. All lines from one output are one net and fork from a
shared trunk (a dot marks the fork); lines of different nets never overlap, except on the last stretch into a
fileset input they both end on. A channel is as wide as its tracks, so cells get more padding where many lines
pass, and the rows beside a channel between rows are that much taller: that is the only way a line changes the
canvas. `draw.ts` turns routes into SVG paths from the measured positions of the ports. `route.spec.ts` checks
the invariants (right angles only, nothing through a step, no overlap) on a few thousand random workflows.
